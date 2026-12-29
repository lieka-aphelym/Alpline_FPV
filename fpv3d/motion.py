"""How the drone moved, from a Betaflight blackbox without GPS (a tiny whoop, an indoor flight).

A log without GPS says nothing about where the drone was, but everything about how it turned: the gyro and the
accelerometer give its orientation at every moment, next to the motors, the sticks, the battery and the signal. The
motion page (viewer/motion.html) replays that in 3D.

The logs are the files every blackbox download keeps in logs/blackbox/<date>/. A file is read the first time it is
opened (about 4 s per minute of flight) and the result is kept in cache/motion/, so the next time is instant.

Orientation: the gyro is summed up from a level start and pulled slowly towards the accelerometer's "down" while the
drone is calm, as Betaflight does itself. The heading has no reference (no compass): it starts at 0 and can drift.
Axes: Betaflight's body frame is x forward, y left, z up, angles by the right-hand rule. The page draws with
x right, y up, z backward, so the quaternions are turned into that frame here.
"""
from __future__ import annotations

import hashlib
import json
import logging
import math
import re
import threading
from pathlib import Path

import numpy as np

from .locations import ROOT
from .safefile import write_atomic

VERSION = 1                       # raise it when the kept result changes: old ones are then read again
RATE, RATE_LONG, LONG_S = 100, 50, 300      # samples a second kept for the page; long flights get fewer
PULL = 0.25                       # how strongly "down" is corrected (rad/s per rad), Betaflight's own default
MIN_S = 1.0                       # shorter logs are an arm and disarm: left out
KNOCK_G = 6.0                     # an acceleration above this is counted as a knock
ID_RE = re.compile(r"^[\w.-]{1,80}/[\w. -]{1,80}$")
NEED = ["time", "gyroADC[0]", "gyroADC[1]", "gyroADC[2]"]
_LOCK = threading.Lock()          # one file is read at a time: two pages opening it wait for the same result


# ------------------------------------------------------------------------------------------------ the files
def base_dir() -> Path:
    return ROOT / "logs" / "blackbox"


def _path(fid: str) -> Path:
    """The log behind an id ("2026-11-09_2037/btfl_002.bbl"), or ValueError. Never leaves logs/blackbox/."""
    if not ID_RE.match(fid or "") or ".." in fid:
        raise ValueError("unknown log")
    f = base_dir() / fid
    if f.suffix.lower() not in (".bbl", ".bfl") or not f.is_file():
        raise ValueError("unknown log")
    return f


def _kept(f: Path) -> Path:
    st = f.stat()
    key = hashlib.sha1(f"{VERSION}|{f.parent.name}/{f.name}|{st.st_size}|{st.st_mtime_ns}".encode()).hexdigest()[:16]
    return ROOT / "cache" / "motion" / key


def files() -> list:
    """Every saved blackbox file, newest first: id, size, craft name, and its flights when it was read before.
    The same bytes downloaded twice are listed once (the drone keeps its logs until they are erased)."""
    out, seen = [], set()
    found = [f for f in base_dir().glob("*/*") if f.suffix.lower() in (".bbl", ".bfl") and f.is_file()]
    for f in sorted(found, key=lambda f: (f.parent.name, f.name)):
        size = f.stat().st_size
        with open(f, "rb") as fh:
            head = fh.read(16384)
            fh.seek(max(0, size - 65536))
            same = hashlib.sha1(head + fh.read()).hexdigest(), size
        if same in seen:
            continue
        seen.add(same)
        fid = f"{f.parent.name}/{f.name}"
        if not ID_RE.match(fid):
            continue
        craft = re.search(rb"H Craft name:([^\r\n]*)", head)
        try:
            flights = json.loads((_kept(f) / "flights.json").read_text(encoding="utf-8"))["flights"]
        except (OSError, ValueError, KeyError):
            flights = None
        out.append(dict(id=fid, day=f.parent.name, file=f.name, bytes=size, flights=flights,
                        craft=craft.group(1).decode("utf-8", "replace").strip() if craft else "",
                        gps=b"GPS_coord[0]" in head))
    return out[::-1]


