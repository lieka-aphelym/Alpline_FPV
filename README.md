# Alpline (by lieka): FPV line of sight on Swiss terrain
*The code and the commands keep their short technical name `fpv3d` (e.g. `python -m fpv3d build ...`).*

Alpline builds a 3D map of any place in Switzerland from **swisstopo open data**. Since 1.1.0 it also builds places anywhere else in the world, from coarser worldwide data, and since 1.2.0 from the national data of France and the United States ([what is different there](docs/locations.md#outside-switzerland)). It then shows where your FPV radio link is likely to struggle:

- **Range spheres** are drawn around the pilot antenna, one per radio link (video, control…). Their size comes from a free-space link budget. A coloured ring marks where each sphere meets the ground.
- **Signal shadow ("dark zone")** is draped on the terrain. It marks every spot where a drone flying *N m above ground* has no direct line of sight to you, or where the Fresnel zone is obstructed. It is precomputed for several heights. In the viewer you can pick one, or let the overlay follow the drone's live height.
- **Flight log replay** (EdgeTX/OpenTX telemetry, Betaflight/INAV blackbox CSV, GPX): the track can be coloured by LOS status, predicted link margin, height, or any telemetry column (RSSI, LQ, SNR…). The HUD compares *predicted* and *logged* signal.

## Get it

- **Try it first in your browser:** the [online demo](https://lieka-aphelym.github.io/Alpline_FPV/) opens a ready-built
  place with a demo flight, nothing to install (building your own places needs the app).
- **Windows, no Python needed:** download `AlplineSetup.exe` from the
  [latest release](https://github.com/lieka-aphelym/Alpline_FPV/releases/latest) and run it. It installs for your user
  only (no administrator rights). The installer is not signed, so Windows SmartScreen may ask once: *More info* →
  *Run anyway*.
- **From the source** (Windows / macOS / Linux): see [Setup](#setup-windows--macos--linux-python--39) below.

What changed in each version: [CHANGELOG.md](CHANGELOG.md). Found a problem or have an idea? Open an
[issue](https://github.com/lieka-aphelym/Alpline_FPV/issues), with `logs/errors.txt` from your files folder if something
failed.

## How it is organised

Each place is just a YAML file in `data/locations/`. The easiest way to make one is the places page (*0 Places*); an
example for the Gotthard Pass is in `examples/gotthard.yaml` (see [Use it](#use-it)). Nothing in the code is tied to a place.

Your own files (locations, flights, built scenes, packs, downloads) all live in `data/`, so the top of the project shows only the program. A project from before this layout moves them there by itself at the first start. Commands such as `python -m fpv3d build locations/gotthard.yaml` still work from the project folder: a path that is not found there is looked for in `data/`.

```
Alpline/
├─ fpv3d/            Python pipeline
│  ├─ geo.py         WGS84 ⇄ LV95 (swisstopo formulas), Grid
│  ├─ swisstopo.py   STAC API download + mosaic (swissALTI3D / swissSURFACE3D / SWISSIMAGE)
│  ├─ los.py         vectorised line-of-sight + Fresnel analysis
│  ├─ radio.py       link budget, free-space range, knife-edge diffraction
│  ├─ logs.py        flight-log readers (add new formats in READERS)
│  ├─ scene.py       builds scenes/<name>/ for the viewer
│  └─ cli.py         command line
├─ launcher/         the launcher window, one file per page (launcher.pyw starts it)
├─ viewer/           the pages: 3D viewer, map, packs, phone (three.js bundled in viewer/vendor, works offline)
├─ tests/            checks (run_all.py), a mock STAC server, demo-log generator
├─ examples/         an example location (gotthard.yaml)
└─ data/             your files, never in git:
   ├─ locations/     one YAML per flying spot (gotthard.yaml)
   ├─ logs/          your flight logs, blackbox downloads, live and training recordings
   ├─ scenes/        built 3D scenes (created by `build`)
   ├─ battery/       your packs and their history
   ├─ cache/         downloaded terrain and photo tiles (reused between builds)
   └─ backups/, deleted/, launcher.json
```


## Start it: the launcher

Double-click **`Alpline.bat`** in the project folder (or start the installed app). The pages are tabs along the top
(game look) or a bar of function keys along the bottom (terminal look), with the same status and buttons on every page:

- **States**, under the pages: the server (*running*, or *off*, with *[stop]*; *lite quality* when Lite is on), the internet, a drone or a
  radio on USB, the phone, and the last backup; a filled square when all is well. Opening something starts the local
  server; closing the window stops it.
- **Two looks** (*settings → look*, the launcher restarts in the new one): **game**, the places as pictures, and
  **terminal**, one amber colour and everything on keys. Same pages, keys and actions in both. **F1** to **F7** open
  the pages in their order.
- **home** (the first page): the selected place, big. In the game look its aerial photo fills the page with its
  name, its numbers in a row of cells (position, area, video range, share in sight at 30 m, zones), three buttons
  **1 Prepare**, **2 Fly live** and **3 Review** (the day of its last flight), and the other places as photo cards
  along the bottom (click = select, double-click = open); on the right, the last flights of every place and what is
  left to do (flights without a battery pack, zones to refresh). In the terminal look the places are a table with the
  day each was last flown, the selected one is drawn as amber contour lines of its bare ground (the pilot at **X**, the
  video's reach dotted), and its numbers are plain lines.
  **↑ ↓** (and **← →** in the game look) choose, **1**, **2**, **3** (or **Enter**) open it in that mode, **M** opens
  the places page, **N** makes a new place.
- **places** (**F2**, or **Ctrl+F**) opens the places page in its window: the table of your places on a dark map with
  the drone zones, the search, and a new place in three steps. The launcher had its own map of Switzerland until
  December 2026; it did the same with other columns and words, so there is now one map. The old `cache/launcher/`
  folder is no longer used and can be deleted.
- **drone:** finds a Betaflight drone and the radio on USB by itself (a dot by its tab, a * after its key). After a download it asks
  which battery pack you flew; *[battery packs]* opens the packs page (see [Battery analysis](docs/battery.md)). *[download blackbox]*
  copies the drone's log and adds its flights (see *Blackbox from the drone* below); *[live flight in 3d]* opens the
  selected place in **2 Fly**.
- **phone:** sharing on or off, the address and the PIN, a QR code that carries both, and the access check as a list
  (firewall, private network, rules blocking Python). In the terminal look the QR code is amber and a live log shows
  what the phones do (PIN typed, page opened); **S** shares, **A** checks, **Q** shows a big QR code, **C** copies the
  address (details below).
- **checks:** when a library pinned in `requirements.txt` changed (after an update of Alpline), a notice lists what
  differs and *[update libraries]* installs it: no command line. *Run quick check* (**R** in the terminal look) runs
  Alpline's own tests (about 20 s, in a temporary folder: your locations are not touched), with a card (game) or a
  line (terminal) per group that fills in as its results come, what went wrong for a failure, and *copy report*
  (**C**) to paste the results in a message. A red dot on the icon means the last check found a problem. From the
  source folder only (the installed app has no tests).
- **files:** how much space each kind of file takes, with free space on the disk: in the game look a map of blocks,
  big for big (click one to tick it), in the terminal look a tree like `du`, the scenes opened place by place with
  **→** (**space** ticks, **D** deletes, **T** cleans unused tiles, **B** backs up, **R** restores). The backups are
  listed by date (see *Your files: clean-up, start fresh, backup* below). **settings:** Full / Lite, where pages open (Alpline window or your browser), desktop
  shortcut, your files folder, version.

The window can be resized (the map grows, everything else keeps its size) and remembers its size and page. Long names
are cut with "…" (hover for the whole text). Messages appear for a few seconds at the top right. Keys: **Ctrl+F**
filter, **↑ ↓** move in the list, **Enter** open, **Esc** clear the filter. The locations reload when the window comes
back to the front.

**On your phone (Android or any phone with Chrome):** the **phone** page, then switch *share on my network* on. The page shows the address (e.g. `http://192.168.1.20:8000`), the PIN and a QR code to scan (click it for a bigger one). Phone and computer must be on the same Wi-Fi; at the field, turn on the phone's hotspot and connect the laptop to it. The first time, allow Python on *private networks* when Windows asks. On the phone the panel becomes a sheet at the bottom with the tabs along its top (*[hide]* folds it), the place menu ends with *All places, new place…*, words about keys are left out, buttons are bigger, and *Add to Home screen* in Chrome gives it an icon. The phone can look, fly the simulator, follow live telemetry (radio on the laptop, shown on both screens at once, with the field page in one column upright or in two columns on its side, and a *Map / 3D* switch over its view) and build; deleting and renaming only work on the computer. The phone needs the 6-digit **PIN** once (it is in the QR link); without it other devices on the network get nothing. When the *cryptography* library is installed (the launcher offers it), the phone uses a secure page, `https://<PC address>:8443`: install the PC's certificate once on the phone (the QR page links it and explains the Android steps) so Chrome trusts it, which lets the phone keep its screen on during a live flight. That certificate only works for this computer on your own network (private addresses), never for another site; one made before November 2026 can be renewed on the phone page. While the secure page runs, a phone that opens the plain `http://` address is sent to it. The firewall rule made by the launcher covers ports 8000-8019 and 8443-8462. From a terminal: `python -m fpv3d serve --lan`.

Logs count as **sim** when they come from the training flight (`<location>_sim_<date>` or `logs/sim/`), everything else counts as **real**.

**Building safely:** the places page shows the size of a new location before you build it (scene size and memory needed) and asks before very large builds; a running build has **[cancel build]**. Only one build runs at a time, and the same location can never be built twice at once (another terminal or window is refused). Downloads from swisstopo are retried 3 times (after 5, 15 and 30 s) when the network hiccups. Library versions are fixed in `requirements.txt`.

**Disk space:** the launcher's **disk** page shows the size of the download cache, built locations, deleted locations and logs. *[clean unused tiles]* deletes downloaded tiles that none of your location files uses (1 km around each location is kept), *[empty deleted]* empties the deleted folder for good. From a terminal: `python -m fpv3d cache prune --dry-run`, then `python -m fpv3d cache prune`.

**Numbered locations:** a new location gets the next number in front of its name, with as many digits as your existing ones (e.g. `015_north_ridge` after `014_valley`, or `01_...` for the very first). Renaming keeps the number.

The viewer and the places page show the current mode in the small badge next to the title. From a terminal: `python -m fpv3d serve` (Full) or `python -m fpv3d serve --lite`, the same for `map` and `new`. `?mode=lite` / `?mode=full` in the viewer address overrides it for one page.

**What Lite changes** (everything else is the same program):

| | Full | Lite |
|---|---|---|
| overview mesh | 1500 × 1500 | 800 × 800 (`&maxgrid=` to change) |
| sharp close-up patch | 768 × 768 | 384 × 384 |
| pixels on high-DPI screens | up to 2× | up to 1.25× |
| new location: terrain (places page) | 2 m | 5 m |
| new location: aerial photo | 2 m | `auto`: sharpest that stays ≤ 2048 px |
| new location: signal grid | 10 m | 20 m |
| new location: flat shadow maps / antenna-edit steps | 4 / 11 | 2 / 4 |
| new location: 3D buildings, sharp near-pilot photo | on | off |

Both modes draw the 3D only when something changes (camera, playback, simulator, live data, a setting): the same
picture as drawing 60 times a second, with far less GPU work (`?render=always` draws continuously).

**Speed:** a build computes the 3D blind-spot volumes once and draws the flat shadow maps (10, 30, 60, 120 m) from
them, instead of computing each map separately: the signal step of a 5 × 5 km location at 2 m went from 24 s to 9 s
(same maps, checked by `test_snapshots.py`). The viewer gets the terrain in a compact form (0.1 m steps, half the
size), and the phone gets every scene file, page and flight log compressed (a 5 × 5 km location: about 13 MB down to
3–5 MB); this computer gets them uncompressed, where compressing would only cost time.

Existing location files keep their own values in both modes; edit them to change (e.g. `buildings: true`). On a 5 × 5 km test area a Lite location built in 2.3 s instead of 29 s, with 6–9× smaller terrain and shadow files.

**Panel and display** (both modes):

- **Three modes and one settings page:** **1 Prepare** (F1: can I fly here? how far the video reaches, how much of the area stays in sight and the height to fly above, today's no-fly zones, my video and control systems, what the map shows), **2 Fly** (F2: the field page on a wide screen, the live connection and the training flight), **3 Review** (F3: the flights grouped by day with LIVE, BLACKBOX and SIM tags, each under one name with its day, time and file on a grey line below, the replay with a coloured timeline, six readouts, the pack of that flight, compare, rename, delete). **Settings** holds every setting in one page: warnings, battery and packs, radio and live flight, video and control link, training flight, map and 3D, phone, look, files. Help is behind a **?**. The top bar holds the place, its coordinates, **0 Places** (the places page), the modes and the map style.
- **Three map styles**, one button in the top bar (or the M key): **Tactical** (black ground, white contour lines every 10 m, green where the video reaches, magenta where the terrain hides the drone, amber dashed no-fly zones, cyan flight, yellow drone, range rings, scale and north) and **Sunlight** (black on white, hidden ground hatched) are flat maps with no 3D terrain and no photo, light for a laptop's graphics; they also show a light relief shading, contours spaced to the zoom, grid coordinates, contour heights, summits, buildings, roads and paths (OpenStreetMap) and the coarse terrain around the area. **Photo 3D** is the photo on the terrain.
- **Radio setups instead of dB fields:** *Prepare → My setup* offers ready-made choices per link (e.g. *25 mW, stock antennas (CH / EU limit)*, *500 mW, patch on the goggles*). The exact numbers are in *Settings → Video and control link*.
- **Simpler signal display:** *clear*, *no line of sight* and *signal loss likely* (no separate Fresnel state).
- **Clean flight info box:** distance, height and speed in large type, one bar per radio link (margin, plus LQ when the log has it), the drone zone only when you're in one; the rest under *[more]*.
- **The pilot in the view:** close up a small tripod with a patch antenna at the real antenna height (written next to
  it) that turns toward the drone; further away a round radio badge on a thin mast. A ground disc with a north tick
  marks the spot, and dashed **distance rings** at 500 m, 1 km and 2 km lie on the terrain around it (*Prepare → On the
  map* turns them on and off). In a live flight that uses another pilot position (take-off point, phone GPS, picked on the map),
  the marker and the rings move there, and the location's own point stays as a faded grey ring with a dashed link and
  the distance between the two.
- **The drone in the view:** close up (under ~250 m from the camera) a small 3D quad that leans into turns and climbs, with a ring in the link colour; further away a round Alpline badge with a chevron pointing where it flies. Always a dashed line down to its shadow on the ground with the height above ground, and in replay a fading tail of the last 5 s. Same look in live flight (faded while the position is only estimated), the training flight's chase view (real attitude) and the see-through ghost of *Compare with*.
- **Dark / light theme:** the *[dark] [light]* switch next to the title, remembered per browser. Dark for indoors, light for sunlight at the field.
- **Playback bar:** small, and you can drag it anywhere by its grip (double-click the grip to put it back). In *3 Review*, the flight **(none)** hides the path, the drone, the info box and the bar.

## Alpline as an app

**Windows app.** The viewer and the locations map open in **Alpline windows**: Microsoft Edge (or Chrome) in app
mode, so no address bar or tabs and their own taskbar icon. Edge comes with Windows 10 / 11, nothing to install.
*[open in: window / browser]* in the launcher's status bar switches between that and your normal browser; the windows
close with the launcher. They use their own profile (`cache/appwindow/`), so the pages' settings (theme, warnings,
antenna edits) are separate from your browser's. If a window can't open, the page opens in the browser and
`logs/window.log` says why.

To make an installable program: double-click **`build_app.bat`** (a few minutes). It makes `dist\Alpline\Alpline.exe`
(Python and all libraries inside, about 200 MB) and, if [Inno Setup 6](https://jrsoftware.org/isinfo.php) is
installed, the installer `dist\AlplineSetup.exe` (installs for your user only, Start menu + desktop icon, uninstall in
Windows settings). The first start asks where your files go: *Documents\Alpline*, or pick this project folder to keep
your locations, flights and downloaded maps. Inside: `Alpline.exe` (launcher and windows) and `alpline-cli.exe` (the
server and builds, runs hidden). Recipe: `packaging/alpline.spec`.

**Phone app.** With phone sharing on and the secure page set up (see *Phone*), Chrome on the phone offers
**Install app**: Alpline gets its own icon and opens full screen without the browser bar. It still needs Alpline
running on the computer; when it can't reach it, it says so instead of a browser error page.

## Setup (Windows / macOS / Linux, Python ≥ 3.9)

```bash
git clone https://github.com/lieka-aphelym/Alpline_FPV.git
cd Alpline_FPV
python -m venv .venv
.venv\Scripts\activate          # macOS/Linux: source .venv/bin/activate
pip install -r requirements.txt
python tests/run_all.py         # all checks (see docs/development.md)
```

## Use it

The commands below use the example location. Copy `examples/gotthard.yaml` to `data/locations/gotthard.yaml` first
(create the two folders if Alpline has not run yet), or make your own location on the places page.

```bash
# 1. Build the Gotthard Pass scene (downloads about 70 MB once, then cached)
python -m fpv3d build locations/gotthard.yaml

# 2. Add your flight logs (fast: reuses terrain)
python -m fpv3d add-log locations/gotthard.yaml logs/my_flight.csv

#    no log yet? generate a synthetic demo flight for the scene:
python tests/make_demo_log.py scenes/gotthard logs/demo_gotthard_edgetx.csv
python -m fpv3d add-log locations/gotthard.yaml logs/demo_gotthard_edgetx.csv

# 3. Open the 3D viewer in your browser
python -m fpv3d serve
```

**Motion vectors**: in the viewer's *Motion vectors* section you can toggle the velocity arrow (1st derivative of position, cyan) and the acceleration arrow (2nd derivative, violet). They are drawn on the drone, or along the whole track if you tick the option. Both are computed from the GPS positions with a central difference over a smoothing window (default 1 s). The track can also be coloured by speed or acceleration, and the HUD shows total, horizontal and vertical values.

**Flight video**: *3 Review → Load video (and .srt)* plays your DVR (e.g. DJI O4 goggles recording plus its .srt) next to the 3D view. Use ⇄ to swap which one is full screen, and drag or resize the player. To sync, unlink, pause both on the same event, then press *Sync here* (add a 2nd point later in the flight to correct drift). The sync is remembered per flight. If the browser can't play H.265, run `python -m fpv3d video-convert DJI_xxxx.mp4` (needs ffmpeg).

Viewer controls: drag to rotate, right-drag to pan, scroll to zoom, click the terrain to read elevation and distance to the pilot, space to play/pause. If your GPU struggles, open `http://127.0.0.1:8000/viewer/?maxgrid=500`.

## Your files: clean-up, start fresh, backup

The launcher's **files** page lists what Alpline keeps, with the size of each: flight logs, training flights, built 3D
scenes, downloaded maps, locations, deleted items, app logs and launcher settings. Tick what to delete and click
*[delete selected]*; *[all: start fresh]* ticks everything (like a new install). Ticking locations also ticks their
scenes. **A backup zip is saved first** in the `backups` folder unless you untick *make a backup first*. Nothing else
in the folder is touched (when Alpline runs from its source folder, the program files sit next to your data), and
nothing is deleted while a location is building. *[clean unused tiles]* deletes only the downloaded tiles that none of
your locations uses.

*[make a backup…]* saves your locations, flights, training flights and settings in one zip (tick *include the built
3D scenes* to skip rebuilding after restoring). Use it to keep your files safe or to move to another PC.
**Once a week**, when the launcher starts, a small backup (no scenes, no maps) is saved by itself as
`backups/auto_<date>.zip`; the five newest are kept, and the files page shows the latest.
*[restore a backup…]* unpacks one. It asks whether to replace files you already have or only add what's missing, and
never deletes anything. Without the scenes, each location shows *not built*; build it and its flights come back.
A restore only writes Alpline's own kinds of files inside Alpline's folder: entries pointing anywhere else (`../`,
`C:\`, program files) or claiming an absurd size are refused, and files are copied in pieces.

**Problems are written down.** When something fails (a launcher button, a page, the server), you get a short notice
and the details go to `logs/errors.txt` (click the launcher's notice to open it). The pages report their errors there
too, including the phone, which has no developer tools. Send that file along when you report a problem (your home
folder is written as `~` in it, so your user name is not).
Settings, location files and scene files are saved through a temporary file, so a crash or power cut in the middle
never leaves a half-written file. A build stops right away with a clear message when the disk is too full for it.

## Supported logs

| source | how |
|---|---|
| EdgeTX / OpenTX | radio SD card `LOGS/*.csv` (enable logging with a Special Function). Reads `GPS`, `Alt`, `1RSS`, `RQly`, `RSNR`… |
| Betaflight blackbox, straight from the drone | **3 Review** → **Blackbox (USB)**, or the field page's **Download blackbox** (see below), or `python -m fpv3d blackbox [--file LOG.BBL]` |
| Betaflight / INAV blackbox | decode `.bbl` with `blackbox_decode` → `*.gps.csv`, or export CSV from Blackbox Explorer |
| GPX | any GPS app / converter |
| generic CSV | needs `lat`, `lon`, optional `alt` and `time` columns |

### Blackbox from the drone (USB)

Plug the drone in with its USB cable (no battery needed), close Betaflight Configurator, then **Blackbox (USB)** in
**3 Review**, or **Download blackbox** on the field page (or `python -m fpv3d blackbox`). Alpline:

1. finds the flight controller among the serial ports (the one answering Betaflight's MSP protocol: the radio is left alone),
2. switches it to USB drive mode (Betaflight's `msc`; F4 / G4 / F7 / H7 boards with onboard flash or an SD card),
3. copies the logs to `logs/blackbox/<date>/`, reads the GPS of each flight (several flights in one file are split),
4. adds each flight to the location whose map contains its take-off point, named `<location>_bb_<date>_<time>`
   (tick *add every flight to this location* to force the open one). Flights outside every location are kept as CSV.

**No GPS on the drone** (a tiny whoop)? *Flights without GPS: motion replay*, under the download button, replays every saved
log in 3D: how the drone turned, its motors, sticks, battery and signal. Reading a log takes about 4 seconds per minute of
flight the first time. *Motion live*, linked there, shows the same drone while you fly it, from the radio's telemetry
(radio on USB in VCP mode; a Telem Ratio of 1:2 in ExpressLRS makes it smooth).

Downloading again skips flights already added (`logs/blackbox/added.txt`). The drone stays in drive mode until you unplug
it. GPS must be among the logged fields (Configurator → Blackbox).

Alpline never erases the drone by itself. **Erase the drone's blackbox…** (under the download button) empties its
onboard flash in two steps: it first checks that the last download copied all of it (same board, same number of bytes,
the files still in `logs/blackbox/`) and shows what will go, then erases after you confirm, and refuses if the drone
changed in between. Unplug and plug the drone back in after a download first (it is still a USB drive). An SD card is
erased in the Configurator. From a terminal: `python -m fpv3d blackbox --erase`.
Logs are read with [orangebox](https://github.com/atomgomba/orangebox) 0.4.0 (GPL-3; 0.5.0 does not install with pip).

## More

| Guide | What is in it |
| --- | --- |
| [Live flight](docs/live.md) | the drone live on the map from the radio's telemetry, the line-of-sight and battery warnings, the pilot position |
| [Battery analysis](docs/battery.md) | the Battery card in Review, packs and their health, LiPo / Li-ion, notes, charger check |
| [Training flight](docs/training.md) | the simulator: radio setup, flight model, collisions, recording |
| [Locations, terrain and maps](docs/locations.md) | creating locations on the map, routes, terrain detail, buildings, no-fly zones, renaming, deleting |
| [Data sources](docs/data-sources.md) | where heights and photos come from, and the open data that could be added per country |
| [Development](docs/development.md) | how the signal model works, the tests and tools |

## What's next

Ideas for future versions. These are intentions, not promises, and there are no dates.

**Planned**
- **Terrain outside Switzerland:** (high priority) a first step is in since 1.1.0: a location anywhere
  builds from the Copernicus 30 m model and a Sentinel-2 satellite photo (10 m, from 2021), see
  [docs/locations.md](docs/locations.md#outside-switzerland); the places page and the launcher's map cover the world.
  France (IGN's aerial photo, 20 cm, and 1 m heights) and the United States (USGS 3DEP heights, 1 to 10 m, and the
  NAIP photo, 60 cm) have their national data since 1.2.0; other countries' national data is still to come. Drone zones stay Switzerland-only at first; zones of
  other countries come later.
- **Better training flight:** today it feels floaty. More realistic physics, wind, and a more direct feel. (moderate priority)
- **A better-looking 3D world:** bridges, more detailed buildings, trees and other vegetation. (low priority, this could be a nice cosmetic change)

**Ideas**
- **Planes and VTOL:** fixed-wing and VTOL aircraft next to quads, in the training flight and in replay. (main focus remain on quadcopters)

Have a wish or want to help ? Open an [issue](https://github.com/lieka-aphelym/Alpline_FPV/issues).

## Data

Data in Switzerland: © swisstopo (swissALTI3D, swissSURFACE3D Raster, SWISSIMAGE 10 cm), free under the swisstopo open-data terms (OGD). It is fetched via the STAC API at `data.geo.admin.ch`.

Data in France: aerial photo and heights from IGN (BD ORTHO, RGE ALTI), Licence Ouverte / Open License 2.0
(Etalab). Data in the United States: heights from the USGS 3D Elevation Program (3DEP) and photo from NAIP (USGS,
USDA, The National Map), public domain. Data elsewhere: terrain from the Copernicus DEM GLO-30 (© DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018, provided under COPERNICUS by the European Union and ESA; all rights reserved), photo from the ESA WorldCover Sentinel-2 composite of 2021 (© ESA WorldCover project 2021 / contains modified Copernicus Sentinel data (2021) processed by ESA WorldCover consortium, CC BY 4.0) and, where that has no picture, from Sentinel-2 cloudless 2016 by EOX IT Services GmbH (contains modified Copernicus Sentinel data 2016, CC BY 4.0). Details: [THIRD_PARTY.md](THIRD_PARTY.md).

To test without internet: `python tests/mock_stac.py` and set `FPV3D_STAC_BASE=http://127.0.0.1:8765/api/stac/v0.9`. That serves synthetic terrain.

Always check the drone rules (FOCA / BAZL map at map.geo.admin.ch) before flying. Alpline is a planning aid: its
signal predictions and zone outlines can be wrong or out of date, and flying safely and legally stays your job.

## Licence

Alpline is free software under the [GNU General Public License, version 3](LICENSE): you may use, study, share and
change it, and versions you pass on must stay under the same licence. It comes with no warranty. The libraries and
data it uses are listed in [THIRD_PARTY.md](THIRD_PARTY.md).
