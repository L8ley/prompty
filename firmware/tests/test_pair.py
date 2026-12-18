import unittest
from unittest.mock import Mock

from pair import forget


class Pairing(unittest.TestCase):
    def test_forget(self):
        device = Mock()
        device.readline.side_effect = [b"boot\n", b"PROMPTY/2\n", b"PROMPTY OK\n"]
        forget(device)
        self.assertEqual([write.args[0] for write in device.write.call_args_list],
                         [b"\nPROMPTY?\n", b"FORGET\n"])

    def test_reject_legacy_firmware(self):
        device = Mock()
        device.readline.side_effect = [b"PROMPTY/1\n"]
        with self.assertRaisesRegex(SystemExit, "Bluetooth firmware"):
            forget(device)
        device.write.assert_called_once_with(b"\nPROMPTY?\n")

    def test_reject_failed_reset(self):
        device = Mock()
        device.readline.side_effect = [b"PROMPTY/2\n", b"PROMPTY ERROR\n"]
        with self.assertRaisesRegex(SystemExit, "reset failed"):
            forget(device)
