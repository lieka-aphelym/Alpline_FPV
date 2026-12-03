"""Colours, fonts and screen scaling of the launcher, in its two looks (settings key "look", read once at start):

    game      the viewer's dark theme (viewer/css/theme.css), pictures first
    terminal  one amber colour on near-black, everything in monospace (like the amber start-up screen)

Every page imports these names, so the look is fixed for the life of the window: switching it in the settings
restarts the launcher (settings.py). ALPLINE_LOOK in the environment overrides the setting (tests)."""
from __future__ import annotations

import json
import os
import sys


def _look() -> str:
    if os.environ.get("ALPLINE_LOOK") in ("game", "terminal"):
        return os.environ["ALPLINE_LOOK"]
    try:
        from fpv3d import paths
        return json.loads((paths.DATA / "launcher.json").read_text(encoding="utf-8")).get("look", "game")
    except Exception:                                      # noqa: BLE001  (no settings yet: the default look)
        return "game"


# Font families per system. Windows has Consolas, Segoe UI and Bahnschrift; a Raspberry Pi or another Linux has the
# DejaVu family (installed with nearly every desktop); a Mac has Menlo and Helvetica. Without this, Tk falls back to a
# font that is not monospaced and the terminal look's columns no longer line up.
if sys.platform.startswith("win"):
    MONO_F, SANS_F, COND_F = "Consolas", "Segoe UI", "Bahnschrift SemiBold Condensed"
elif sys.platform == "darwin":
    MONO_F, SANS_F, COND_F = "Menlo", "Helvetica Neue", "Helvetica Neue"
else:
    MONO_F, SANS_F, COND_F = "DejaVu Sans Mono", "DejaVu Sans", "DejaVu Sans Condensed"

LOOK = _look()
LOOK = LOOK if LOOK in ("game", "terminal") else "game"
TERMINAL = LOOK == "terminal"

if TERMINAL:
    BG, BG2, BG3, FG, FG2, RULE, ACC = "#0b0700", "#150e03", "#231808", "#f2a900", "#c08a1e", "#4a3410", "#ffc640"
    OK, WARN, BAD = "#ffd27a", "#ff8c1a", "#ff5c4d"         # one colour family: bright, orange, red
    GREY, RULE2 = "#8a6418", "#6b4a12"
    SANS = (MONO_F, 10)
else:
    # colours of the viewer's three modes (viewer/css/modes.css): near-black with a hint of green, yellow for what is chosen
    BG, BG2, BG3, FG, FG2, RULE, ACC = "#070907", "#0e120e", "#151c14", "#e8eee5", "#a3ae9f", "#2e372d", "#ffd23f"
    OK, WARN, BAD = "#5be37d", "#ffb020", "#ff6a57"      # the same three status colours as the pages
    GREY, RULE2 = "#6e7a6c", "#5a6656"                   # GREY: quiet text; RULE2: control borders
    SANS = (SANS_F, 10)
MONO = (MONO_F, 10)
MONO_S = (MONO_F, 9)                             # notes, pills, small buttons (the smallest text there is)
MONO_B = (MONO_F, 10, "bold")
COND = (COND_F, 10)       # the pages' condensed capitals (Windows 10 and later)
UI = 1.0                                             # screen scaling (1.5 on a 150 % Windows display), set at start


def S(v: float) -> int:
    """pixel size scaled for the screen (fonts in points scale by themselves)"""
    return round(v * UI)
