"""Copy to a device project's __init__.py. Default: check connection only.

allow_send=true sends one example payload through the app's existing connection.
wait_seconds (0..10, default 0) observes messages without logging their contents.
This does not establish, disconnect, or change the app's shared cloud connection.
"""

import math
import threading

from xscript.android import cloud, system


def main():
    params = system.params()
    connected = cloud.connected()
    print("Cloud connected:", connected)
    if params.get("allow_send") is not True:
        print("Inspection only; set allow_send=true to send the example payload")
        return
    if not connected:
        raise RuntimeError("Configure and connect your own backend in the app first")
    seconds = float(params.get("wait_seconds", 0))
    if not math.isfinite(seconds) or not 0 <= seconds <= 10:
        raise ValueError("wait_seconds must be within 0..10")
    observed = threading.Event()

    def on_message(_data):
        observed.set()

    token = cloud.on_message(on_message)
    try:
        sent = cloud.send({"task": "api-example", "status": "ready"})
        print("Send accepted by client:", sent)
        if not sent:
            raise RuntimeError("Send failed; check the app connection and server logs")
        if seconds:
            print("A server message was observed:", observed.wait(seconds))
            print("This is not a correlated acknowledgement of the sent payload")
    finally:
        cloud.off(token)


main()
