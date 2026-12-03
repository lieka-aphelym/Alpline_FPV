"""Memoised terrain: every 1 km tile is downloaded once and resampled once
per level of detail, then reused by every scene / location that touches it.

The provider-specific part (catalogue, downloads, file names) is the TerrainSource (sources.py). The layout below
is swisstopo's, in the cache folder itself; any other source gets the same layout under cache/<source name>/.

cache/
  ch.swisstopo.swissalti3d/...tif        raw downloads (kept so new resolutions need no download)
  lod/<kind>/<res>m/<E>-<N>.npy          elevation tile resampled to <res> m (float32)
  lod/ortho/<res>m/<E>-<N>.jpg           aerial photo tile at <res> m (RGB, JPEG q92)
  lod/<kind>/<res>m/<E>-<N>.none         marker: this source has no data there (swisstopo: outside Switzerland)
  lod/<kind>/<res>m/_index.json          which swisstopo item / year each tile came from

Once a tile is in lod/ the build needs no network at all, so prefetched areas work offline.
"""
from __future__ import annotations

import json
import shutil
import sys
import time
from pathlib import Path
from typing import Dict, List, Optional, Tuple

import numpy as np
import rasterio
from PIL import Image
from rasterio.transform import from_origin
from rasterio.warp import Resampling, reproject

from . import progress, sources
from .geo import Grid

_INVENTORY: dict = {}   # cache folder -> (folder signature, inventory as JSON): see TileCache.inventory
TILE = 1000  # cache tiles are 1 x 1 km on the kilometre grid of the source's coordinate system (LV95 for swisstopo)

# The Swiss grid, spelled out, for warping data that comes in another system (the worldwide sources) onto it.
# Named as "EPSG:2056" the warper left bands of a tile empty south of Switzerland (seen around Mont Blanc, LV95
# N 1072-1073 km), although every single point converts fine and to the same place with both spellings.
_WARP_CRS = {"EPSG:2056": "+proj=somerc +lat_0=46.9524055555556 +lon_0=7.43958333333333 +k_0=1 +x_0=2600000 +y_0=1200000 "
                          "+ellps=bessel +towgs84=674.374,15.056,405.346,0,0,0,0 +units=m +no_defs"}


def _same_crs(file_crs, crs: str) -> bool:
    """Is the file already on the grid `crs` (swisstopo's own files)? Then nothing needs converting."""
    try:
        return file_crs is None or f"EPSG:{file_crs.to_epsg()}" == crs
    except Exception:
        return False


KIND_RESAMPLING = {
    "dtm": Resampling.average,   # bare ground: smooth average
    "dsm": Resampling.max,       # surface: keep tree tops / roofs, they block the signal
    "ortho": Resampling.average,
}


def log(msg):
    print(msg, file=sys.stderr, flush=True)


def _res_dir(res: float) -> str:
    return f"{res:g}m"


def tile_keys(grid: Grid) -> List[Tuple[int, int]]:
    e0, e1 = int(np.floor(grid.min_e / TILE)), int(np.ceil(grid.max_e / TILE))
    n0, n1 = int(np.floor(grid.min_n / TILE)), int(np.ceil(grid.max_n / TILE))
    return [(e, n) for e in range(e0, e1) for n in range(n0, n1)]


