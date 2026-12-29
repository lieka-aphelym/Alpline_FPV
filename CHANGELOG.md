# Changelog

What changed in each release of Alpline. Newest first.

## Unreleased

- **Motion replay, for tiny whoops and indoor flights.** A blackbox without GPS now shows how the drone moved: the drone
  in 3D as it turned (also at 1/4 and 1/10 speed), the work of each motor, the sticks, and the rotation, battery and
  signal over time. It says when one motor works much harder than another in calm flight. Open it from *Review*, under
  *Blackbox (USB)*. It shows movements only: without GPS a log does not know where the drone was.
- **Motion live: a tiny whoop in 3D while you fly it**, from the radio's telemetry, with its battery, current, signal and
  mode, and spoken warnings when the battery or the signal gets low. No GPS and no place needed. Open it from *Motion
  replay*. It moves smoothly with a Telem Ratio of 1:2 in ExpressLRS (about 8 angles a second, measured on a whoop);
  with less, the page says so. Nothing is recorded: the blackbox has the same flight, finer.
- **Alpline online builds a place in the browser**, with nothing to install: on the demo site, pick a point in
  Switzerland or France (map, search or your position), and the browser fetches the heights and the aerial photo from
  swisstopo or IGN, computes the signal shadows and opens the place in *Fly*, ready for a training flight, the signal
  shadows on. Lighter than the app: heights at 5 m, no surroundings, buildings or drone zones yet. A 2.4 km place takes
  about 5 to 12 MB and 10 to 30 s; it stays on that device only.
- **A new PIN page on the phone**, in Alpline's dark look: large digits on the number keypad, one big *Open Alpline*
  button, the computer's address and port shown below, and after a wrong PIN how many of the 10 tries are used. The
  PIN check itself is unchanged.
- **The project's address is now <https://github.com/lieka-aphelym/Alpline_FPV>**, and the online demo
  <https://lieka-aphelym.github.io/Alpline_FPV/>. GitHub sends the old repository address on to the new one, but the
  old demo address no longer opens: the links in the README, the installer and this changelog point to the new ones.
- **A blackbox downloaded again adds nothing twice.** Alpline never erases the drone's memory, so the same flights
  come back at every download. A flight renamed since ("vol3a") got a second battery record under its old name;
  renaming a flight now renames its battery record too, and an identical battery record is never added again.
- **Erase the drone's blackbox from Alpline**, also from the phone (Review, under *Blackbox (USB)*). Two steps: Alpline
  checks that its last download copied all of the drone's memory and says what will go, then erases only after you
  confirm. It refuses when the drone holds anything not copied.
- **The field page knows which USB device is which** after replugging: on a Raspberry Pi the radio and the drone
  can swap port names, and the drone was then shown as a radio. Its blackbox fill is also read again after a
  download or an erase.
- **The chosen flight is readable on the phone.** In *Review*, the selected row showed a yellow name on a yellow
  background; it now looks as on the computer: a bar on the left and the name in yellow.
- **Deleting or restoring a place happens whole or not at all.** When a file of the place was open in another program,
  a deletion stopped half-way and the place could be neither deleted nor restored. Now nothing changes, and a message
  says to close that program and try again. A place left half deleted by an older version can be restored.
- **`deleted --purge` removes single flights too.** They stayed in `deleted/` for ever; `deleted` now lists them as
  well. Trying to restore a flight as a place says how to bring it back (`add-log`).

## 1.4.3 (December 2026)

Clearer phone certificates for anyone running Alpline on more than one computer, such as a PC and a Raspberry Pi. After updating, the phone page offers to renew the certificate once: install the new one on the phone and remove the old "Alpline local CA (this PC only)".

- **The phone certificate carries the computer's name** ("Alpline CA, my-pc"), so with Alpline on a PC and on a
  Raspberry Pi the phone's list of certificates tells them apart. An existing certificate keeps working; the phone page
  offers to renew it, then install the new one on the phone and remove the old one.
- **The secure page follows a new address.** A server started before the Wi-Fi was up (a Raspberry Pi at boot, a
  laptop before joining a hotspot) kept a certificate for the computer alone, and the phone said "not secure" until a
  restart. The server now notices the new address within half a minute and remakes the certificate.

## 1.4.2 (December 2026)

Alpline has moved to a new home: <https://github.com/lieka-aphelym/Alpline_FPV>. The app itself works as in 1.4.1.

