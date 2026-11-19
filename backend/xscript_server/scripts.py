"""小程序 storage: versioned project zips and the bundles built from them.

Layout under <data>/scripts/<script id>/<version id>/:
    source.zip        the upload, as-is
    bundle.zip        project files at the archive root (what devices and 热更新 install)
    bundle-pyc.zip    same, compiled to bytecode (代码保护)
    *.sha256          digest of the matching bundle
"""

from __future__ import annotations

import contextlib
import errno
import hashlib
import os
import secrets
import shutil
import tempfile
import time
import zipfile
from pathlib import Path

from .config import Config
from .packer import PROJECT_NAME, safe_extract
from .protect import compile_tree

MAX_SOURCE_ZIP = 64 * 1024 * 1024


def new_channel() -> str:
    return "ch_" + secrets.token_urlsafe(12)


def version_dir(config: Config, script_id: int, version_id: int) -> Path:
    return config.scripts_dir / str(script_id) / str(version_id)


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def inspect_zip(path: Path) -> tuple[str, int]:
    """(top folder name or "", file count) after checking the zip is a safe project archive."""
    with tempfile.TemporaryDirectory(prefix="xs-inspect-") as tmp:
        root = safe_extract(path, Path(tmp))
        top = root.name if root != Path(tmp).resolve() else ""
        files = sum(1 for p in root.rglob("*") if p.is_file() and "__pycache__" not in p.parts)
    return top, files


def guess_project_name(top: str, filename: str) -> str:
    for cand in (top, Path(filename or "").stem):
        if cand and PROJECT_NAME.match(cand):
            return cand
    return ""


def _zip_dir(root: Path, dest: Path) -> None:
    tmp = dest.with_suffix(".tmp")
    with zipfile.ZipFile(tmp, "w", zipfile.ZIP_DEFLATED) as zf:
        for p in sorted(root.rglob("*")):
            if p.is_file() and "__pycache__" not in p.parts and p.name != ".DS_Store":
                info = zipfile.ZipInfo(p.relative_to(root).as_posix(), date_time=(2020, 1, 1, 0, 0, 0))
                info.compress_type = zipfile.ZIP_DEFLATED
                info.external_attr = 0o644 << 16
                zf.writestr(info, p.read_bytes())
    tmp.replace(dest)


@contextlib.contextmanager
def _bundle_lock(path: Path):
    """Serialize cache publication across threads/processes; the OS releases a crashed owner's lock."""
    # Keep the lock file: unlinking it could let a newcomer lock a different inode
    # while another process is already waiting for this one.
    with open(path, "a+b") as lock:
        if os.name == "nt":
            import msvcrt

            # Windows can lock bytes beyond EOF. Keep a new lock file empty:
            # initializing it could write a byte another opener already locked.
            lock.seek(0)
            while True:
                try:
                    msvcrt.locking(lock.fileno(), msvcrt.LK_NBLCK, 1)
                    break
                except OSError as error:
                    if error.errno not in (errno.EACCES, errno.EAGAIN, errno.EDEADLK):
                        raise
                    time.sleep(0.05)
        else:
            import fcntl

            fcntl.flock(lock, fcntl.LOCK_EX)
        try:
            yield
        finally:
            if os.name == "nt":
                lock.seek(0)
                msvcrt.locking(lock.fileno(), msvcrt.LK_UNLCK, 1)
            else:
                fcntl.flock(lock, fcntl.LOCK_UN)


def bundle(config: Config, script_id: int, version_id: int, protect: bool) -> tuple[Path, str, int]:
    """Build (or reuse) the device bundle. Returns (path, sha256, size). Blocking."""
    d = version_dir(config, script_id, version_id)
    path = d / ("bundle-pyc.zip" if protect else "bundle.zip")
    digest_file = path.with_name(path.name + ".sha256")
    with _bundle_lock(d / ("." + path.name + ".lock")):
        if not (path.is_file() and digest_file.is_file()):
            # A waiting publisher rechecks the cache under the lock. Once complete,
            # its immutable files are never replaced while an HTTP/OSS reader uses them.
            with tempfile.TemporaryDirectory(prefix=".bundle-", dir=d) as tmp:
                root = safe_extract(d / "source.zip", Path(tmp) / "src")
                if protect:
                    compile_tree(root)
                built = Path(tmp) / path.name
                _zip_dir(root, built)
                digest = Path(tmp) / digest_file.name
                digest.write_text(sha256_file(built))
                built.replace(path)
                digest.replace(digest_file)
        return path, digest_file.read_text().strip(), path.stat().st_size


def delete_script_files(config: Config, script_id: int, version_id: int | None = None) -> None:
    target = config.scripts_dir / str(script_id)
    if version_id is not None:
        target = target / str(version_id)
    shutil.rmtree(target, ignore_errors=True)
