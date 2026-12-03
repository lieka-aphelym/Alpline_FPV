"""The window's frame around the pages (H5 of the design canvas "Places and launcher", chosen 30 Nov 2026):

    game      one bar on top (the logo and name, the pages as words, the open one underlined in yellow), and under it
              a strip of states, each with its own label and a square that is filled when all is well: server,
              internet, drone on USB, radio on USB, phone, last backup. [stop] sits in the server's cell.
    terminal  the same states on the top line as "name value" columns, and the pages as a bar of function keys along
              the bottom, F1 to F7, the open one in brackets; a turning character instead of the logo shows when the
              launcher works

The states used to be two small pills in a corner ("server off, full"): the field test showed one has to see at a
glance whether the radio is there and the flights are saved, so every state got its place.

build_chrome() puts it in the window and returns the frame the pages go in. It gives the launcher what the pages
already use: app.logo.busy(), app.server_pill / app.net_pill.set(), app.stop_btn, and the new app.drone_cell,
app.radio_cell, app.phone_cell, app.backup_cell (each .set(text, colour), colour None = not there or off);
set_tab() and set_badge() follow the open page and the dots (drone plugged in, phone sharing, checks)."""
from __future__ import annotations

import tkinter as tk

from fpv3d.brand import APP_NAME

from .style import ACC, BG, BG2, COND, FG, FG2, GREY, MONO, MONO_B, RULE, S, TERMINAL
from .widgets import LogoAnim, PAGES, Tip

TAB_WORDS = {"home": "Home", "map": "Places", "drone": "Drone", "phone": "Phone", "checks": "Checks", "disk": "Files",
             "settings": "Settings"}
SERVER_TIP = "The local server shows the 3D viewer and the places page. It starts when you open one and stops with this window."
NET_TIP = "Internet is used for the map background, new downloads and place search. Built places open in 3D without it."
CELLS = (("server", "Server", SERVER_TIP), ("net", "Internet", NET_TIP),
         ("drone", "Drone USB", "A Betaflight drone plugged in by USB: its blackbox can be copied (Drone page)."),
         ("radio", "Radio USB", "The radio plugged in by USB (USB Serial / VCP): for a live flight."),
         ("phone", "Phone", f"{APP_NAME} on your phone, over the same Wi-Fi or the phone's hotspot (Phone page)."),
         ("backup", "Backup", "The last backup of your places and flights (Files page). One is made each week by itself."))


class StatusCell(tk.Frame):
    """One state of the game look's strip: its label in small capitals, then a square and the value. The square is
    filled in the colour given, empty when the colour is None (not there, off)."""
    def __init__(self, parent, label, tip=None):
        super().__init__(parent, bg=BG2)
        tk.Label(self, text=label.upper(), font=(COND[0], 9), fg=FG2, bg=BG2, anchor="w").pack(fill="x", padx=S(14), pady=(S(8), 0))
        row = tk.Frame(self, bg=BG2)
        row.pack(fill="x", padx=S(14), pady=(S(2), S(8)))
        self.dot = tk.Canvas(row, width=S(11), height=S(11), bg=BG2, highlightthickness=0)
        self.dot.pack(side="left", padx=(0, S(7)))
        self.val = tk.Label(row, font=MONO, fg=FG2, bg=BG2, anchor="w")
        self.val.pack(side="left", fill="x", expand=True)
        self.row = row
        if tip:
            Tip(self, tip)

    def set(self, text, color=None):
        self.val.configure(text=text, fg=FG if color else FG2)
        d, n = self.dot, S(10)
        d.delete("all")
        d.create_rectangle(1, 1, n, n, fill=color or BG2, outline=color or GREY, width=1 if color else S(2))


class TermCell:
    """One state on the terminal look's top line: "name value", the value bright when all is well."""
    def __init__(self, parent, label, chars, tip=None):
        tk.Label(parent, text="│", font=MONO, fg=GREY, bg=BG).pack(side="left", padx=(S(8), S(8)))
        tk.Label(parent, text=label, font=MONO, fg=GREY, bg=BG).pack(side="left", padx=(0, S(6)))
        self.val = tk.Label(parent, font=MONO, fg=FG2, bg=BG, width=chars, anchor="w")
        self.val.pack(side="left")
        if tip:
            Tip(self.val, tip)

    def set(self, text, color=None):
        n = int(self.val.cget("width"))
        self.val.configure(text=text if len(text) <= n else text[:n - 1] + "…", fg=ACC if color else FG2)


class Spinner:
    """The terminal look's stand-in for the turning logo: busy(True) ... busy(False), counted like LogoAnim."""
    FRAMES = "|/-\\"

    def __init__(self, root, label):
        self.root, self.label, self.n, self.i, self.job = root, label, 0, 0, None

    def busy(self, on: bool):
        self.n = max(0, self.n + (1 if on else -1))
        if self.n and self.job is None:
            self._tick()

    def _tick(self):
        self.job = None
        if not self.n:
            self.label.configure(text=" ")
            return
        self.label.configure(text=self.FRAMES[self.i % len(self.FRAMES)])
        self.i += 1
        self.job = self.root.after(120, self._tick)