- **New address** for downloads, the online demo (<https://lieka-aphelym.github.io/Alpline_FPV/>) and issues. The
  installer's link and the demo's download button point there.
- The old repository stays online, read-only, with the source of every 1.x release published there.

## 1.4.1 (December 2026)

The places page on a phone, as it looked with twenty places: the names of nearby places piled up into an unreadable
stack, rows of the list showed above its heading, and the layer box and the new-place button covered the map.

- **Names that do not cover each other.** A place's name that would cover another one, or lie under a box over the
  map, is hidden; its area and pilot point still show, and zooming in brings it back. The chosen place goes first,
  then the built ones. On a computer too.
- **The list scrolls under its heading**, with nothing showing above it, and the column heads stay right under it
  whatever its height.
- **On a phone, the layer box folds** to one *Layers +* button, the *+ New place* button is smaller, and the search
  field says *Find a place* (the long hint was cut).

## 1.4.0 (December 2026)

What the first field test (29 November) asked for: three modes (Prepare, Fly, Review) instead of five tabs, a large
field page for live flights on the computer and on the phone, calmer warnings in two kinds, flat maps that read in
the sun, and a new places page; then a pass of finishing touches over every page and the launcher. No place needs a
rebuild. After updating: a live flight saved some 650 m underground is fixed by adding its log again; the launcher's
own map is gone (*Places* opens the places page), so its `cache/launcher/` folder can be deleted; a phone certificate
made before November 2026 can be renewed on the Phone page. The field page on the phone was tried in an emulator
only, not yet at the field.

- **Blackbox downloads add every flight again.** The installed app stopped after the first flight of a file (a
  character in its own message could not be written), so the later flights of a session never showed up. A log that
  stops in the middle, because the drone's memory was full or the power went, is now kept up to that point instead
  of being refused whole: a 15-minute flight that filled the 16 MB flash was lost for its last few bytes.
- **Saved live flights are no longer drawn under the ground.** While armed, Betaflight's radio telemetry sends the
  height above the take-off point instead of the altitude above sea level; the live page knew it, the saved log did
  not, and put the flight some 650 m underground. Logs saved before can be added again to be fixed.
- **Security: files outside the scenes folder can no longer be read.** An address such as `/scenes/C:/...` served any
  file of the disk to this computer or to a phone that knew the PIN. Every path that comes with a request (a scene's
  files, the flight to replay, the place to delete or rename, the place to copy radio settings from) must now stay in
  its folder, and a title can no longer break its location file. Found by an audit of the code (`docs/audit-2026-11-30.md`).
- **A new places page.** The page where places are made was the busiest of the app: a light, colourful map with
  every drone zone of Switzerland in blobs, a list where names were cut ("00..."), and a long form whose cost and
  build button sat below the screen. Now it has the bar of the 3D viewer, with **0 Places** before 1 Prepare, 2 Fly and
  3 Review (which open the chosen place in that mode, also with the keys 1, 2, 3). **Your places** is a table: number,
  name, side, detail, flights, the day of the last flight, and a state (built, zones over a week old, not built). The
  chosen place's card shows how far the video reaches, how much is in sight at 30 m, its zones and when they were
  checked, and **Prepare**, **Edit and rebuild**, **Rename**, **Delete**. The map is dark by default (the grey
  swisstopo map turned negative; light and photo are one click away), with each place as a numbered square. **A new
  place** takes three steps on the right of the map: where (click where you stand; drag the pilot, the centre or a
  corner to resize), terrain (size, detail, ground) and radio, with what it costs (download, what is already here,
  scene size) and the build button always in view. **0 Places** is also in the 3D viewer's bar, and key 0 opens it
  (not during a live flight).
- **The launcher's home, in the same look.** A strip of states under the bar says at a glance whether the server
  runs, the internet answers, a drone or a radio is plugged in, the phone shares, and when the last backup was made.
  The home page shows the chosen place with its numbers in a row of cells and three buttons, **1 Prepare**, **2 Fly
  live** and **3 Review** (the day of its last flight), the last flights of every place, and what is left to do
  (flights without a battery pack, zones to refresh). The terminal look draws the place as amber contour lines of its
  bare ground with the video's reach, instead of a blurred block picture. The launcher takes the colours of the
  viewer, its "Map" page is now **Places**, and no "·" separates words any more.
- **A lighter 3D page**: three.js is minified, 810 KB instead of 2.1 MB (about 195 KB compressed), which counts on a
  phone over Wi-Fi. The same version (r186).
- **Settings, Video and control link: the radio values are open.** They showed as a folded 11-pixel "RADIO VALUES"
  row; the section's own title already says what they are. The version badge in Settings, Look (*FULL* or *LITE*)
  is at the size of the page's text.
- **Review: "Time in sight 98 %"** on one line, where "100 % of the time" took two in its cell.
- **Old tab names gone** from the packs page's hint and the docs: *3 Review*, *1 Prepare* and the Settings sections
  instead of *[flights]* and *[map]*.
- **Whole sentences in the launcher.** The radio's hint and the packs' summary on the Drone page run onto two or
  three lines instead of stopping mid-word; the folder in Settings is cut in its middle, so its start and its own
  name stay, and it takes the whole width of its column.
- **The home page says when places are hidden.** When not all fit in the strip, a tile on that side says how many
  ("› 7 more") and brings the next one in.
- **The Server state says "off" or "running"**, and names the quality only when it is *lite* ("running, lite
  quality"); "off (full)" needed its tooltip.
- **Map or 3D on the phone's field page.** A *Map / 3D* switch over the view, upright and on its side: the field
  page hides the top bar, and with it the map button. *Map* goes back to the last flat style used.
- **The launcher's Files page in the dark look**: its blocks are steps of the near-black green of the pages, so the
  ticked ones (yellow) are the only bright thing; before, they were light blue-grey.
- **Check boxes a finger and an eye can find at 200 %**: the launcher draws its own, at the screen's scale (Tk's
  stayed 10 pixels beside a 20-pixel text), on the Drone and Files pages.
- **A flight has one name in Review.** The header shows the flight's name as the list writes it, then one grey line
  with its day, time, what it came from and its file, instead of the file name in capitals, "LOG" and the file name
  again. A day written in a file name ("2026-11-29_vol1", "…_20261004_…") is read: the flight goes under that day, the
  day leaves its name, and its live log and blackbox share a row.
- **The Pack menu of a flight without battery data says so** ("no battery data in this flight") instead of opening
  empty.
- **On a phone:** the place menu ends with *All places, new place…* (the top bar has no room for 0 Places); words about
  keys are left out and the camera that moves with W A S D is not offered; the map button says *Photo 3D*,
  *Tactical* or *Sunlight*, without the letters A, B and C that nothing explained.
- **One map of your places.** The launcher's own map of Switzerland is gone: its PLACES tab (F2, Ctrl+F) opens the
  places page, which already showed the same places with more detail. About 1 300 lines less to keep in step.
- **The packs and phone-sharing pages in the look of the three modes**: the same top bar (0 Places to 3 Review),
  condensed capitals, buttons without brackets and big enough for a finger, the bar folded to its numbers on a phone.
- **The same number of no-fly zones everywhere.** The launcher and the places page counted every zone stored when the
  place was built ("1 to ask"), the viewer only those that apply today ("7 need permission"); all three now count
  the viewer's way, from the place's own zone file.
- **Finishing touches.** Review's playback bar keeps its buttons whole (its legend moves under them on narrower
  screens), the packs page's advice column is readable, a missing value no longer shows a unit, scenes without a sharp
  photo no longer log an error, the share page hides the certificate step while sharing is off, the launcher shows
  *[stop]* only when the server runs, place titles read the same on every page ("001 LAKE"), and "place" replaces
  "location" in the interface. Bigger frictions still open are listed in `docs/polish-2026-12-01.md`.
