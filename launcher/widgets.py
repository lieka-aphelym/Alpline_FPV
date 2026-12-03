"""The launcher's own widgets: buttons, tooltips, labels that fit, status pills, rail icons and the logo animation."""
from __future__ import annotations

import tkinter as tk
import tkinter.font as tkfont

from fpv3d.brand import APP_NAME

from .common import APP
from .style import ACC, BAD, BG, BG2, BG3, FG, FG2, GREY, MONO, MONO_S, RULE, RULE2, S, SANS


def brand_image(name, px):
    """viewer/brand/<name>-<size>.png closest to px (pre-rendered sizes), or None"""
    sizes = sorted(int(p.stem.rsplit("-", 1)[1]) for p in (APP / "viewer" / "brand").glob(f"{name}-*.png")
                   if p.stem.rsplit("-", 1)[1].isdigit())
    if not sizes:
        return None
    best = min(sizes, key=lambda s: abs(s - px))
    try:
        return tk.PhotoImage(file=str(APP / "viewer" / "brand" / f"{name}-{best}.png"))
    except tk.TclError:
        return None


_CHECK_IMAGES: dict = {}


def _check_images(bg: str):
    """The two faces of a check box, drawn at the screen's scale: Tk's own box stays 13 pixels at 200 %, beside a
    20-pixel text (polish list F9). Off: an empty square; on: the same square holding a yellow block, sharp corners
    as on the pages. The image is wider than the box, so the text that follows keeps a gap."""
    n, gap = S(15), S(8)
    if (bg, n) not in _CHECK_IMAGES:
        faces = []
        for on in (False, True):
            im = tk.PhotoImage(width=n + gap, height=n)
            im.put(bg, to=(0, 0, n + gap, n))
            b = max(1, S(1.5))
            for box in ((0, 0, n, b), (0, n - b, n, n), (0, 0, b, n), (n - b, 0, n, n)):
                im.put(FG2, to=box)
            if on:
                m = max(b + 1, S(4))
                im.put(ACC, to=(m, m, n - m, n - m))
            faces.append(im)
        _CHECK_IMAGES[(bg, n)] = tuple(faces)
    return _CHECK_IMAGES[(bg, n)]


def checkbox(parent, bg=BG, **kw):
    """A check box that scales with the screen (see _check_images); the same options as tk.Checkbutton."""
    off, on = _check_images(bg)
    opts = dict(image=off, selectimage=on, indicatoron=False, compound="left", bg=bg, activebackground=bg, selectcolor=bg,
                fg=FG, activeforeground=FG, font=SANS, bd=0, relief="flat", offrelief="flat", overrelief="flat",
                highlightthickness=0, cursor="hand2", anchor="w", padx=0)
    opts.update(kw)
    return tk.Checkbutton(parent, **opts)


class Btn(tk.Button):
    """A flat [button] in one of three kinds. A switched-off button always looks switched off (grey on dark), also a
    primary one: Tk alone would keep it yellow with unreadable text."""
    def __init__(self, parent, text, cmd, primary=False, small=False, danger=False):
        self.kind = "primary" if primary else "danger" if danger else "normal"
        super().__init__(parent, text=text, command=cmd, font=MONO_S if small else MONO, relief="flat", bd=0,
                         padx=6 if small else 10, pady=1 if small else 4, disabledforeground=GREY,
                         highlightthickness=1)
        self._paint()

    def _paint(self):
        off = str(self["state"]) == "disabled"
        bg, fg, edge = {"primary": (ACC, "#000", ACC), "danger": (BG2, BAD, BAD)}.get(self.kind, (BG2, FG, RULE2))
        if off:
            bg, edge = BG2, RULE
            if not str(self["text"]).strip():          # an emptied button (nothing to do now) leaves no box behind
                bg = edge = self.master.cget("bg")
        hover = ACC if self.kind == "primary" else BAD if self.kind == "danger" else BG3
        super().configure(bg=bg, fg=fg, activebackground=bg if off else hover,
                          activeforeground="#000" if self.kind == "primary" else "#fff" if self.kind == "danger" else FG,
                          highlightbackground=edge, highlightcolor=edge, cursor="arrow" if off else "hand2")

    def configure(self, cnf=None, **kw):
        out = super().configure(cnf, **kw)
        if "state" in kw:
            self._paint()
        return out
    config = configure