def build_chrome(app, root):
    """The header, the states (and the terminal's key bar) around a stage for the pages; returns the stage."""
    root.columnconfigure(0, weight=1)
    root.rowconfigure(3, weight=1)
    app.tabs = {}
    top = tk.Frame(root, bg=BG, height=S(56 if not TERMINAL else 40))
    top.grid(row=0, column=0, sticky="ew"); top.pack_propagate(False)
    tk.Frame(root, bg=RULE, height=1).grid(row=1, column=0, sticky="ew")
    stage = tk.Frame(root, bg=BG)
    stage.grid(row=3, column=0, sticky="nsew")
    stage.rowconfigure(0, weight=1); stage.columnconfigure(0, weight=1)
    (_terminal_bars if TERMINAL else _game_bar)(app, root, top)
    app.server_pill, app.net_pill = app.server_cell, app.net_cell
    for c in ("net", "drone", "radio", "phone", "backup"):
        getattr(app, f"{c}_cell").set("…", None)
    return stage


def _stop_button(app, parent):
    app.stop_btn = app.button(parent, "[stop]", app.stop, small=True)
    Tip(app.stop_btn, "Stop the local server (closing this window does it too).")
    return app.stop_btn


def _game_bar(app, root, top):
    app.logo = LogoAnim(root, top, S(28))
    if app.logo.label:
        app.logo.label.pack_configure(padx=(S(16), S(8)))
    tk.Label(top, text=APP_NAME.upper(), font=(COND[0], 17), fg=FG, bg=BG).pack(
        side="left", padx=(0 if app.logo.label else S(16), S(22)))
    for key, _, tip in PAGES:
        it = tk.Frame(top, bg=BG, cursor="hand2")
        it.pack(side="left", fill="y", padx=(0, S(2)))
        row = tk.Frame(it, bg=BG)
        row.pack(side="top", fill="both", expand=True, padx=S(11))
        lab = tk.Label(row, text=TAB_WORDS[key].upper(), font=(COND[0], 13), fg=FG2, bg=BG)
        lab.pack(side="left")
        dot = tk.Canvas(row, width=S(8), height=S(8), bg=BG, highlightthickness=0)
        dot.pack(side="left", padx=(S(3), 0))
        line = tk.Frame(it, bg=BG, height=S(3))
        line.pack(side="bottom", fill="x")
        for w in (it, row, lab, dot):
            w.bind("<Button-1>", lambda e, k=key: app.show_page(k))
        Tip(it, tip)
        app.tabs[key] = dict(lab=lab, line=line, dot=dot)
    # the strip of states, under the bar, the width of the window
    strip = tk.Frame(root, bg=RULE)
    strip.grid(row=2, column=0, sticky="ew")
    for i, (key, label, tip) in enumerate(CELLS):
        strip.columnconfigure(i, weight=1, uniform="cell")
        cell = StatusCell(strip, label, tip)
        cell.grid(row=0, column=i, sticky="nsew", padx=(0 if i == 0 else 1, 0), pady=(0, 2))
        setattr(app, f"{key}_cell", cell)
    _stop_button(app, app.server_cell.row).pack(side="right")


def _terminal_bars(app, root, top):
    try:
        from fpv3d import __version__ as ver
    except ImportError:
        ver = ""
    spin = tk.Label(top, text=" ", font=MONO_B, fg=ACC, bg=BG, width=2)
    spin.pack(side="left", padx=(S(12), 0))
    app.logo = Spinner(root, spin)
    tk.Label(top, text=f"{APP_NAME.upper()} {ver}", font=MONO_B, fg=ACC, bg=BG).pack(side="left", padx=(0, S(4)))
    widths = {"server": 16, "net": 7, "drone": 10, "radio": 9, "phone": 8, "backup": 11}
    for key, _, tip in CELLS:
        setattr(app, f"{key}_cell", TermCell(top, key, widths[key], tip))
    _stop_button(app, top).pack(side="right", padx=(S(6), S(14)))
    # the function keys along the bottom: click or press them
    bar = tk.Frame(root, bg=FG)
    bar.grid(row=4, column=0, sticky="ew")
    for i, (key, _, tip) in enumerate(PAGES):
        lab = tk.Label(bar, font=MONO, fg=BG, bg=FG, cursor="hand2", padx=S(6), pady=S(2))
        lab.pack(side="left")
        lab.bind("<Button-1>", lambda e, k=key: app.show_page(k))
        Tip(lab, tip)
        app.tabs[key] = dict(lab=lab, fkey=f"F{i + 1}", word=TAB_WORDS[key].lower(), badge=False)
    tk.Label(bar, text="ctrl+f search  ", font=MONO, fg=BG, bg=FG).pack(side="right")


def set_tab(app, key):
    """Show which page is open."""
    for k, t in app.tabs.items():
        on = k == key
        if TERMINAL:
            t["on"] = on
            _term_text(t)
        else:
            t["lab"].configure(fg=FG if on else FG2)
            t["line"].configure(bg=ACC if on else BG)


def set_badge(app, key, col):
    """A dot next to a page's name (game) or a * after its key (terminal): something there wants a look."""
    t = app.tabs.get(key)
    if not t:
        return
    if TERMINAL:
        t["badge"] = bool(col)
        _term_text(t)
        return
    t["dot"].delete("all")
    if col:
        r = S(3)
        t["dot"].create_oval(S(4) - r, S(4) - r, S(4) + r, S(4) + r, fill=col, outline="")


def _term_text(t):
    txt = f"{t['fkey']} {t['word']}{'*' if t.get('badge') else ''}"
    t["lab"].configure(text=f"[{txt}]" if t.get("on") else f" {txt} ", font=MONO_B if t.get("on") else MONO)
