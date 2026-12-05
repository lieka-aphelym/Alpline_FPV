"""Server and safety checks (no internet, no browser):  python tests/test_server.py   (or python -m pytest tests)
Starts the real request handler on a free local port with an empty scenes folder."""
import http.client
import json
import os
import socketserver
import sys
import tempfile
import threading
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
from fpv3d import buildlock, server  # noqa: E402
from fpv3d.locations import set_pilot  # noqa: E402

_TMP = Path(tempfile.mkdtemp(prefix="alpline_test_"))
_SRV = None


def _handler():
    h = server.make_handler(_TMP / "scenes", _TMP / "cache")
    h.log_message = lambda *a: None                                         # refused requests are expected here
    return h


def _server():
    global _SRV
    if _SRV is None:
        socketserver.ThreadingTCPServer.allow_reuse_address = True
        _SRV = socketserver.ThreadingTCPServer(("127.0.0.1", 0), _handler())
        _SRV.daemon_threads = True
        threading.Thread(target=_SRV.serve_forever, daemon=True).start()
    return _SRV.server_address[1]


def req(method, path, body=None, headers=None, host="127.0.0.1"):
    c = http.client.HTTPConnection(host, _server(), timeout=10)
    data = json.dumps(body).encode() if isinstance(body, dict) else body
    c.request(method, path, body=data, headers={"Content-Type": "application/json", **(headers or {})})
    r = c.getresponse()
    out = r.status, r.read(), {k.lower(): v for k, v in r.getheaders()}
    c.close()
    return out


def jreq(method, path, body=None):
    st, raw, _ = req(method, path, body)
    return st, json.loads(raw or b"{}")


# ------------------------------------------------------------ pages and API
def test_pages_load():
    for p in ("/viewer/", "/viewer/map.html", "/viewer/share.html", "/viewer/test/index.html",
              "/viewer/js/core/env.js", "/viewer/js/view/app.js", "/viewer/css/theme.css",
              "/viewer/sw.js", "/viewer/offline.html", "/viewer/manifest.webmanifest"):
        st, body, h = req("GET", p)
        assert st == 200, (p, st)
        if p.endswith(".js"):
            assert h["content-type"].startswith("text/javascript"), (p, h["content-type"])


def test_photo_preview_for_the_loading_screen():
    """The loading screen gets a small copy of a big photo at once, not the whole file."""
    import io
    from PIL import Image
    sd = _TMP / "scenes" / "prev_scene"
    sd.mkdir(parents=True, exist_ok=True)
    (sd / "scene.json").write_text(json.dumps(dict(name="prev_scene", ortho="ortho.jpg")))
    big = Image.new("RGB", (4000, 2000), (200, 40, 40))
    big.paste((40, 40, 200), (2000, 0, 4000, 2000))                     # east half blue: the copy keeps its sides
    big.save(sd / "ortho.jpg", quality=90)
    st, body, h = req("GET", "/api/preview?scene=prev_scene&px=480")
    assert st == 200 and h["content-type"] == "image/jpeg", st
    im = Image.open(io.BytesIO(body))
    assert im.size == (480, 240) and len(body) < 60_000, (im.size, len(body))
    assert im.getpixel((20, 120))[0] > 150 and im.getpixel((460, 120))[2] > 150
    (sd / "scene.json").write_text(json.dumps(dict(name="prev_scene", ortho=None)))
    assert req("GET", "/api/preview?scene=prev_scene")[0] == 404                  # no photo: the drawn Alps
    assert req("GET", "/api/preview?scene=../prev_scene")[0] == 404


def test_mode_js():
    st, body, _ = req("GET", "/api/mode.js")
    assert st == 200 and b"FPV3D_MODE" in body


def test_bad_requests_are_refused():
    assert jreq("POST", "/api/build", {"name": "../evil"})[0] == 400
    assert jreq("POST", "/api/build", {"name": "does_not_exist"})[0] == 400
    assert jreq("POST", "/api/build", {})[0] == 400                          # missing name
    assert jreq("POST", "/api/pilot", {"scene": "nope", "lat": 46.5, "lon": 7.5})[0] == 400
    assert jreq("POST", "/api/zones", {"scene": "../x"})[0] == 400
    assert jreq("POST", "/api/jobs/unknown/cancel")[0] == 404
    assert jreq("POST", "/api/no_such_thing")[0] == 404
    assert jreq("GET", "/api/jobs/unknown")[0] in (404, 400)


