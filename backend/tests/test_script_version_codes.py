"""Device version codes survive rollback/deletion, restart, failed and concurrent uploads."""

from __future__ import annotations

import contextlib
import importlib.util
import io
import sys
import tempfile
import unittest
import uuid
import zipfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
sys.path.insert(0, str(HERE))
import pgtest  # noqa: E402

pgtest.install()

from fastapi import HTTPException  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402
from sqlalchemy import Column, Integer, JSON, MetaData, String, Table, select, text  # noqa: E402
from starlette.requests import Request  # noqa: E402

from xscript_server import licensing, migrate  # noqa: E402
from xscript_server.__main__ import main as cli  # noqa: E402
from xscript_server.app import create_app  # noqa: E402
from xscript_server.config import Config  # noqa: E402
from xscript_server.db import Database  # noqa: E402
from xscript_server.deps import Principal  # noqa: E402
from xscript_server.models import Script, ScriptVersion  # noqa: E402
from xscript_server.routes import scripts as routes  # noqa: E402


def project_zip(version: str) -> bytes:
    data = io.BytesIO()
    with zipfile.ZipFile(data, "w") as archive:
        archive.writestr("__init__.py", "print(%r)\n" % version)
    return data.getvalue()


class MigrationTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        cfg = Config.load(self.tmp.name)
        cfg.ensure_dirs()
        self.db = Database(cfg.db_url)
        self.addCleanup(self.db.dispose)
        old = MetaData()
        scripts = Table("scripts", old, Column("id", Integer, primary_key=True))
        versions = Table("script_versions", old, Column("id", Integer, primary_key=True),
                         Column("script_id", Integer), Column("version_code", Integer))
        audit = Table("audit_log", old, Column("id", Integer, primary_key=True),
                      Column("action", String), Column("detail", JSON))
        jobs = Table("pack_jobs", old, Column("id", Integer, primary_key=True), Column("options", JSON))
        old.create_all(self.db.engine)
        with self.db.engine.begin() as conn:
            conn.execute(scripts.insert(), [{"id": n} for n in (1, 2, 3, 4)])
            conn.execute(versions.insert(), [
                {"id": 1, "script_id": 1, "version_code": 7},
                {"id": 2, "script_id": 3, "version_code": 4},
            ])
            conn.execute(audit.insert(), [
                {"id": 1, "action": "script.version", "detail": {"id": 1, "code": 9}},
                {"id": 2, "action": "script.version", "detail": {"id": 2, "code": 6}},
                {"id": 3, "action": "script.publish", "detail": {"id": 4, "code": 99}},
                {"id": 6, "action": "script.version", "detail": {"id": 4, "code": "invalid"}},
                {"id": 4, "action": "script.version", "detail": [2, 99]},
                {"id": 5, "action": "script.version", "detail": None},
            ])
            conn.execute(jobs.insert(), [
                {"id": 1, "options": {"script_id": 1, "script_code": 11}},
                {"id": 2, "options": {"script_id": 2, "script_code": None}},
                {"id": 3, "options": "not an object"},
            ])
            migrate.stamp(conn, 9)

    def ceilings(self):
        with self.db.engine.connect() as conn:
            return dict(conn.execute(text("SELECT id, last_version_code FROM scripts")).all())

    def test_upgrade_recovers_live_deleted_and_packed_version_codes(self):
        self.assertEqual(migrate.migrate(self.db.engine), (9, migrate.LATEST))
        self.assertEqual(self.ceilings(), {1: 11, 2: 6, 3: 4, 4: 0})
        self.assertEqual(migrate.migrate(self.db.engine), (migrate.LATEST, migrate.LATEST))
        # Reapplying the step after an interrupted migration never lowers a saved ceiling.
        with self.db.engine.begin() as conn:
            conn.execute(text("UPDATE scripts SET last_version_code = 20 WHERE id = 1"))
            migrate.stamp(conn, 9)
        migrate.migrate(self.db.engine)
        self.assertEqual(self.ceilings()[1], 20)

    def test_failed_migration_keeps_schema_version_and_can_retry(self):
        with mock.patch.object(migrate, "stamp", side_effect=RuntimeError("interrupted")):
            with self.assertRaisesRegex(RuntimeError, "interrupted"):
                migrate.migrate(self.db.engine)
        with self.db.engine.connect() as conn:
            self.assertEqual(migrate.current(conn), 9)
        migrate.migrate(self.db.engine)
        self.assertEqual(self.ceilings(), {1: 11, 2: 6, 3: 4, 4: 0})


class AllocationTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.cfg = Config.load(self.tmp.name)
        self.cfg.ensure_dirs()
        self.db = Database(self.cfg.db_url)
        self.addCleanup(self.db.dispose)
        self.db.create_all()
        self.ctx = SimpleNamespace(config=self.cfg, db=self.db)
        self.request = Request({"type": "http", "client": None})
        self.principal = Principal(1, "test", "admin", "web", 0)
        with self.db.session() as session:
            script = Script(name="Test", project_name="demo", channel="ch_test")
            session.add(script)
            session.commit()
            self.script_id = script.id

    def upload(self, version=""):
        source = Path(self.tmp.name) / ("upload-" + uuid.uuid4().hex + ".zip")
        source.write_bytes(project_zip(version))
        return routes.store_version(self.ctx, self.request, self.principal, self.script_id,
                                    source, source.stat().st_size, version)

    def ceiling(self):
        with self.db.session() as session:
            return session.get(Script, self.script_id).last_version_code

    def test_failed_duplicate_and_file_moves_roll_back_the_reservation(self):
        self.assertEqual(self.upload("1.0.0")["version_code"], 1)
        with self.assertRaises(HTTPException) as error:
            self.upload("1.0.0")
        self.assertEqual(error.exception.status_code, 409)
        self.assertEqual(self.ceiling(), 1)
        with mock.patch.object(routes.shutil, "move", side_effect=OSError("disk full")):
            with self.assertRaisesRegex(OSError, "disk full"):
                self.upload("1.0.1")
        self.assertEqual(self.ceiling(), 1)
        self.assertEqual(self.upload("1.0.1")["version_code"], 2)

    def test_simultaneous_auto_versions_have_distinct_codes_and_names(self):
        with ThreadPoolExecutor(4) as pool:
            versions = list(pool.map(lambda _: self.upload(), range(4)))
        self.assertEqual(sorted(v["version_code"] for v in versions), [1, 2, 3, 4])
        self.assertEqual(sorted(v["version"] for v in versions), ["1.0.0", "1.0.1", "1.0.2", "1.0.3"])
        self.assertEqual(self.ceiling(), 4)

    def test_deleting_every_version_still_preserves_the_ceiling(self):
        version = self.upload("1.0.0")
        with self.db.session() as session:
            session.delete(session.get(ScriptVersion, version["id"]))
            session.commit()
        self.db.create_all()  # the same migration/startup path after reopening an existing database
        self.assertEqual(self.upload("2.0.0")["version_code"], 2)


class DemoSeedTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        spec = importlib.util.spec_from_file_location("xscript_console_demo", HERE.parent / "scripts" / "demo.py")
        cls.demo = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(cls.demo)

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.cfg = Config.load(self.tmp.name)
        self.cfg.ensure_dirs()
        self.db = Database(self.cfg.db_url)
        self.addCleanup(self.db.dispose)
        self.db.create_all()
        self.ctx = SimpleNamespace(config=self.cfg, db=self.db)
        self.request = Request({"type": "http", "client": None})
        self.principal = Principal(1, "test", "admin", "web", 0)

    def seed(self):
        with self.db.session() as session:
            self.demo.seed_scripts(self.cfg, session)

    def upload(self, script_id):
        source = Path(self.tmp.name) / ("upload-" + uuid.uuid4().hex + ".zip")
        source.write_bytes(project_zip("next"))
        return routes.store_version(self.ctx, self.request, self.principal, script_id,
                                    source, source.stat().st_size)

    def state(self):
        with self.db.session() as session:
            scripts = list(session.scalars(select(Script).order_by(Script.id)))
            versions = list(session.scalars(select(ScriptVersion).order_by(ScriptVersion.id)))
            return ([routes.script_out(sc, session) for sc in scripts],
                    [routes.version_out(v) for v in versions],
                    {str(p.relative_to(self.cfg.scripts_dir)): p.read_bytes()
                     for p in self.cfg.scripts_dir.rglob("*") if p.is_file()})

    def test_seeded_projects_accept_the_next_uploaded_version(self):
        self.seed()
        with self.db.session() as session:
            scripts = list(session.scalars(select(Script).order_by(Script.id)))
            self.assertEqual(len(scripts), 2)
            self.assertEqual([sc.last_version_code for sc in scripts], [3, 3])
            ids = [sc.id for sc in scripts]
        for sid in ids:
            uploaded = self.upload(sid)
            self.assertEqual((uploaded["version_code"], uploaded["version"]), (4, "1.1.1"))

    def test_reseed_repairs_existing_counters_without_replacing_data(self):
        self.seed()
        with self.db.session() as session:
            first, second = session.scalars(select(Script).order_by(Script.id)).all()
            first.last_version_code = 0  # A demo database created before the seed fix.
            first.name = "Edited demo"
            first.current_version_id = None
            second.last_version_code = 20  # Deleted historical versions must stay reserved.
            ids = first.id, second.id
            session.commit()
        before = self.state()
        self.seed()
        self.assertEqual(self.state(), before)
        with self.db.session() as session:
            self.assertEqual([session.get(Script, sid).last_version_code for sid in ids], [3, 20])
        self.assertEqual([self.upload(sid)["version_code"] for sid in ids], [4, 21])
        before = self.state()
        self.seed()
        self.assertEqual(self.state(), before)
        with self.db.session() as session:
            self.assertEqual([session.get(Script, sid).last_version_code for sid in ids], [4, 21])


class UpdateApiTest(unittest.TestCase):
    def test_rollback_delete_restart_and_republish_updates_devices_on_deleted_version(self):
        with tempfile.TemporaryDirectory() as tmp:
            cfg = Config.load(tmp)
            with mock.patch.dict("os.environ", {"XSCRIPT_ADMIN_PASSWORD": "test-pass-123"}), \
                    contextlib.redirect_stdout(io.StringIO()):
                self.assertEqual(cli(["--data", tmp, "init"]), 0)

            def login(client):
                client.headers["X-XScript-Csrf"] = "1"
                response = client.post("/api/auth/login", json={"username": "admin", "password": "test-pass-123"})
                self.assertEqual(response.status_code, 200, response.text)

            def upload(client, sid, name):
                response = client.post("/api/scripts/%d/versions" % sid,
                                       data={"version": name, "publish": "true"},
                                       files={"file": ("demo.zip", project_zip(name), "application/zip")})
                self.assertEqual(response.status_code, 200, response.text)
                return response.json()

            with TestClient(create_app(cfg)) as client:
                login(client)
                script = client.post("/api/scripts", json={"name": "Rollback", "project_name": "demo"}).json()
                sid = script["id"]
                v1, v2 = upload(client, sid, "1.0.0"), upload(client, sid, "2.0.0")
                self.assertEqual(client.post("/api/scripts/%d/publish" % sid,
                                             json={"version_id": v1["id"]}).status_code, 200)
                self.assertEqual(client.delete("/api/scripts/%d/versions/%d" % (sid, v2["id"])).status_code, 200)

            # New app/context/sessions: the counter must be in the database, not process memory.
            with TestClient(create_app(cfg)) as client:
                login(client)
                v3 = upload(client, sid, "3.0.0")
                self.assertEqual(v3["version_code"], 3)
                update = client.get("/pub/update", params={"channel": script["channel"],
                                                           "code": v2["version_code"]})
                self.assertEqual(update.status_code, 200, update.text)
                self.assertTrue(update.json()["update"])
                pubkey = client.get("/api/cards/public-key").json()["public_key"]
                manifest = licensing.verify(pubkey, update.json()["manifest"])
                self.assertEqual((manifest["version_code"], manifest["version"]), (3, "3.0.0"))
                with zipfile.ZipFile(io.BytesIO(client.get(update.json()["url"]).content)) as archive:
                    self.assertEqual(archive.read("__init__.py"), b"print('3.0.0')\n")


if __name__ == "__main__":
    unittest.main()
