"""The launcher's places: the list and the chosen one, without a map of their own.

Until 2 Dec 2026 the launcher had a Swiss map of its own (mapview.py, launcher_tiles.py, about 1 300 lines) that did
what the browser's places page does, with other columns and other words. The places page is the one map now: the
launcher's PLACES tab opens it. What the home, drone, files and settings pages need (the places, which one is chosen)
lives here."""
from __future__ import annotations

import sys
from typing import TYPE_CHECKING

from .common import APP, ROOT, unexpected

if TYPE_CHECKING:
    from .app import Launcher


class Places:
    def __init__(self, app: "Launcher"):
        self.app = app
        self.locs: list = []
        self.selected = app.cfg.get("selected")

    def load_locations(self):
        try:
            sp = APP / ".venv" / "Lib" / "site-packages"   # in case this window was started without the .venv
            if sp.exists() and str(sp) not in sys.path:
                sys.path.append(str(sp))
            from fpv3d.locations import list_locations
            self.locs = sorted((l for l in list_locations(ROOT / "scenes") if "center" in l), key=lambda l: l["name"])
        except Exception as ex:                     # missing libraries etc.: the launcher still opens
            unexpected(ex)
            self.locs = []
        if self.selected not in [l["name"] for l in self.locs]:
            self.selected = None

    def current(self):
        return next((l for l in self.locs if l["name"] == self.selected), None)

    def select(self, name):
        self.selected = name
        self.app.cfg["selected"] = name
