"""Forget Prompty's Bluetooth bond over native USB using ESP-IDF's Python."""
import argparse
from time import monotonic

from serial import Serial
from serial.tools.list_ports import comports


REPLY_TIMEOUT_SECONDS = 10


def exchange(device, request, expected):
    device.write(request + b"\n")
    deadline = monotonic() + REPLY_TIMEOUT_SECONDS
    while monotonic() < deadline:
        line = device.readline().strip()
        if line == expected:
            return
        if line == b"PROMPTY/1":
            raise SystemExit("Install the Bluetooth firmware first.")
        if line == b"PROMPTY ERROR":
            raise SystemExit("Prompty reset failed. Check the board and retry.")
    raise SystemExit("No acknowledgment. Close the serial monitor and check the firmware.")


def forget(device):
    exchange(device, b"\nPROMPTY?", b"PROMPTY/2")
    exchange(device, b"FORGET", b"PROMPTY OK")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--usb", help="Serial port if several boards are connected")
    parser.add_argument("--forget", action="store_true", required=True,
                        help="Remove the Bluetooth bond and any saved legacy Wi-Fi credentials")
    args = parser.parse_args()
    ports = [p.device for p in comports() if (p.vid, p.pid) == (0x303A, 0x1001)
             and args.usb in (None, p.device)]
    if len(ports) != 1:
        parser.error("Connect one ESP32-S3 via native USB or select one with --usb")
    with Serial(ports[0], 115200, timeout=.5, write_timeout=5) as device:
        forget(device)
    print("Board reset. Forget Prompty in your Mac's Bluetooth settings before pairing again.")


if __name__ == "__main__":
    main()