def read_file(fid: str) -> dict:
    """The flights of one file: dict(id, flights=[facts of each]). Reads the log the first time."""
    f = _path(fid)
    with _LOCK:
        kept = _kept(f)
        try:
            return json.loads((kept / "flights.json").read_text(encoding="utf-8"))
        except (OSError, ValueError):
            pass
        kept.mkdir(parents=True, exist_ok=True)
        facts, skipped = [], []
        for n, data, why in _decode(f):
            if data is None:
                skipped.append(dict(n=n, why=why))
                continue
            write_atomic(kept / f"{n}.json", json.dumps(data, separators=(",", ":")))
            facts.append(data["facts"])
        res = dict(id=fid, flights=facts, skipped=skipped)
        write_atomic(kept / "flights.json", json.dumps(res))
        return res


def read_flight(fid: str, n: int) -> dict:
    """One flight's series for the page."""
    read_file(fid)
    try:
        return json.loads((_kept(_path(fid)) / f"{int(n)}.json").read_text(encoding="utf-8"))
    except OSError:
        raise ValueError("no such flight in this log") from None


# ------------------------------------------------------------------------------------------------ reading a log
def _decode(path: Path):
    """Each log inside the file: (number, data or None, why it was left out)."""
    from orangebox import Parser
    logging.getLogger("orangebox").setLevel(logging.ERROR)      # it warns about headers we don't need
    count = Parser.load(str(path)).reader.log_count
    for n in range(1, count + 1):
        try:
            p = Parser.load(str(path), n)
            names = list(p.field_names)
            if any(k not in names for k in NEED):
                yield n, None, "no gyro in this log"
                continue
            rows, frames = [], p.frames()
            while True:
                try:
                    rows.append(next(frames).data)
                except StopIteration:
                    break
                except Exception:                # noqa: BLE001 - the memory was full or the power went: keep what is before
                    break
            data = flight(names, rows, p.headers, n)
        except Exception as ex:                  # noqa: BLE001 - one damaged log does not hide the others
            yield n, None, f"could not be read ({ex.__class__.__name__})"
            continue
        yield n, data, "" if data else "too short"


def _pair(headers, key, default):
    v = headers.get(key)
    return [float(x) for x in v[:2]] if isinstance(v, (list, tuple)) and len(v) >= 2 else default


