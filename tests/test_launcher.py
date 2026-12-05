"""The launcher: what it detects on USB, and its window layout.   python -m pytest tests/test_launcher.py

The USB part needs no screen. The layout check opens the real launcher window (in a separate Python, with a
fresh data folder) and is skipped where there is no screen or no Tk (e.g. a server)."""
import json
import os
import subprocess
import sys
import tempfile
import textwrap
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
from fpv3d.devices import Watcher, classify, drone_text, is_usb  # noqa: E402

BF = dict(port="COM7", firmware="Betaflight 4.5.1", board="FLWO", flash_ready=True, flash_total=16 * 2 ** 20, flash_used=3 * 2 ** 20)


# ------------------------------------------------------------ USB devices
def test_classify():
    assert classify("COM7", "STM32 VCP", lambda d: True, lambda d: dict(BF))["kind"] == "drone"
    assert classify("COM5", "EdgeTX", lambda d: True, lambda d: None) == dict(kind="radio", port="COM5", name="EdgeTX")
    assert classify("COM6", "", lambda d: False, lambda d: dict(BF)) == dict(kind="busy", port="COM6", name="COM6")

    def boom(d):
        raise OSError("access denied")
    assert classify("COM6", "x", boom, lambda d: None)["kind"] == "busy"        # can't open = busy, not a crash
    assert classify("COM6", "x", lambda d: True, boom)["kind"] == "radio"       # probe error = not Betaflight
    assert is_usb("USB VID:PID=0483:5740 SER=1") and not is_usb("ACPI\\PNP0501") and not is_usb("")


def test_watcher_follows_plugging():
    held = {"COM5"}                                         # e.g. a live flight holds the radio
    probes = []

    def probe(dev):
        probes.append(dev)
        return dict(BF, port=dev) if dev == "COM7" else None
    w = Watcher(lambda d: d not in held, probe)
    usb = "USB VID:PID=0483:5740"
    ch, new = w.update([("COM1", "ACPI", "serial"), ("COM5", usb, "radio"), ("COM7", usb, "fc")])
    assert ch and [d["port"] for d in new] == ["COM7"] and "COM1" not in w.known
    assert w.known["COM5"]["kind"] == "busy"
    ch, new = w.update([("COM5", usb, "radio"), ("COM7", usb, "fc")])
    assert not ch and not new and probes.count("COM7") == 1              # asked once, not every few seconds
    held.clear()
    ch, _ = w.update([("COM5", usb, "radio"), ("COM7", usb, "fc")])
    assert ch and w.known["COM5"]["kind"] == "radio"                      # free again: now recognised
    ch, _ = w.update([("COM5", usb, "radio")], paused=True)               # drone unplugged during a download
    assert ch and "COM7" not in w.known
    n = len(probes)
    w.update([("COM5", usb, "radio"), ("COM9", usb, "new")], paused=True)
    assert len(probes) == n and "COM9" not in w.known                     # nothing is probed while paused


def test_watcher_sees_a_new_device_on_the_same_port():
    """On the Pi the radio was /dev/ttyACM0; replugged, the drone took that name and the list still said "radio".
    A port is asked again when the USB id behind it changes; forget() asks all again (after a blackbox job)."""
    probes = []

    def probe(dev):
        probes.append(dev)
        return dict(BF, port=dev) if drone_on == dev else None
    drone_on = None
    w = Watcher(lambda d: True, probe)
    radio, fc = "USB VID:PID=0483:5740 SER=200364500000", "USB VID:PID=0483:5740 SER=375C374D3335"
    w.update([("ttyACM0", radio, "TX15 Serial Port")])
    assert w.known["ttyACM0"]["kind"] == "radio"
    drone_on = "ttyACM0"                                    # between two looks: the drone now has that name
    ch, new = w.update([("ttyACM0", fc, "Betaflight STM32F7x2"), ("ttyACM1", radio, "TX15 Serial Port")])
    assert ch and w.known["ttyACM0"]["kind"] == "drone" and [d["port"] for d in new] == ["ttyACM0"]
    assert w.known["ttyACM1"]["kind"] == "radio"
    n = len(probes)
    w.update([("ttyACM0", fc, "Betaflight STM32F7x2"), ("ttyACM1", radio, "TX15 Serial Port")])
    assert len(probes) == n                                 # same devices: not asked again
    w.forget()
    w.update([("ttyACM0", fc, "Betaflight STM32F7x2"), ("ttyACM1", radio, "TX15 Serial Port")])
    assert len(probes) == n + 2                             # after a blackbox job: everything asked again