class Tip:
    """Small hover tooltip (the explanations live here instead of on the screen). Shows after a short pause, one at a
    time, and checks the mouse itself: it goes away even when the window moves under the mouse (Tk then sends no
    'leave'), on a click, or when its widget is hidden."""
    current = None

    def __init__(self, w, text):
        self.w, self.text, self.top, self.job = w, text, None, None
        for ev, fn in (("<Enter>", self.enter), ("<Leave>", self.hide), ("<ButtonPress>", self.hide),
                       ("<Unmap>", self.hide), ("<Destroy>", self.hide)):
            w.bind(ev, fn, add="+")

    def enter(self, _=None):
        self.cancel()
        self.job = self.w.after(450, self.show)

    def cancel(self):
        if self.job:
            try:
                self.w.after_cancel(self.job)
            except tk.TclError:
                pass
            self.job = None

    def over(self) -> bool:
        try:
            x, y = self.w.winfo_pointerxy()
            wx, wy = self.w.winfo_rootx(), self.w.winfo_rooty()
            return self.w.winfo_viewable() and wx <= x < wx + self.w.winfo_width() and wy <= y < wy + self.w.winfo_height()
        except tk.TclError:
            return False

    def show(self):
        self.job = None
        t = self.text() if callable(self.text) else self.text
        if not t or not self.over():
            return
        if Tip.current and Tip.current is not self:
            Tip.current.hide()
        self.top = tk.Toplevel(self.w); self.top.wm_overrideredirect(True)
        lab = tk.Label(self.top, text=t, font=SANS, fg=FG, bg=BG3, justify="left", wraplength=S(340), padx=S(8), pady=S(5),
                       highlightthickness=1, highlightbackground=RULE)
        lab.pack()
        self.top.update_idletasks()
        x, y = self.w.winfo_rootx(), self.w.winfo_rooty() + self.w.winfo_height() + 4
        if y + self.top.winfo_reqheight() > self.w.winfo_screenheight() - 40:      # no room below: above
            y = self.w.winfo_rooty() - self.top.winfo_reqheight() - 4
        x = min(x, self.w.winfo_screenwidth() - self.top.winfo_reqwidth() - 8)
        self.top.wm_geometry(f"+{x}+{y}")
        Tip.current = self
        self.w.after(250, self.watch)

    def watch(self):
        if not self.top:
            return
        if not self.over():
            self.hide()
            return
        self.w.after(250, self.watch)

    def hide(self, _=None):
        self.cancel()
        if self.top:
            try:
                self.top.destroy()
            except tk.TclError:
                pass
            self.top = None
        if Tip.current is self:
            Tip.current = None