def flight(names, rows, headers, n=1):
    """The page's data for one log, from its decoded rows; None when it is too short."""
    ix = {k: i for i, k in enumerate(names)}
    width = len(names)
    rows = [r for r in rows if len(r) >= width]

    def col(name):
        if name not in ix:
            return None
        i = ix[name]
        return np.array([r[i] if isinstance(r[i], (int, float)) else np.nan for r in rows], float)

    if len(rows) < 20:
        return None
    t = col("time") / 1e6
    good = np.isfinite(t) & np.concatenate([[True], np.diff(t) > 0])       # a repeated or backward time is a bad frame
    t = t[good]
    if len(t) < 20 or t[-1] - t[0] < MIN_S:
        return None
    t = t - t[0]

    def ser(name, scale=1.0, off=0.0):
        c = col(name)
        return None if c is None else np.nan_to_num(c[good]) * scale + off

    gyro = np.stack([ser(f"gyroADC[{a}]") for a in range(3)], 1)                        # degrees a second
    one_g = float(headers.get("acc_1G") or 2048)
    acc = [ser(f"accSmooth[{a}]", 1 / one_g) for a in range(3)]
    acc = None if any(a is None for a in acc) else np.stack(acc, 1)
    q = orientation(t, gyro, acc)

    lo, hi = _pair(headers, "motorOutput", [48.0, 2047.0])
    motors = [ser(f"motor[{m}]", 100 / max(1.0, hi - lo), -100 * lo / max(1.0, hi - lo)) for m in range(4)]
    motors = None if any(m is None for m in motors) else np.clip(np.stack(motors, 1), 0, 100)
    poles = float(headers.get("motor_poles") or 14)
    rpm = [ser(f"eRPM[{m}]", 200 / poles) for m in range(4)]                            # logged in hundreds, electrical
    rpm = None if any(r is None for r in rpm) else np.stack(rpm, 1)
    sticks = [ser("rcCommand[0]", 1 / 500), ser("rcCommand[1]", 1 / 500), ser("rcCommand[2]", -1 / 500),
              ser("rcCommand[3]", 1 / 1000, -1.0)]                    # roll right +, pitch forward +, yaw right +, throttle 0..1
    volts, amps, rssi = ser("vbatLatest", 0.01), ser("amperageLatest", 0.01), ser("rssi", 100 / 1023)

    seconds = float(t[-1])
    rate = RATE if seconds <= LONG_S else RATE_LONG
    T = np.arange(0, seconds, 1 / rate)
    near = np.clip(np.searchsorted(t, T), 0, len(t) - 1)

    def out(a, digits):
        return None if a is None else np.round(np.interp(T, t, a), digits).tolist()

    data = dict(
        rate=rate, n=len(T), q=np.round(q[near], 4).tolist(),
        gyro=[out(gyro[:, a], 0) for a in range(3)],
        g=out(np.linalg.norm(acc, axis=1), 2) if acc is not None else None,
        motors=[out(motors[:, m], 1) for m in range(4)] if motors is not None else None,
        rpm=[out(rpm[:, m], 0) for m in range(4)] if rpm is not None and rpm.max() > 0 else None,
        sticks=[out(s, 3) for s in sticks] if all(s is not None for s in sticks) else None,
        volts=out(smooth(t, volts), 2) if volts is not None and volts.max() > 1 else None,
        amps=out(smooth(t, amps), 1) if amps is not None and amps.max() > 0.5 else None,
        signal=out(rssi, 0) if rssi is not None and rssi.max() > 0 else None,
    )
    data["facts"] = facts(n, t, gyro, acc, motors, data, q)
    return data