def test_request_size_limit():
    st, _, _ = req("POST", "/api/simtrack", b"{}", headers={"Content-Length": str(30_000_000)})
    assert st == 413


def test_pin_for_other_devices():
    """A device that is not this computer needs the PIN; this computer never does."""
    ips = server.lan_addresses()
    ip = ips[0] if ips else None
    old = dict(server.SHARE)
    srv = None
    try:
        server.SHARE.update(on=True, pin="123456")
        assert req("GET", "/viewer/")[0] == 200                              # local: no PIN
        if not ip:
            return
        srv = socketserver.ThreadingTCPServer((ip, 0), _handler())
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        port = srv.server_address[1]

        def get(path, headers=None):
            c = http.client.HTTPConnection(ip, port, timeout=5)
            c.request("GET", path, headers=headers or {})
            r = c.getresponse(); r.read(); c.close()
            return r.status, {k.lower(): v for k, v in r.getheaders()}
        assert get("/viewer/?scene=x")[0] == 401                             # no PIN: the PIN form
        assert get("/viewer/?k=000000")[0] == 401                            # wrong PIN
        st, h = get("/viewer/?scene=x&k=123456")                             # right PIN: cookie + clean address
        assert st == 302 and f"alp_pin={server.pin_cookie('123456')}" in h.get("set-cookie", "") and "HttpOnly" in h["set-cookie"] \
            and "123456" not in h["set-cookie"] and h["location"] == "/viewer/?scene=x"
        assert get("/viewer/", {"Cookie": f"alp_pin={server.pin_cookie('123456')}"})[0] == 200
        assert get("/api/ca.crt")[0] in (200, 404)                           # the CA is public (404 = no https set up)
        assert get("/viewer/manifest.webmanifest")[0] == 200                # the app manifest too (Chrome fetches it without cookies)
        c = http.client.HTTPConnection(ip, port, timeout=5)                  # deleting / renaming: only on the computer
        c.request("POST", "/api/delete", body=b'{"name":"x"}',
                  headers={"Cookie": f"alp_pin={server.pin_cookie('123456')}", "Content-Type": "application/json"})
        assert c.getresponse().status == 403
        c.close()
    except OSError:
        pass                                                                 # no usable network address on this PC
    finally:
        server.SHARE.clear(); server.SHARE.update(old)
        if srv:
            srv.shutdown(); srv.server_close()


# ------------------------------------------------------------ safety helpers
def test_one_build_per_location():
    scenes = _TMP / "lock"
    with buildlock.scene_lock(scenes, "001_test"):
        try:
            with buildlock.scene_lock(scenes, "001_test"):
                raise AssertionError("second build of the same location was allowed")
        except buildlock.Busy:
            pass
        with buildlock.scene_lock(scenes, "002_other"):                    # another location: fine
            pass
    with buildlock.scene_lock(scenes, "001_test"):                         # released after the build
        pass


def test_phone_log_keeps_the_last_lines():
    """What other devices did (a PIN typed, a page opened) is kept for the launcher's phone page: the last 40 only."""
    old = list(server.PHONE_LOG)
    try:
        server.PHONE_LOG.clear()
        for i in range(45):
            server.phone_event("192.168.1.31", f"opened /viewer/{i}")
        assert len(server.PHONE_LOG) == 40
        assert server.PHONE_LOG[0]["what"] == "opened /viewer/5" and server.PHONE_LOG[-1]["what"] == "opened /viewer/44"
        assert set(server.PHONE_LOG[-1]) == {"t", "ip", "what"}
    finally:
        server.PHONE_LOG[:] = old