class FitLabel(tk.Label):
    """A label that never makes the window wider: it takes the width the layout gives it and cuts its text with '…'
    (the whole text is in the tooltip). lines=N lets a sentence run onto N lines first; middle=True cuts a path in
    its middle, so its start and the folder's own name stay (polish list F10: a cut sentence read as a fault)."""
    def __init__(self, parent, text="", lines=1, middle=False, **kw):
        kw.setdefault("anchor", "w")
        if lines > 1:
            kw.setdefault("justify", "left")
        super().__init__(parent, width=1, **kw)
        self.lines, self.middle = lines, middle
        self.full = ""
        self._font = tkfont.Font(font=self.cget("font"))
        Tip(self, lambda: self.full if self.cget("text") != self.full else "")
        self.bind("<Configure>", lambda e: self._fit())
        self.set(text)

    def set(self, text, **kw):
        self.full = text
        if kw:
            self.configure(**kw)
            if "font" in kw:
                self._font = tkfont.Font(font=self.cget("font"))
        self._fit()

    def _fit(self):
        w = self.winfo_width() - 2 * int(self.cget("padx") or 0) - 4
        t = self.full
        if w > 8:
            t = self._wrap(t, w) if self.lines > 1 else self._cut(t, w)
        if self.cget("text") != t:
            super().configure(text=t)

    def _cut(self, t, w):
        m = self._font.measure
        if m(t) <= w:
            return t
        if self.middle:
            a, b = t[:len(t) // 2], t[len(t) // 2:]
            while (a or b) and m(a + "…" + b) > w:
                if len(a) >= len(b):
                    a = a[:-1]
                else:
                    b = b[1:]
            return a + "…" + b
        while t and m(t + "…") > w:
            t = t[:-1]
        return t.rstrip() + "…"

    def _wrap(self, t, w):
        """Whole words on up to `lines` lines; what is still left is cut at the end of the last one."""
        out, line = [], ""
        words = t.split(" ")
        for i, word in enumerate(words):
            test = f"{line} {word}" if line else word
            if self._font.measure(test) <= w or not line:
                line = test
                continue
            out.append(line)
            line = word
            if len(out) == self.lines - 1:          # the last line takes the rest, cut if need be
                line = " ".join(words[i:])
                break
        out.append(line)
        return "\n".join(self._cut(x, w) for x in out)


# the pages: key, label, tooltip (in this order in the header or the key bar, F1 to F7: chrome.py)
PAGES = (("home", "home", "The chosen place, big: fly it in 3D (F1)"),
         ("map", "places", "Your places, on the places page (opens in its window)"),
         ("drone", "drone", "Drone and radio on USB: download the blackbox, start a live flight"),
         ("phone", "phone", f"Open {APP_NAME} on your phone (same Wi-Fi or the phone's hotspot)"),
         ("checks", "checks", f"Run {APP_NAME}'s own tests on this computer"),
         ("disk", "files", "Your files: sizes, clean-up / start fresh, backup and restore"),
         ("settings", "settings", "Full / Lite, where pages open, desktop shortcut, your files"))


class LogoAnim:
    """The logo in the top bar: spins up once when the launcher opens, spins steadily while it works (starting the
    server, checking phone access, cleaning the cache). Frames: viewer/brand/anim-*-<size>.png, made from the web logo
    by tools/render_logo_frames.py. Without them the still logo is shown."""
    MS = {"intro": 60, "busy": 70}

    def __init__(self, root, parent, px):
        self.root, self.n_busy, self.mode, self.i, self.job = root, 0, None, 0, None
        self.still = brand_image("logo-dark", px)
        self.frames = {k: self._load(k, px) for k in self.MS}
        self.label = None
        if self.still:
            self.label = tk.Label(parent, image=self.still, bg=BG)
            self.label.pack(side="left", padx=(0, 8))
            root.after(250, self.intro)

    @staticmethod
    def _load(kind, px):
        brand = APP / "viewer" / "brand"
        sizes = [int(p.stem.rsplit("-", 1)[1]) for p in brand.glob(f"anim-{kind}-*.png") if p.stem.rsplit("-", 1)[1].isdigit()]
        if not sizes:
            return []
        n = min(sizes, key=lambda s: abs(s - px))
        try:
            sheet = tk.PhotoImage(file=str(brand / f"anim-{kind}-{n}.png"))
        except tk.TclError:
            return []
        out = []
        for i in range(sheet.width() // n):
            f = tk.PhotoImage(width=n, height=n)
            f.tk.call(f, "copy", sheet, "-from", i * n, 0, (i + 1) * n, n, "-to", 0, 0)
            out.append(f)
        return out

    def intro(self):
        if self.frames["intro"] and self.mode is None:
            self._play("intro")

    def busy(self, on: bool):
        """busy(True) ... busy(False) around work; nested calls are counted. Call from the Tk thread."""
        self.n_busy = max(0, self.n_busy + (1 if on else -1))
        if self.n_busy and self.mode is None and self.frames["busy"]:
            self._play("busy")

    def _play(self, mode):
        self.mode, self.i = mode, 0
        if self.job is None:
            self._tick()

    def _tick(self):
        self.job = None
        if self.label is None or self.mode is None:
            return
        fr = self.frames[self.mode]
        if self.i >= len(fr):                       # the intro ended, or one busy turn ended
            if self.n_busy and self.frames["busy"]:
                self.mode, self.i = "busy", 0
                fr = self.frames["busy"]
            else:
                self.mode = None
                self.label.configure(image=self.still)
                return
        self.label.configure(image=fr[self.i])
        self.i += 1
        self.job = self.root.after(self.MS[self.mode], self._tick)
