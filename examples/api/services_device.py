"""Copy to a device project's __init__.py. Default: permission checks only.

Use allow_device_services=true and service_action="light"|"location"|"sms"
to opt into one bounded read. Permissions must already be granted. This example
does not request grants, mock location, send SMS, or log SMS/location contents.
"""

import math
import threading

from xscript.android import location, permission, sensor, sms, system


def main():
    params = system.params()
    mode = params.get("service_action", "inspect")
    location_granted = (
        permission.has(permission.ACCESS_FINE_LOCATION)
        or permission.has(permission.ACCESS_COARSE_LOCATION)
    )
    print("Location permission:", location_granted)
    print("SMS permission:", sms.has_permission())
    if mode == "inspect":
        return
    if params.get("allow_device_services") is not True:
        raise ValueError("Set allow_device_services=true to read a device service")
    seconds = float(params.get("wait_seconds", 5))
    if not math.isfinite(seconds) or not 0 < seconds <= 10:
        raise ValueError("wait_seconds must be within (0, 10]")
    if mode == "sms":
        if not sms.has_permission():
            print("Grant READ_SMS in the app before reading; no query was made")
            return
        print("Recent inbox rows (up to 3):", len(sms.query(sms_type=sms.TYPE_INBOX, limit=3)))
    elif mode == "light":
        observed = threading.Event()

        def on_light(_event):
            observed.set()

        try:
            sensor.LightSensor.on()(on_light)
            print("A light sample arrived:", observed.wait(seconds))
            print("No sample may mean absent hardware or no sensor updates")
        finally:
            sensor.LightSensor.stop()
    elif mode == "location":
        if not location_granted:
            print("Grant location access and enable location before reading")
            return
        observed = threading.Event()

        def on_location(_point):
            observed.set()

        try:
            location.request(on_location, min_time_updata=1000, min_distance_change=0)
            print("A location update arrived:", observed.wait(seconds))
            print("No update within the deadline does not prove a provider error")
        finally:
            location.close()
    else:
        raise ValueError("service_action must be inspect, light, location, or sms")


main()