class TileCache:
    def __init__(self, root: Path, source: Optional[sources.TerrainSource] = None):
        self.root = Path(root)
        self.source = source or sources.default()
        # swisstopo keeps the cache folder itself (caches made before sources existed); others get cache/<name>/
        self.base = self.root / self.source.cache_prefix if self.source.cache_prefix else self.root

    # ------------------------------------------------------------ paths
    def lod_dir(self, kind: str, res: float) -> Path:
        return self.base / "lod" / kind / _res_dir(res)

    def _raw_dirs(self) -> Dict[str, Path]:
        return {kind: self.source.raw_dir(self.root, kind) for kind in self.source.kinds}

    def tile_path(self, kind: str, res: float, key) -> Path:
        ext = ".jpg" if kind == "ortho" else ".npy"
        return self.lod_dir(kind, res) / f"{key[0]}-{key[1]}{ext}"

    def _none_path(self, kind, res, key) -> Path:
        return self.lod_dir(kind, res) / f"{key[0]}-{key[1]}.none"

    def has(self, kind, res, key) -> bool:
        return self.tile_path(kind, res, key).exists() or self._none_path(kind, res, key).exists()

    def load(self, kind, res, key) -> Optional[np.ndarray]:
        p = self.tile_path(kind, res, key)
        if not p.exists():
            return None
        return np.asarray(Image.open(p).convert("RGB")) if kind == "ortho" else np.load(p)

    def _drop_faulty(self):
        """Worldwide data fitted onto the Swiss grid before the warp was corrected (_WARP_CRS) can have an empty
        band along a tile edge. Such tiles cannot be told from good ones, so the first time this cache is used
        again they are all thrown away once; they are made again from the downloads that are kept, without the
        internet. A note in the folder says it was done."""
        lod, note = self.base / "lod", self.base / "_warp2"
        if not self.source.cache_prefix or self.source.crs not in _WARP_CRS or note.exists():
            return
        if lod.exists():
            log(f"  {self.source.name}: tiles made by an earlier version are made again (they could have an empty band)")
            shutil.rmtree(lod, ignore_errors=True)
        self.base.mkdir(parents=True, exist_ok=True)
        note.touch()

    # ------------------------------------------------------------ fill
    def ensure(self, kind: str, res: float, keys, refresh=False) -> Dict[str, int]:
        """Make sure every tile in `keys` exists at `res` (downloading only what is missing)."""
        self._drop_faulty()
        if refresh:
            for k in keys:
                for p in (self.tile_path(kind, res, k), self._none_path(kind, res, k)):
                    p.unlink(missing_ok=True)
        missing = [k for k in keys if not self.has(kind, res, k)]
        stats = dict(cached=len(keys) - len(missing), downloaded=0, empty=0, from_raw=0)
        ks = lambda k: f"{k[0]}-{k[1]}"  # noqa: E731
        miss_set = set(missing)
        progress.emit("tiles", kind=kind, res=res, keys=[ks(k) for k in keys],
                      cached=[ks(k) for k in keys if k not in miss_set])
        if not missing:
            return stats
        src = self.source
        d = self.lod_dir(kind, res)
        d.mkdir(parents=True, exist_ok=True)

        # 1) a new resolution of an area already downloaded: resample the raw tiles, no network
        if not refresh:
            still = []
            for k in missing:
                raws = src.local_raw(self.root, kind, k, res)
                if not raws:
                    still.append(k)
                    continue
                self._store(kind, res, k, self._resample(raws, kind, res, k))
                stats["from_raw"] += 1
                progress.emit("tile", kind=kind, res=res, key=ks(k), state="raw")
            missing = still
            if not missing:
                return stats

        # 2) one catalogue query for the missing tiles
        log(f"  {kind} {res:g} m: {len(missing)} tile(s) missing, querying {src.name} ...")
        progress.emit("query", kind=kind, res=res, n=len(missing))
        try:
            found = src.lookup(kind, missing, res)
        except OSError as ex:
            raise SystemExit(f"cannot reach {src.host} ({ex}). {len(missing)} {kind} tile(s) at "
                             f"{res:g} m are not cached yet - connect to the internet once, or use "
                             f"`python -m fpv3d prefetch` beforehand.") from ex
        index_path = d / "_index.json"
        try:
            index = json.loads(index_path.read_text())
        except (OSError, ValueError):
            index = {}

        for k in missing:
            key = ks(k)
            files = found.get(tuple(k))
            if not files:
                self._none_path(kind, res, k).touch()
                stats["empty"] += 1
                progress.emit("tile", kind=kind, res=res, key=key, state="empty")
                continue
            progress.emit("tile", kind=kind, res=res, key=key, state="download", pct=0)
            raws = [src.download(self.root, kind, f, on_progress=lambda d, t, key=key: progress.emit(
                "tile", throttle=0.25, kind=kind, res=res, key=key, state="download",
                pct=round(100 * d / t) if t else None, bytes=d, total=t)) for f in files]
            files = [f for f, r in zip(files, raws) if r is not None]
            raws = [r for r in raws if r is not None]
            if not raws:                                 # the provider has nothing there after all (sea)
                self._none_path(kind, res, k).touch()
                stats["empty"] += 1
                progress.emit("tile", kind=kind, res=res, key=key, state="empty")
                continue
            self._store(kind, res, k, self._resample(raws, kind, res, k))
            progress.emit("tile", kind=kind, res=res, key=key, state="done")
            index[key] = files[0].info if len(files) == 1 else dict(parts=[f.info for f in files])
            stats["downloaded"] += 1
        index_path.write_text(json.dumps(index, indent=1))
        return stats

    def _store(self, kind, res, k, arr):
        if kind == "ortho":
            Image.fromarray(arr).save(self.tile_path(kind, res, k), quality=92)
        else:
            np.save(self.tile_path(kind, res, k), arr)

    def _resample(self, raws: List[Path], kind: str, res: float, k) -> np.ndarray:
        """Tile `k` at `res` m from one or more downloaded files (later files only fill what the earlier ones lack)."""
        n = int(round(TILE / res))
        tr = from_origin(k[0] * TILE, (k[1] + 1) * TILE, res, res)
        crs = self.source.crs
        bands = 3 if kind == "ortho" else 1
        dtype = np.uint8 if kind == "ortho" else np.float32
        nodata = 0 if kind == "ortho" else np.nan
        how = self.source.resampling(kind, res) or KIND_RESAMPLING[kind]
        out = np.full((bands, n, n), nodata, dtype=dtype)
        for i, raw in enumerate(raws):
            dst = out if i == 0 else np.full_like(out, nodata)
            with rasterio.open(raw) as src:
                for b in range(bands):
                    reproject(source=rasterio.band(src, min(b + 1, src.count)), destination=dst[b],
                              src_crs=src.crs or crs, dst_crs=crs if _same_crs(src.crs, crs) else _WARP_CRS.get(crs, crs),
                              dst_transform=tr, dst_nodata=nodata, resampling=how,
                              # a few more source pixels than the warper thinks it needs: without them it left a
                              # 10 m band of a tile empty at some places (seen at LV95 N 1073 km, Mont Blanc)
                              SOURCE_EXTRA=8)
            if i:
                hole = np.isnan(out) if kind != "ortho" else np.broadcast_to((out == 0).all(axis=0), out.shape)
                out[hole] = dst[hole]
        if kind == "ortho":
            return np.transpose(out, (1, 2, 0))
        a = out[0]
        a[a < -1000] = np.nan
        return a

    # ------------------------------------------------------------ assemble
    def mosaic(self, kind: str, grid: Grid, refresh=False, keys=None) -> np.ndarray:
        """Grid-sized array built from cached tiles (rows, cols) or (rows, cols, 3).
        `keys` limits it to some tiles (corridors); the rest stays NaN / black."""
        if (TILE / grid.res) % 1:
            raise ValueError(f"resolution {grid.res} must divide 1000 m")
        keys = tile_keys(grid) if keys is None else [tuple(k) for k in keys]
        st = self.ensure(kind, grid.res, keys, refresh)
        log(f"  {kind} {grid.res:g} m: {len(keys)} tile(s) - {st['cached']} from cache, "
            f"{st['downloaded']} downloaded" + (f", {st['from_raw']} resampled from earlier downloads" if st["from_raw"] else "")
            + (f", {st['empty']} without data" if st["empty"] else ""))
        ortho = kind == "ortho"
        out = np.zeros((grid.rows, grid.cols, 3), np.uint8) if ortho else np.full(grid.shape, np.nan, np.float32)
        n = int(round(TILE / grid.res))
        for k in keys:
            t = self.load(kind, grid.res, k)
            if t is None:
                continue
            c0 = int(round((k[0] * TILE - grid.min_e) / grid.res))
            r0 = int(round((grid.max_n - (k[1] + 1) * TILE) / grid.res))
            gr0, gr1 = max(r0, 0), min(r0 + n, grid.rows)
            gc0, gc1 = max(c0, 0), min(c0 + n, grid.cols)
            if gr0 >= gr1 or gc0 >= gc1:
                continue
            out[gr0:gr1, gc0:gc1] = t[gr0 - r0:gr1 - r0, gc0 - c0:gc1 - c0]
        return out

    # ------------------------------------------------------------ inventory (for the map page)
    def _inventory_sig(self) -> tuple:
        """The folders inventory() lists, with their modification times. A folder's time changes whenever a file
        is added, removed or renamed in it (the cache writes through a temporary name), so an unchanged signature
        means an unchanged inventory, found with a few dozen stats instead of listing thousands of files."""
        dirs = []
        lod = self.base / "lod"
        if lod.exists():
            dirs.append(lod)
            for kd in lod.iterdir():
                if kd.is_dir():
                    dirs.append(kd)
                    dirs += [rd for rd in kd.iterdir() if rd.is_dir()]
        dirs += [f for f in self._raw_dirs().values() if f.exists()]
        out = []
        for d in dirs:
            try:
                out.append((str(d), d.stat().st_mtime_ns))
            except OSError:
                pass
        return tuple(out)

    def inventory(self) -> dict:
        """{"lod": {kind: {res: [key, ...]}}, "raw": {kind: [key, ...]}} with key = "E-N" (km). Kept in memory while
        the cache folders are unchanged: the map page asks for it often, and on a Raspberry Pi's SD card a full
        listing is slow."""
        sig = self._inventory_sig()
        hit = _INVENTORY.get(str(self.base))
        # Listed again after a minute anyway: some disks (FAT, exFAT keys) do not update a folder's time. And never
        # trusted while a folder changed in the last two seconds: Windows dates them in ticks of about 15 ms, so two
        # changes close together can leave the same time.
        settled = not sig or time.time_ns() - max(t for _, t in sig) > 2_000_000_000
        if hit and settled and hit[0] == sig and time.monotonic() - hit[2] < 60:
            return json.loads(hit[1])                   # a copy: callers may change what they get
        inv = self._inventory()
        _INVENTORY[str(self.base)] = (sig, json.dumps(inv), time.monotonic())
        return inv

    def _inventory(self) -> dict:
        inv = {"lod": {}, "raw": {}}
        lod = self.base / "lod"
        if lod.exists():
            for kd in lod.iterdir():
                if not kd.is_dir():
                    continue
                for rd in kd.iterdir():
                    if rd.is_dir():
                        keys = sorted(f.stem for f in rd.iterdir() if f.suffix in (".npy", ".jpg"))
                        if keys:
                            inv["lod"].setdefault(kd.name, {})[rd.name[:-1]] = keys
        for kind, folder in self._raw_dirs().items():
            if folder.exists():
                keys = {self.source.raw_key(f) for f in folder.glob("*.tif")} - {None}
                if keys:
                    inv["raw"][kind] = sorted(keys)
        return inv

    # ------------------------------------------------------------ housekeeping
    def info(self) -> List[str]:
        lines = []

        def size(p: Path):
            return sum(f.stat().st_size for f in p.rglob("*") if f.is_file()) if p.exists() else 0

        for p in sorted(set(self._raw_dirs().values())):
            if p.exists():
                lines.append(f"raw  {p.name:40s} {len(list(p.glob('*.tif'))):5d} files {size(p) / 1e6:9.1f} MB")
        lod = self.base / "lod"
        if lod.exists():
            for kd in sorted(lod.iterdir()):
                for rd in sorted(kd.iterdir(), key=lambda x: float(x.name[:-1])):
                    tiles = len([f for f in rd.iterdir() if f.suffix in (".npy", ".jpg")])
                    if not tiles:                  # only "no data here" markers (a place abroad): nothing to list
                        continue
                    lines.append(f"lod  {kd.name:5s} {rd.name:>6s}  {tiles:5d} tiles (= {tiles} km²) {size(rd) / 1e6:9.1f} MB")
        return lines or ["cache is empty"]

    def prune(self, keep: set, dry_run=True):
        """Delete downloaded and resampled tiles whose 1 km key ("E-N") is not in `keep`.
        Returns (files, bytes) removed, or that would be removed with dry_run."""
        files = size = 0
        for folder in set(self._raw_dirs().values()):
            for f in folder.glob("*.tif") if folder.exists() else []:
                key = self.source.raw_key(f)
                if key and key not in keep:
                    files += 1; size += f.stat().st_size
                    if not dry_run:
                        f.unlink(missing_ok=True)
        lod = self.base / "lod"
        if lod.exists():
            for f in lod.rglob("*"):
                if f.is_file() and f.suffix in (".npy", ".jpg", ".none") and f.stem not in keep:
                    files += 1; size += f.stat().st_size
                    if not dry_run:
                        f.unlink(missing_ok=True)
        return files, size

    def clear(self, raw=False, lod=False, kind=None):
        if lod:
            target = self.base / "lod" / kind if kind else self.base / "lod"
            shutil.rmtree(target, ignore_errors=True)
        if raw:
            dirs = self._raw_dirs()
            for p in ([dirs[kind]] if kind else set(dirs.values())):
                shutil.rmtree(p, ignore_errors=True)
