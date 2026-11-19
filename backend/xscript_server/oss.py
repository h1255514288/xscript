"""Aliyun OSS for 热更新 bundles (optional CDN delivery).

Enabled OSS bundles are prepared in the background. `/pub/update` signs a fresh OSS
URL when the immutable object is ready and advertises the local URL otherwise.
The signed manifest is unchanged: the app still checks the ZIP's SHA-256.
"""

from __future__ import annotations

import logging
import ipaddress
import re
import threading
import time
import uuid
from collections import OrderedDict
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any
from urllib.parse import quote, unquote, urlsplit, urlunsplit
from urllib.request import Request, urlopen

import idna

from .config import Config

log = logging.getLogger(__name__)

DEFAULT_PREFIX = "xscript/hot-update"
MAX_URL_EXPIRE = 7 * 24 * 3600
CONNECT_TIMEOUT = 10
MAX_BUCKET_CLIENTS = 8


class OssError(RuntimeError):
    pass


@dataclass(frozen=True)
class OssConfig:
    enabled: bool
    endpoint: str
    bucket: str
    access_key: str = field(repr=False)
    access_secret: str = field(repr=False)
    prefix: str = DEFAULT_PREFIX
    public_base: str = ""
    url_expire: int = 3600
    missing: tuple[str, ...] = field(default=())
    invalid: tuple[str, ...] = field(default=())
    source_overrides: tuple[str, ...] = field(default=())

    @property
    def configured(self) -> bool:
        return not self.missing and not self.invalid

    @property
    def active(self) -> bool:
        return self.enabled and self.configured

    def status(self) -> dict[str, Any]:
        """What the settings page shows; never includes the secret."""
        return {
            "enabled": self.enabled,
            "configured": self.configured,
            "endpoint": self.endpoint,
            "bucket": self.bucket,
            "prefix": self.prefix,
            "public_base": self.public_base,
            "url_expire": self.url_expire,
            "secret_set": bool(self.access_secret),
            "missing": list(self.missing),
            "invalid": list(self.invalid),
            "source_overrides": list(self.source_overrides),
            "delivery": "cdn" if self.public_base else "oss",
            "connect_timeout": CONNECT_TIMEOUT,
        }


def normalize_prefix(value: str) -> str:
    parts = [p for p in (value or "").replace("\\", "/").split("/") if p and p != "."]
    if any(p == ".." for p in parts):
        raise ValueError("前缀不能包含 ..")
    return "/".join(parts) or DEFAULT_PREFIX


