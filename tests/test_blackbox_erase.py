"""Erasing the drone's blackbox:   python -m pytest tests/test_blackbox_erase.py

Alpline never erases by itself; the Review button does it in two steps. It must only erase what the last download
copied in full: same board, same bytes used, the files still in logs/blackbox/. A fake flight controller answers
Betaflight's MSP over a fake serial port, so no drone is needed."""
import json
import struct
import sys
import tempfile
import time
import types
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
from fpv3d import blackbox  # noqa: E402

USED = 8_544_256


class FakeFC:
    """A Betaflight board with 16 MB of onboard flash: answers the flash summary, and erases in a few polls."""
    def __init__(self, used=USED):
        self.used, self.busy, self.erase_asked = used, 0, 0


def fake_serial(fc):
    class Serial:
        def __init__(self, *a, **k):
            self.out = b""

        def __enter__(self):
            return self

        def __exit__(self, *a):
            return False

        def reset_input_buffer(self):
            self.out = b""

        def write(self, frame):
            cmd, payload = frame[4], b""
            if cmd == blackbox.MSP_DATAFLASH_ERASE:
                fc.erase_asked += 1
                fc.busy = 2                                  # two polls "not ready", then empty
            elif cmd == blackbox.MSP_DATAFLASH_SUMMARY:
                if fc.busy:
                    fc.busy -= 1
                    if not fc.busy:
                        fc.used = 0
                payload = struct.pack("<BIII", 0 if fc.busy else 1, 256, 16 * 2 ** 20, fc.used)
            body = bytes([len(payload), cmd]) + payload
            crc = 0
            for b in body:
                crc ^= b
            self.out += b"$M>" + body + bytes([crc])

        def read(self, n):
            r, self.out = self.out[:n], self.out[n:]
            return r

        def flush(self):
            pass
    return types.SimpleNamespace(Serial=Serial)


def setup(fc, copied=USED, board="S7X2"):
    """A data folder with one download recorded, as `blackbox` leaves it after copying the drone's memory."""
    d = Path(tempfile.mkdtemp(prefix="alpline_erase_"))
    blackbox.ROOT = d
    dest = d / "logs" / "blackbox" / "2026-12-05_1127"
    dest.mkdir(parents=True)
    f = dest / "btfl_001.bbl"
    f.write_bytes(b"\0" * copied)
    blackbox._record_copy(dict(board=board, firmware="Betaflight 4.5.1", flash_used=fc.used), [f], dest)
    drone = dict(port="/dev/ttyACM1", board=board, firmware="Betaflight 4.5.1", flash_used=fc.used, flash_total=16 * 2 ** 20)
    return d, f, drone


def run_erase(fc, drone, **k):
    real = (blackbox.find_drones, sys.modules.get("serial"), blackbox.time)
    blackbox.find_drones = lambda skip=(): [dict(drone, flash_used=fc.used)]
    sys.modules["serial"] = fake_serial(fc)
    blackbox.time = types.SimpleNamespace(sleep=lambda s: None, monotonic=time.monotonic, strftime=time.strftime)
    try:
        blackbox.erase(**k)
        return None
    except SystemExit as ex:
        return str(ex)
    finally:
        blackbox.find_drones, blackbox.time = real[0], real[2]
        if real[1] is None:
            sys.modules.pop("serial", None)
        else:
            sys.modules["serial"] = real[1]


def test_erase_only_what_was_copied():
    fc = FakeFC()
    d, f, drone = setup(fc)
    saved = blackbox.ROOT
    try:
        ok = blackbox.erase_check(drone)
        assert ok["ok"] and ok["used"] == USED and ok["folder"] == "2026-12-05_1127"
        # new flights since the download: the drone holds more than was copied
        assert not blackbox.erase_check(dict(drone, flash_used=USED + 4096))["ok"]
        # another drone
        assert not blackbox.erase_check(dict(drone, board="H743"))["ok"]
        # the copy was moved or cut short
        f.write_bytes(b"\0" * 100)
        assert "missing or changed" in blackbox.erase_check(drone)["reason"]
        f.write_bytes(b"\0" * USED)
        # nothing recorded at all: refuse
        (d / "logs" / "blackbox" / "last_copy.json").unlink()
        assert "Download the blackbox first" in blackbox.erase_check(drone)["reason"]
        assert not blackbox.erase_check(dict(drone, flash_used=0))["ok"]               # already empty
        assert not blackbox.erase_check(dict(drone, flash_used=None))["ok"]            # an SD card
    finally:
        blackbox.ROOT = saved


def test_a_copy_shorter_than_the_flash_is_not_enough():
    fc = FakeFC()
    _d, _f, drone = setup(fc, copied=USED - 512)
    saved = blackbox.ROOT
    try:
        assert "copied" in blackbox.erase_check(drone)["reason"]
    finally:
        blackbox.ROOT = saved


def test_erase_the_confirmed_size_only():
    fc = FakeFC()
    d, _f, drone = setup(fc)
    saved = blackbox.ROOT
    try:
        # the owner confirmed another size (the drone changed in between): nothing is sent to the drone
        assert "changed since you confirmed" in run_erase(fc, drone, expect_used=USED - 1)
        assert fc.erase_asked == 0 and fc.used == USED
        # the real thing
        assert run_erase(fc, drone, expect_used=USED) is None
        assert fc.erase_asked == 1 and fc.used == 0
        rec = json.loads((d / "logs" / "blackbox" / "last_copy.json").read_text(encoding="utf-8"))
        assert rec.get("erased")
        assert (d / "logs" / "blackbox" / "2026-12-05_1127" / "btfl_001.bbl").exists()   # the copy stays
        # and once more: empty now, nothing to do
        assert not blackbox.erase_check(dict(drone, flash_used=fc.used))["ok"]
    finally:
        blackbox.ROOT = saved


def test_no_drone_means_no_erase():
    fc = FakeFC()
    _d, _f, drone = setup(fc)
    saved, real = blackbox.ROOT, blackbox.find_drones
    blackbox.find_drones = lambda skip=(): []
    try:
        try:
            blackbox.erase(expect_used=USED)
            raise AssertionError("erase went on without a drone")
        except SystemExit as ex:
            assert "unplug it, plug it back in" in str(ex)
    finally:
        blackbox.ROOT, blackbox.find_drones = saved, real