def test_pilot_point_anywhere_inside_its_area():
    """Moving the pilot point works anywhere in the world (it was a box around Switzerland), inside the area only."""
    la = _TMP / "pilot_la.yaml"
    la.write_text("name: pilot_la\ncenter: {lat: 34.0522, lon: -118.2437}\nhalf_size_m: 2000\n"
                  "links:\n  - {name: v, freq_mhz: 5800, tx_power_dbm: 14}\n", encoding="utf-8")
    assert server.pilot_outside_area(la, 34.0600, -118.2500) == ""           # Los Angeles, inside its 4 km square
    far = server.pilot_outside_area(la, 34.2, -118.2437)                    # about 16 km north
    assert "km outside the location's area" in far and far.startswith("this point is 1")
    ch = _TMP / "pilot_ch.yaml"
    ch.write_text("name: pilot_ch\ncenter: {lat: 46.5, lon: 7.5}\nlinks:\n  - {name: v, freq_mhz: 5800, tx_power_dbm: 14}\n",
                  encoding="utf-8")
    assert server.pilot_outside_area(ch, 46.501, 7.501) == ""               # Switzerland still works
    assert server.pilot_outside_area(ch, 34.05, -118.24) != ""              # but not on the other side of the world
    assert server.pilot_outside_area(ch, 95, 7.5) == "not a position on Earth"


def test_set_pilot_keeps_comments():
    p = _TMP / "loc.yaml"
    p.write_text("name: t   # my field\ncenter: {lat: 46.5, lon: 7.5}\npilot:\n  lat: 46.0   # old\n  lon: 7.0\n"
                 "  antenna_height_m: 2.5   # tripod\nlinks: []\n", encoding="utf-8")
    set_pilot(p, 46.512345, 7.498765)
    t = p.read_text(encoding="utf-8")
    assert "lat: 46.512345" in t and "lon: 7.498765" in t and "46.0" not in t
    assert "# my field" in t and "antenna_height_m: 2.5   # tripod" in t and "links: []" in t
    p.write_text("name: t\ncenter: {lat: 46.5, lon: 7.5}\npilot: {lat: 46.0, lon: 7.0}\n", encoding="utf-8")
    set_pilot(p, 46.6, 7.6)
    import yaml
    d = yaml.safe_load(p.read_text(encoding="utf-8"))
    assert abs(d["pilot"]["lat"] - 46.6) < 1e-9 and abs(d["pilot"]["lon"] - 7.6) < 1e-9


def test_size_estimate():
    class G: rows, cols = 2000, 3000
    class T: resolution_m, surface = 1.0, "dsm"
    class Cfg:
        terrain = T
        def grid(self, res): return G
    e = buildlock.estimate(Cfg())
    assert e["cells"] == 6_000_000 and e["scene_mb"] == round(6e6 * 4 / 1e6 * 2 + 5, 1)
    assert abs(e["ram_gb"] - 6e6 * 4 / 1e6 * buildlock.RAM_FACTOR / 1000) < 0.01


def test_cache_prune_keeps_used_tiles():
    from fpv3d.tilecache import TileCache
    root = _TMP / "cache_p"
    c = TileCache(root)
    d = root / "ch.swisstopo.swissalti3d"; d.mkdir(parents=True)
    keep = d / "swissalti3d_2021_2600-1200_2_2056_5728.tif"; drop = d / "swissalti3d_2021_2700-1100_2_2056_5728.tif"
    for f in (keep, drop):
        f.write_bytes(b"x" * 100)
    assert c.prune({"2600-1200"}, dry_run=True) == (1, 100) and drop.exists()   # dry run deletes nothing
    assert c.prune({"2600-1200"}, dry_run=False) == (1, 100)
    assert keep.exists() and not drop.exists()


def test_https_certificate():
    from fpv3d import tlscert
    if not tlscert.available():
        print("        (skipped: the cryptography package is not installed; phones use http)")
        return
    d = _TMP / "tls"
    tlscert.DIR = d
    tlscert.CA_CRT, tlscert.CA_KEY = d / "alpline-ca.crt", d / "ca.key"
    tlscert.SRV_CRT, tlscert.SRV_KEY, tlscert.SRV_META = d / "server.crt", d / "server.key", d / "server.json"
    crt, key = tlscert.ensure(["192.168.1.20"])
    from cryptography import x509
    cert = x509.load_pem_x509_certificate(Path(crt).read_bytes())
    ips = [str(i) for i in cert.extensions.get_extension_for_class(x509.SubjectAlternativeName).value.get_values_for_type(x509.IPAddress)]
    assert "192.168.1.20" in ips and "127.0.0.1" in ips
    ca1 = tlscert.CA_CRT.read_bytes()
    tlscert.ensure(["192.168.1.21"])                                         # new address: new server cert, same CA
    assert tlscert.CA_CRT.read_bytes() == ca1


