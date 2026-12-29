"""Deleting, restoring and purging places and flights: all of it or nothing.
python -m pytest tests/test_trash.py      (works in temporary folders: your own files are never touched)"""
import contextlib
import errno
import io
import json
import os
import shutil
import sys
import tempfile
import time
from pathlib import Path
from unittest import mock

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from fpv3d import cli, locations, rename, trash  # noqa: E402


@contextlib.contextmanager
def place():
    """A data folder with one place, its scene, one flight and one training flight; trash.py works in it."""
    tmp_path = Path(tempfile.mkdtemp(prefix="alpline_trash_"))

    def put(rel, data):
        f = tmp_path / rel
        f.parent.mkdir(parents=True, exist_ok=True)
        f.write_text(data, encoding="utf-8")

    put("locations/001_a.yaml", 'name: 001_a\ntitle: "Ridge"\n')
    put("scenes/001_a/scene.json", json.dumps(dict(name="001_a", title="Ridge", tracks=[dict(name="f1", file="tracks/f1.json")])))
    put("scenes/001_a/aaa.bin", "a" * 50)
    put("scenes/001_a/terrain.f32", "t" * 5000)
    put("scenes/001_a/tracks/f1.json", "{}")
    put("logs/sim/001_a/s1.csv", "s" * 70)
    rename._update_index(tmp_path / "scenes")
    loc, logs = tmp_path / "locations", tmp_path / "logs"
    with mock.patch.object(locations, "LOC_DIR", loc), mock.patch.object(rename, "LOC_DIR", loc), \
            mock.patch.object(trash, "LOC_DIR", loc), mock.patch.object(rename, "LOGS", logs), \
            mock.patch.object(trash, "LOGS", logs), mock.patch.object(trash, "TRASH", tmp_path / "deleted"):
        yield tmp_path
    shutil.rmtree(tmp_path, ignore_errors=True)


def not_windows():
    if os.name != "nt":
        print("  (only Windows refuses to move a file that is open: skipped)")
        return True


def files(root):
    return {f.relative_to(root).as_posix(): f.read_bytes() for f in root.rglob("*") if f.is_file()}


def quiet(*_):
    pass


def delete(root):
    return trash.delete_location("001_a", root / "scenes", log=quiet)["folder"]


def restore(root, what="001_a"):
    return trash.restore_location(what, root / "scenes", log=quiet)


def test_delete_and_restore_give_the_same_files():
    with place() as root:
        before = files(root)
        delete(root)
        assert all(f.startswith("deleted/") or f == "scenes/index.json" for f in files(root))
        assert restore(root) == dict(name="001_a", title="Ridge")
        assert files(root) == before and not list((root / "deleted").iterdir())


def test_delete_with_a_file_in_use_changes_nothing():
    if not_windows():
        return
    for held in ["scenes/001_a/terrain.f32", "logs/sim/001_a/s1.csv", "locations/001_a.yaml"]:
        with place() as root:
            before = files(root)
            with open(root / held, "rb"):
                with pytest.raises(PermissionError, match="in use.*Nothing was changed.*try again"):
                    delete(root)
            assert files(root) == before and not list((root / "deleted").iterdir())
            delete(root)                                   # the file is free again: it works
            restore(root)
            assert files(root) == before


def test_restore_with_a_file_in_use_changes_nothing():
    if not_windows():
        return
    for held in ["scene/terrain.f32", "sim_logs/s1.csv", "location.yaml"]:
        with place() as root:
            original = files(root)
            folder = delete(root)
            before = files(root)
            with open(root / "deleted" / folder / held, "rb"):
                with pytest.raises(PermissionError, match="in use"):
                    restore(root)
            assert files(root) == before
            restore(root)
            assert files(root) == original


def test_delete_flight_with_a_file_in_use_changes_nothing():
    if not_windows():
        return
    for held in ["tracks/f1.json", "scene.json"]:
        with place() as root:
            before = files(root)
            with open(root / "scenes" / "001_a" / held, "rb"):
                with pytest.raises(PermissionError, match="in use"):
                    trash.delete_track("001_a", "f1", root / "scenes", log=quiet)
            assert files(root) == before and not list((root / "deleted").iterdir())


def test_a_step_that_fails_undoes_the_earlier_ones():
    """The same on every system: the location file, moved last, cannot be moved."""
    with place() as root:
        before, real = files(root), os.rename

        def refuse(a, b):
            if Path(a).name == "001_a.yaml":
                raise PermissionError(errno.EACCES, "in use")
            return real(a, b)
        with mock.patch.object(trash.os, "rename", refuse), pytest.raises(PermissionError, match="Nothing was changed"):
            delete(root)
        assert files(root) == before