def normalize_url(value: str, *, endpoint: bool = False) -> str:
    """Validate a saved or environment OSS address and produce one HTTP URL.

    Endpoint is an origin; a CDN base may additionally have a path. Userinfo,
    queries and fragments are not configuration credentials or URL templates.
    Error messages never repeat a potentially sensitive input.
    """
    raw = (value or "").strip()
    if not raw:
        return ""
    if any(char.isspace() or ord(char) < 32 or ord(char) == 127 for char in raw) or any(char in raw for char in "\\?#"):
        raise ValueError("地址不能包含控制符、反斜杠、查询参数或片段")
    try:
        parts = urlsplit(raw)
        host, port = parts.hostname, parts.port
    except ValueError:
        raise ValueError("地址的主机或端口无效") from None
    if parts.scheme.lower() not in ("http", "https") or not host or parts.username is not None or parts.password is not None:
        raise ValueError("需要有效 HTTP(S) 地址，且不能包含账号密码")
    if port is not None and not 1 <= port <= 65535:
        raise ValueError("地址端口必须在 1–65535 之间")
    if parts.netloc.endswith(":"):
        raise ValueError("地址端口不能为空")
    if "%" in parts.netloc or any(char.isspace() for char in parts.netloc):
        raise ValueError("地址主机无效")
    if ":" in host:
        try:
            host = "[%s]" % ipaddress.IPv6Address(host).compressed
        except ValueError:
            raise ValueError("IPv6 主机无效") from None
    else:
        if "[" in parts.netloc or "]" in parts.netloc:
            raise ValueError("地址主机无效")
        try:
            host = idna.encode(host, uts46=True, transitional=False).decode("ascii").lower()
        except idna.IDNAError:
            raise ValueError("地址主机无效") from None
        labels = host.rstrip(".").split(".")
        if len(host) > 253 or any(not re.fullmatch(r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?", label) for label in labels):
            raise ValueError("地址主机无效")
        if all(label.isdigit() for label in labels):
            try:
                host = str(ipaddress.IPv4Address(host.rstrip(".")))
            except ValueError:
                raise ValueError("IPv4 主机无效") from None
    path = parts.path.rstrip("/")
    if endpoint and path:
        raise ValueError("Endpoint 只能填写根地址，不能包含路径")
    if re.search(r"%(?![0-9a-fA-F]{2})", path) or any(unquote(part) in (".", "..") for part in path.split("/")):
        raise ValueError("地址路径的转义或目录段无效")
    # Keep valid existing escapes and encode Unicode exactly once.
    path = quote(path, safe="/%:@!$&'()*+,;=-._~")
    authority = host + (":%d" % port if port is not None else "")
    normalized = urlunsplit((parts.scheme.lower(), authority, path, "", ""))
    if len(normalized) > 255:
        raise ValueError("地址规范化后不能超过 255 个字符")
    return normalized


def from_settings(config: Config, settings: dict[str, Any]) -> OssConfig:
    """Environment configuration wins over 系统设置, so a deployment can pin credentials."""
    def pick(env: str, key: str) -> str:
        return (env or str(settings.get(key) or "")).strip()

    endpoint_raw = pick(config.oss_endpoint, "oss_endpoint")
    bucket = pick(config.oss_bucket, "oss_bucket")
    access_key = pick(config.oss_access_key, "oss_access_key_id")
    access_secret = pick(config.oss_access_secret, "oss_access_key_secret")
    invalid: tuple[str, ...] = ()
    try:
        endpoint = normalize_url(endpoint_raw, endpoint=True)
    except ValueError:
        endpoint = ""
        invalid += ("接口地址",)
    if bucket and not re.fullmatch(r"[a-z0-9][a-z0-9-]{1,61}[a-z0-9]", bucket):
        invalid += ("Bucket",)
    try:
        prefix = normalize_prefix(config.oss_prefix or str(settings.get("oss_prefix") or DEFAULT_PREFIX))
    except ValueError:
        # Bad deployment configuration must not make the whole settings page fail.
        prefix = DEFAULT_PREFIX
        invalid += ("对象前缀（不能包含 ..）",)
    public_base_raw = pick(config.oss_public_base, "oss_public_base")
    try:
        public_base = normalize_url(public_base_raw)
    except ValueError:
        public_base = ""
        invalid += ("CDN / 自定义域名",)
    try:
        expire = int(config.oss_url_expire if config.oss_url_expire is not None
                     else settings.get("oss_url_expire") or 3600)
    except (TypeError, ValueError):
        expire = 3600
    expire = max(60, min(expire, MAX_URL_EXPIRE))
    missing = tuple(name for name, value in (
        ("接口地址", endpoint_raw),
        ("Bucket", bucket),
        ("AccessKey ID", access_key),
        ("AccessKey Secret", access_secret),
    ) if not value)
    overrides = tuple(key for key, value in (
        ("oss_endpoint", config.oss_endpoint),
        ("oss_bucket", config.oss_bucket),
        ("oss_access_key_id", config.oss_access_key),
        ("oss_access_key_secret", config.oss_access_secret),
        ("oss_prefix", config.oss_prefix),
        ("oss_public_base", config.oss_public_base),
    ) if value)
    if config.oss_enabled is not None:
        overrides += ("oss_enabled",)
    if config.oss_url_expire is not None:
        overrides += ("oss_url_expire",)
    return OssConfig(
        enabled=bool(config.oss_enabled if config.oss_enabled is not None else settings.get("oss_enabled")),
        endpoint=endpoint,
        bucket=bucket,
        access_key=access_key,
        access_secret=access_secret,
        prefix=prefix,
        public_base=public_base,
        url_expire=expire,
        missing=missing,
        invalid=invalid,
        source_overrides=overrides,
    )


def bundle_key(cfg: OssConfig, channel: str, version_code: int, digest: str) -> str:
    """Immutable object name: a new version or a changed digest is a new object (safe to cache)."""
    return "%s/%s/%d-%s.zip" % (cfg.prefix, channel, version_code, (digest or "")[:12])


_lock = threading.Lock()
_buckets: OrderedDict[tuple[str, str, str, str], Any] = OrderedDict()
# Fixed stripes keep concurrent prewarming and app checks from uploading the same
# immutable object twice, without retaining a lock for every historical bundle.
_publish_locks = tuple(threading.Lock() for _ in range(32))


# Process-local hints, not a source of truth. After a restart or expiration a
# request can use the verified origin while a worker rechecks the immutable object.
_WARM_READY_SECONDS = 900
_WARM_RETRY_SECONDS = 60
_MAX_WARM_ENTRIES = 256
_MAX_WARM_JOBS = 4
_warm_results: OrderedDict[tuple[OssConfig, str], tuple[bool, float]] = OrderedDict()
_warm_running: set[tuple[OssConfig, str]] = set()


def ready_url(cfg: OssConfig, object_key: str) -> str | None:
    """Sign locally only; do not check or upload the object on the manifest path."""
    with _lock:
        entry = _warm_results.get((cfg, object_key))
        ready = entry is not None and entry[0] and entry[1] > time.monotonic()
    return url(cfg, object_key) if ready else None


def needs_warm(cfg: OssConfig, object_key: str) -> bool:
    key = (cfg, object_key)
    with _lock:
        entry = _warm_results.get(key)
        return (len(_warm_running) < _MAX_WARM_JOBS and key not in _warm_running
                and (entry is None or entry[1] <= time.monotonic()))


def prepare(cfg: OssConfig, path: Path, object_key: str) -> None:
    """One best-effort preparation per key, with bounded work and failure backoff."""
    key = (cfg, object_key)
    with _lock:
        entry = _warm_results.get(key)
        if (key in _warm_running or len(_warm_running) >= _MAX_WARM_JOBS
                or (entry is not None and entry[1] > time.monotonic())):
            return
        _warm_running.add(key)
    ready = False
    try:
        publish(cfg, path, object_key)
        ready = True
    finally:
        with _lock:
            _warm_running.discard(key)
            expires = time.monotonic() + (_WARM_READY_SECONDS if ready else _WARM_RETRY_SECONDS)
            _warm_results[key] = (ready, expires)
            _warm_results.move_to_end(key)
            while len(_warm_results) > _MAX_WARM_ENTRIES:
                _warm_results.popitem(last=False)


def _bucket(cfg: OssConfig):
    if not cfg.configured:
        raise OssError("OSS 配置缺失或无效：" + "、".join(cfg.missing + cfg.invalid))
    try:
        import oss2
    except ImportError as e:  # pragma: no cover - the dependency is part of the server
        raise OssError("未安装 oss2，无法使用 OSS") from e
    key = (cfg.endpoint, cfg.bucket, cfg.access_key, cfg.access_secret)
    with _lock:
        bucket = _buckets.get(key)
        if bucket is None:
            bucket = oss2.Bucket(oss2.Auth(cfg.access_key, cfg.access_secret), cfg.endpoint, cfg.bucket,
                                 connect_timeout=CONNECT_TIMEOUT)
            _buckets[key] = bucket
            while len(_buckets) > MAX_BUCKET_CLIENTS:
                _buckets.popitem(last=False)
        else:
            _buckets.move_to_end(key)
        return bucket


def url(cfg: OssConfig, object_key: str) -> str:
    if cfg.public_base:
        return "%s/%s" % (cfg.public_base, quote(object_key, safe="/"))
    return _bucket(cfg).sign_url("GET", object_key, cfg.url_expire, slash_safe=True)


def publish(cfg: OssConfig, path: Path, object_key: str) -> str:
    """Upload the bundle if it is not there yet; returns the URL the app should download."""
    bucket = _bucket(cfg)
    lock = _publish_locks[hash((cfg.endpoint, cfg.bucket, object_key)) % len(_publish_locks)]
    with lock:
        if not bucket.object_exists(object_key):
            bucket.put_object_from_file(
                object_key, str(path),
                headers={
                    "Content-Type": "application/zip",
                    "Cache-Control": "public, max-age=31536000, immutable",
                },
            )
    return url(cfg, object_key)


def probe(cfg: OssConfig) -> dict[str, Any]:
    """Verify write, actual selected delivery URL readback, then remove a unique probe.

    Never return the temporary signed URL: the object has already been removed.
    Stage messages deliberately omit SDK exception text, which can contain keys,
    signatures or request headers.
    """
    bucket = _bucket(cfg)
    object_key = "%s/.probe-%s" % (cfg.prefix, uuid.uuid4().hex)
    payload = b"xscript oss probe " + uuid.uuid4().hex.encode("ascii")
    checks = {"write": False, "read": False, "cleanup": False}
    stage = "write"
    failure = None
    try:
        bucket.put_object(object_key, payload, headers={"Cache-Control": "no-store", "Content-Type": "application/octet-stream"})
        checks["write"] = True
        stage = "read"
        target = url(cfg, object_key)
        request = Request(target, headers={"User-Agent": "XScript-OSS-Probe/1", "Cache-Control": "no-cache"})
        with urlopen(request, timeout=CONNECT_TIMEOUT) as response:
            data = response.read(len(payload) + 1)
        if data != payload:
            raise OssError("OSS 下载内容校验失败，请检查 CDN 缓存与回源配置")
        checks["read"] = True
    except Exception as error:
        failure = error
    finally:
        try:
            bucket.delete_object(object_key)
            checks["cleanup"] = True
        except Exception:
            # The name contains no credentials, so it is safe and useful to log
            # the exact harmless object an admin may need to remove manually.
            log.warning("OSS 测试对象清理失败：%s", object_key)
    if failure is not None:
        label = "写入" if stage == "write" else "下载读取或内容校验"
        cleanup = "；测试对象未清理，请检查 DeleteObject 权限" if not checks["cleanup"] else ""
        raise OssError("OSS %s失败，请检查配置、权限与网络%s" % (label, cleanup)) from None
    result: dict[str, Any] = {"checks": checks, "delivery": "cdn" if cfg.public_base else "oss",
                              "checked_at": int(time.time())}
    if not checks["cleanup"]:
        result["warning"] = "读写验证通过，但测试对象未清理，请检查 DeleteObject 权限"
    return result