def test_phone_certificate_only_vouches_for_this_network():
    """The CA a phone installs must not be able to pass for any other site, even if its key were stolen: the phone
    accepts our server certificate, and refuses one for a public name or a public address signed by the same key."""
    from fpv3d import tlscert
    if not tlscert.available():
        print("        (skipped: the cryptography package is not installed)")
        return
    import datetime as dt
    import ipaddress
    from cryptography import x509
    from cryptography.hazmat.primitives import hashes
    from cryptography.x509 import verification as xv
    d = _TMP / "tls_limited"
    tlscert.DIR = d
    tlscert.CA_CRT, tlscert.CA_KEY = d / "alpline-ca.crt", d / "ca.key"
    tlscert.SRV_CRT, tlscert.SRV_KEY, tlscert.SRV_META = d / "server.crt", d / "server.key", d / "server.json"
    crt, _ = tlscert.ensure(["192.168.1.20", "100.101.102.103"])          # the second: a VPN address, not local
    assert tlscert.limited()
    ca = x509.load_pem_x509_certificate(tlscert.CA_CRT.read_bytes())
    leaf = x509.load_pem_x509_certificate(Path(crt).read_bytes())
    san = leaf.extensions.get_extension_for_class(x509.SubjectAlternativeName).value
    assert "100.101.102.103" not in [str(i) for i in san.get_values_for_type(x509.IPAddress)]
    store = xv.Store([ca])
    now = dt.datetime.now(dt.timezone.utc)

    def check(name):
        return xv.PolicyBuilder().store(store).time(now).build_server_verifier(name).verify(leaf_of(name), [])

    ca_key = tlscert._load_key(tlscert.CA_KEY)

    def leaf_of(name):
        if name == ours:
            return leaf
        alt = (x509.IPAddress(ipaddress.ip_address(name.value)) if isinstance(name, xv.IPAddress)
               else x509.DNSName(name.value))
        k = tlscert._key()
        return (x509.CertificateBuilder().subject_name(x509.Name([])).issuer_name(ca.subject).public_key(k.public_key())
                .serial_number(x509.random_serial_number()).not_valid_before(now - dt.timedelta(days=1))
                .not_valid_after(now + dt.timedelta(days=30))
                .add_extension(x509.SubjectAlternativeName([alt]), critical=True)
                .add_extension(x509.BasicConstraints(ca=False, path_length=None), critical=True)
                .add_extension(x509.ExtendedKeyUsage([x509.oid.ExtendedKeyUsageOID.SERVER_AUTH]), critical=False)
                .add_extension(x509.AuthorityKeyIdentifier.from_issuer_public_key(ca_key.public_key()), critical=False)
                .sign(ca_key, hashes.SHA256()))

    ours = xv.IPAddress(ipaddress.ip_address("192.168.1.20"))
    check(ours)                                                              # our own page: trusted
    for bad in (xv.DNSName("bank.example.com"), xv.IPAddress(ipaddress.ip_address("8.8.8.8"))):
        try:
            check(bad)
        except xv.VerificationError:
            continue
        raise AssertionError(f"the phone certificate vouched for {bad.value}")
    if os.name != "nt":
        assert (tlscert.CA_KEY.stat().st_mode & 0o777) == 0o600
    old = tlscert.CA_CRT.read_bytes()
    tlscert.renew(["192.168.1.20"])
    assert tlscert.CA_CRT.read_bytes() != old and tlscert.limited()


