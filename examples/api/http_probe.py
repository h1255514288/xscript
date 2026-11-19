"""PC-only, standard-library device API probe. See docs/api/HTTP.md.

XSCRIPT_DEVICE_URL: the developer address displayed by the device, or an ADB forward.
XSCRIPT_TOKEN: pairing code, when required. Never printed or placed in a URL.
"""

import argparse
import ipaddress
import json
import os
import urllib.error
import urllib.parse
import urllib.request


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def base_url(value):
    parsed = urllib.parse.urlsplit(value)
    if (parsed.scheme not in ("http", "https") or not parsed.hostname
            or parsed.username is not None or parsed.password is not None
            or parsed.path not in ("", "/") or parsed.query or parsed.fragment):
        raise ValueError("XSCRIPT_DEVICE_URL must be an http(s) origin without credentials or a path")
    if parsed.hostname != "localhost":
        try:
            ipaddress.ip_address(parsed.hostname)
        except ValueError:
            raise ValueError("Device HTTP requires an IP literal or localhost") from None
    parsed.port  # Validate the port before making a request.
    return value.rstrip("/")


def request_json(opener, base, path, token="", payload=None):
    headers = {"Accept": "application/json"}
    if token:
        headers["Authorization"] = "Bearer " + token
    data = None
    if payload is not None:
        headers["Content-Type"] = "application/json"
        data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    request = urllib.request.Request(base + path, data=data, headers=headers)
    try:
        with opener.open(request, timeout=35) as response:
            body = response.read(4 * 1024 * 1024 + 1)
    except urllib.error.HTTPError as error:
        advice = {
            401: "set the current pairing code in XSCRIPT_TOKEN",
            403: "check the device address and Host/Origin policy",
            408: "eval timed out; its process state was reset",
            415: "send JSON with Content-Type: application/json",
            429: "wait, then check the pairing code or concurrent requests",
            503: "check the device channel and service state",
        }.get(error.code, "check the device service and request")
        error.close()
        raise RuntimeError("HTTP %d: %s" % (error.code, advice)) from None
    except (urllib.error.URLError, TimeoutError, OSError):
        raise RuntimeError("Transport failed or timed out; check device address, network, ADB forward or slow startup") from None
    if len(body) > 4 * 1024 * 1024:
        raise RuntimeError("JSON response exceeds this example's 4 MiB limit")
    try:
        result = json.loads(body)
    except (ValueError, UnicodeError):
        raise RuntimeError("Expected a JSON response from the device API") from None
    if not isinstance(result, dict):
        raise RuntimeError("Expected a JSON object from the device API")
    return result


def probe(base, token="", include_tree=False):
    # Device requests are direct; do not send pairing credentials through inherited proxies or redirects.
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect())
    status = request_json(opener, base, "/status", token)
    if status.get("pairing") and not status.get("paired"):
        raise RuntimeError("Device is reachable but unpaired; set its current code in XSCRIPT_TOKEN")
    print("Device reachable; pairing accepted or disabled")
    reply = request_json(opener, base, "/eval", token, {"code": "_result = 1 + 1", "timeout_ms": 2000})
    if reply.get("ok") is not True:
        raise RuntimeError("Eval returned ok=false; inspect the device service without retrying actions")
    # This fixed numeric result is JSON-encoded text; general eval strings/None need other handling.
    try:
        value = json.loads(reply["result"])
    except (KeyError, TypeError, ValueError):
        raise RuntimeError("Eval did not return a JSON-encoded result string") from None
    if value != 2:
        raise RuntimeError("Eval returned an unexpected result")
    print("Read-only eval result:", value)
    if include_tree:
        tree = request_json(opener, base, "/ui-tree?mode=0", token)
        roots = tree.get("roots")
        if not isinstance(roots, list):
            raise RuntimeError("No node tree returned; check accessibility or Root")
        count, pending = 0, list(roots)
        while pending:
            item = pending.pop()
            count += 1
            pending.extend(item.get("children") or [])
        print("Node count:", count, "(no node text or identifiers printed)")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--tree", action="store_true", help="also read the simple node tree and print its count")
    args = parser.parse_args()
    try:
        base = base_url(os.environ.get("XSCRIPT_DEVICE_URL", ""))
        probe(base, os.environ.get("XSCRIPT_TOKEN", "").strip(), args.tree)
    except (ValueError, RuntimeError) as error:
        parser.exit(1, str(error) + "\n")


if __name__ == "__main__":
    main()