def test_drone_text():
    t, d = drone_text(dict(BF))
    assert "FLWO" in t and "COM7" in t and d == "blackbox: 3.0 of 16 MB used"
    assert drone_text(dict(BF, flash_used=0))[1].endswith("(empty)")
    assert drone_text(dict(port="COM7", board="X", firmware="Y"))[1] == "blackbox on an SD card"


# ------------------------------------------------------------ the window (real Tk)
LAYOUT = r"""
import json, os, runpy, sys, tkinter as tk
out = {}
try:
    g = runpy.run_path(os.path.join(sys.argv[1], "launcher.pyw"), run_name="launcher_test")
    root = tk.Tk(); g["paths"].ensure_data()
    app = g["Launcher"](root)
    app.start_device_watch = lambda: None
    opened = []
    app.open = lambda path, *a, **k: opened.append(path)     # no browser window during a test
    root.geometry("980x600+0+0"); app.show_page("home")
    def check():
        # an error in here must end the window: Tk would only print it and keep waiting (a 120 s time-out)
        try:
            root.update()
            W0, H0 = root.winfo_width(), root.winfo_height()
            # things that change must not change the window's size
            app.say("a very long message " * 20, "bad")
            app.server_pill.set("server full :8000 → lite and much more text", "#3ddc84")
            app._devices_changed({"COM7": dict(kind="drone", port="COM7", board="FLWO", firmware="Betaflight 4.5.1 " * 4,
                                               flash_total=2 ** 24, flash_used=2 ** 20)})
            for p in ("home", "drone", "phone", "disk", "settings", "checks"):
                app.show_page(p); root.update()
            out["size_kept"] = (root.winfo_width(), root.winfo_height()) == (W0, H0)
            # PLACES opens the places page and leaves the window on the page it was on
            app.show_page("map"); root.update()
            out["places_opens_the_page"] = opened == ["/viewer/map.html"] and app.cfg.get("page") == "checks"
            out["places_known"] = [l["name"] for l in app.map.locs] == ["001_loc", "002_loc", "003_loc"]
            app.select("002_loc"); root.update()
            out["chosen"] = app.map.current()["name"] == "002_loc" and app.cfg.get("selected") == "002_loc"
        except Exception as ex:
            import traceback
            out["error"] = repr(ex) + " " + traceback.format_exc()[-600:]
        finally:
            root.destroy()
    root.after(1500, check)
    root.mainloop()
except Exception as ex:
    out["error"] = repr(ex)
print("RESULT " + json.dumps(out))
from launcher.main import leave
leave()           # as the launcher does after its window closed
"""


def _can_show_windows():
    if os.environ.get("ALPLINE_NO_WINDOW_TEST"):
        return False
    if sys.platform != "win32" and not os.environ.get("DISPLAY"):
        return False
    return subprocess.call([sys.executable, "-c", "import tkinter; tkinter.Tk().destroy()"],
                           stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL) == 0