def test_phone_certificate_carries_the_device_name():
    """With Alpline on a PC and on a Raspberry Pi, the phone listed the same "Alpline local CA (this PC only)" twice.
    A new CA is named after its computer; one with the old generic name is reported, so the phone page offers a new one."""
    from fpv3d import tlscert
    if not tlscert.available():
        print("        (skipped: the cryptography package is not installed)")
        return
    import datetime as dt
    from cryptography import x509
    from cryptography.hazmat.primitives import hashes
    from cryptography.x509.oid import NameOID
    d = _TMP / "tls_named"
    tlscert.DIR = d
    tlscert.CA_CRT, tlscert.CA_KEY = d / "alpline-ca.crt", d / "ca.key"
    tlscert.SRV_CRT, tlscert.SRV_KEY, tlscert.SRV_META = d / "server.crt", d / "server.key", d / "server.json"
    assert not tlscert.named() and tlscert.ca_name() == ""                   # no CA yet
    real = tlscert.socket.gethostname
    try:
        tlscert.socket.gethostname = lambda: "field-box.lan"
        assert tlscert.device_name() == "field-box"
        tlscert.ensure(["192.168.1.20"])
        assert tlscert.ca_name() == "Alpline CA, field-box" and tlscert.named()
        tlscert.socket.gethostname = lambda: "<b>"                           # nothing usable: a plain fallback
        assert tlscert.device_name() == "b"
        tlscert.socket.gethostname = lambda: "%%%"
        assert tlscert.device_name() == "this computer"
    finally:
        tlscert.socket.gethostname = real
    key = tlscert._key()                                                     # a CA as Alpline made them before
    name = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, tlscert.OLD_CA_NAME)])
    now = dt.datetime.now(dt.timezone.utc)
    old = (x509.CertificateBuilder().subject_name(name).issuer_name(name).public_key(key.public_key())
           .serial_number(1).not_valid_before(now).not_valid_after(now + dt.timedelta(days=30)).sign(key, hashes.SHA256()))
    assert not tlscert.named(old)


def test_certificate_follows_a_new_address_while_running():
    """A server started before the Wi-Fi had an address (a Raspberry Pi at boot) kept a certificate for 127.0.0.1
    only, and the phone said "not secure" until a restart. The running server now remakes it and loads it."""
    from fpv3d import server, tlscert
    if not tlscert.available():
        print("        (skipped: the cryptography package is not installed)")
        return
    from cryptography import x509
    d = _TMP / "tls_refresh"
    tlscert.DIR = d
    tlscert.CA_CRT, tlscert.CA_KEY = d / "alpline-ca.crt", d / "ca.key"
    tlscert.SRV_CRT, tlscert.SRV_KEY, tlscert.SRV_META = d / "server.crt", d / "server.key", d / "server.json"

    class Ctx:
        loaded = []

        def load_cert_chain(self, cert, key):
            self.loaded.append(cert)

    real = server.lan_addresses
    try:
        server.lan_addresses = lambda: []                                    # at boot: no network yet
        tlscert.ensure([])
        ctx = Ctx()
        assert not server.refresh_certificate(ctx) and not ctx.loaded        # nothing changed: nothing reloaded
        server.lan_addresses = lambda: ["192.168.1.20"]                      # the Wi-Fi came up
        assert server.refresh_certificate(ctx) and len(ctx.loaded) == 1
        cert = x509.load_pem_x509_certificate(tlscert.SRV_CRT.read_bytes())
        san = cert.extensions.get_extension_for_class(x509.SubjectAlternativeName).value
        assert "192.168.1.20" in [str(i) for i in san.get_values_for_type(x509.IPAddress)]
        assert not server.refresh_certificate(ctx) and len(ctx.loaded) == 1
    finally:
        server.lan_addresses = real


