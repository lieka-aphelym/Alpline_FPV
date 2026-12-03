"""The drone page: drone and radio on USB, blackbox download, battery packs, live flight."""
from __future__ import annotations

import os
import re
import subprocess
import threading
import time
import tkinter as tk
from tkinter import ttk

from fpv3d import paths
from fpv3d.brand import APP_NAME

from .common import APP, ROOT, unexpected
from .style import ACC, BAD, BG, BG2, FG, FG2, MONO, MONO_B, MONO_F, MONO_S, OK, RULE, S, SANS, SANS_F, TERMINAL, WARN
from .widgets import FitLabel, Tip, checkbox


class DronePage:
    """Mixed into Launcher (launcher/app.py): methods only, they share its self."""

    # ------------------------------------------------------------ drone page (USB)
    BB_INTRO = (f"Plug the drone in with its USB cable (no battery needed). {APP_NAME} finds a Betaflight flight controller "
                "by itself and can copy its blackbox: every flight with GPS is added to the place where it took off. "
                "Close Betaflight Configurator first (it holds the port).")

    def build_drone_page(self, parent):
        """The same parts in both looks (the code below only fills them in): what is on USB, the download and its
        log, the radio for live flight, the battery packs. Game look: a big card for the drone with its two actions,
        the radio and the packs beside it (H4 of the design canvas). Terminal look: boxes of lines, actions on keys."""
        self.bb_labels = ("[downloading…]", "[download blackbox]") if TERMINAL else ("DOWNLOADING…", "↓  DOWNLOAD BLACKBOX")
        (self._drone_terminal if TERMINAL else self._drone_game)(parent)
        self.bb_log.tag_configure("ok", foreground=OK)
        self.bb_log.tag_configure("bad", foreground=BAD)
        self.bb_log.insert("end", "The download's progress shows here.")
        self.bb_log.configure(state="disabled")
        self.show_packs()
        self.show_devices()

    def _bb_checkbox(self, parent):
        self.bb_here = tk.BooleanVar(value=False)
        bg = parent.cget("bg")
        self.bb_here_cb = checkbox(parent, bg=bg, variable=self.bb_here)
        Tip(self.bb_here_cb, "Off: each flight goes to the place whose map contains its take-off point.")
        return self.bb_here_cb

    def _bb_logbox(self, parent, height):
        box = tk.Frame(parent, bg=RULE, padx=1, pady=1)
        self.bb_log = tk.Text(box, height=height, font=MONO_S, fg=FG2, bg=BG2, bd=0, relief="flat", wrap="word",
                              padx=S(8), pady=S(6), highlightthickness=0, cursor="arrow")
        self.bb_log.pack(fill="both", expand=True)
        return box

    def _drone_game(self, parent):
        outer = tk.Frame(parent, bg=BG)
        outer.pack(fill="both", expand=True, padx=S(28), pady=S(20))
        tk.Label(outer, text="Drone", font=(SANS_F, 26, "bold"), fg=FG, bg=BG, anchor="w").pack(fill="x")
        tk.Label(outer, text=self.BB_INTRO, font=SANS, fg=FG2, bg=BG, anchor="w", justify="left",
                 wraplength=S(900)).pack(fill="x", pady=(S(2), S(16)))
        grid = tk.Frame(outer, bg=BG)
        grid.pack(fill="both", expand=True)
        grid.columnconfigure(0, weight=3, uniform="c")
        grid.columnconfigure(1, weight=2, uniform="c")
        grid.rowconfigure(1, weight=1)

        def card(r, c, title=None):
            f = tk.Frame(grid, bg=BG2, highlightthickness=1, highlightbackground=RULE, padx=S(20), pady=S(16))
            f.grid(row=r, column=c, sticky="nsew", padx=(0, S(16)) if c == 0 else 0, pady=(0, S(16)))
            if title:
                tk.Label(f, text=title, font=(MONO_F, 9, "bold"), fg=FG2, bg=BG2, anchor="w").pack(fill="x", pady=(0, S(6)))
            return f
        d = card(0, 0)
        self.drone_lab = FitLabel(d, font=(MONO_F, 11, "bold"), fg=FG2, bg=BG2)
        self.drone_lab.pack(fill="x")
        self.drone_info = FitLabel(d, font=(SANS_F, 15, "bold"), fg=FG, bg=BG2)
        self.drone_info.pack(fill="x", pady=(S(6), S(10)))
        self._bb_checkbox(d).pack(fill="x", pady=(0, S(14)))
        row = tk.Frame(d, bg=BG2)
        row.pack(fill="x")
        self.bb_btn = self.button(row, self.bb_labels[1], self.download_blackbox, primary=True)
        self.bb_btn.configure(font=(MONO_F, 12, "bold"), padx=S(18), pady=S(8))
        self.bb_btn.pack(side="left")
        self.live_btn = self.button(row, "●  FLY LIVE IN 3D", self.open_live)
        self.live_btn.configure(font=(MONO_F, 12, "bold"), padx=S(18), pady=S(8))
        self.live_btn.pack(side="left", padx=(S(10), 0))
        Tip(self.live_btn, "Opens the selected place in 2 Fly: pick the radio's port there and connect.")
        r = card(0, 1, "RADIO ON USB")
        self.radio_lab = FitLabel(r, font=(MONO_F, 11, "bold"), fg=FG2, bg=BG2)
        self.radio_lab.pack(fill="x")
        self.radio_info = FitLabel(r, font=SANS, fg=FG2, bg=BG2, lines=3)
        self.radio_info.pack(fill="x", pady=(S(4), 0))
        lg = tk.Frame(grid, bg=BG)
        lg.grid(row=1, column=0, sticky="nsew", padx=(0, S(16)))
        tk.Label(lg, text="LAST DOWNLOAD", font=(MONO_F, 9, "bold"), fg=FG2, bg=BG, anchor="w").pack(fill="x", pady=(0, S(6)))
        self._bb_logbox(lg, 8).pack(fill="both", expand=True)
        b = card(1, 1, "BATTERY PACKS")
        self.packs_lab = FitLabel(b, font=SANS, fg=FG, bg=BG2, lines=3)
        self.packs_lab.pack(fill="x", pady=(0, S(10)))
        btn = self.button(b, "[battery packs]", lambda: self.open("/viewer/packs.html"))
        btn.pack(anchor="w")
        Tip(btn, "Every pack's health over time, how long it lasts at your flying, the flights without a pack, the charger check.")

    def _drone_terminal(self, parent):
        col = self.page_frame(parent, "DRONE ON USB", self.BB_INTRO, width=760)
        self.drone_lab = FitLabel(col, font=MONO_B, fg=FG2, bg=BG)
        self.drone_lab.pack(fill="x")
        self.drone_info = FitLabel(col, font=MONO, fg=FG2, bg=BG)
        self.drone_info.pack(fill="x", pady=(S(2), S(6)))
        self._bb_checkbox(col).pack(fill="x")
        keys = tk.Frame(col, bg=BG)
        keys.pack(fill="x", pady=(S(8), S(6)))
        self.bb_btn = self.button(keys, self.bb_labels[1], self.download_blackbox, primary=True)
        self.bb_btn.pack(side="left")
        tk.Label(keys, text="  [b]      [l] live flight in 3d    [p] battery packs", font=MONO, fg=ACC, bg=BG).pack(side="left")
        self._bb_logbox(col, 8).pack(fill="x", pady=(0, S(14)))
        self.section("RADIO ON USB", col)
        self.radio_lab = FitLabel(col, font=MONO_B, fg=FG2, bg=BG)
        self.radio_lab.pack(fill="x")
        self.radio_info = FitLabel(col, font=MONO, fg=FG2, bg=BG, lines=2)
        self.radio_info.pack(fill="x", pady=(S(2), S(6)))
        self.live_btn = self.button(col, "[live flight in 3d]", self.open_live)
        self.live_btn.pack(anchor="w", pady=(0, S(14)))
        self.section("BATTERY PACKS", col)
        self.packs_lab = FitLabel(col, font=MONO, fg=FG2, bg=BG, lines=2)
        self.packs_lab.pack(fill="x")

        def key(e, act):
            if self.cfg.get("page") == "drone" and not isinstance(e.widget, (tk.Entry, tk.Text)):
                act()
        self.root.bind("<KeyPress-b>", lambda e: key(e, self.bb_btn.invoke), add="+")
        self.root.bind("<KeyPress-l>", lambda e: key(e, self.live_btn.invoke), add="+")
        self.root.bind("<KeyPress-p>", lambda e: key(e, lambda: self.open("/viewer/packs.html")), add="+")

    def show_packs(self):
        """The line under BATTERY PACKS; read in the background (it grows with every flight)."""
        def work():
            none = 0
            try:
                from fpv3d import battery
                o = battery.overview(ROOT)
                none = sum(1 for f in o["flights"] if not f.get("pack"))
                flagged = [p["name"] for p in o["packs"] if p["flags"] and not p.get("retired")]
                text = (f"{len(o['packs'])} pack(s), {len(o['flights'])} flight(s) with battery data"
                        + (f", {none} without a pack" if none else "")
                        + (f". Check: {', '.join(flagged)}" if flagged else ""))
            except Exception as ex:                      # noqa: BLE001 - the page works without it
                unexpected(ex)
                text = f"battery data not readable ({ex.__class__.__name__})"

            def show():
                self.packs_lab.set(text)
                self.packless = none                     # the home page's "to do": flights without a pack
                self.home.refresh()
            try:
                self.root.after(0, show)
            except Exception:                            # noqa: BLE001 - the window is closing
                pass
        threading.Thread(target=work, daemon=True).start()

    def start_device_watch(self):
        try:
            from serial.tools import list_ports  # noqa: F401
        except Exception as ex:
            unexpected(ex)
            self.drone_lab.set("USB detection needs the pyserial library (pip install pyserial)")
            self.bb_btn.configure(state="disabled"); self.live_btn.configure(state="disabled")
            return
        threading.Thread(target=self._watch_devices, daemon=True).start()

    def _watch_devices(self):
        """Every few seconds: which USB serial devices are plugged in (fpv3d/devices.py decides what each one is)."""
        import serial
        from serial.tools import list_ports
        from fpv3d.devices import Watcher
        try:
            from fpv3d.blackbox import probe
        except Exception as ex:
            unexpected(ex)
            probe = lambda dev: None

        def can_open(dev):
            serial.Serial(dev, 115200, timeout=0.05).close()
            return True
        w = Watcher(can_open, probe)
        while True:
            try:
                ports = [(p.device, p.hwid or "", p.description or "") for p in list_ports.comports()]
            except Exception as ex:
                unexpected(ex)
                ports = []
            changed, drones = w.update(ports, paused=self.bb_proc is not None)
            for d in drones:
                self.root.after(0, lambda d=d: self.say(f"drone plugged in: {d['board']}, {d['firmware']}; "
                                                        "see the drone page to download its blackbox", "ok"))
            if changed:
                snap = {k: dict(v) for k, v in w.known.items()}
                self.root.after(0, lambda s=snap: self._devices_changed(s))
            time.sleep(2.5)

    def _devices_changed(self, devs):
        self.devices = devs
        self.show_devices()
        self.draw_badge("drone")

    def show_devices(self):
        drones = [d for d in self.devices.values() if d["kind"] == "drone"]
        radios = [d for d in self.devices.values() if d["kind"] == "radio"]
        busy = [d for d in self.devices.values() if d["kind"] == "busy"]
        if drones:
            from fpv3d.devices import drone_text
            title, detail = drone_text(drones[0])
            self.drone_lab.set(title, fg=OK)
            self.drone_info.set(detail)
        else:
            self.drone_lab.set("○ no drone on USB", fg=FG2)
            self.drone_info.set(f"{', '.join(b['port'] for b in busy)} in use by another program (Betaflight Configurator?)"
                                if busy else "plug it in: it shows here within a few seconds")
        running = self.bb_proc is not None
        self.bb_btn.configure(state="normal" if drones and not running else "disabled",
                              text=self.bb_labels[0] if running else self.bb_labels[1])
        cur = self.map.current() if hasattr(self, "map") else None
        self.bb_here_cb.configure(text=f"add every flight to {cur.get('title') or cur['name']}" if cur
                                  else "add every flight to the selected place",
                                  state="normal" if cur else "disabled")
        if radios:
            r = radios[0]
            self.radio_lab.set(f"● radio on {r['port']}", fg=ACC)
            self.radio_info.set(f"{r['name']}" + (f" (+{len(radios) - 1} more USB serial)" if len(radios) > 1 else ""))
        else:
            self.radio_lab.set("○ no radio on USB", fg=FG2)
            self.radio_info.set("connect the radio by USB and choose USB Serial (VCP) on it, for live flight")
        self.live_btn.configure(state="normal" if cur and cur.get("built") else "disabled")
        # the states strip at the top of the window
        if hasattr(self, "drone_cell"):
            self.drone_cell.set(drones[0].get("board") or "plugged in" if drones else "port in use" if busy else "none",
                                OK if drones else WARN if busy else None)
            self.radio_cell.set(f"on {radios[0]['port']}" if radios else "none", OK if radios else None)

    def bb_write(self, line, tag=None):
        self.bb_log.configure(state="normal")
        self.bb_log.insert("end", line + "\n", tag or ())
        self.bb_log.see("end")
        self.bb_log.configure(state="disabled")

    def download_blackbox(self):
        drones = [d for d in self.devices.values() if d["kind"] == "drone"]
        if not drones or self.bb_proc is not None:
            return
        args = paths.cli_cmd(unbuffered=True) + ["--scenes", str(ROOT / "scenes"), "--cache", str(ROOT / "cache"),
                                                  "blackbox", "--port", drones[0]["port"]]
        cur = self.map.current()
        if self.bb_here.get() and cur:
            args += ["--location", cur["name"]]
        self.bb_log.configure(state="normal"); self.bb_log.delete("1.0", "end"); self.bb_log.configure(state="disabled")
        env = {**os.environ, "PYTHONIOENCODING": "utf-8",
               "PYTHONPATH": os.pathsep.join(filter(None, [str(APP), os.environ.get("PYTHONPATH")]))}
        try:
            self.bb_proc = subprocess.Popen(args, cwd=str(ROOT), stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
                                            encoding="utf-8", errors="replace", env=env,
                                            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        except OSError as ex:
            self.bb_write(f"could not start: {ex}", "bad")
            return
        self.logo.busy(True)
        self.show_devices()

        self.bb_bats = []

        def read():
            added = 0
            for line in self.bb_proc.stdout:
                line = line.rstrip()
                if not line:
                    continue
                if line.startswith("ADDED "):
                    added += 1
                    continue
                if line.startswith("BATTERY "):
                    self.bb_bats.append(line[8:].strip())
                    continue
                tag = "ok" if "→ added" in line or line.startswith("done:") else \
                      "bad" if re.search(r"^(No |The |error|Traceback)|could not", line) else None
                self.root.after(0, lambda l=line, t=tag: self.bb_write(l, t))
            code = self.bb_proc.wait()
            self.root.after(0, lambda: self._bb_done(code, added))
        threading.Thread(target=read, daemon=True).start()

    def _bb_done(self, code, added):
        self.bb_proc = None
        self.logo.busy(False)
        self.show_devices()
        self.check_offline(quiet=True)
        if code == 0:
            self.say(f"{added} flight(s) added: unplug the drone" if added else "no new flights: unplug the drone",
                     "ok" if added else "info")
            if self.bb_bats:
                self.ask_pack(self.bb_bats)
        else:
            self.say("blackbox download stopped: see the drone page", "bad")
        self.show_packs()

    def ask_pack(self, fids):
        """After a download: which pack flew these flights? (one choice for all; changeable per flight later)"""
        from fpv3d import battery
        o = battery.overview(ROOT)
        packs = [p for p in o["packs"] if not p.get("retired")]
        w = tk.Toplevel(self.root, bg=BG)
        w.title(f"{APP_NAME}: which pack?")
        w.transient(self.root)
        w.resizable(False, False)
        f = tk.Frame(w, bg=BG, padx=S(16), pady=S(14)); f.pack(fill="both")
        tk.Label(f, text=f"Which pack did you fly? ({len(fids)} flight(s) with battery data)", font=MONO_B,
                 fg=FG, bg=BG, anchor="w").pack(fill="x")
        tk.Label(f, text=f"{APP_NAME} then follows each pack's health and how long it lasts. You can change it per flight on the packs page.",
                 font=SANS, fg=FG2, bg=BG, anchor="w", justify="left", wraplength=S(420)).pack(fill="x", pady=(S(2), S(8)))
        names = [f"{p['name']}, {p['cells']}S {p['capacity']} {p['chem_label']}" for p in packs] + ["+ new pack…"]
        choice = tk.StringVar(value=next((n for p, n in zip(packs, names) if p["id"] == o.get("last_pack")), names[0]))
        cb = ttk.Combobox(f, textvariable=choice, values=names, state="readonly", width=34); cb.pack(anchor="w")
        newf = tk.Frame(f, bg=BG)
        name_v, cells_v, cap_v = tk.StringVar(value=f"pack {len(o['packs']) + 1}"), tk.StringVar(value="6"), tk.StringVar(value="1300")
        for lab, var, wd in (("name", name_v, 14), ("cells", cells_v, 3), ("mAh", cap_v, 6)):
            tk.Label(newf, text=lab, font=SANS, fg=FG2, bg=BG).pack(side="left", padx=(0, S(4)))
            tk.Entry(newf, textvariable=var, width=wd, bg=BG2, fg=FG, insertbackground=FG, relief="flat").pack(side="left", padx=(0, S(10)))
        chems = list(battery.CHEM)
        chem_v = tk.StringVar(value=battery.CHEM["lipo"]["label"])
        ttk.Combobox(newf, textvariable=chem_v, values=[battery.CHEM[k]["label"] for k in chems], state="readonly", width=8).pack(side="left")
        msg = tk.Label(f, text="", font=SANS, fg=BAD, bg=BG, anchor="w")

        def sync(*_):
            newf.pack(anchor="w", pady=(S(8), 0)) if choice.get().startswith("+") else newf.pack_forget()
        cb.bind("<<ComboboxSelected>>", sync); sync()
        btns = tk.Frame(f, bg=BG); btns.pack(fill="x", pady=(S(12), 0), side="bottom")
        msg.pack(fill="x", side="bottom")

        def save():
            try:
                if choice.get().startswith("+"):
                    kind = next(k for k in chems if battery.CHEM[k]["label"] == chem_v.get())
                    pid = battery.save_pack(dict(name=name_v.get(), cells=cells_v.get(), capacity=cap_v.get(), chemistry=kind), ROOT)["id"]
                else:
                    pid = packs[names.index(choice.get())]["id"]
                battery.assign(fids, pid, ROOT)
            except (ValueError, KeyError) as ex:
                msg.configure(text=str(ex))
                return
            w.destroy()
            self.show_packs()
            self.say("pack saved for the new flights", "ok")
        self.button(btns, "[save]", save, primary=True).pack(side="left")
        self.button(btns, "[not now]", w.destroy).pack(side="left", padx=(S(8), 0))
        w.update_idletasks()
        w.geometry(f"+{self.root.winfo_rootx() + S(120)}+{self.root.winfo_rooty() + S(120)}")
        w.grab_set()

    def open_live(self):
        cur = self.map.current()
        if cur and cur.get("built"):
            self.open(f"/viewer/?scene={cur['name']}&tab=fly")
