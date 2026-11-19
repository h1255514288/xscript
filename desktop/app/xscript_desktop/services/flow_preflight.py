"""Read a fresh device status for a flow's runtime preflight.

No pairing, settings, permissions, screenshots, trees or script execution are
requested here. The existing device /status implementation can itself schedule
an asynchronous root reprobe when its negative cache expires.
"""
from __future__ import annotations

import asyncio
import copy
import time
from typing import Any

from .device_client import DeviceClient, DeviceError, is_xscript_status, needs_pairing
from .diagnostics import redact

STATUS_TIMEOUT = 5.0
STATUS_FIELDS = (
    "version", "sdk", "channel", "run_mode", "accessibility", "root", "capture",
    "capture_via", "capture_lost", "running",
)


async def check_runtime(device_id: str, client: DeviceClient | None) -> dict[str, Any]:
    """Return status facts without updating the device record or coercing values.

Missing or invalid fields stay missing or invalid so the caller can distinguish
unknown from false. A successful status read only establishes reachability and
reported routing conditions, not that any action or recognition will succeed.
CancelledError deliberately propagates to the RPC dispatcher.
"""
    result: dict[str, Any] = {"deviceId": device_id, "state": "offline", "status": {}}
    if client is None:
        result["error"] = "No connected device client is available"
    else:
        try:
            status = await asyncio.wait_for(client.status(), timeout=STATUS_TIMEOUT)
        except asyncio.TimeoutError:
            result["error"] = "Device status check timed out after 5 seconds"
        except DeviceError as error:
            result["error"] = redact(str(error))
        else:
            if not is_xscript_status(status):
                result["error"] = "The status response does not identify an XScript device"
            else:
                result["state"] = "unpaired" if needs_pairing(status) else "online"
                result["status"] = {name: copy.deepcopy(status[name]) for name in STATUS_FIELDS if name in status}
    result["checkedAt"] = int(time.time() * 1000)
    return result