def test_place_search_worldwide():
    """The map page's search: a typed position is used as it is; Swiss places come from swisstopo; a foreign name
    (swisstopo answers those with far-fetched Swiss ones) comes from the worldwide search, which is only asked when
    the user switched it on."""
    from fpv3d import server
    asked = []
    swiss = {"moleson": [dict(attrs=dict(label="<b>Moléson</b> (FR)", lat=46.55, lon=7.02))],
             "innsbruck": [dict(attrs=dict(label="Ort Einisberg (BE)", lat=47.0, lon=7.6))],
             "chamonix": [dict(attrs=dict(label=f"Avenue de Chamonix {i} 1207 Genève", y=2501000.0, x=1117000.0)) for i in range(9)]}
    world = {"innsbruck": [dict(properties=dict(name="Innsbruck", state="Tyrol", country="Austria", countrycode="AT"),
                                geometry=dict(coordinates=[11.39, 47.27]))],
             "chamonix": [dict(properties=dict(name="Chamonix-Mont-Blanc", country="France", countrycode="FR"),
                               geometry=dict(coordinates=[6.87, 45.92])),
                          dict(properties=dict(name="Chamonix", country="Schweiz", countrycode="CH"), geometry=dict(coordinates=[6.1, 46.2]))]}

    def fake(url, timeout=10):
        asked.append(url)
        q = url.rsplit("=", 1)[-1].lower()
        return dict(features=world.get(q, [])) if "photon" in url else dict(results=swiss.get(q, []))
    old = server._fetch_json
    server._fetch_json = fake
    try:
        assert server.place_search(" 47.26, 11.39 ") == [dict(label="47.26000, 11.39000 (position)", lat=47.26, lon=11.39)]
        assert server.place_search("-33.96 18.41")[0]["lat"] == -33.96 and not asked           # nothing was sent anywhere
        assert [r["label"] for r in server.place_search("moleson")] == ["Moléson (FR)"]         # accents don't matter
        assert [x["label"] for x in server.place_search("Innsbruck")] == ["Ort Einisberg (BE)"]  # as before: swisstopo only
        assert len(server.place_search("Chamonix")) == 9
        assert asked and not any("photon" in u for u in asked)             # not switched on: Photon is never asked
        r = server.place_search("Innsbruck", world=True)
        assert [x["label"] for x in r] == ["Innsbruck (Tyrol, Austria)"] and r[0]["lon"] == 11.39   # not the Swiss hamlet
        r = server.place_search("Chamonix", world=True)
        assert len(r) == 6 and r[0]["label"].startswith("Avenue de Chamonix") and r[-1]["label"] == "Chamonix-Mont-Blanc (France)"
        assert abs(r[0]["lat"] - 46.2) < 0.05                                                    # LV95 answer converted
        assert server.place_search("zzz") == [] and server.place_search("zzz", world=True) == []
        server._fetch_json = lambda url, timeout=10: (_ for _ in ()).throw(OSError("offline"))
        for w in (False, True):
            try:
                server.place_search("anything", world=w); raise AssertionError("offline search must fail, not return nothing")
            except OSError:
                pass
    finally:
        server._fetch_json = old


def test_place_height_abroad():
    """Ground height for the map page outside Switzerland: read from the worldwide model's file when it is there,
    and from the cache once the place is built; unknown rather than wrong when neither is."""
    import tempfile
    import numpy as np
    import rasterio
    from rasterio.transform import from_origin
    from fpv3d import server, sources, terrain
    from fpv3d.copernicus import square_name
    from fpv3d.tilecache import TileCache
    root = Path(tempfile.mkdtemp())
    raw = sources.worldwide("EPSG:32632").raw_dir(root, "dtm")
    raw.mkdir(parents=True)
    n = 360
    lat = 48 - (np.arange(n) + 0.5) / n
    h = np.repeat((1000 + 1000 * (lat - 47))[:, None], n, 1).astype(np.float32)        # 1000 m at 47 N, 2000 m at 48 N
    with rasterio.open(raw / f"{square_name(47, 11)}.tif", "w", driver="GTiff", width=n, height=n, count=1, dtype="float32",
                       crs="EPSG:4326", transform=from_origin(11, 48, 1 / n, 1 / n)) as d:
        d.write(h, 1)
    r = server.place_height(TileCache(root), 47.5, 11.5)
    assert r["crs"] == "EPSG:32632" and abs(r["height"] - 1500) < 5 and "worldwide" in r["source"], r
    assert 600000 < r["e"] < 700000 and 5200000 < r["n"] < 5300000                     # UTM 32N, not LV95
    assert terrain.world_height(root, 30.0, -40.0, "EPSG:32624", online=False) is None  # no file, not asked online
    dem = terrain.elevation(terrain.Grid(687000, 5263000, 689000, 5265000, 10, "EPSG:32632"), "dtm", root)
    assert dem.shape == (200, 200)
    r2 = server.place_height(TileCache(root), 47.5, 11.5)
    assert "cache" in r2["source"] and abs(r2["height"] - r["height"]) < 10, r2          # now from the built tiles
    inv = terrain.world_inventory(root)
    assert [(w["source"], w["crs"]) for w in inv] == [("copernicus", "EPSG:32632")] and len(inv[0]["lod"]["dtm"]["10"]) == 4


