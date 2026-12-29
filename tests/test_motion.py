"""How a drone moved, from a blackbox without GPS: python -m pytest tests/test_motion.py

  - the orientation: each axis turns the right way round, a full flip ends level, a slope at the start is seen, and a
    slightly wrong gyro is corrected by the accelerometer
  - the facts: flips, knocks, uneven motors; a log too short or without gyro is left out
  - a blackbox read from end to end and kept; ids that cannot leave logs/blackbox/; the server's addresses"""
import json
import math
import sys
import tempfile
import urllib.error
import urllib.request
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
sys.path.insert(0, str(HERE.parent))
from fpv3d import motion  # noqa: E402

T = np.arange(0, 4, 1 / 500)


def turn(axis, degrees, seconds=1.0):
    """The gyro of a turn around one axis of Betaflight's frame (0 roll right, 1 nose down, 2 nose left)."""
    g = np.zeros((len(T), 3))
    g[(T > 1) & (T <= 1 + seconds), axis] = degrees / seconds
    return g


def rotate(q, v):
    x, y, z, w = q
    u = np.array([x, y, z])
    return v + 2 * np.cross(u, np.cross(u, v) + w * v)


RIGHT, UP, NOSE = np.array([1.0, 0, 0]), np.array([0, 1.0, 0]), np.array([0, 0, -1.0])     # the page's axes


def test_each_axis_turns_the_right_way():
    q = motion.orientation(T, turn(0, 90), None)[-1]
    assert np.allclose(rotate(q, RIGHT), -UP, atol=0.02)                 # rolled right: the right side points down
    q = motion.orientation(T, turn(1, 90), None)[-1]
    assert np.allclose(rotate(q, NOSE), -UP, atol=0.02)                  # pitched forward: the nose points down
    q = motion.orientation(T, turn(2, 90), None)[-1]
    assert np.allclose(rotate(q, NOSE), -RIGHT, atol=0.02)               # yaw to the left: the nose points left
    q = motion.orientation(T, turn(0, 360, 0.5), None)[-1]
    assert np.allclose(rotate(q, UP), UP, atol=0.02)                     # a full roll ends level


def test_the_accelerometer_gives_the_start_and_corrects_the_drift():
    lean = math.radians(20)                                             # standing nose down on a slope: "up" leans back
    acc = np.tile([-math.sin(lean), 0, math.cos(lean)], (len(T), 1))
    q = motion.orientation(T, np.zeros((len(T), 3)), acc)
    assert abs(rotate(q[0], NOSE)[1] + math.sin(lean)) < 0.01 and np.allclose(q[0], q[-1], atol=1e-3)
    t = np.arange(0, 60, 1 / 100)
    level, wrong = np.tile([0, 0, 1.0], (len(t), 1)), np.tile([1.0, 0, 0], (len(t), 1))        # a gyro 1 deg/s off
    lost = rotate(motion.orientation(t, wrong, None)[-1], UP)[1]
    held = rotate(motion.orientation(t, wrong, level)[-1], UP)[1]
    assert lost < 0.6 and held > 0.99


def whoop(s):
    """30 s of whoop: on the ground, a calm hover with a weak rear left motor, one roll at 20 s, a knock at 25 s."""
    roll = 720 if 20 <= s < 20.5 else 0
    knock = 9 if 25 <= s < 25.04 else 1
    return (roll, 0, 0), (0, 0, knock), (45, 47, 30, 50) if s > 2 else (0, 0, 0, 0)


def fake_logs(folder: Path):
    from make_bbl import make
    d = folder / "logs" / "blackbox" / "2026-12-27_2100"
    d.mkdir(parents=True)
    make(d / "btfl_001.bbl", [
        dict(lat0=0, lon0=0, alt_m=0, seconds=30, main_hz=250, gps=False, motion=whoop, battery=dict(cells=1, r_cell=0.02, cap_mah=300)),
        dict(lat0=0, lon0=0, alt_m=0, seconds=0.5, main_hz=250, gps=False, motion=whoop),
        dict(lat0=0, lon0=0, alt_m=0, seconds=5, gps=False)])
    (d.parent / "2026-12-27_2200").mkdir()
    (d.parent / "2026-12-27_2200" / "btfl_001.bbl").write_bytes((d / "btfl_001.bbl").read_bytes())        # downloaded twice
    return "2026-12-27_2100/btfl_001.bbl"


def test_a_blackbox_without_gps_from_end_to_end():
    try:
        import orangebox  # noqa: F401
    except ImportError:
        print("  (orangebox not installed: skipped)")
        return
    root, was = Path(tempfile.mkdtemp()), motion.ROOT
    motion.ROOT = root
    try:
        assert motion.files() == []
        fid = fake_logs(root)
        listed = motion.files()
        assert [f["id"] for f in listed] == [fid] and listed[0]["craft"] == "testquad" and listed[0]["flights"] is None
        res = motion.read_file(fid)
        assert [f["n"] for f in res["flights"]] == [1] and [s["why"] for s in res["skipped"]] == ["too short", "no gyro in this log"]
        f = res["flights"][0]
        assert abs(f["seconds"] - 30) < 0.1 and f["fastest"] == 720 and 0.2 <= f["upside_s"] <= 0.3
        assert [(e["kind"], round(e["t"])) for e in f["events"]] == [("flip", 20), ("knock", 25)] and f["events"][0]["text"] == "roll"
        assert np.allclose(f["balance"], [45, 47, 30, 50], atol=0.5)
        d = motion.read_flight(fid, 1)
        assert d["n"] == len(d["q"]) == len(d["motors"][3]) == len(d["volts"]) and d["rate"] == 100 and d["signal"] is None
        assert motion.files()[0]["flights"] == res["flights"]
        (root / "logs" / "blackbox" / fid).touch()                      # kept: nothing is decoded again for the same file
        assert motion.read_file(fid)["flights"] == res["flights"]
        for bad in ("../secret/x.bbl", "2026-12-27_2100/../../x.bbl", "2026-12-27_2100/none.bbl", "", "a/b.txt"):
            for call in (motion.read_file, lambda i: motion.read_flight(i, 1)):
                try:
                    call(bad)
                    raise AssertionError(f"{bad!r} was accepted")
                except ValueError:
                    pass
    finally:
        motion.ROOT = was


def test_the_server_answers():
    from test_server import _server
    root, was = Path(tempfile.mkdtemp()), motion.ROOT
    motion.ROOT = root
    base = f"http://127.0.0.1:{_server()}"
    try:
        assert json.loads(urllib.request.urlopen(f"{base}/api/motion/files").read()) == []
        try:
            urllib.request.urlopen(f"{base}/api/motion/flight?id=../../x.bbl&n=1")
            raise AssertionError("an id outside the folder was accepted")
        except urllib.error.HTTPError as e:
            assert e.code == 404
        assert b"motion.js" in urllib.request.urlopen(f"{base}/viewer/motion.html").read()
    finally:
        motion.ROOT = was


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_"):
            fn()
            print("ok", name)
