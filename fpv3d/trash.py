"""Delete / restore locations.

Deleting never destroys anything right away: the location file, its built scene and its
simulator training flights are moved to  deleted/<date>_<name>/  and can be restored.
A deletion or a restore happens whole or not at all: if a file is in use, what was moved already goes back.
`python -m fpv3d deleted --purge` empties that folder for good, single flights included. The terrain cache
(shared by all locations) and your own flight logs elsewhere are never touched.
"""
from __future__ import annotations

import errno
import filecmp
import json
import os
import shutil
import time
from contextlib import contextmanager
from pathlib import Path

from .locations import LOC_DIR, ROOT

TRASH = ROOT / "deleted"
LOGS = ROOT / "logs"


def _loc_file(name: str) -> Path:
    from .rename import _loc_file as lf
    return lf(name)


def _drop(p: Path):
    if p.is_dir():
        shutil.rmtree(p, ignore_errors=True)
    else:
        try:
            p.unlink()
        except OSError:
            pass


def _move(src: Path, dst: Path):
    """Move a file or a folder in one step. Not shutil.move: on Windows, when a file of the folder is open elsewhere,
    it copies everything and then fails half-way through removing the original."""
    if dst.exists():
        raise FileExistsError(f"{dst} already exists")
    for attempt in range(5):                        # Windows: an antivirus or the indexer may hold a file a moment
        try:
            os.rename(src, dst)
            return
        except PermissionError:
            if attempt == 4:
                raise
            time.sleep(0.05 * (attempt + 1))
        except OSError as ex:
            if ex.errno != errno.EXDEV:
                raise
            break
    # another disk (--scenes elsewhere): a copy is the only way. Renaming the original first shows that none of its
    # files is in use, so it can be removed after the copy
    aside = src.with_name(f".{src.name}.moving")
    _move(src, aside)
    try:
        (shutil.copytree if aside.is_dir() else shutil.copy2)(aside, dst)
    except BaseException:
        _drop(dst)
        _move(aside, src)
        raise
    _drop(aside)


@contextmanager
def _all_or_nothing(what: str):
    """Gives a move(src, dst). If anything fails inside the block, the moves already made are undone."""
    done = []

    def move(src: Path, dst: Path):
        _move(src, dst)
        done.append((src, dst))
    try:
        yield move
    except BaseException as ex:
        stuck = []
        for src, dst in reversed(done):
            try:
                _move(dst, src)
            except OSError:
                stuck.append(f"{dst} (its place is {src})")
        if stuck:
            raise OSError(f"{what} failed half-way, and this could not be put back: {', '.join(stuck)}") from ex
        if isinstance(ex, PermissionError):
            raise PermissionError(f"{what}: a file is in use in another program (or protected). Nothing was changed: "
                                  "close that program and try again") from ex
        raise


def _new_folder(name: str, info: dict) -> Path:
    dest = TRASH / f"{time.strftime('%Y%m%d-%H%M%S')}_{name}"
    dest.mkdir(parents=True)
    (dest / "info.json").write_text(json.dumps(info, indent=1), encoding="utf-8")
    return dest


def _drop_empty(d: Path):
    """Remove a folder of deleted/ that holds nothing but its info.json."""
    if [x.name for x in d.iterdir()] in ([], ["info.json"]):
        _drop(d)


def delete_location(name: str, scenes_dir: Path, log=print) -> dict:
    src = _loc_file(name)
    import yaml
    title = (yaml.safe_load(src.read_text(encoding="utf-8")) or {}).get("title") or name
    sd, sim = scenes_dir / name, LOGS / "sim" / name
    moved = [f"locations/{src.name}"]
    if sd.exists():
        moved.append(f"scene {name}/")
    if sim.exists():
        moved.append(f"{sum(1 for _ in sim.glob('*.csv'))} training flight(s)")
    dest = _new_folder(name, dict(name=name, title=title, deleted=time.strftime("%Y-%m-%d %H:%M"),
                                  file=src.name, scenes_dir=str(scenes_dir), moved=moved))
    try:
        with _all_or_nothing(f"deleting '{title}'") as move:
            if sd.exists():                         # first: the big one, and the one another program may be reading
                move(sd, dest / "scene")
            if sim.exists():
                move(sim, dest / "sim_logs")
            move(src, dest / "location.yaml")
            _index(scenes_dir)
    except BaseException:
        _drop_empty(dest)
        raise
    log(f"deleted '{title}': {', '.join(moved)} -> deleted/{dest.name}/  (restore: python -m fpv3d restore {dest.name})")
    return dict(folder=dest.name, name=name, title=title, moved=moved)


def delete_track(scene: str, name: str, scenes_dir: Path, log=print) -> dict:
    """Take one flight out of a location: its processed track and its entry in scene.json move to
    deleted/<date>_<scene>_flight_<name>/. The source log stays where it is (a blackbox file holds several
    flights, and the owner's own folders are never touched), so `add-log` brings the flight back."""
    from .rename import _read_meta, _write_meta
    from .locations import LOOSE_NAME_RE
    if not LOOSE_NAME_RE.match(scene or ""):
        raise ValueError(f"not a scene name: {scene!r}")
    sd = scenes_dir / scene
    meta = _read_meta(sd)
    if meta is None:
        raise FileNotFoundError(f"scene '{scene}' is not built")
    t = next((x for x in meta.get("tracks", []) if x["name"] == name), None)
    if t is None:
        raise FileNotFoundError(f"no flight '{name}' in scene '{scene}'")
    dest = _new_folder(f"{scene}_flight_{name}", dict(kind="flight", scene=scene, name=name, entry=t,
                                                      deleted=time.strftime("%Y-%m-%d %H:%M")))
    f = sd / t["file"]
    try:
        with _all_or_nothing(f"deleting the flight '{name}'") as move:
            if f.exists():
                move(f, dest / "track.json")
            meta["tracks"] = [x for x in meta["tracks"] if x is not t]
            _write_meta(sd, meta)
    except BaseException:
        _drop_empty(dest)
        raise
    log(f"flight '{name}' of {scene} -> deleted/{dest.name}/")
    return dict(folder=dest.name, name=name)