def test_live_flight_can_be_followed_from_another_screen():
    """A flight is live (the radio on the computer): a phone follows it without cutting it. Starting a second link is
    refused while the first runs, and the screens that ask for the state are counted."""
    import time
    from fpv3d.live import LINK
    sd = _TMP / "scenes" / "097_live"
    sd.mkdir(parents=True, exist_ok=True)
    (sd / "scene.json").write_text(json.dumps({"name": "097_live", "tracks": []}), encoding="utf-8")
    done = threading.Event()
    old = LINK.thread, dict(LINK.state), dict(LINK.screens)
    try:
        LINK.thread = threading.Thread(target=done.wait, daemon=True)        # a link that runs until the test ends
        LINK.thread.start()
        LINK.state.update(status="live", source="serial", scene="097_live", port="COM9", started=time.time(), stopped=False)
        st, j = jreq("POST", "/api/live/start", {"scene": "097_live", "source": "serial", "port": "COM3"})
        assert st == 409 and j["running"] and j["scene"] == "097_live", (st, j)
        assert LINK.state["port"] == "COM9"                                  # the running flight is untouched
        for screen in ("pc", "phone", "phone"):
            st, j = jreq("GET", f"/api/live/state?since=0&screen={screen}")
        assert st == 200 and j["running"] and j["screens"] == 2 and j["age"] >= 0 and not j["stopped"], j
        assert jreq("GET", "/api/live/state?since=0")[1]["screens"] == 2      # asking without an id is not watching
    finally:
        done.set()
        LINK.thread.join(timeout=2)
        LINK.thread, LINK.state, LINK.screens = old[0], old[1], old[2]
    assert not jreq("GET", "/api/live/state?since=0")[1]["running"]


def test_field_page_sees_a_drone_on_usb():
    """The field page's "Drone USB" block: a Betaflight drone plugged in shows with its blackbox fill, a port another
    program holds shows as busy, and nothing is asked again within 3 s. No real serial port: all faked."""
    import time
    from types import SimpleNamespace as NS
    from serial.tools import list_ports
    from fpv3d import server
    from fpv3d.devices import Watcher
    ports = [NS(device="COM5", hwid="USB VID:PID=0483:5740", description="STM32 VCP"),
             NS(device="COM3", hwid="USB VID:PID=1209:4F54", description="Radio"),
             NS(device="COM1", hwid="ACPI\\PNP0501", description="built-in")]
    asked = []

    def probe(dev):
        asked.append(dev)
        return dict(port=dev, board="FLWO", firmware="Betaflight 4.5.1", flash_used=2 ** 20, flash_total=16 * 2 ** 20) if dev == "COM5" else None

    def can_open(dev):
        return dev != "COM3"                                                 # the live link holds the radio
    old, old_ports = dict(server._USB), list_ports.comports
    try:
        server._USB.update(watcher=Watcher(can_open, probe), at=0.0)
        list_ports.comports = lambda: ports
        st, j = jreq("GET", "/api/devices")
        kinds = {d["port"]: d["kind"] for d in j["devices"]}
        assert st == 200 and kinds == {"COM5": "drone", "COM3": "busy"}, j  # COM1 has no USB id: left out
        drone = next(d for d in j["devices"] if d["kind"] == "drone")
        assert drone["board"] == "FLWO" and drone["flash_used"] == 2 ** 20, drone
        jreq("GET", "/api/devices")
        assert asked == ["COM5"], asked                                      # within 3 s: not asked again
        assert time.time() - server._USB["at"] < 3
    finally:
        list_ports.comports = old_ports
        server._USB.update(old)


if __name__ == "__main__":
    fails = 0
    for name, fn in list(globals().items()):
        if name.startswith("test_") and callable(fn):
            try:
                fn(); print(f"  ok    {name}")
            except Exception as ex:
                fails += 1; print(f"  FAIL  {name}: {ex!r}")
    print("server checks:", "all passed" if not fails else f"{fails} failed")
    sys.exit(1 if fails else 0)