def test_scenes_on_another_disk():
    with place() as root:
        before, real = files(root), os.rename

        def other_disk(a, b):
            if (root / "scenes" in Path(a).parents) != (root / "scenes" in Path(b).parents):
                raise OSError(errno.EXDEV, "another disk")
            return real(a, b)
        with mock.patch.object(trash.os, "rename", other_disk):
            delete(root)
            assert not list((root / "scenes").glob("*001_a*"))
            restore(root)
            assert files(root) == before

            full = OSError(errno.ENOSPC, "disk full")
            with mock.patch.object(trash.shutil, "copytree", side_effect=full), pytest.raises(OSError, match="disk full"):
                delete(root)
            assert files(root) == before


def half_deleted(root):
    """What version 1.4.3 left when terrain.f32 was open: a full copy in deleted/, the open file still in scenes/."""
    d = root / "deleted" / "20261201-101010_001_a"
    d.mkdir(parents=True)
    (root / "locations" / "001_a.yaml").rename(d / "location.yaml")
    shutil.copytree(root / "scenes" / "001_a", d / "scene")
    return d


def test_half_deleted_place_comes_back():
    with place() as root:
        before = files(root)
        half_deleted(root)
        for f in ("aaa.bin", "scene.json", "tracks/f1.json"):
            (root / "scenes" / "001_a" / f).unlink()
        restore(root)
        assert files(root) == before and not list((root / "deleted").iterdir())


def test_half_deleted_place_with_an_incomplete_copy_comes_back():
    with place() as root:
        before = files(root)
        d = half_deleted(root)
        (d / "scene" / "terrain.f32").unlink()         # the open file could not even be read: the copy lacks it
        restore(root)
        assert files(root) == before and not list((root / "deleted").iterdir())


def test_half_deleted_place_never_replaces_other_files():
    with place() as root:
        half_deleted(root)
        (root / "scenes" / "001_a" / "terrain.f32").write_text("built again", encoding="utf-8")
        before = files(root)
        with pytest.raises(FileExistsError, match="exists again"):
            restore(root)
        assert files(root) == before


def test_restore_keeps_a_newer_training_flight():
    with place() as root:
        delete(root)
        sim = root / "logs" / "sim" / "001_a"
        sim.mkdir(parents=True)
        (sim / "s2.csv").write_text("new", encoding="utf-8")
        restore(root)
        assert sorted(f.name for f in sim.iterdir()) == ["s1.csv", "s2.csv"]


def test_restore_refuses_in_plain_words():
    with place() as root:
        flight = trash.delete_track("001_a", "f1", root / "scenes", log=quiet)["folder"]
        before = files(root)
        for what, says in ((flight, "single flight.*add-log"), ("f1", "single flight.*add-log"), ("", "which place"),
                           ("..", "nothing called"), ("../locations", "nothing called"), ("nowhere", "nothing called")):
            with pytest.raises(FileNotFoundError, match=says):
                restore(root, what)
        assert files(root) == before


def test_purge_removes_flights_too():
    with place() as root:
        trash.delete_track("001_a", "f1", root / "scenes", log=quiet)
        folder = delete(root)
        assert [x["folder"] for x in trash.list_deleted()] == [folder]             # a flight is not a place to restore
        old = time.time() - 40 * 86400
        flight = root / "deleted" / trash.list_deleted_flights()[0]["folder"]
        os.utime(flight, (old, old))

        said = []
        assert trash.purge(30, log=said.append) == 1 and not flight.exists()      # --older-than 30: only the old flight
        assert len(said) == 1 and "flight 'f1'" in said[0]
        assert trash.purge(30, log=quiet) == 0 and (root / "deleted" / folder).exists()

        restore(root)
        (root / "scenes" / "001_a" / "scene.json").write_text(
            json.dumps(dict(name="001_a", tracks=[dict(name="f2", file="tracks/f2.json")])), encoding="utf-8")
        trash.delete_track("001_a", "f2", root / "scenes", log=quiet)
        delete(root)
        with contextlib.redirect_stdout(io.StringIO()) as said:
            cli.main(["deleted"])
        assert "1 location(s) and 1 flight(s) in deleted/" in said.getvalue()
        with contextlib.redirect_stdout(io.StringIO()) as said:
            cli.main(["deleted", "--purge"])
        out = said.getvalue()
        assert "flight 'f2'" in out and "location 'Ridge'" in out and "2 deleted location(s) and flight(s) removed for good" in out
        assert not list((root / "deleted").iterdir())


def test_purge_goes_on_past_a_file_in_use():
    if not_windows():
        return
    with place() as root:
        flight = trash.delete_track("001_a", "f1", root / "scenes", log=quiet)["folder"]
        delete(root)
        said = []
        with open(root / "deleted" / flight / "track.json", "rb"):
            assert trash.purge(log=said.append) == 1
        assert any("in use" in x for x in said)
        assert trash.purge(log=quiet) == 1 and not list((root / "deleted").iterdir())