- **The field page on the phone.** A phone that follows the computer's flight now gets the field page too, as one
  column held upright (the four states, the view, distance, height, time and link, the warning, one button) and as
  the wide page's layout when turned on its side (view on the left, six readouts on the right). Turning the phone
  switches between the two. What only the computer can do (the drone on USB, the pack, the blackbox) stays there.
- **Safer phone sharing.** The certificate the phone installs can now only vouch for this computer on your own
  network (private addresses, localhost), never for another site, even if its key were copied; its keys are left out
  of backups. A certificate made before can be renewed on the phone page (the phone then installs the new one).
  While the secure page runs, a phone that opens the plain http address is sent to it before the PIN is read.
- **Lighter server.** Pages and the live flight reuse one connection (HTTP/1.1); the browser keeps pages and scene
  files and only asks whether they changed; the map page's cache overview is no longer rebuilt from the disk each
  time. On Linux (a Raspberry Pi) the launcher uses fonts that exist there, so the terminal look stays aligned.
- **Three modes instead of five tabs, and one settings page.** The field test found the viewer scattered: settings
  mixed with actions, "Fly" and "Follow" meaning several things, flights as raw file names, the pack chosen in four
  places. The top bar now has **1 Prepare** (F1: how far the video reaches, how much of the area stays in sight and
  the height to fly above, today's no-fly zones, your video and control systems, what the map shows), **2 Fly** (F2:
  the field page, now with *Connection*, *Training* and *Leave*, and a 3D view that reaches down beside the buttons:
  about half as tall again on a laptop; when another screen already flies this place, its big button reads
  *Follow this flight* instead of *Connect radio*) and **3 Review** (F3: the flights grouped by day, with
  their time, a readable name and LIVE, BLACKBOX or SIM tags, a live log and the blackbox of one flight on one row;
  six readouts, the pack of that flight, compare, rename and **delete**, which moves the flight to `deleted/`).
  **Settings** gathers everything that was spread over the Fly and Signal tabs. Help sits behind a **?**, tick boxes
  are left of their words, everything to touch is at least 48 px high, and no "·" separates words any more.