def test_jobs_register_under_one_lock_and_old_ones_go():
    from fpv3d import server
    old = dict(server.JOBS)
    try:
        server.JOBS.clear()
        a = server.new_job("one")
        assert a and server.new_job("two") is None                 # a build is running: the second is refused
        assert server.new_job("side", exclusive=False)             # (jobs that may run beside a build)
        for j in server.JOBS.values():
            j["status"] = "done"
        for k in range(40):
            server.JOBS[server.new_job(f"j{k}")]["status"] = "done"
        assert len(server.JOBS) <= 22
    finally:
        server.JOBS.clear(); server.JOBS.update(old)


def test_roads_for_a_scene_built_before_them():
    """A scene without roads.json gets it on the first ask, once; when OpenStreetMap cannot be reached (the field), the
    map gets an empty list at once and the download is not tried again for half an hour. No network: faked."""
    from fpv3d import roads
    sd = _TMP / "scenes" / "old_place"
    sd.mkdir(parents=True, exist_ok=True)
    grid = dict(min_e=2560000.0, min_n=1180000.0, max_e=2562000.0, max_n=1182000.0, res=10.0, rows=200, cols=200, crs="EPSG:2056")
    (sd / "scene.json").write_text(json.dumps(dict(name="old_place", grid=grid)))
    calls, real = [], roads.build_roads
    try:
        def offline(*a, **k):
            calls.append(1)
            raise OSError("no network")
        roads.build_roads = offline
        st, j = jreq("GET", "/api/roads?scene=old_place")
        assert st == 200 and j["items"] == [] and "no network" in j["error"], j
        jreq("GET", "/api/roads?scene=old_place")
        assert len(calls) == 1, "not tried again at once"
        server._ROADS_FAILED.clear()
        roads.build_roads = lambda *a, **k: (calls.append(1), [dict(k="path", p=[[0, 0], [10, 5]])])[1]
        st, j = jreq("GET", "/api/roads?scene=old_place")
        assert st == 200 and j["items"][0]["k"] == "path" and (sd / "roads.json").exists(), j
        jreq("GET", "/api/roads?scene=old_place")
        assert len(calls) == 2, "kept in the scene: not fetched again"
        assert jreq("GET", "/api/roads?scene=../x")[0] == 404
    finally:
        roads.build_roads = real
        server._ROADS_FAILED.clear()


def test_one_connection_serves_many_files_and_unchanged_files_are_not_sent_again():
    """HTTP/1.1: the viewer's ~50 scripts come over one kept-open connection; a file the browser already has is
    answered "304 not modified" without its data; answers of /api/ are never kept by the browser."""
    c = http.client.HTTPConnection("127.0.0.1", _server(), timeout=10)
    c.request("GET", "/viewer/index.html")
    r = c.getresponse(); body = r.read()
    assert r.status == 200 and body and r.getheader("Cache-Control") == "no-cache"
    last = r.getheader("Last-Modified")
    c.request("GET", "/viewer/index.html", headers={"If-Modified-Since": last})   # same connection
    r = c.getresponse(); r.read()
    assert r.status == 304
    c.request("GET", "/api/state")
    r = c.getresponse(); json.loads(r.read())
    assert r.status == 200 and r.getheader("Cache-Control") == "no-store"
    c.request("POST", "/api/client-error", body=b"{}", headers={"Content-Type": "text/plain"})  # refused before reading
    r = c.getresponse(); r.read()
    assert r.status == 415 and r.getheader("Connection", "").lower() == "close"
    c.close()


def test_cache_inventory_follows_new_tiles():
    """The tile inventory is kept in memory, but a tile added or removed shows at once."""
    from fpv3d.tilecache import TileCache
    root = _TMP / "inv_cache"
    tc = TileCache(root)
    d = tc.lod_dir("dtm", 2.0)
    d.mkdir(parents=True, exist_ok=True)
    (d / "2600-1200.npy").write_bytes(b"x")

    def keys():
        return [k for v in tc.inventory()["lod"]["dtm"].values() for k in v]
    assert keys() == ["2600-1200"]
    (d / "2601-1200.npy").write_bytes(b"x")
    assert keys() == ["2600-1200", "2601-1200"]
    (d / "2600-1200.npy").unlink()
    assert keys() == ["2601-1200"]
