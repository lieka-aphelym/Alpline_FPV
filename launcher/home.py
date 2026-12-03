"""The home page (H5 of the design canvas "Places and launcher", chosen 30 Nov 2026): the chosen place, the way into
its three modes, and what happened lately.

    game      its aerial photo fills the page like a game's title screen; over it the name, its numbers in a row of
              framed cells, and three big buttons: 1 PREPARE, 2 FLY LIVE, 3 REVIEW (the day of the last flight); the
              other places as photo cards along the bottom. On the right: the last flights of every place, and what is
              left to do (flights without a battery pack, zones to refresh)
    terminal  the places as a table on the left with the day each was last flown, the last flights under it; on the
              right the chosen place drawn as amber contour lines of its real heights with the pilot at X and the reach
              of the video, its numbers as plain lines, and the keys [1] [2] [3]

The modes open the 3D viewer on that place (?mode=prepare|fly|review); keys 1, 2, 3 do it from this page too. The place
shown is the one selected, else the first built one.
Keys on this page: Up / Down (Left / Right in the game look) choose, Enter or 1 prepares, 2 flies, 3 reviews."""
from __future__ import annotations

import json
import time
import tkinter as tk
from tkinter import font as tkfont

from fpv3d import paths
from fpv3d.locations import DATE_IN_NAME

from .common import is_sim, place_title, split_name
from .style import ACC, BG, BG2, COND, FG, FG2, GREY, MONO, MONO_F, MONO_S, OK, RULE, S, TERMINAL, WARN

MONTHS = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split()


def short_iso(day) -> str:
    """'2026-11-29' -> '29 Nov' this year, 'Nov 2025' before"""
    if not day:
        return ""
    y, m, d = (int(v) for v in day[:10].split("-"))
    return f"{d} {MONTHS[m - 1]}" if y == time.localtime().tm_year else f"{MONTHS[m - 1]} {y}"



def fit_text(text: str, font, width: int) -> str:
    """The text, cut with an ellipsis so it fits in `width` pixels of this font."""
    if font.measure(text) <= width:
        return text
    while text and font.measure(text + "…") > width:
        text = text[:-1]
    return text.rstrip() + "…"