- **Two flat map styles for the field.** One button in the top bar (or M) switches between **A Tactical** (black,
  white contour lines every 10 m, green where the video reaches, magenta where the terrain hides the drone, amber
  dashed no-fly zones, range rings, scale, north), **B Sunlight** (black on white, hidden ground hatched, for a screen
  in the sun) and **C**, the photo in 3D. A and B draw no 3D terrain and no photo, so a laptop's integrated graphics
  stay cool during a live flight. Both also show the grid coordinates (LV95 or UTM) with a readout under the mouse,
  contour heights, summits, buildings, roads and paths (OpenStreetMap, fetched once for places built before) and the
  coarse terrain around the area, over a light relief shading. Contours come from the bare ground, smoothed, and
  their interval follows the zoom and the slope (10 m close in, up to 100 m far out), so steep ground is not a wall
  of lines. The map stops at the edge of that surrounding terrain instead of sliding into
  empty space, zone names are placed so they never cover each other, and moving the map stays smooth: the still
  layers are drawn once and moved by the browser, not drawn again every frame.
- **Calmer warnings, and two kinds of them.** The field test's logs showed the radio link at 99-100 % in every
  shadow the terrain model predicted (down to 18-25 m below the line of sight), while the sounds repeated every second.
  - **Predicted** (the terrain model): the signal now goes through 20 m below the line of sight before it counts
    (a setting; a live flight raises it by itself where the link stays good deeper). In the new **calm** mode, on by
    default, a predicted shadow while the real link is good shows on screen only. Repeats are slower and stop after
    a few reminders, the same warning back within 20 s is not announced again, and "clear" follows only a warning
    that was heard. On the field test's flights this leaves 0 to 2 one-second shadows instead of 2 to 20.
  - **Measured** (the radio's link statistics, several times a second): *link fading* when the link quality stays
    under 90 % for 2 s or the SNR is low with the transmitter already at 250 mW or more, then *signal weak* and
    *turn back* as before. Only the control link is measured: a DJI video link sends nothing to the radio.
  - The field page shows both, one line each: *Predicted* and *Measured*.
- **A field page for live flights.** After the field test (data too small, spread over several tabs, no telling
  whether the radio was linked or the flight saved), a live flight now opens one screen around the 3D view:
  - on top, the states in words, each with how fresh it is: radio (*linked*, last data 0.3 s ago), recording (points
    written, file name), GPS (satellites, enough for a rescue or not), battery per cell, and the drone on USB with its
    blackbox fill;
  - on the right, six big readouts: distance, height, speed, flight time, control link, video line of sight;
  - at the bottom, the warning in words, today's flights in this location (live log saved, blackbox in Alpline) and
    big buttons: connect, end the flight and save, download the blackbox (F10, B).
  The blackbox download shows in a large box there. [leave] goes back to the usual view; [field page] in the Fly tab
  opens it again. Not on phones, which keep their layout.
- **A smoother live flight.** With a GPS position only every few seconds (ELRS at a low telemetry ratio: 2.9 s on
  the field test), the drone went straight on and then jumped to each new position. It now follows the turn the
  last positions show and glides to the next one; the trail still goes through the real positions.
- **A lighter 3D view on laptops.** During a live flight the view draws fewer pixels and at most 20 frames a second
  while you are not moving it; anywhere, when frames stay slower than 25 a second, the resolution steps down.
- **No more empty moment at start-up.** The installed app's first picture now stays until the launcher's window is
  on screen; between the two there used to be half a second to a second and a half with nothing, and the picture
  sometimes shrank to a small square just before it went. The window's title is right from the start too.
- **The phone, checks and files pages in the launcher's two looks.** They had only taken the look's titles; now each
  is drawn for it (designs on the canvas: phone A for game, phone B for terminal, checks A, files B).
  - **Phone:** a big *share* switch, the address and the PIN large, and the QR code on the page itself (it used to
    open in the browser), with the access check as a list that says what is fine. In the terminal look the QR code is
    amber and a live log shows what the phones do: PIN typed, wrong PIN, page opened.
  - **Checks:** one big *run* button; each group of tests is a card (game) or a line `Basics ...... [ ok 46 ]`
    (terminal) that fills in as its results come. **R** runs, **C** copies the report.
  - **Files:** in the game look the space is a map of blocks, big for big, and a click ticks one; in the terminal
    look it is a tree like `du`, with the scenes place by place. The backups are listed by date.
- **Follow a live flight on several screens.** With the radio on the computer, your phone (or a spotter's) can show
  the same flight at the same time: *[follow this flight]* in *[fly]*. Connecting on a second screen no longer cuts
  the flight of the first.

## 1.3.0 (November 2026)

The launcher has a new face, in two looks to choose from (pictures, or amber and keys) with a home page for your
selected place, and a start-up screen; the logo's heart is now a triangle. On the map, buildings now block the
signal. **Rebuild a location** to get the buildings in its signal shadows (no new download); everything else works
at once. Moving the pilot point during a live flight now works outside Switzerland, and the 3D view opens on the
normal quality again.

- **Buildings now block the signal.** The 3D buildings used to be drawn only: on a bare-ground scene (France, the
  United States, Switzerland with `surface: dtm`) a drone between tall blocks looked in sight. The signal shadows,
  the 3D blind-spot volumes, "in sight", the flights' line of sight and the live checks of the simulator and Fly
  now count them, while heights above ground are still measured from the street. A pilot point that falls inside a
  building now stands on its roof, and the instruments say so. In a dense city this is much more pessimistic than
  before, and still a simplification: building heights come from OpenStreetMap (or a default of about 8 m), and
  reflections off walls, which often keep a weak link around a corner, are not modelled. **Rebuild a location** to
  get it (the tiles and buildings already downloaded are reused).
- **No more flash of the old loading screen.** Opening a location showed the drawn Alps for a moment before the
  place's photo: they stayed while the viewer started, and until the whole photo (up to 10 MB and more) was
  downloaded and decoded. Now nothing is drawn until the location is read; then the photo's frame comes, filled
  almost at once with a small copy from the local server. The drawn Alps are kept for a place without a photo.
- **The logo's heart is now a yellow triangle, point down.** The flower has three blades, and the old four-sided
  square could not sit evenly among them: it covered the top blade and looked pushed up. The triangle keeps the same
  gap to all three. The icon, the logos, the launcher's animation and the installer icon are all redrawn from the
  same geometry.
- **A start-up screen.** The installed app now shows a picture the moment it is started (the flower and the name,
  with the current step written under it), instead of nothing for the few seconds a cold start takes. The launcher's
  window then opens with a short start-up screen: the photo of the place you selected last, with a line that fills
  as the launcher gets ready. It goes by itself within three seconds, or at a click or a key.
- **The launcher in two looks, and a home page.** *Settings → look*: **game** shows your places as pictures, with
  a new home page where the selected place's aerial photo fills the window, its numbers over it, a big *FLY IN 3D*
  button and your other places as photo cards; **terminal** is one amber colour and everything on keys, with the
  places as a list and the selected one drawn as a relief of its real heights in big amber blocks. The side rail is
  gone: the pages are tabs along the top (game) or function keys along the bottom (terminal), **F1** to **F7** in
  both. Every page follows the look: in the game look large titles, the drone page as a big card with *DOWNLOAD
  BLACKBOX* and *FLY LIVE IN 3D*, the settings as large rows with a picture of each look; in the terminal look boxed
  headings, actions on keys (**B**, **L**, **P** on the drone page) and the settings as a config screen (**↑ ↓**
  choose, **← →** change, **Enter** applies). The map is still there, on its own page. Switching the look restarts
  the launcher.
- **The pilot point can be moved anywhere in the world.** During a live flight, *use my take-off point* refused any
  place outside Switzerland (a leftover from before Alpline went worldwide). It now works everywhere, as long as the
  point is inside the location's area (it says how far outside it is otherwise).
- **The 3D view opens on the normal quality again.** *Showcase* lasts while the window stays open and every new
  window starts on *normal*; a showcase choice remembered by an older version is forgotten.

## 1.2.0 (November 2026)

France and the United States now get their national terrain and aerial photos, the viewer has a calmer, more
professional look, and Alpline can be tried in the browser without installing anything. Elsewhere outside
Switzerland the terrain is still the coarse worldwide model. **Rebuild a location** to get what is new for it (the
French or American data, the sewn surroundings, the corrected photo south of Switzerland): the first rebuild
downloads its tiles again.

**Terrain and photo**

- **France in full detail:** places in France now get IGN's aerial photo (15-20 cm, instead of the 10 m satellite
  picture) and its 1 m bare-ground heights (instead of the 30 m worldwide model): houses, paths and trees show,
  and signal shadows follow the real ground. Places across the border get the best of each side: swisstopo in
  Switzerland, IGN in France, the worldwide data elsewhere.
- **United States in detail:** places in the 48 states, Alaska and Hawaii now get the USGS bare-ground heights
  (3DEP: 1 m where the country was scanned by lidar, which is most of it, 10 m elsewhere) and the NAIP aerial
  photo (about 60 cm). The photo is often a few years old (2017 to 2019 in the places tried, 2013 in Hawaii).
- **Newer satellite photo elsewhere abroad:** the ESA WorldCover Sentinel-2 picture of 2021 (about 10 m) instead of
  the 2016 one. It is the average of a whole year, so where snow lies all year (glaciers, the highest summits) it
  has no picture: those parts come from the 2016 picture, which stays as the fallback.
- **No more thin black lines in the photo south of Switzerland:** around Mont Blanc and Aosta a 10 to 20 m band
  along some 1 km tile edges stayed empty.
- **Surroundings:** a location is now built with a coarse ring of terrain around it (as wide as the area on each
  side, 2 to 6 km, from the worldwide data), so the peaks and valleys around show. It is sewn to the area with no
  gap (it takes the area's heights at the border and blends back over about 150 m) and ends in a crisp wall, like
  a model on a table. Three looks in *Map > Advanced > Surroundings*: contour lines every 50 m (the default), the
  satellite photo or a pale relief, or off. It carries no signal data. Route locations do not get one.

**The viewer**

- **A calmer, more professional look:** Inter for words and JetBrains Mono for figures (both built in, so they work
  offline); yellow is kept for measured values, the selection and the one main button; one setting per row, every
  fold opens the same way, and text is a size larger. A top bar holds the place, its coordinates, the camera modes
  and the two pages (Locations, 3D viewer) as tabs; the tabs with icons are on the left, and on a wide screen the
  view opens on the terrain with the panel closed until you click a tab. On a phone the layout stays as it was.
- **Instruments:** a card in the view's corner gives the video range, how much stays in sight within it at the
  chosen height ("In sight within 232 m", with a warning when the range covers little of the map) and the ground
  at the pilot; position and data credits are one click away. It folds to one line.
- **Clean view by default:** a location opens with just the terrain, the photo and the pilot. The signal colours,
  the range bubble and the distance rings are one click away and stay on once you switch them on. The Signal tab
  starts with your setup, then what the map shows. No-fly zones still show.
- **Playback bar:** docked along the bottom of the view on a wide screen, coloured by where the signal held, was
  hidden by terrain (violet everywhere now) or was lost; *hide* tucks it away.
- **Loading screen:** the place's own aerial photo appears blurred and in coarse blocks and turns sharp as the 3D
  view loads, then says "ready".
- **Sharp close-up in the free-fly and drone views:** the patch of full-detail terrain now follows the ground you
  look at. It used to stay where the orbit view had left it.
- **Showcase quality:** *Map > Advanced > Quality: showcase* draws the whole area about four times finer (3200
  points a side instead of 1500: a 6 km area at 2 m is sharp everywhere) and the sharp close-up about seven times
  larger. For a strong graphics card (about 1 GB of its memory); not offered on a phone or in Lite.
- **Digital video systems in the radio setup:** *Signal > Radio range* now offers DJI O4 Air Unit, O4 Air Unit Pro,
  O3 Air Unit (CE and FCC versions) and Walksnail Avatar HD Pro next to the analog setups. Their range is the one
  the maker gives for an open field (for example 6 km for the O4 in CE). Save the setup for the location to
  recompute its signal shadows.
- **Keyboard and screen readers (viewer and map page):** every setting, slider and drop-down has a name, buttons
  say what they do and whether they are on or open, and messages are read out. Lists and search results work with
  Tab and Enter. Space presses a button reached with Tab instead of playing the flight; Esc closes the ··· menu.

**Map page, launcher, brand**

- **New locations map layout:** the map page now looks like the viewer: a top bar with the name, the place search
  and the position under the mouse; New, Saved and Layers tabs beside the map; one setting per row, grouped as
  location, terrain and radio. On a phone the panel is a sheet under the map.
- **Launcher map:** Switzerland is the map, cut along its border, with the satellite picture all around it; zoomed
  out past Switzerland, the whole map is the satellite picture.
- **New logo:** an edelweiss that is also a propeller, with three small chevrons for the signal; the icon is the
  same flower on the Swiss red square.
- **Online demo:** the 3D viewer runs in the browser at <https://lieka-aphelym.github.io/Alpline_FPV/>, with a
  ready-built place (Rochers de Naye) and a demo flight. It has no building, no live flight and no sharp close-up.

## 1.1.0 (November 2026)

Alpline now works outside Switzerland.

- **Locations anywhere in the world:** a location outside Switzerland builds from the Copernicus worldwide
  elevation model (about 30 m), with the Sentinel-2 cloudless satellite photo of 2016 (about 10 m). Signal shadows,
  flight replay, live flight and the training flight work on it; 3D buildings take their heights from
  OpenStreetMap. This is a first step: the terrain is much coarser than swisstopo's (a ridge is right, a row of
  trees is not), and there are no drone zones for other countries yet. Swiss locations keep swisstopo data.
- **Maps for the whole world:** the map page creates and shows locations anywhere: it switches to OpenStreetMap
  (or a satellite layer) outside Switzerland, takes a position such as `47.26 11.39`, finds places worldwide once
  you switch that on (it sends what you type to Photon, the OpenStreetMap search; off by default),
  and gives the ground height there. The launcher's map zooms out to the whole world, as a satellite picture
  around the Swiss map.
- **OpenStreetMap layer showing "Access blocked" tiles:** the map page now tells OpenStreetMap which page asks for
  its tiles (only the address of your own Alpline server, never the PIN link), as its usage policy requires. If
  OpenStreetMap still does not load abroad, the map shows the satellite layer instead.
- **Launcher map:** it downloads its map once more after this update (its stored tiles changed).
- **Cache clean-up covers the worldwide data:** `cache prune`, `cache clear` and `cache info` (and the launcher's
  *[clean unused tiles]*) now handle the worldwide model and photo too.
- **Swiss locations at the border:** terrain across the border is now real (worldwide model) instead of a guess
  from the last Swiss heights, and the photo there is the satellite one instead of black.

## 1.0.0 (November 2026)

First public release.

- **3D locations from swisstopo open data:** any place in Switzerland, built from swissALTI3D / swissSURFACE3D and
  SWISSIMAGE, with 3D buildings and the FOCA drone zones.
- **Signal planning:** range spheres per radio link, the signal shadow ("dark zone") for several flying heights,
  predicted link margin with terrain diffraction.
- **Flight replay:** EdgeTX / OpenTX telemetry, Betaflight / INAV blackbox, GPX and plain CSV; the path coloured by
  line of sight, margin, height or any logged value; flight video next to the 3D view.
- **Blackbox straight from the drone** over USB, each flight added to the location it was flown at.
- **Live flight:** the drone on the map from the radio's telemetry, with line-of-sight and battery warnings.
- **Battery analysis:** packs, internal resistance, health over time, notes.
- **Training flight:** a simulator on your own locations.
- **Launcher:** Switzerland map of your locations, drone and radio detection, phone sharing with a PIN and https,
  self-checks, file clean-up, backup and restore.
- **Full and Lite modes,** dark and light themes, a phone layout that installs as an app.
- **Windows installer** (`AlplineSetup.exe`), for your user only, no administrator rights.