def _entries() -> list:
    """Everything in deleted/, newest first: places and single flights (kind == "flight")."""
    out = []
    for d in sorted(TRASH.glob("*_*"), reverse=True) if TRASH.exists() else []:
        if not d.is_dir():
            continue
        try:
            info = json.loads((d / "info.json").read_text(encoding="utf-8"))
        except (OSError, ValueError):
            info = dict(name=d.name.split("_", 1)[-1], title=d.name)
            if (d / "track.json").exists():
                info["kind"] = "flight"
        info["folder"] = d.name
        out.append(info)
    return out


def list_deleted() -> list:
    """The places that can be restored."""
    return [x for x in _entries() if x.get("kind") != "flight"]


def list_deleted_flights() -> list:
    """The single flights (delete_track): not restored from here, `add-log` brings them back."""
    return [x for x in _entries() if x.get("kind") == "flight"]


def _copied(a: Path, b: Path) -> bool:
    """Is every file of folder `a` also in `b`, with the same content?"""
    return all((b / f.relative_to(a)).is_file() and filecmp.cmp(f, b / f.relative_to(a), shallow=False)
               for f in a.rglob("*") if f.is_file())


def restore_location(folder: str, scenes_dir: Path, log=print) -> dict:
    if not folder:
        raise FileNotFoundError("which place? Give its name or its folder in deleted/")
    places = list_deleted()                       # newest first: a name gives the newest deletion of that name
    info = next((x for x in places if x["folder"] == folder), None) or next((x for x in places if x.get("name") == folder), None)
    if info is None:
        if any(folder in (x["folder"], x.get("name")) for x in list_deleted_flights()):
            raise FileNotFoundError(f"'{folder}' is a single flight, not a place: add its log again to bring it back "
                                    "(python -m fpv3d add-log ...)")
        raise FileNotFoundError(f"nothing called '{folder}' in deleted/")
    d = TRASH / info["folder"]
    if not (d / "location.yaml").exists():
        raise FileNotFoundError(f"deleted/{d.name}/ has no location file: it cannot be restored")
    name = info.get("name") or d.name.split("_", 1)[-1]
    title = info.get("title", name)
    loc, sd, sim = LOC_DIR / info.get("file", f"{name}.yaml"), scenes_dir / name, LOGS / "sim" / name
    again = f"a location '{name}' exists again - rename it first (python -m fpv3d rename location ...)"
    if loc.exists():
        raise FileExistsError(again)
    moves, spare = [], []                         # spare: files that exist twice, removed once all is back
    if (d / "scene").exists():
        moves.append((d / "scene", sd))
    if sd.exists():
        # Up to 1.4.3 a deletion could stop half-way (a file in use): no info.json, and the scene in both places.
        # The complete one is kept, and only if the other holds nothing else.
        half = (d / "scene").exists() and not (d / "info.json").exists()
        if half and _copied(sd, d / "scene"):
            moves.insert(0, (sd, d / "leftover"))
            spare.append(d / "leftover")
        elif half and _copied(d / "scene", sd):
            moves.clear()
            spare.append(d / "scene")
        else:
            raise FileExistsError(again)
    for f in sorted((d / "sim_logs").iterdir()) if (d / "sim_logs").exists() else []:
        to = sim / f.name                         # one by one: the folder may have a newer flight
        if not to.exists():
            moves.append((f, to))
        elif f.is_file() and to.is_file() and filecmp.cmp(f, to, shallow=False):
            spare.append(f)
        else:
            raise FileExistsError(f"logs/sim/{name}/{f.name} exists already and is another flight: rename or move it first")
    for folder_needed in {to.parent for _, to in moves} | {LOC_DIR}:
        folder_needed.mkdir(parents=True, exist_ok=True)
    with _all_or_nothing(f"restoring '{title}'") as move:
        for a, b in moves:
            move(a, b)
        move(d / "location.yaml", loc)
        _index(scenes_dir)
    for x in spare:
        _drop(x)
    try:
        if (d / "sim_logs").exists():
            (d / "sim_logs").rmdir()              # only when empty
    except OSError:
        pass
    _drop_empty(d)
    log(f"restored '{title}' ({name})")
    return dict(name=name, title=title)


def purge(older_than_days: float = 0, log=print) -> int:
    """Remove what is in deleted/ for good, places and single flights. Returns how many."""
    n = 0
    for x in _entries():
        d = TRASH / x["folder"]
        if older_than_days and time.time() - d.stat().st_mtime < older_than_days * 86400:
            continue
        what = f"flight '{x.get('name')}'" if x.get("kind") == "flight" else f"location '{x.get('title') or x.get('name')}'"
        try:
            shutil.rmtree(d)
        except OSError:
            log(f"{what}: not all of deleted/{d.name} could be removed, a file is in use. Close that program and purge again")
            continue
        n += 1
        log(f"permanently removed {what} (deleted/{d.name})")
    return n


def _index(scenes_dir: Path):
    from .rename import _update_index
    if scenes_dir.exists():
        _update_index(scenes_dir)