def scene_facts(name: str) -> dict:
    """What the home page says about a built place, read from its scene.json (empty when not built)."""
    try:
        m = json.loads((paths.DATA / "scenes" / name / "scene.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    g, p = m.get("grid") or {}, m.get("pilot") or {}
    seen = next((1 - l["blocked"] for l in m.get("los_layers") or [] if l.get("agl") == 30 and "blocked" in l), None)
    link = (m.get("links") or [{}])[0]
    return dict(ground=p.get("ground"), res=g.get("res"), width_km=(g.get("max_e", 0) - g.get("min_e", 0)) / 1000,
                height_km=(g.get("max_n", 0) - g.get("min_n", 0)) / 1000, range_km=(link.get("range_m") or 0) / 1000,
                seen30=seen, buildings=(m.get("buildings") or {}).get("count"), generated=m.get("generated"),
                photo=(paths.DATA / "scenes" / name / "ortho.jpg") if m.get("ortho") else None,
                pilot_xy=(p.get("x"), p.get("y")), size=(g.get("max_e", 0) - g.get("min_e", 0), g.get("max_n", 0) - g.get("min_n", 0)))


def zone_words(brief: dict):
    """What a place's zones mean for flying it, worst first: (words, colour or None)."""
    k = (brief or {}).get("zone_kinds") or {}
    if k.get("PROHIBITED"):
        return f"{k['PROHIBITED']} prohibited", "bad"
    if k.get("REQ_AUTHORISATION"):
        return f"{k['REQ_AUTHORISATION']} to ask", "warn"
    if k.get("CONDITIONAL"):
        return f"{k['CONDITIONAL']} with rules", "warn"
    return ("none", "ok") if (brief or {}).get("zones") is not None else ("unknown", None)


def zone_days(brief: dict):
    f = (brief or {}).get("zones_fetched")
    if not f:
        return None
    try:
        return int((time.time() - time.mktime(time.strptime(f[:16], "%Y-%m-%d %H:%M"))) // 86400)
    except ValueError:
        return None


_FLIGHTS: dict = {}            # scene name -> (scene.json mtime, its real flights): read again only when it changes


def place_flights(name: str) -> list:
    """The real flights of a built place (training flights left out): name, day, duration, farthest, file time."""
    f = paths.DATA / "scenes" / name / "scene.json"
    try:
        mt = f.stat().st_mtime
    except OSError:
        return []
    if _FLIGHTS.get(name, (None,))[0] == mt:
        return _FLIGHTS[name][1]
    try:
        tracks = json.loads(f.read_text(encoding="utf-8")).get("tracks") or []
    except (OSError, ValueError):
        tracks = []
    out = []
    for t in tracks:
        if is_sim(t):
            continue
        p = paths.DATA / "scenes" / name / t.get("file", "")
        try:
            ft = p.stat().st_mtime
        except OSError:
            ft = 0
        d = DATE_IN_NAME.search(t.get("name", ""))
        day = "-".join(d.groups()) if d else (time.strftime("%Y-%m-%d", time.localtime(ft)) if ft else None)
        out.append(dict(name=t.get("name", ""), day=day, dur=t.get("duration_s") or 0, far=t.get("max_dist_m") or 0, ft=ft))
    _FLIGHTS[name] = (mt, out)
    return out


def flight_label(place: str, name: str) -> str:
    """'001_lake_2026-11-29_vol3_live' -> 'vol3 live': the flight's own words, without the place and the day."""
    s = name[len(place) + 1:] if name.startswith(place + "_") else name
    s = DATE_IN_NAME.sub("", s, count=1)
    return " ".join(w for w in s.replace("-", "_").split("_") if w)[:22] or "flight"


def recent_flights(locs, n=6) -> list:
    """The last n flights of every place, newest first."""
    rows = []
    for l in locs:
        if l.get("built") and "error" not in l:
            rows += [dict(f, place=l) for f in place_flights(l["name"])]
    rows.sort(key=lambda r: (r["day"] or "", r["ft"]), reverse=True)
    return rows[:n]


def fmt_min(s) -> str:
    s = int(round(s or 0))
    return f"{s // 60}:{s % 60:02d}"


def fmt_far(m) -> str:
    return f"{m / 1000:.1f} km" if m >= 1000 else f"{m:.0f} m"


def contour_relief(name: str, w: int, h: int, light: str, dark: str, line: str, index: str):
    """The place's real heights as amber contour lines on a faint relief, w x h pixels (the scene's own proportions are
    the caller's business): a PIL image, or None when not built. The lines are every `step` metres, chosen so that
    about sixteen cross the place; every fifth is brighter."""
    import numpy as np  # noqa: PLC0415
    from PIL import Image  # noqa: PLC0415
    d = paths.DATA / "scenes" / name
    try:
        m = json.loads((d / "scene.json").read_text(encoding="utf-8"))
        # the bare ground when the scene has it: on a surface model every tree draws its own little ring
        t = m.get("terrain_dtm") or {}
        g, f = (t["grid"], t["file"]) if t.get("file") and (d / t["file"]).exists() else (m["grid"], m.get("terrain", "terrain.f32"))
        dem = np.memmap(d / f, dtype="<f4", mode="r", shape=(g["rows"], g["cols"]))
    except (OSError, ValueError, KeyError):
        return None
    rr = np.clip(((np.arange(h) + .5) / h * g["rows"]).astype(int), 0, g["rows"] - 1)
    cc = np.clip(((np.arange(w) + .5) / w * g["cols"]).astype(int), 0, g["cols"] - 1)
    a = np.asarray(dem[np.ix_(rr, cc)], dtype=float)
    if not np.isfinite(a).any():
        return None
    a = np.where(np.isfinite(a), a, np.nanmin(a))
    for _ in range(3):                                     # a little smoothing: noise makes ragged lines
        a = (a + np.roll(a, 1, 0) + np.roll(a, -1, 0) + np.roll(a, 1, 1) + np.roll(a, -1, 1)) / 5
    lo, hi = np.percentile(a, 1), np.percentile(a, 99)
    step = next((s for s in (2, 5, 10, 20, 25, 50, 100, 200, 500) if (hi - lo) / s <= 16), 1000)
    lev = np.floor(a / step).astype(int)
    edge = np.zeros(a.shape, bool)
    edge[:, :-1] |= lev[:, :-1] != lev[:, 1:]
    edge[:-1, :] |= lev[:-1, :] != lev[1:, :]
    big = np.zeros(a.shape, bool)
    big[:, :-1] |= (lev[:, :-1] // 5) != (lev[:, 1:] // 5)
    big[:-1, :] |= (lev[:-1, :] // 5) != (lev[1:, :] // 5)
    W, H = g["max_e"] - g["min_e"], g["max_n"] - g["min_n"]
    dy, dx = np.gradient(a, H / h, W / w)
    shade = np.clip(.5 + .5 * (-dx - dy) / (np.hypot(dx, dy) + .35), 0, 1)     # lit from the north-west
    rgb = lambda c: np.array([int(c[i:i + 2], 16) for i in (1, 3, 5)], float)  # noqa: E731
    img = rgb(dark)[None, None, :] + (rgb(light) - rgb(dark))[None, None, :] * shade[..., None]
    img[edge] = rgb(line)
    img[big] = rgb(index)
    return Image.fromarray(img.astype("uint8"))


class Home:
    def __init__(self, app, parent):
        self.app, self.parent = app, parent
        self.thumbs, self.hero = {}, None
        if TERMINAL:
            self._build_terminal()
        else:
            self._build_game()
        for k, mode in (("1", "prepare"), ("2", "fly"), ("3", "review")):
            self.app.root.bind(f"<KeyPress-{k}>", lambda e, m=mode: self.mode(m) if self.app.cfg.get("page") == "home"
                               and not isinstance(e.widget, (tk.Entry, tk.Text)) else None, add="+")

    # ---------------------------------------------------------------- shared
    def locs(self):
        return [l for l in self.app.map.locs if "error" not in l]

    def shown(self):
        """The place on show: the selected one, else the first built one, else the first."""
        locs = self.locs()
        cur = self.app.map.current()
        return cur or next((l for l in locs if l.get("built")), locs[0] if locs else None)

    def mode(self, mode):
        """The chosen place in one mode of the 3D viewer; a place not built yet opens on the places page."""
        l = self.shown()
        if not l:
            self.app.open("/viewer/map.html")
        elif not l.get("built"):
            self.app.open("/viewer/map.html")
        else:
            self.app.open(f"/viewer/?scene={l['name']}&mode={mode}")

    def fly(self):
        self.mode("prepare")

    def choose(self, step):
        locs = self.locs()
        if not locs:
            return
        cur = self.shown()
        i = next((k for k, l in enumerate(locs) if cur and l["name"] == cur["name"]), 0)
        self.app.select(locs[max(0, min(len(locs) - 1, i + step))]["name"])

    def refresh(self):
        if TERMINAL:
            self._fill_terminal()
        else:
            self._draw_game()
            self._fill_side()

    @staticmethod
    def flights(l) -> str:
        n = (l.get("brief") or {}).get("flights")
        if n is None:
            st = l.get("stats") or {}
            n = st.get("real") or 0
        return f"{n} flight{'s' if n != 1 else ''}"

    def todo(self) -> list:
        """What is left to do, in words: flights without a battery pack, places whose zones are over a week old."""
        out = []
        n = getattr(self.app, "packless", 0)
        if n:
            out.append(f"{n} flight{'s' if n != 1 else ''} without a battery pack")
        for l in self.locs():
            days = zone_days(l.get("brief"))
            if l.get("built") and days is not None and days > 7:
                out.append(f"{split_name(l['name'])[0] or l['name']} zones are {days} days old")
        return out

    # ---------------------------------------------------------------- game: the title screen and a side column
    def _build_game(self):
        self.cv = tk.Canvas(self.parent, bg=BG, highlightthickness=0, bd=0)
        self.side = tk.Frame(self.parent, bg=BG, width=S(400), highlightthickness=0)
        self.side.pack(side="right", fill="y"); self.side.pack_propagate(False)
        tk.Frame(self.parent, bg=RULE, width=S(2)).pack(side="right", fill="y")
        self.cv.pack(side="left", fill="both", expand=True)
        self.cv.bind("<Configure>", lambda e: self._draw_game())
        self.mode_btns = []
        for word, mode, primary in (("1   PREPARE", "prepare", True), ("2   FLY LIVE", "fly", False), ("3   REVIEW", "review", False)):
            b = self.app.button(self.cv, word, lambda m=mode: self.mode(m), primary=primary)
            b.configure(font=(COND[0], 15), padx=S(20), pady=S(10))
            self.mode_btns.append(b)
        self.new_btn = self.app.button(self.cv, "+ NEW PLACE", lambda: self.app.open("/viewer/map.html"))
        self.new_btn.configure(font=(COND[0], 13), padx=S(16), pady=S(8))
        # the side column: last flights, then what is left to do
        tk.Label(self.side, text="LAST FLIGHTS", font=(COND[0], 15), fg=FG, bg=BG, anchor="w").pack(fill="x", padx=S(20), pady=(S(22), S(10)))
        self.flight_rows = tk.Frame(self.side, bg=BG)
        self.flight_rows.pack(fill="x", padx=S(20))
        self.todo_box = tk.Frame(self.side, bg=BG, highlightthickness=1, highlightbackground=WARN)
        self.todo_box.pack(fill="x", padx=S(20), pady=(S(20), 0))

    def _fill_side(self):
        for w in self.flight_rows.winfo_children():
            w.destroy()
        rows = recent_flights(self.locs(), 7)
        for c, (word, anchor) in enumerate((("DAY", "w"), ("FLIGHT", "w"), ("TIME", "e"), ("FAR", "e"))):
            tk.Label(self.flight_rows, text=word, font=(COND[0], 9), fg=GREY, bg=BG, anchor=anchor).grid(
                row=0, column=c, sticky="ew", padx=(0, S(10)), pady=(0, S(4)))
        self.flight_rows.columnconfigure(1, weight=1)
        for i, r in enumerate(rows, start=1):
            num = split_name(r["place"]["name"])[0]
            vals = (short_iso(r["day"]), f"{num} {flight_label(r['place']['name'], r['name'])}", fmt_min(r["dur"]), fmt_far(r["far"]))
            for c, v in enumerate(vals):
                lab = tk.Label(self.flight_rows, text=v, font=MONO, fg=FG if c != 1 else FG2, bg=BG, anchor="e" if c >= 2 else "w",
                               cursor="hand2")
                lab.grid(row=i, column=c, sticky="ew", padx=(0, S(10)), pady=S(3))
                lab.bind("<Button-1>", lambda e, l=r["place"]: self.app.select(l["name"]))
        if not rows:
            tk.Label(self.flight_rows, text="no flight yet", font=MONO, fg=FG2, bg=BG, anchor="w").grid(row=1, column=0, columnspan=4, sticky="w")
        for w in self.todo_box.winfo_children():
            w.destroy()
        items = self.todo()
        if items:
            self.todo_box.pack(fill="x", padx=S(20), pady=(S(20), 0))
            tk.Label(self.todo_box, text="TO DO", font=(COND[0], 10), fg=WARN, bg=BG, anchor="w").pack(fill="x", padx=S(12), pady=(S(8), S(2)))
            for t in items:
                tk.Label(self.todo_box, text=t, font=MONO, fg=FG, bg=BG, anchor="w", justify="left", wraplength=S(330)).pack(
                    fill="x", padx=S(12), pady=(0, S(4)))
            tk.Frame(self.todo_box, bg=BG, height=S(4)).pack()
        else:
            self.todo_box.pack_forget()

    def _thumb(self, l, w, h):
        key = (l["name"], w, h)
        if key not in self.thumbs:
            f = paths.DATA / "scenes" / l["name"] / "ortho.jpg"
            img = None
            if l.get("built") and f.exists():
                try:
                    from .startup import photo_fill  # noqa: PLC0415
                    img = photo_fill(f, w, h, light=.85, left_shade=0)
                except Exception:                                   # noqa: BLE001  (a damaged photo: a plain card)
                    img = None
            self.thumbs[key] = img
        return self.thumbs[key]

    def _cells(self, x, y, cells, maxw):
        """A row of framed cells over the photo: a small label and its value; returns the bottom y."""
        cv = self.cv
        lf, vf = tkfont.Font(family=COND[0], size=9), tkfont.Font(family=MONO_F, size=12)
        pad, hgt = S(14), S(58)
        cx = x
        for label, value, col in cells:
            cw = max(lf.measure(label.upper()), vf.measure(value)) + 2 * pad
            if cx + cw > x + maxw:
                break
            cv.create_rectangle(cx, y, cx + cw, y + hgt, fill=BG, outline=RULE, stipple="gray75")
            cv.create_rectangle(cx, y, cx + cw, y + hgt, outline=RULE)
            cv.create_text(cx + pad, y + S(10), anchor="nw", text=label.upper(), font=lf, fill=FG2)
            cv.create_text(cx + pad, y + S(28), anchor="nw", text=value, font=vf, fill=col or FG)
            cx += cw
        return y + hgt

    def _draw_game(self):
        cv = self.cv
        w, h = cv.winfo_width(), cv.winfo_height()
        if w < 100 or h < 100:
            return
        cv.delete("all")
        l = self.shown()
        facts = scene_facts(l["name"]) if l and l.get("built") else {}
        if facts.get("photo") and facts["photo"].exists():
            key = (l["name"], w, h)
            if not self.hero or self.hero[0] != key:
                try:
                    from .startup import photo_fill  # noqa: PLC0415
                    self.hero = (key, photo_fill(facts["photo"], w, h, light=.5, left_shade=.85))
                except Exception:                                   # noqa: BLE001
                    self.hero = (key, None)
            if self.hero[1]:
                cv.create_image(0, 0, image=self.hero[1], anchor="nw")
        x = S(40)
        name_f = tkfont.Font(family=COND[0], size=50)
        if not l:
            cv.create_text(x, S(60), anchor="nw", fill=FG, font=name_f, text="NO PLACE YET")
            cv.create_text(x, S(60) + name_f.metrics("linespace"), anchor="nw", fill=FG2, font=MONO,
                           text="Create one on the places page: search a place, draw its square, build it.")
            cv.create_window(x, S(60) + name_f.metrics("linespace") + S(40), window=self.new_btn, anchor="nw")
            return
        num, rest = split_name(l["name"])
        brief = l.get("brief") or {}
        y = S(36)
        bits = []
        bits.append(f"BUILT {short_iso(brief.get('built'))} {(brief.get('built') or '')[11:16]}".strip() if l.get("built") else "NOT BUILT YET")
        if brief.get("last_flown"):
            bits.append(f"LAST FLOWN {short_iso(brief['last_flown'])}".upper())
        cv.create_text(x, y, anchor="nw", fill=ACC, font=(MONO_F, 11, "bold"), text="     ".join(bits).upper())
        y += S(26)
        cv.create_text(x, y, anchor="nw", fill=FG, font=name_f, text=f"{num} {place_title(l)}".strip().upper(), width=w - 2 * x)
        y += name_f.metrics("linespace") + S(14)
        lat, lon = (l.get("center") or [0, 0])[:2]
        cells = [("Position", f"{abs(lat):.4f} {'N' if lat >= 0 else 'S'}  {abs(lon):.4f} {'E' if lon >= 0 else 'W'}", None)]
        if facts:
            cells.append(("Area", f"{facts['width_km']:.1f} × {facts['height_km']:.1f} km at {facts['res']:g} m", None))
            if facts.get("range_km"):
                cells.append(("Video reaches", f"{facts['range_km']:.1f} km", None))
            if facts.get("seen30") is not None:
                cells.append(("In sight 30 m", f"{facts['seen30'] * 100:.0f} %", None))
            zw, zs = zone_words(brief)
            cells.append(("Zones", zw, {"ok": OK, "warn": WARN, "bad": "#ff6a57"}.get(zs)))
        y = self._cells(x, y, cells, w - 2 * x) + S(24)
        if l.get("built"):
            last = brief.get("last_flown")
            self.mode_btns[2].configure(text=f"3   REVIEW {short_iso(last).upper()}" if last else "3   REVIEW")
            bx = x
            for b in self.mode_btns:
                cv.create_window(bx, y, window=b, anchor="nw")
                bx += b.winfo_reqwidth() + S(12)
        else:
            self.new_btn.configure(text="BUILD IT ON THE PLACES PAGE")
            cv.create_window(x, y, window=self.new_btn, anchor="nw")
        self._draw_strip(w, h)

    def _draw_strip(self, w, h):
        """The places as photo cards along the bottom, drawn straight on the page (the photo shows between them),
        the chosen one larger and outlined; a "+ new place" card at the end. When not all fit, a narrow tile on each
        side says how many are hidden there and brings the next one in (polish list F11: nothing said there were more)."""
        locs = self.locs()
        cur = self.shown()
        cw, ch, big, gap, aw = S(170), S(130), S(20), S(12), S(64)
        i = next((k for k, l in enumerate(locs) if cur and l["name"] == cur["name"]), 0)

        def start(n):                                   # the chosen place in the middle of the n shown
            return max(0, min(i - n // 2, len(locs) - n))

        def width(n):                                   # margins, n cards (one larger), the "more" tiles needed, "+ new place"
            first = start(n)
            tiles = (first > 0) + (first + n < len(locs))
            return S(80) + n * (cw + gap) + big + tiles * (aw + gap) + cw
        n = max(1, len(locs))
        while n > 1 and width(n) > w:
            n -= 1
        first = start(n)
        x, base = S(40), h - S(24)
        cv = self.cv

        def more(x, count, target, left):
            tag = "moreL" if left else "moreR"
            cv.create_rectangle(x, base - ch, x + aw, base, fill=BG, outline=RULE, tags=tag)
            cv.create_text(x + aw // 2, base - ch // 2 - S(14), text="‹" if left else "›", fill=FG, font=(COND[0], 22), tags=tag)
            cv.create_text(x + aw // 2, base - ch // 2 + S(16), text=f"{count}\nmore", fill=FG2, font=MONO_S, justify="center", tags=tag)
            cv.tag_bind(tag, "<Button-1>", lambda e: self.app.select(locs[target]["name"]))
        if first > 0:
            more(x, first, first - 1, True)
            x += aw + gap
        for k, l in enumerate(locs[first:first + n]):
            on = bool(cur and l["name"] == cur["name"])
            cw2, ch2 = (cw + big, ch + big) if on else (cw, ch)
            top, tag = base - ch2, f"card{k}"
            cv.create_rectangle(x, top, x + cw2, base, fill=BG2, outline="", tags=tag)
            img = self._thumb(l, cw2, ch2)
            if img:
                cv.create_image(x, top, image=img, anchor="nw", tags=tag)
            cv.create_rectangle(x, base - S(46), x + cw2, base, fill=BG, stipple="gray50", width=0, tags=tag)
            num, rest = split_name(l["name"])
            card_f = tkfont.Font(family=COND[0], size=11)
            cv.create_text(x + S(8), base - S(40), anchor="nw", fill=FG, font=card_f,
                           text=fit_text(f"{num} {place_title(l)}".strip().upper(), card_f, cw2 - S(16)), tags=tag)
            what = self.flights(l) if l.get("built") else "not built"
            days = zone_days(l.get("brief"))
            old = l.get("built") and days is not None and days > 7
            cv.create_text(x + S(8), base - S(20), anchor="nw", fill=WARN if old else FG2 if l.get("built") else GREY, font=MONO_S,
                           text=f"zones {days} days old" if old else what, tags=tag)
            cv.create_rectangle(x, top, x + cw2, base, outline=ACC if on else RULE, width=S(3) if on else 1, tags=tag)
            cv.tag_bind(tag, "<Button-1>", lambda e, nm=l["name"]: self.app.select(nm))
            cv.tag_bind(tag, "<Double-Button-1>", lambda e, l=l: self.app.open_location(l))
            x += cw2 + gap
        if first + n < len(locs):
            more(x, len(locs) - first - n, first + n, False)
            x += aw + gap
        cv.create_rectangle(x, base - ch, x + cw, base, fill=BG, outline=GREY, tags="newcard")
        cv.create_text(x + cw // 2, base - ch // 2, text="+ new place", fill=FG2, font=MONO, tags="newcard")
        cv.tag_bind("newcard", "<Button-1>", lambda e: self.app.open("/viewer/map.html"))

    # ---------------------------------------------------------------- terminal: table, contours, keys
    def _build_terminal(self):
        f = tk.Frame(self.parent, bg=BG)
        f.pack(fill="both", expand=True, padx=S(18), pady=S(14))
        f.columnconfigure(1, weight=1); f.rowconfigure(0, weight=1)
        left = tk.Frame(f, bg=BG)
        left.grid(row=0, column=0, sticky="nsw", padx=(0, S(16)))
        box = tk.Frame(left, bg=BG, highlightthickness=1, highlightbackground=RULE)
        box.pack(fill="both", expand=True)
        self.list_title = tk.Label(box, font=MONO, fg=ACC, bg=BG, anchor="w")
        self.list_title.pack(fill="x", padx=S(10), pady=(S(8), S(4)))
        tk.Label(box, text="  #    PLACE             SIDE  DETAIL  FLT  LAST", font=MONO, fg=GREY, bg=BG, anchor="w").pack(fill="x", padx=S(10))
        self.rows = tk.Frame(box, bg=BG)
        self.rows.pack(fill="both", expand=True, padx=S(10), pady=(0, S(8)))
        self.keys_left = tk.Label(box, text="  [n] new place", font=MONO, fg=GREY, bg=BG, anchor="w")
        self.keys_left.pack(fill="x", padx=S(10), pady=(0, S(8)))
        fbox = tk.Frame(left, bg=BG, highlightthickness=1, highlightbackground=RULE)
        fbox.pack(fill="x", pady=(S(14), 0))
        tk.Label(fbox, text="┤ LAST FLIGHTS ├", font=MONO, fg=ACC, bg=BG, anchor="w").pack(fill="x", padx=S(10), pady=(S(8), S(4)))
        self.flights_txt = tk.Label(fbox, font=MONO, fg=FG2, bg=BG, anchor="w", justify="left")
        self.flights_txt.pack(fill="x", padx=S(10))
        self.todo_txt = tk.Label(fbox, font=MONO, fg=WARN, bg=BG, anchor="w", justify="left")
        self.todo_txt.pack(fill="x", padx=S(10), pady=(S(4), S(8)))
        right = tk.Frame(f, bg=BG, highlightthickness=1, highlightbackground=RULE)
        right.grid(row=0, column=1, sticky="nsew")
        self.head = tk.Label(right, font=MONO, fg=ACC, bg=BG, anchor="w")
        self.head.pack(fill="x", padx=S(12), pady=(S(8), S(6)))
        keys = tk.Frame(right, bg=BG)
        keys.pack(side="bottom", fill="x", padx=S(12), pady=(S(12), S(10)))
        self.key_btns = []
        for word, mode in (("[1] PREPARE", "prepare"), ("[2] FLY LIVE", "fly"), ("[3] REVIEW", "review")):
            k = tk.Label(keys, text=word, font=MONO, fg=ACC, bg=BG, cursor="hand2", padx=S(8), pady=S(2),
                         highlightthickness=1, highlightbackground=RULE)
            k.pack(side="left", padx=(0, S(10)))
            k.bind("<Button-1>", lambda e, m=mode: self.mode(m))
            self.key_btns.append(k)
        self.key_btns[0].configure(fg=BG, bg=ACC)
        tk.Label(keys, text="[m] places page   ↑ ↓ choose", font=MONO, fg=GREY, bg=BG).pack(side="right")
        mid = tk.Frame(right, bg=BG)
        mid.pack(fill="both", expand=True, padx=S(12))
        self.relief = tk.Canvas(mid, bg=BG, highlightthickness=0, bd=0)
        self.relief.pack(side="left", fill="both", expand=True)
        self.facts = tk.Label(mid, font=MONO, fg=FG, bg=BG, anchor="nw", justify="left")
        self.facts.pack(side="left", fill="y", padx=(S(18), 0))
        self.relief_img = None
        self._relief_for = None
        self.relief.bind("<Configure>", lambda e: self._draw_relief())
        self.app.root.bind("<KeyPress-m>", lambda e: self._on_map() if self.app.cfg.get("page") == "home"
                           and not isinstance(e.widget, (tk.Entry, tk.Text)) else None)
        self.app.root.bind("<KeyPress-n>", lambda e: self.app.open("/viewer/map.html") if self.app.cfg.get("page") == "home"
                           and not isinstance(e.widget, (tk.Entry, tk.Text)) else None, add="+")

    def _on_map(self):
        l = self.shown()
        if l:
            self.app.select(l["name"])
        self.app.show_page("map")                   # opens the places page

    def _fill_terminal(self):
        locs = self.locs()
        cur = self.shown()
        built = sum(1 for l in locs if l.get("built"))
        self.list_title.configure(text=f"┤ PLACES {len(locs)}   BUILT {built} ├")
        for c in self.rows.winfo_children():
            c.destroy()
        for l in locs:
            on = cur and l["name"] == cur["name"]
            num, rest = split_name(l["name"])
            b = l.get("brief") or {}
            res = l.get("resolution_m")
            side = f"{2 * l.get('half_size_m', 0) / 1000:g} km" if not l.get("corridor") else "route"
            last = (short_iso(b.get("last_flown")) or "never") if l.get("built") else "not built"
            days = zone_days(b)
            flag = " !z" if l.get("built") and days is not None and days > 7 else ""
            n = b.get("flights", "") if l.get("built") else "-"
            txt = (f"{'▶' if on else ' '} {num:<4} {place_title(l).upper()[:16]:<16}  {side:>5}  {(f'{res:g} m' if res else ''):>6}"
                   f"  {n:>3}  {last}{flag}")
            r = tk.Label(self.rows, text=txt, font=MONO, anchor="w", cursor="hand2",
                         fg=BG if on else (FG if l.get("built") else GREY), bg=ACC if on else BG)
            r.pack(fill="x")
            r.bind("<Button-1>", lambda e, nm=l["name"]: self.app.select(nm))
            r.bind("<Double-Button-1>", lambda e, l=l: self.app.open_location(l))
        rows = recent_flights(locs, 4)
        self.flights_txt.configure(text="\n".join(
            f"{short_iso(r['day']):<7} {split_name(r['place']['name'])[0]} {flight_label(r['place']['name'], r['name']):<16} "
            f"{fmt_min(r['dur']):>6}  {fmt_far(r['far']):>7}" for r in rows) or "no flight yet")
        items = self.todo()
        self.todo_txt.configure(text="\n".join(f"! {t}" for t in items))
        if not cur:
            self.relief.delete("all")
            self.head.configure(text="┤ NO PLACE YET ├")
            self.facts.configure(text="create one on the places page:\n[n] new place")
            return
        lat, lon = (cur.get("center") or [0, 0])[:2]
        num, _ = split_name(cur["name"])
        self.head.configure(text=f"┤ {num} {place_title(cur).upper()}   {abs(lat):.4f} {'N' if lat >= 0 else 'S'}   "
                                 f"{abs(lon):.4f} {'E' if lon >= 0 else 'W'} ├")
        last = (cur.get("brief") or {}).get("last_flown")
        self.key_btns[2].configure(text=f"[3] REVIEW {short_iso(last).upper()}" if last else "[3] REVIEW")
        self._relief_for = None
        self._draw_relief()
        facts = scene_facts(cur["name"]) if cur.get("built") else {}
        b = cur.get("brief") or {}
        if facts:
            k = round((facts.get("seen30") or 0) * 6)
            zw, _ = zone_words(b)
            self.facts.configure(text=(
                f"pilot at   {facts['ground']:.0f} m\n"
                f"area       {facts['width_km']:.1f} × {facts['height_km']:.1f} km at {facts['res']:g} m\n"
                f"video      {facts['range_km']:.1f} km\n"
                + (f"in sight   {'█' * k}{'░' * (6 - k)} {facts['seen30'] * 100:.0f} % at 30 m\n" if facts.get("seen30") is not None else "")
                + f"zones      {zw}\n"
                f"buildings  {facts.get('buildings') or 0}\n"
                f"flights    {b.get('flights', 0)}" + (f"   last {short_iso(b['last_flown'])}" if b.get("last_flown") else "") + "\n"
                f"built      {short_iso(b.get('built'))} {(b.get('built') or '')[11:16]}"))
        else:
            self.facts.configure(text="not built yet:\n[1] opens the places page\nto build it")

    def _draw_relief(self):
        """The chosen place's heights as amber contour lines, as large as fits in the room left, the scene's own
        proportions; the pilot marked X, and a dotted circle as far as the video reaches."""
        cur = self.shown()
        cv = self.relief
        bw, bh = cv.winfo_width(), cv.winfo_height()
        if bw < 50 or bh < 30 or not cur:
            return
        key = (cur["name"], bw, bh)
        if key == self._relief_for:
            return
        self._relief_for = key
        cv.delete("all")
        if not cur.get("built"):
            cv.create_text(S(4), S(12), anchor="nw", fill=FG2, font=MONO, text="not built yet")
            return
        f = scene_facts(cur["name"])
        W, H = f.get("size") or (1, 1)
        scale = min(bw / max(W, 1), bh / max(H, 1))
        pw, ph = max(16, int(W * scale)), max(16, int(H * scale))
        img = contour_relief(cur["name"], pw // 2, ph // 2, light="#2a1d06", dark="#0b0700", line="#7a5410", index="#ffc640")
        if img is None:
            return
        from PIL import Image, ImageTk  # noqa: PLC0415
        self.relief_img = ImageTk.PhotoImage(img.resize((pw, ph), Image.NEAREST))
        cv.create_image(0, 0, image=self.relief_img, anchor="nw")
        cv.create_rectangle(0, 0, pw - 1, ph - 1, outline=RULE)
        px, py = f.get("pilot_xy") or (None, None)
        if px is not None and py is not None:
            x, y = px * scale, (H - py) * scale
            r = (f.get("range_km") or 0) * 1000 * scale
            if 4 < r < min(pw, ph) / 2:              # a ring wider than the map only left dots outside it
                cv.create_oval(x - r, y - r, x + r, y + r, outline=ACC, dash=(2, 4))
            cv.create_rectangle(x - S(8), y - S(9), x + S(8), y + S(9), fill=ACC, outline=BG)
            cv.create_text(x, y, text="X", fill=BG, font=(MONO_F, 10, "bold"))
