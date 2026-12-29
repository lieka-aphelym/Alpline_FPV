# Locations, terrain and maps

[← back to the README](../README.md)

## Map page (click to create locations)

```bash
python -m fpv3d map
```
This opens the **places page** (*0 Places* in the bar of every page). On the left, **your places** as a table: number, name, side, detail, flights, the day of the last flight and a state (*built*, *zones old* when the zone copy is over a week old, *not built*). Click a row (or its square on the map) for its card: how far the video reaches, how much is in sight at 30 m, its zones and when they were checked, and **Prepare** (the 3D viewer in mode 1), **Edit and rebuild**, **Rename**, **Delete**. The bar's 1, 2 and 3 (and the keys) open the chosen place in that mode. Under the table: *Update every place*, *Recently deleted*, and *Terrain on this computer* (the 1 km tiles you have already cached, shown on the map with *Terrain here*). The map is dark by default; *Map* in its top right corner switches to the light paper map or the aerial photo, *Zones* shows or hides the official drone zones.

**A new place:** *+ New place*, or click the map where you will stand. The steps open on the right of the map: **1 Where** (its name, square or route; the pilot's position and ground height), **2 Terrain** (size, detail, bare ground or with trees) and **3 Radio** (whose radio settings to start from, the antenna height). Drag the pilot, the + (the centre) or a corner of the square to adjust. Under the steps, what it will cost stays in view: what has to be downloaded, what is already on this computer, the scene's size (and the memory a build needs). **Build the place** creates `locations/<name>.yaml`, builds the scene and links straight to the 3D view; **Save only** keeps the file for later. While it builds, the location's 1 km tiles are drawn on the map and fill up as they download: dashed = still to get, blue outline = downloading, bright = just downloaded, dark = already cached, grey = no data. A card shows the steps (Terrain → Photo → Shadows → Logs → Zones), an overall bar, tile counters and the download speed. The full build log is under *Technical details*. The basemap and place search need internet; cached tiles and your locations show either way. What you type in the search box goes to swisstopo's place search. Places outside Switzerland are found once you tick *also search outside Switzerland* under the box: what you type then also goes to Photon (the OpenStreetMap search run by Komoot). It is off until you tick it, and the choice is remembered. A typed position such as `47.26 11.39` is used as it is and sent nowhere.

## A new spot

```bash
python -m fpv3d new my_spot --lat 46.557 --lon 8.561 --title "My spot"
# edit locations/my_spot.yaml (pilot position, radio settings), then
python -m fpv3d build locations/my_spot.yaml
```

Things you'll want to edit in a location file:

| key | meaning |
|---|---|
| `center`, `half_size_m` | map area (lat/lon or LV95 `e`/`n`) |
| `pilot` | where you stand. Remove lat/lon to use the first GPS fix of the first log |
| `terrain.surface` | `dtm` = bare ground. `dsm` = with trees and buildings (more realistic for 5.8 GHz, bigger download: 0.5 m tiles) |
| `terrain.resolution_m` | 5 m is a good default. 2 m is sharper but heavier |
| `analysis.los_agl_m` | heights above ground to precompute shadow maps for |
| `links` | your radios: power, antenna gains, receiver sensitivity, fade margin |
| `log_options.altitude_mode` | `auto`, `amsl` (GPS altitude), `relative` (baro, 0 at take-off), `agl` |

## Outside Switzerland

A location file whose centre is outside Switzerland builds too:

```yaml
name: nordkette
title: "Innsbruck Nordkette"
center: {lat: 47.305, lon: 11.38}
half_size_m: 2000
pilot: {lat: 47.2867, lon: 11.3986}
terrain: {resolution_m: 10, surface: dtm}
links:
  - {name: "Video 5.8 GHz", freq_mhz: 5800, tx_power_dbm: 14, tx_gain_dbi: 2, rx_gain_dbi: 2, rx_sensitivity_dbm: -85}
```

What is different there:

- **Terrain** comes from the Copernicus worldwide model, measured about every 30 m (swisstopo: 0.5 m). Tree tops and
  roofs are partly in it and there is no bare-ground version, so `dtm` and `dsm` give the same heights. A finer
  `resolution_m` only smooths it. Signal shadows are a rough guide there: a ridge is right, a row of trees is not.
- **The photo** is a Sentinel-2 satellite picture of 2021 (ESA WorldCover), about 10 m per pixel (swisstopo:
  10 cm): fine to recognise valleys, forests and villages, not single trees or paths. A finer
  `ortho_resolution_m` is ignored there, and there is no sharp close-up around the pilot. It is the average of a
  whole year, so ground that is under snow for months looks pale, and where snow lies all year (glaciers, the
  highest summits) it has no picture: those parts come from the older Sentinel-2 cloudless mosaic of 2016 and
  look flat white.
- **In France** it is much better: the photo and the heights come from IGN, the French national mapping agency.
  The photo is an aerial one (15-20 cm, a few years old: the date depends on the area), so houses, paths and single
  trees show at the `ortho_resolution_m` you choose; the heights are bare ground measured every metre (`dtm`; a
  `dsm` location keeps the worldwide model, as there is no French surface model here). Places near the border are
  built from both sides: swisstopo in Switzerland, IGN in France, the worldwide data in Italy or elsewhere. The two
  photos can differ in colour where they meet (taken on different days). Still no sharp close-up around the pilot.
  IGN's service is asked for the heights at 1 m whatever the location's detail (its coarser answers have faint
  straight lines in them), which is about 6 MB per square kilometre the first time.
- **In the United States** (the 48 states, Alaska, Hawaii) it is much better too: the heights are the USGS bare-ground
  model (3DEP), measured every metre where the country was scanned by lidar (most of it) and every 10 m elsewhere,
  coarser in Alaska; the photo is the NAIP aerial picture, about 60 cm. The photo is often a few years old
  (2017 to 2019 where it was tried, 2013 in Hawaii) and is taken in summer, so snow-free. A `dsm` location keeps the
  worldwide model (3DEP is bare ground only). No sharp close-up around the pilot, no drone zones (see the FAA's
  B4UFLY). About 2 MB of heights and 1 MB of photo per square kilometre.
- **No drone zones**: check the official drone map of the country you fly in.
- **3D buildings** come from OpenStreetMap, with heights from its tags or a default.
- **Roads and paths** on the flat maps (styles A and B) come from OpenStreetMap too, everywhere, for the area and up to
  2 km around it. A place built before they existed gets them the first time its map is opened with internet; they
  are then kept with the place, so they show offline in the field.
- The **map page** works there too: type a position (`47.26 11.39`) or tick *also search outside Switzerland* and
  search a place, then click, save and build. The
  basemap switches to OpenStreetMap outside Switzerland; a satellite layer is in the layers menu.
- Positions must be lat/lon. The scene uses the UTM grid of the place (shown in the viewer, for example "UTM 32N").

Terrain downloads are 1 x 1 degree files (20 to 50 MB each), kept in `cache/copernicus/` and reused by every
location nearby. The photo is read in small pieces from large files on the server and kept in `cache/worldcover/` (the 2016
mosaic, where it is needed, in `cache/sentinel2/`). `prefetch` fetches both, and
`cache prune` (the launcher's *[clean unused tiles]*) removes what no location needs any more, as for swisstopo.

Just across the Swiss border (roughly 45.7 to 47.9 north, 5.8 to 10.6 east) a location stays on the Swiss grid:
swisstopo data where it exists, the worldwide model and the satellite photo for the rest.

## Routes (corridor locations)

Sometimes you only fly along a line: from your takeoff spot to a summit, or along a ridge. A **route** location keeps only a strip along that line instead of a whole square. That means far fewer tiles to download (a 5 km route with 500 m each side is about 6 km² instead of 50–100 km²), faster builds, and room for finer detail.

- **Create one on the places page:** *+ New place → Shape → Route*. Click points along the route, drag the white dots to adjust, and set the width on each side (100 m – 2 km, default 500 m). The first point is also the pilot until you move [pilot]. The preview shows the strip, its tiles (already cached or not), the download size and the area a square would have needed. *Undo point* / *Clear route* fix mistakes.
- **In a location file:**
  ```yaml
  corridor:
    width_m: 500
    points:
      - {lat: 46.9695, lon: 8.2350}
      - {lat: 46.9786, lon: 8.2531}
  ```
  (instead of `center` / `half_size_m`; the pilot defaults to the first point).
- **Build:** only the tiles the strip touches are downloaded in full detail. The signal from the pilot to the strip can cross terrain outside it, so the area between the pilot and the route gets a coarse 10 m bare-ground model; it's small and only used for the signal analysis. Shadows, 3D volumes and buildings are computed for the strip only.
- **Viewer:** only the strip is drawn, with the route as an orange line. *Prepare → On the map → Side view along the route* shows a side view along the route:
  - the ground
  - the height below which you have **no line of sight** to the pilot (indigo band)
  - the Fresnel line (amber) and the predicted signal-loss line (red, dashed)
  - the "shadow at X m above ground" height
  - your flight, projected onto the route

  Hover it to read the numbers at any point; a marker appears on the 3D map. It follows antenna / power edits live.

Limit: inside the program the strip is stored in the rectangle around it. A very long diagonal route at very fine detail can still use a lot of memory, and the map page warns you when the box gets large.

## Terrain detail and 3D buildings

A browser can't draw a 0.5 m terrain of several km (an 8 km scene at 0.5 m is 16 000 × 16 000 cells, about 1 GB). The viewer therefore shows:
- **Overview:** the whole map, decimated to about 1500 × 1500 cells. The local server sends only that, not the full file.
- **Sharp close-up:** a patch of about 770 × 770 cells at the scene's full resolution. It follows the point you look at (orbit target, or the chased drone).
- **Sharp photo:** when the scene's resolution is 1 m or finer, the build also downloads the aerial photo at 0.5 m within `detail_radius_m` of the pilot, and the close-up uses it.

*Settings → Map and 3D → Detail and quality* shows the mesh detail. Turn the close-up off with *Extra detail near the centre of the view*.

**3D buildings:** footprints come from OpenStreetMap (very complete in Switzerland). The ground under each building is the lowest swissALTI3D height under it. On surface-model (`dsm`) scenes, the roof is the median swissSURFACE3D height inside the footprint. Otherwise the height comes from the OSM tags (`height`, `building:levels`) or a default. With *View → Ground → Bare ground + 3D buildings* you get clean blocks on the bare terrain instead of the blurry "blobs" a surface model gives. Click a building for its height. The signal analysis uses the scene's terrain (the surface model, with trees, on a `dsm` scene) with the 3D buildings standing on it, so a block hides a drone behind it on bare-ground scenes too; heights above ground are still counted from the ground. A pilot point inside a building's footprint stands on its roof. Reflections off walls are not modelled: in a city the real link can hold a little longer around a corner than the shadows say.

Location options (`terrain:`): `buildings: true|false`, `ortho_detail_m: auto|0.25|off`, `detail_radius_m: 600`. Existing scenes get buildings and bare ground with `python -m fpv3d refresh-all`.

Buildings come from the public OpenStreetMap servers (Overpass API), which limit how many requests one computer can make in a row. fpv3d retries a busy server and then tries two other public servers. If a scene still ends up without buildings, the viewer says why (*View* tab), and you can retry only the missing ones:
```bash
python -m fpv3d buildings                          # every built scene that has no buildings yet
python -m fpv3d buildings locations/my_spot.yaml   # one scene (redone even if it has some)
python -m fpv3d buildings --all                    # redo all of them
```
The same thing is available as the *Buildings* button on the places page (*Update every place*).

## Terrain cache (memoised levels of detail)

Every 1 km swisstopo tile is downloaded once and resampled once per resolution. Results are kept in `cache/lod/<dtm|dsm|ortho>/<res>m/`, and every later build and location that touches those tiles reuses them. A new resolution of an area you already downloaded is made from the saved downloads, with no network needed. LOS shadow maps are also reused when terrain, pilot and radio settings haven't changed.

```bash
python -m fpv3d prefetch locations/my_spot.yaml --res 2 5 10 --ortho-res 1 2   # get several detail levels now, use them later or offline
python -m fpv3d prefetch locations/my_spot.yaml --surface both                  # bare ground + trees/buildings
python -m fpv3d build locations/my_spot.yaml --resolution 2 --name my_spot_2m  # high-detail variant next to the normal scene
python -m fpv3d cache info                                                      # what's cached and how big
python -m fpv3d cache clear --raw                                               # free space, keep the resampled tiles
python -m fpv3d build locations/my_spot.yaml --refresh                         # re-download (new swisstopo acquisition)
```

## Drone zones (FOCA)

Every build also downloads the official FOCA/BAZL dataset "Geographical UAS zones" (`ch.bazl.einschraenkungen-drohnen`). It's cached and refreshed after 7 days. The zones touching the map are drawn in the viewer:
- hatched on the terrain, red = prohibited, orange = authorisation required, yellow = conditional
- with walls showing their height limits
- with a clickable list giving rules, validity dates, the authority and a link

The HUD shows the zone the drone is in (inside the zone's height band). Tracks can be coloured by zone, and the comparison table shows the time spent in restricted zones. The simulator warns when you enter a zone. The map page shows the official FOCA layer.

Update only the zones of an existing scene: `python -m fpv3d zones locations/<name>.yaml`

**Informative only**: zones change (events, temporary bans). Always check map.geo.admin.ch or an official app before flying.

## Update every scene at once

```bash
python -m fpv3d refresh-all               # all built scenes: new features, fresh drone zones, tracks kept (terrain reused)
python -m fpv3d refresh-all --zones-only  # only re-download the drone zones (fastest)
python -m fpv3d refresh-all --full        # also rebuild the terrain from the cache
python -m fpv3d refresh-all --missing     # also build locations that were never built
python -m fpv3d refresh-all --only my_spot my_other_spot
```
The same thing is available as buttons on the places page (*Update every place*). One scene failing doesn't stop the others, and a summary is printed at the end.

## Renaming locations and logs

File names are kept plain: lowercase letters, digits, `_` and `-`, with no spaces, accents or emoji. That makes them easy to type, sort and copy. Display titles can contain accents (emoji are removed).

- **In the viewer:** use *Settings → Files and this place → Rename* to change the title and file name of the location, or *3 Review → Rename* under the chosen flight to rename that flight.
- **On the places page:** choose the place, then *Rename* on its card.

```bash
python -m fpv3d rename location t my_spot_north --title "My spot, north" # yaml, scene folder, logs/sim/<name>/
python -m fpv3d rename location my_spot --title "My spot (east side)"    # title only
python -m fpv3d rename log my_spot my_spot_sim_2026-10-11_1525 first_ridge_run
python -m fpv3d tidy            # show what would be cleaned (titles, old sim_YYYYMMDD_HHMMSS names)
python -m fpv3d tidy --apply    # do it
```
A rename moves the location file, the built scene, the simulator logs and the processed tracks, so you don't need to rebuild. A log inside `logs/` is renamed on disk too. A log elsewhere (e.g. in Downloads) is never touched: only its name inside fpv3d changes, and later rebuilds keep that name.

## Deleting locations

On the places page, choose the place and *Delete* on its card (or *Settings → Files and this place → Delete* in the 3D viewer) deletes it after a confirmation. Nothing is destroyed right away: the location file, its 3D scene and its training flights move to the `deleted/` folder.
- **Undo:** use *Undo* just after deleting, *[restore]* under *Recently deleted*, or `python -m fpv3d restore <name>`.
- **Kept:** the terrain cache (shared by all locations) and your own flight logs outside `logs/sim/` are never touched.

```bash
python -m fpv3d delete my_spot             # asks for confirmation (-y to skip)
python -m fpv3d restore                    # list what can be restored
python -m fpv3d restore my_spot
python -m fpv3d deleted --purge            # empty deleted/ for good, single flights included (--older-than 30 = only old ones)
```