def test_fit_label_wraps_and_cuts_a_path_in_the_middle():
    """Polish list F10: a sentence runs onto its lines before it is cut; a path keeps its start and its end."""
    if not _can_show_windows():
        print("  (no screen / Tk here: skipped)")
        return
    import tkinter as tk
    from launcher.widgets import FitLabel
    root = tk.Tk()
    try:
        para = FitLabel(root, lines=3)
        f = para._font
        text = "connect the radio by USB and choose USB Serial (VCP) on it, for live flight"
        w = f.measure("connect the radio by USB")
        out = para._wrap(text, w).split("\n")
        assert len(out) == 3 and all(f.measure(x) <= w for x in out), out
        assert " ".join(out).replace("…", "").split()[:6] == text.split()[:6], "whole words, in order"
        assert "\n" not in para._wrap("short", w)
        path = FitLabel(root, middle=True)
        p = "C:\\Users\\someone\\AppData\\Local\\Alpline\\data\\places"
        cut = path._cut(p, path._font.measure(p) // 2)
        assert cut.startswith("C:\\") and cut.endswith("places") and "…" in cut, cut
    finally:
        root.destroy()


def test_window_layout_stays_put():
    _layout_check("game")


def test_window_layout_stays_put_terminal_look():
    """The same checks in the terminal look (other fonts in places, the home page as a list)."""
    _layout_check("terminal")


def _layout_check(look):
    if os.environ.get("ALPLINE_NO_WINDOW_TEST"):
        print("  (left out when run from the launcher: it opens a second launcher window. python -m pytest runs it: skipped)")
        return
    if not _can_show_windows():
        print("  (no screen / Tk here: skipped)")
        return
    data = Path(tempfile.mkdtemp(prefix="alpline_launcher_"))
    (data / "locations").mkdir()
    for i, (la, lo) in enumerate(((46.98, 8.255), (46.981, 8.256), (46.0, 7.75)), 1):
        (data / "locations" / f"00{i}_loc.yaml").write_text(
            f"name: 00{i}_loc\ntitle: \"Location {i} with a rather long name\"\ncenter: {{lat: {la}, lon: {lo}}}\n"
            "links:\n  - {name: v, freq_mhz: 5800, tx_power_dbm: 14}\n", encoding="utf-8")
    env = dict(os.environ, ALPLINE_DATA=str(data), ALPLINE_LOOK=look)
    script = data / "layout_check.py"
    script.write_text(textwrap.dedent(LAYOUT), encoding="utf-8")
    r = subprocess.run([sys.executable, str(script), str(ROOT)], env=env, capture_output=True, text=True, timeout=120)
    line = next((l for l in r.stdout.splitlines() if l.startswith("RESULT ")), None)
    assert line, f"no result:\n{r.stdout[-800:]}\n{r.stderr[-800:]}"
    res = json.loads(line[7:])
    assert "error" not in res, res
    assert res["size_kept"], "long texts or messages changed the window's size"
    assert res["places_opens_the_page"], "PLACES must open the places page and keep the window's page"
    assert res["places_known"] and res["chosen"], res


if __name__ == "__main__":
    fails = 0
    for name, fn in list(globals().items()):
        if name.startswith("test_") and callable(fn):
            try:
                fn(); print(f"  ok    {name}")
            except Exception as ex:                         # noqa: BLE001
                fails += 1; print(f"  FAIL  {name}: {ex!r}")
    sys.exit(1 if fails else 0)


# ------------------------------------------------------------ start-up screen
def test_start_screen_picks_a_place_with_a_photo():
    """The game look shows the place selected last time, else the first built one that has a photo."""
    from PIL import Image
    from fpv3d import paths
    from launcher.startup import last_place
    data = Path(tempfile.mkdtemp(prefix="alpline_start_"))
    scenes = data / "scenes"
    for name, photo in (("001_a", False), ("002_b", True), ("003_c", True)):
        (scenes / name).mkdir(parents=True)
        (scenes / name / "scene.json").write_text(json.dumps(dict(name=name, title=name.upper())), encoding="utf-8")
        if photo:
            Image.effect_noise((200, 100), 60).convert("RGB").save(scenes / name / "ortho.jpg", quality=95)
    (scenes / "index.json").write_text(json.dumps([dict(name=n, title=n) for n in ("001_a", "002_b", "003_c")]), encoding="utf-8")
    old = paths.DATA
    try:
        paths.DATA = data
        assert last_place("003_c") == ("003_C", scenes / "003_c" / "ortho.jpg")
        assert last_place("001_a")[0] == "002_B"                     # selected one has no photo: first with one
        assert last_place("gone")[0] == "002_B"
        paths.DATA = data / "nothing"
        assert last_place(None) is None
    finally:
        paths.DATA = old


START = r"""
import json, os, runpy, sys, time, tkinter as tk
out = {}
try:
    g = runpy.run_path(os.path.join(sys.argv[1], "launcher.pyw"), run_name="launcher_test")
    from launcher.startup import StartScreen, MAX_S
    root = tk.Tk(); g["paths"].ensure_data()
    app = g["Launcher"](root)
    app.start_device_watch = lambda: None
    root.geometry("980x600+0+0")
    screens = {}
    for look in ("game", "terminal"):
        app.cfg["look"] = look
        screens[look] = StartScreen(root, app.cfg).attach(app)
        screens[look].run()
    clicked = StartScreen(root, app.cfg).attach(app)
    # shown: checked at once; by the time the loop below runs they may have done their steps and gone already
    out["shown"] = all(s.frame.winfo_exists() and not s.done and s.frame.winfo_manager() == "place" for s in screens.values())
    def check():
        try:
            root.update()
            clicked.frame.event_generate("<Button-1>", x=5, y=5); root.update()
            out["click_closes"] = clicked.done and not clicked.frame.winfo_exists()
            root.after(int(MAX_S * 1000) + 600, finish)
        except Exception as ex:
            import traceback
            out["error"] = repr(ex) + " " + traceback.format_exc()[-600:]; root.destroy()
    def finish():
        out["gone_in_time"] = all(s.done for s in screens.values())
        out["steps"] = screens["terminal"].steps
        root.destroy()
    root.after(300, check)
    root.mainloop()
except Exception as ex:
    out["error"] = repr(ex)
print("RESULT " + json.dumps(out))
from launcher.main import leave
leave()
"""


def test_start_screen_shows_and_goes():
    """Both looks of the start-up screen open over the window and go by themselves within MAX_S, or at a click."""
    if os.environ.get("ALPLINE_NO_WINDOW_TEST") or not _can_show_windows():
        print("  (no screen / Tk here, or run from the launcher: skipped)")
        return
    data = Path(tempfile.mkdtemp(prefix="alpline_start_"))
    script = data / "start_check.py"
    script.write_text(textwrap.dedent(START), encoding="utf-8")
    r = subprocess.run([sys.executable, str(script), str(ROOT)], env=dict(os.environ, ALPLINE_DATA=str(data)),
                       capture_output=True, text=True, timeout=120)
    line = next((l for l in r.stdout.splitlines() if l.startswith("RESULT ")), None)
    assert line, f"no result:\n{r.stdout[-800:]}\n{r.stderr[-800:]}"
    res = json.loads(line[7:])
    assert "error" not in res, res
    assert res["shown"] and res["click_closes"] and res["gone_in_time"], res
    assert res["steps"][0].startswith("places") and res["steps"][-1] == "ready", res["steps"]


# ------------------------------------------------------------ home page (no screen needed)
def test_qr_code_matches_the_pages():
    """The phone page draws its QR code itself (launcher/qr.py, a port of viewer/vendor/qrcode.js): it must be the
    same code, module for module, as the one share.html shows, from a one-letter text to the largest version."""
    import shutil
    from launcher.qr import qr_matrix
    texts = ["https://192.168.1.24:8443/viewer/?k=482913", "a", "http://10.0.0.5:8000/viewer/", "x" * 60,
             "https://192.168.178.123:8462/viewer/share.html?k=000001&scene=007_rochers_de_naye", "y" * 150, "z" * 210]
    m = qr_matrix(texts[0])
    assert len(m) == 29 and all(len(r) == 29 for r in m)               # version 3: 29 x 29
    for r0, c0 in ((0, 0), (0, 22), (22, 0)):                            # the three finder squares
        assert all(m[r0][c0 + i] and m[r0 + 6][c0 + i] and m[r0 + i][c0] and m[r0 + i][c0 + 6] for i in range(7))
        assert m[r0 + 3][c0 + 3] and not m[r0 + 1][c0 + 1]
    if not shutil.which("node"):
        print("  (Node not here: compared with the pages' library on CI only)")
        return
    js = ("const q=require(process.argv[1]);const t=JSON.parse(process.argv[2]);console.log(JSON.stringify(t.map(s=>{"
          "const c=q(0,'M');c.addData(s);c.make();const n=c.getModuleCount();"
          "return Array.from({length:n},(_,r)=>Array.from({length:n},(_,k)=>c.isDark(r,k)?1:0).join(''))})))")
    r = subprocess.run(["node", "-e", js, str(ROOT / "viewer" / "vendor" / "qrcode.js"), json.dumps(texts)],
                       capture_output=True, text=True, timeout=60)
    assert r.returncode == 0, r.stderr
    for t, ref in zip(texts, json.loads(r.stdout)):
        assert ["".join("1" if x else "0" for x in row) for row in qr_matrix(t)] == ref, len(t)


def test_home_page_reads_a_scene():
    """The home page's numbers, the terminal look's contour lines and the last flights come from the scene's own files."""
    import numpy as np
    from fpv3d import paths
    from launcher.home import contour_relief, flight_label, place_title, recent_flights, scene_facts
    data = Path(tempfile.mkdtemp(prefix="alpline_home_"))
    sd = data / "scenes" / "001_hill"
    sd.mkdir(parents=True)
    rows, cols = 50, 100                                    # 1000 x 500 m at 10 m, a hill in the east
    yy, xx = np.mgrid[0:rows, 0:cols]
    (1000 + 300 * np.exp(-((xx - 80) ** 2 + (yy - 25) ** 2) / 200)).astype("<f4").tofile(sd / "terrain.f32")
    (sd / "scene.json").write_text(json.dumps(dict(
        grid=dict(min_e=0, min_n=0, max_e=1000, max_n=500, res=10, rows=rows, cols=cols), terrain="terrain.f32",
        pilot=dict(x=100, y=250, ground=1000.4), links=[dict(range_m=2100)], ortho="ortho.jpg",
        los_layers=[dict(agl=10, blocked=.7), dict(agl=30, blocked=.4)], buildings=dict(count=12))), encoding="utf-8")
    old = paths.DATA
    try:
        paths.DATA = data
        f = scene_facts("001_hill")
        assert (f["width_km"], f["height_km"], f["res"], f["buildings"]) == (1.0, .5, 10, 12)
        assert abs(f["seen30"] - .6) < 1e-9 and f["range_km"] == 2.1 and round(f["ground"]) == 1000
        assert f["pilot_xy"] == (100, 250) and f["size"] == (1000, 500)
        img = np.asarray(contour_relief("001_hill", 80, 40, light="#404040", dark="#000000", line="#808080", index="#ffffff"))
        assert img.shape == (40, 80, 3)
        lines = (img[..., 0] == 0x80) | (img[..., 0] == 0xff)
        assert lines[:, 55:].sum() > 20 and lines[:, :30].sum() == 0   # rings round the hill in the east, none on the flat west
        assert scene_facts("nothing") == {} and contour_relief("nothing", 8, 8, "#000000", "#000000", "#000000", "#000000") is None
        # the last flights, newest first, training flights left out, each named by its own words
        (sd / "scene.json").write_text(json.dumps(dict(json.loads((sd / "scene.json").read_text(encoding="utf-8")), tracks=[
            dict(name="001_hill_2026-11-29_vol3_live", file="t3.json", duration_s=372, max_dist_m=640),
            dict(name="001_hill_sim_2026-11-30_1200", file="s.json", duration_s=60, max_dist_m=10),
            dict(name="001_hill_2026-10-04_first", file="t1.json", duration_s=200, max_dist_m=1900)])), encoding="utf-8")
        rows = recent_flights([dict(name="001_hill", built=True)])
        assert [r["day"] for r in rows] == ["2026-11-29", "2026-10-04"] and rows[0]["far"] == 640
        assert flight_label("001_hill", rows[0]["name"]) == "vol3 live"
        assert place_title(dict(name="001_lake", title="001_LAKE")) == "LAKE" and place_title(dict(name="002_x", title="Ridge")) == "Ridge"
    finally:
        paths.DATA = old