def smooth(t, v, seconds=0.2):
    """The average over 0.2 s: a single wrong reading does not become "the lowest voltage"."""
    k = max(1, int(round(seconds * (len(t) - 1) / max(t[-1], 1e-6))))
    if k < 2:
        return v
    pad = np.concatenate([np.full(k // 2, v[0]), v, np.full(k - 1 - k // 2, v[-1])])
    return np.convolve(pad, np.ones(k) / k, "valid")


# ------------------------------------------------------------------------------------------------ the orientation
def orientation(t, gyro, acc):
    """Quaternions (x, y, z, w) in the page's axes, one per sample. gyro in degrees a second, acc in g (or None)."""
    r = np.radians(gyro)
    w, x, y, z = _level_start(t, gyro, acc)
    out = np.empty((len(t), 4))
    calm = None
    if acc is not None:
        size = np.linalg.norm(acc, axis=1)
        calm = (np.abs(size - 1) < 0.2) & (np.abs(gyro).max(1) < 200)
        unit = (acc / np.maximum(size, 1e-6)[:, None]).tolist()
        calm = calm.tolist()
    rl, tl = r.tolist(), t.tolist()
    for i in range(len(tl)):
        if i:
            dt = tl[i] - tl[i - 1]
            if dt < 0.25:                                # a hole in the log: nothing is known about the turn in it
                gx, gy, gz = rl[i]
                if calm is not None and calm[i]:
                    ax, ay, az = unit[i]                 # "up" as felt, against "up" as computed: turn towards it
                    ux, uy, uz = 2 * (x * z - w * y), 2 * (w * x + y * z), w * w - x * x - y * y + z * z
                    gx += PULL * (ay * uz - az * uy)
                    gy += PULL * (az * ux - ax * uz)
                    gz += PULL * (ax * uy - ay * ux)
                a = math.sqrt(gx * gx + gy * gy + gz * gz) * dt / 2
                s = (math.sin(a) / a if a > 1e-9 else 1.0) * dt / 2
                c, bx, by, bz = math.cos(a), gx * s, gy * s, gz * s
                w, x, y, z = (w * c - x * bx - y * by - z * bz, w * bx + x * c + y * bz - z * by,
                              w * by - x * bz + y * c + z * bx, w * bz + x * by - y * bx + z * c)
                k = 1 / math.sqrt(w * w + x * x + y * y + z * z)
                w, x, y, z = w * k, x * k, y * k, z * k
        out[i] = (-y, z, -x, w)                          # forward-left-up -> right-up-backward
    return out


def _level_start(t, gyro, acc):
    """How the drone lay when the log starts (it may stand on a slope), from the accelerometer; level if it moved."""
    if acc is None:
        return 1.0, 0.0, 0.0, 0.0
    first = t < 0.15
    a = acc[first].mean(0)
    size = float(np.linalg.norm(a))
    if abs(size - 1) > 0.25 or np.abs(gyro[first]).max() > 60:
        return 1.0, 0.0, 0.0, 0.0
    ax, ay, az = a / size
    if az < -0.99:
        return 0.0, 1.0, 0.0, 0.0                        # lying on its back
    k = 1 / math.sqrt(2 * (1 + az))                      # the shortest turn that brings the felt "up" to the real one
    return (1 + az) * k, ay * k, -ax * k, 0.0


# ------------------------------------------------------------------------------------------------ what happened
def _turns(t, rate):
    """Full flips on one axis: [(second, turns)] where the drone kept turning the same way for most of a circle."""
    out, i = [], 0
    dt = np.diff(t, prepend=t[0])
    fast = np.abs(rate) > 150
    while i < len(t):
        if not fast[i]:
            i += 1
            continue
        j, sign = i, np.sign(rate[i])
        while j < len(t) and fast[j] and np.sign(rate[j]) == sign:
            j += 1
        angle = abs(float((rate[i:j] * dt[i:j]).sum()))
        if angle > 280:
            out.append((round(float(t[i]), 2), max(1, round(angle / 360))))
        i = j
    return out


def _knocks(t, size):
    """[(second, g)]: the peaks above KNOCK_G, at most one a second."""
    out = []
    for i in np.flatnonzero(size > KNOCK_G):
        s, g = float(t[i]), round(float(size[i]), 1)
        if out and s - out[-1][0] < 1.0:
            if g > out[-1][1]:
                out[-1] = (out[-1][0], g)
        else:
            out.append((round(s, 2), g))
    return out


def facts(n, t, gyro, acc, motors, data, q):
    """The numbers of the flight list, and the moments marked on the timeline."""
    events = [dict(t=s, kind="flip", text=("roll" if a == 0 else "flip") + (f" x{k}" if k > 1 else ""))
              for a in (0, 1) for s, k in _turns(t, gyro[:, a])]
    if acc is not None:
        events += [dict(t=s, kind="knock", text=f"knock {g:.0f} g") for s, g in _knocks(t, np.linalg.norm(acc, axis=1))]
    volts, amps, signal = data["volts"], data["amps"], data["signal"]
    up = 1 - 2 * (q[:, 0] ** 2 + q[:, 2] ** 2)           # the drone's own "up" against the real one: < 0 = upside down
    dt = np.diff(t, prepend=t[0])
    f = dict(n=n, seconds=round(float(t[-1]), 1), fastest=int(np.abs(gyro).max()),
             upside_s=round(float(dt[up < 0].sum()), 1),
             volts_min=min(volts) if volts else None, amps_max=max(amps) if amps else None,
             signal_min=min(signal) if signal else None, events=sorted(events, key=lambda e: e["t"]), balance=None)
    if motors is not None:
        steady = (np.abs(gyro).max(1) < 100) & (motors.mean(1) > 10)
        if dt[steady].sum() >= 3:                        # enough calm flying for the averages to mean something
            f["balance"] = [round(float(m), 1) for m in motors[steady].mean(0)]
    return f
