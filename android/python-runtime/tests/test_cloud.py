"""Cloud snapshots keep connection diagnostics without hiding bridge failures."""

import json
import unittest
from unittest.mock import Mock, patch

from xscript.android import cloud


class CloudStatusTest(unittest.TestCase):
    def test_normal_close_keeps_status_readable_with_last_close_diagnostic(self):
        status = {"state": "off", "url": "", "device_id": "test-device", "group": "",
                  "error": "closed 1000 bye"}
        bridge = Mock()
        bridge.control.side_effect = ["ok", json.dumps(status), json.dumps(status)]
        with patch.object(cloud, "bridge", bridge):
            cloud.close()
            self.assertEqual(cloud.status(), status)
            self.assertFalse(cloud.connected())
        self.assertEqual([call.args[0] for call in bridge.control.call_args_list],
                         ["cloud_close", "cloud_status", "cloud_status"])

    def test_failed_connection_status_keeps_its_diagnostic(self):
        status = {"state": "error", "url": "wss://example.invalid/device", "error": "connection refused"}
        with patch.object(cloud, "bridge", Mock(control=Mock(return_value=json.dumps(status)))):
            self.assertEqual(cloud.status(), status)
            self.assertFalse(cloud.connected())

    def test_reconnect_returns_connecting_snapshot_with_previous_close_diagnostic(self):
        status = {"state": "connecting", "url": "wss://example.invalid/device", "group": "test",
                  "error": "closed 1000 bye"}
        bridge = Mock(control=Mock(return_value=json.dumps(status)))
        with patch.object(cloud, "bridge", bridge):
            self.assertEqual(cloud.connect("wss://example.invalid/device", group="test"), status)
        bridge.control.assert_called_once_with("cloud_connect", {"url": "wss://example.invalid/device", "group": "test"})

    def test_status_bridge_error_without_a_state_still_raises(self):
        with patch.object(cloud, "bridge", Mock(control=Mock(return_value='{"error":"service unavailable"}'))):
            with self.assertRaisesRegex(RuntimeError, "service unavailable"):
                cloud.status()

    def test_control_failures_still_raise(self):
        for call in (lambda: cloud.connect("wss://example.invalid/device"), cloud.close, lambda: cloud.send({"n": 1})):
            with self.subTest(call=call), patch.object(cloud, "bridge", Mock(control=Mock(return_value='{"error":"bad request"}'))):
                with self.assertRaisesRegex(RuntimeError, "bad request"):
                    call()

    def test_bridge_exception_propagates(self):
        with patch.object(cloud, "bridge", Mock(control=Mock(side_effect=RuntimeError("binder disconnected")))):
            with self.assertRaisesRegex(RuntimeError, "binder disconnected"):
                cloud.status()


if __name__ == "__main__":
    unittest.main()
