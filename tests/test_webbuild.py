"""Alpline online: a place built in the browser (demo/web/online/). Node runs the builder against the fake swisstopo and
IGN services of tests/mock_stac.py (tests/test_webbuild.mjs); here the result is checked against the fake heights
themselves and against the app's own signal shadows (fpv3d/los.py) on the same heights."""
import json
import shutil
import socketserver
import subprocess
import sys
import tempfile
import threading
from pathlib import Path

import numpy as np
import functools

import pytest

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "tools"))
sys.path.insert(0, str(HERE))


def _mock():
    import mock_stac
    socketserver.ThreadingTCPServer.allow_reuse_address = True
    srv = socketserver.ThreadingTCPServer(("127.0.0.1", 0), mock_stac.H)
    srv.daemon_threads = True
    mock_stac.PORT = srv.server_address[1]                    # the catalogue's file links point back here
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv


@functools.lru_cache(maxsize=None)
def _built():
    """Build the test places once for all the tests here (None when Node is not installed). The folder is left in the
    system's temporary folder, like the other tests' scratch folders."""
    node = shutil.which("node")
    if not node:
        return None
    import build_demo
    tmp = Path(tempfile.mkdtemp(prefix="alpline_web_"))
    scene = tmp / "scenes" / "spot"
    scene.mkdir(parents=True)
    (scene / "scene.json").write_text(json.dumps({"title": "A spot"}), encoding="utf-8")
    build_demo.main(["--scenes", str(tmp / "scenes"), "--pick", "spot", "--out", str(tmp / "_site")])
    srv = _mock()
    try:
        r = subprocess.run([node, str(HERE / "test_webbuild.mjs"), str(tmp / "_site" / "demo" / "viewer"),
                            str(srv.server_address[1]), str(tmp / "out")], capture_output=True, text=True, timeout=300)
    finally:
        srv.shutdown()
    assert r.returncode == 0, r.stdout + r.stderr
    return tmp / "out"


def _out():
    d = _built()
    if d is None:
        print("(node is not installed: skipped)")
    return d


def _load(d: Path):
    meta = json.loads((d / "scene.json").read_text(encoding="utf-8"))
    g = meta["grid"]
    dem = np.fromfile(d / "terrain.f32", dtype="<f4").reshape(g["rows"], g["cols"])
    return meta, g, dem


def _centres(g):
    E = g["min_e"] + (np.arange(g["cols"]) + 0.5) * g["res"]
    N = g["max_n"] - (np.arange(g["rows"]) + 0.5) * g["res"]
    return np.meshgrid(E, N)


def test_swiss_place_has_swisstopo_heights():
    """5 m heights averaged from swisstopo's 2 m files (read by the page's own TIFF reader: tiled, LZW), within a
    metre of the fake terrain (a 5 m cell takes whole 2 m pixels: its centre is off by up to half a metre on a slope);
    the files the viewer needs are all there."""
    import mock_stac
    built = _out()
    if built is None:
        return
    meta, g, dem = _load(built / "web-swiss")
    assert g["crs"] == "EPSG:2056" and g["res"] == 5 and g["cols"] in (240, 241) and g["rows"] in (240, 241)
    assert [s["name"] for s in meta["terrain_sources"]] == ["swisstopo"]
    E, N = _centres(g)
    err = np.abs(dem - mock_stac.height(E, N))
    assert np.percentile(err, 99) < 1 and err.max() < 1.5, (np.percentile(err, 99), err.max())
    assert meta["elevation"]["max"] == pytest.approx(float(dem.max()), abs=1e-3)
    p = meta["pilot"]
    assert p["z"] == pytest.approx(p["ground"] + 1.8) and 1900 < p["ground"] < 2010       # on the fake summit
    assert meta["built_in_browser"] and meta["los_layers"] == [] and meta["ortho"] is None    # no photo in Node
    assert meta["shadow3d"]["layers"][:3] == ["los", "fresnel", "loss"] and len(meta["shadow3d"]["layers"]) == 13
    assert set(json.loads((built / "web-swiss" / "phases.json").read_text())) >= {"heights", "shadows", "done"}


def test_french_place_has_ign_heights():
    """In France, on its UTM grid, the heights come from IGN's service; past the fake border they are filled in."""
    import mock_stac
    from fpv3d.geo import unproject
    built = _out()
    if built is None:
        return
    meta, g, dem = _load(built / "web-france")
    assert g["crs"] == "EPSG:32632" and [s["name"] for s in meta["terrain_sources"]] == ["ign_alti"]
    E, N = _centres(g)
    lat, lon = (np.asarray(v).reshape(E.shape) for v in unproject(E.ravel(), N.ravel(), g["crs"]))
    west = lon < mock_stac.FRANCE_EAST_EDGE - 0.0002
    err = np.abs(dem - mock_stac.ign_height(lat, lon))[west]
    assert west.mean() > 0.5 and np.percentile(err, 99) < 0.3, np.percentile(err, 99)
    assert np.isfinite(dem).all()


def test_outside_switzerland_and_france_says_so():
    built = _out()
    if built is None:
        return
    assert "Switzerland and France" in (built / "outside.txt").read_text(encoding="utf-8")


def test_signal_shadows_match_the_app_in_switzerland():
    """The 3D blind-spot volumes computed in the browser are those of fpv3d/los.py on the same heights."""
    _same_shadows("web-swiss")


def test_signal_shadows_match_the_app_in_france():
    _same_shadows("web-france")


def _same_shadows(place):
    from fpv3d.geo import Grid
    from fpv3d.los import Terrain, los_ceilings
    from fpv3d.radio import allowed_path_loss_db
    from fpv3d.config import Link
    built = _out()
    if built is None:
        return
    meta, g, dem = _load(built / place)
    v = meta["shadow3d"]
    grid = Grid.from_dict(g)
    link = Link(**{k: meta["links"][0][k] for k in ("name", "freq_mhz", "tx_power_dbm", "tx_gain_dbi", "rx_gain_dbi",
                                                   "rx_sensitivity_dbm", "misc_losses_db", "fade_margin_db")})
    p = meta["pilot"]
    ceil, _ = los_ceilings(Terrain(dem, grid), (p["x"], p["y"], p["z"]), grid.with_resolution(v["res"]), link.freq_mhz,
                           4 / 3, 0.6, allowed_path_loss_db(link), v["loss_offsets_db"])
    web = np.fromfile(built / place / v["file"], dtype="<u2").reshape(len(v["layers"]), v["rows"], v["cols"])
    for i, name in enumerate(v["layers"]):
        ref = np.where(np.isfinite(ceil[name]), np.clip(np.round(ceil[name] * 10), 0, 65534), 65535)
        same_inf = (web[i] == 65535) == (ref == 65535)
        assert same_inf.mean() > 0.999, (name, same_inf.mean())
        both = (web[i] != 65535) & (ref != 65535)
        diff = np.abs(web[i][both].astype(float) - ref[both]) / 10
        assert np.percentile(diff, 99) < 0.5 and diff.mean() < 0.05, (name, np.percentile(diff, 99), diff.mean())
    assert (web[0] > 0).mean() > 0.05                        # the fake summit does hide part of the map
