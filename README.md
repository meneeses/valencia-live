# València live

**Try it: [valencia-live.vercel.app](https://valencia-live.vercel.app)**

![The model by day](docs/day.png)

Say where you want to go, and it takes you there by bus, metro, tram, train, Valenbisi or on foot, step by step, over a 3D model of Valencia that shows what is going on now: buses and trains on their lines, bikes per station, traffic, air, weather and parking, lit by the real position of the sun. It reaches from Sagunto in the north to the Albufera in the south, and inland to Torrent, Paterna and Bétera. In Valencian, Spanish and English. Every data source has a plug you can pull, to watch the breaker open, the fallback take over and the page say how old its data is.

| By night | Following a train |
| --- | --- |
| ![Night](docs/night.png) | ![A live commuter train](docs/train.png) |
| **A place, and what is around it** | **With three plugs pulled** |
| ![Search](docs/search.png) | ![Trains fall back to the timetable](docs/unplugged.png) |
| **A line: its route, its times, what is on it now** | **How to get there** |
| ![Line 95](docs/line.png) | ![A trip](docs/trip.png) |
| **La terreta: feasts, falles, fountains** | **On a phone** |
| ![La terreta](docs/terreta.png) | ![A trip on a phone](docs/mobile-trip.png) |
| **The whole region** | **Catarroja, Massanassa and the dry bed between them** |
| ![Region](docs/region.png) | ![Catarroja](docs/catarroja.png) |

## Run it

Node 22.18 or newer. No keys, no accounts.

```sh
npm install
npm run dev          # http://localhost:5303
npm test             # unit tests, no network
npm run check:live   # asks the real providers once and checks their answers
npm run build        # static files in dist/, plus the function in api/
```

`BASE_PATH=/valencia-live/ npm run build` builds for GitHub Pages; the default is `/`. `VITE_LIVE_API` is the address of the train proxy, `/api/live` unless set; `none` builds for a host that only serves files. `SITE_URL` sets the absolute address used by the social card. The workflow in `.github/workflows/ci.yml` tests and builds on every push, and publishes only when started by hand with the deploy box ticked.

### Where it can be published

- **Vercel:** everything works. `dist/` is the site and `api/live.ts` becomes one function. No settings, no secrets.
- **GitHub Pages or any file host:** build with `VITE_LIVE_API=none`. Trains then run from the timetable and are labelled so, and there are no weather warnings. The rest is the same.

## What moves, and how sure we are

| | Source | Shown as |
| --- | --- | --- |
| City buses | EMT, every bus that reports its position | Live. Usually some 25 buses, a small part of the fleet: the page says how many report |
| City buses that do not report | EMT's official timetable | Only on the line that is open, labelled as timetable |
| Metrobús, to the towns around the city | What its own web app says at a stop: minutes, position and how full it is | Live, for the bus of a trip and at the stop that is open. Everywhere else the official timetable, labelled as such |
| Cercanías | Renfe's live map, else its open GTFS-Realtime feed, else the timetable | Live with delay, live without delay, or timetable |
| Long distance | Renfe's live map | Live |
| Metro and tram | Metrovalencia's official timetable | Timetable, always: tinted with the colour of the line, never called live |

A live vehicle is matched to the shape of its line and moves along it. Between two positions it goes on at its last known speed for 15 seconds, then it slows down and waits, never past the next stop. Going on for longer brought real buses no closer to where they were seen next.

**Asked at the right moment.** EMT publishes every 30 seconds, Renfe every 15 to 20. The app listens for that beat and asks just after it, so a new position is on the map a few seconds after it is published. The proxy keeps positions for four seconds at most. After four minutes of silence it goes away. The published timetables end, some after a few weeks (`npm run transit:check` says when); after that day the source fails with that reason instead of inventing trains. A weekly workflow [renews them](#renewing-the-timetables).

## Finding your way

The first screen asks one question, *where to?*, and has five shortcuts: home, work, what leaves near me, the lines, and *la terreta*. The rest is one touch away: the menu, and what the map shows.

- **Trips** start from where you are or from any place, leaving now, at a time, or to **arrive by** a time. Each option says what it is good for: quickest, less walking, no change, Valenbisi (with the bikes and free docks of this moment) or on foot. Walks follow the real streets, by name, and end at the doors of the metro. An option also shows the next departures if you miss it, what Renfe says about its lines, and a button that opens the same trip in Google Maps.
- **Start** guides you through one step at a time: walk, wait, ride with the stops that are left, get off at the next one (it shakes and beeps), and arrived. It follows your position, and goes by the timetable where there is none, as in the tunnels of the metro. The screen has to stay on.
- **La terreta** is the part for those who live here, and what a general map does not have: the next feast and how many days are left, the 345 falles with the motto and the artist of their monument, 800 drinking fountains, the toilets in the parks, the air-raid shelters of the Civil War, the water court on Thursdays, and a Valencian word a day.
- **Home and work** are one touch, once you have said where they are. They stay on the device.
- **Near me** lists what leaves from the stops around you, by line and direction, with the minutes.
- **Search** (or press `/`) knows 15,600 streets, 12,300 shops, schools, museums and other places by name or by kind, every station and stop, the lines and each vehicle on them, in Valencian, Spanish or English, with or without accents.
- **A place** shows the next departures if it is a station, and what is around it: bikes, parking, air, traffic, stops, with the distance.
- **Lines** lists every bus of the city and of the towns around it, metro, tram and commuter line. Filter it by number, or by a stop or street to see which lines go there. A line shows its route on the map, each stop with its next times and the whole day, and the vehicles on it now, each with a button to follow it. Star the ones you use.
- **Tap** any spot on the map to see what is around it, or point at your door when you plan a trip.
- **Your bus.** An option of a trip shows the vehicle that you wait for: in how many minutes it is at your stop, how many stops it has left, how full it is, and its way to you on the map. Every stop of the ride is listed with its time.
- **Follow** a bus or a train from above, or ride along just behind it.
- **Share** copies a link that opens on the same view and the same place, line or trip.
- **Install** it from the browser's menu. It then opens without a connection too, with the last timetables it has seen; live data needs a connection.
- **Play** runs the light of a whole day.

## How it works

```
 provider      resilience, one Source per provider           one Feed per kind of data
+---------+   +------------------------------------+   +----------------------------------+
|  fetch  |-->| timeout > validate > breaker > retry|-->| first choice, else the fallback, |
| (+plug) |   +------------------------------------+   | else last good, else snapshot    |
+---------+             adapter: maps the              +----------------+-----------------+
                        answer to the domain                            |
                                                          localStorage  |  subscribe
                                                                        v
                                              React panel and summary, three.js scene
```

| Folder | What is in it |
| --- | --- |
| `src/resilience/` | Timeout, retry, circuit breaker, feeds, polling, the plugs. No framework, no knowledge of cities. |
| `src/sources/` | One adapter per provider: URL, schema, mapping. `catalog.ts` lists them with their intervals. |
| `src/domain/` | The normalised model, tracks and timetables, matching buses between answers, the one-line summary, the sun. |
| `src/scene/` | The region in three.js: chunks, facades, landmarks, vehicles, light. |
| `api/` | One stateless function that passes on the feeds a browser may not read. |
| `src/ui/` | React components and copy in Valencian, Spanish and English. |
| `scripts/` | Builds the region from map tiles and the lines from GTFS, records fixtures, checks the live providers. |

## Decisions and trade-offs

**The browser talks to the providers directly wherever they allow it.** That costs nothing to host. The price: every visitor makes their own requests, and a provider that drops CORS breaks us. Renfe and AEMET do not allow it, so they go through `api/live.ts`. That function knows five fixed addresses and never takes one from the caller, keeps only what lies in the region, answers within a deadline, and lets the hosting share each answer for a few seconds, so a thousand visitors cost Renfe one request.

**Our own planner, with Google Maps as the way out.** Its transit data needs a billing account, and I found no sign that it exposes where vehicles are. The operators' own feeds do, without a key. A plain link opens the trip there for whoever prefers it or needs a door number; it is the only thing here that sends a trip anywhere, and only when you touch it.

**A site for the city, not a second Google Maps.** The trip is a service; the reason to come back is the rest. The open data on the falles also holds the names of each fallera major and president, children among them. The build leaves those out (`scripts/terreta-build.mjs`).

**One question first.** The first version showed some 25 controls at once and three ways to look for the same thing. What helped to decide: [progressive disclosure](https://www.nngroup.com/articles/progressive-disclosure/) and [bottom sheets](https://www.nngroup.com/articles/bottom-sheet/) by Nielsen Norman Group, and two critiques of Citymapper by students of the Pratt Institute ([one](https://ixd.prattsi.org/2026/09/design-critique-citymapper/), [two](https://ixd.prattsi.org/2026/02/design-critique-citymapper-ios-app/)), which name what goes wrong on the way: a step that stays lit after boarding, no end to the trip, the wrong door of a station. Saffron is the colour of the one thing to do next, and of nothing else that can be touched.

**A timetable is not a position.** Nobody publishes where the metro is. The timetable fills that gap, but it looks different on the map, says "timetable" on its card, and has a mark of its own in the panel.

**Buses are recognised by movement.** EMT gives every position a new id at each refresh. `BusFleet` pairs old and new positions by line, journey, distance and time, which also tells the direction, and with it the side of the street.

**The breaker sits inside the retry.** It counts real attempts, and when it opens half way through a retry loop the loop ends. Failures that a retry cannot fix, such as a changed schema, open it at once.

**The plug breaks `fetch`, not the interface.** An unplugged source goes dead, hangs or answers nonsense below the timeout, retry and breaker, so what you see is the code that handles a real outage. Plugging it back in only removes the fault: recovery waits for the breaker's own probe.

**Failed data stays, with its age.** A reading is live, held or a snapshot, and the page says which. The bundled snapshot is dated and appears only when nothing was ever received on that device.

**A slow source is worse than a dead one.** The fallback is asked only after the first choice has used its three tries, up to about 20 seconds when it hangs. Asking both at once would be faster and would double the load on free public services.

**Provider timestamps are not taken on trust.** Parking lists 25 car parks and only 8 were still reporting when I checked, so records past a maximum age are dropped. The traffic state layer has no timestamp at all, and the interface says so. A per-street vehicle count layer was left out because it never changed in half an hour of watching; the individual counters are used instead.

**The region is built ahead of time and loads in pieces.** An outline of everything (about 400 KB) comes first: coast, main roads, hills, and each town as merged low blocks. Squares of two kilometres replace it near the camera, 335 of them, 3 MB in all. The first visit downloads about 1.4 MB, some 1 MB of that before the first picture. New buildings need a rebuild (`npm run region:fetch`, then `region:build`).

**Dry riverbeds are drawn dry.** Most watercourses here carry water only after heavy rain, so a full blue river would be wrong, and beside the towns that the flood of October 2024 hit it would be in poor taste. OpenStreetMap marks the Palancia, the Rambla del Poio between Catarroja and Massanassa, the Carraixet, the Picassent ravine and most of the new channel of the Turia as intermittent. Where only the line along the middle has the mark, the bed takes it from the line. Those are gravel with reeds. Water stays where the map says it is permanent: the Turia upstream, canals, the mouths at sea or lake level. The [river basin plan of the Júcar authority](https://www.chj.es/es-es/medioambiente/planificacionhidrologica/Documents/Plan-Hidrologico-cuenca-2021-2027/Documentos-iniciales/PHJ2127_DI_PostCP_Anejo_7_Rios_Temporales.pdf) (annex 7) also classes the Palancia from Sagunto to the sea and the Carraixet as occasional or episodic streams, and [Camarasa-Belmonte (2021)](https://publicaciones.unirioja.es/ojs/index.php/cig/article/view/4838) studies the Poio as an ephemeral one. For the new channel of the Turia I have only the map.

**The ground follows the hills.** Streets, town ground and fields are cut along the folds of the relief (`src/scene/drape.ts`) and laid on it, and lines, stations, vehicles and the camera take their height from the same function. The relief fades to height zero where a hill ends.

**The search never leaves the browser.** The index of streets and places is one file, made from the same map tiles (`npm run places:build`), and downloaded, some 350 KB, when the search box is first touched. What you type, and where you are if you press "near me", is sent to nobody. A shared link holds the view and the place that you picked. It never marks where you are, but if the map is showing that area, so does the link.

**The trip planner runs in the browser.** It searches the published timetables in rounds, one ride more each time, and takes milliseconds, so no server learns where you go. The streets for the walks come from the same map tiles (`npm run streets:build`), in squares of four kilometres that load around both ends of a trip, some 150 KB each at most. It does not know about delays, traffic or closed stops; a bus that is seen on its way is shown next to the time of the timetable.

**Nothing may flicker.** Windows, tiles and stripes are smaller than a pixel from far away. The shader computes how much of each pixel they cover instead of taking a sample, the shadow map only moves by whole texels, and new blocks fade in over the simple ones before those go. Measured over the same slow camera moves, 57 to 78 percent less of the picture jumps than before.

**Detail goes where the camera is.** Trees have three levels and cars two, by distance. Buildings are fully solid except while they fade in or stand before a followed vehicle, because a surface that may have holes keeps the graphics card from skipping what lies behind it. Values that are the same all over a triangle are taken from its first corner (`WEBGL_provoking_vertex`): with the default, Direct3D needs an extra stage, which cost up to a quarter of a frame.

**Following keeps the vehicle in sight.** The camera settles behind it at a distance that depends on its length, and buildings and trees in between are not drawn inside a cone around it. Zooming and turning still work.

**Leaves, grass, asphalt, waves and clouds are drawn too.** They all read one small sheet of random numbers that is made when the page opens, where they used to work out the noise for every pixel. That paid for the detail: on a weak laptop chip with the screen of a phone, a frame costs within 4 percent of what it did in the city and about 7 percent more over open sea. Nothing extra is downloaded.

**Facades are drawn, not downloaded.** Windows, shutters, balconies, shops and roof tiles come from the shader, laid out along the outline of each building. That is why a town of 100,000 buildings fits in 3 MB, and why no facade is the real one.

## Tests

Vitest, with fake timers and answers recorded from the real providers: breaker transitions, retry timing, fallback and recovery, stale labels, schema drift, the mapping of every adapter, the summary, the sun against known values, bus parsing and matching, positions from the timetable (after midnight, on holidays, across the clock change of the season, past its last day), an ended timetable, the lines and their directions, trips with changes, arriving by a time, bikes, walks through the streets, the guide from door to door, the feasts of the year, what leaves near a place, the search (accents, typos, kinds, lines), what is around a place, shared links, tracks, the proxy, the relief under the streets, the choice of chunks, and the region files themselves. The scene and the components have no automated tests; they were checked by hand in Edge. `npm run check:live` is kept out of the suite because a provider's bad day is not a bug here.

## Renewing the timetables

`.github/workflows/renew-timetables.yml` runs every Monday, or by hand from the Actions tab. It downloads the timetables of EMT, Metrobús, Renfe and Metrovalencia, builds `src/data/transit/` and `src/data/tracks.json`, compares them with the current ones, and runs the tests, the typecheck and the build. If `src/data/transit/`, `src/data/tracks.json` or `src/data/network.json` changed, it opens a pull request on the branch `renew-timetables`, or updates the one still open. Nobody but you merges it, and merging publishes the site.

The run fails, and proposes nothing, when

- a download fails three times, or is not the file it should be;
- a timetable has expired or has not begun;
- a timetable has less than 80 percent of the current lines, or less than 60 percent of the trips on its busiest day (`scripts/lib/renewal.ts`). If the operator really cut that much, renew by hand and commit;
- a test, the typecheck or the build fails.

By hand, from a clean checkout:

```sh
npm ci
rm -rf .cache/transit      # files that are there are not downloaded again
npm run transit:fetch      # about half a minute, 38 MB
npm run transit:build
npm run transit:check      # against the last commit
```

- **What GitHub needs:** the workflow on the default branch, because scheduled runs only start from there, and "Allow GitHub Actions to create and approve pull requests" ticked under Settings, Actions, General. In a public repository GitHub stops scheduled workflows after 60 days without activity; the Actions tab then has a button to start them again.
- **The rails** that metro and trains are laid on come from the map, not from the timetables. They are in `scripts/data/rails.json`, so a renewal does not need the map tiles. After a new `region:fetch`, `npm run transit:rails` updates them.
- **`src/data/network.json`** is the city's traffic network. Neither command writes it: `npm run region:network` does.

## Limits

- The map has no house numbers. A search for one finds its street; point at the door on the map if the street is long.
- The guide cannot speak to a locked phone. On an iPhone it beeps but does not shake, because Safari does not let pages do that.
- The feasts are worked out from their rules (Easter, last Sunday, fixed days), not from a published programme, so a date that is moved one year will be wrong here. `npm run terreta:build` renews the falles after each March.
- Nobody publishes disruptions of EMT or Metrovalencia in a form that I found, so only Renfe's notices are tied to a trip. EMT's own arrival estimates are not open either.
- The light slider moves the sun only. There is no history: the data is always the latest.
- The city says the traffic state is refreshed every three minutes. It gives no time for it, so the age shown is that of the answer.
- Air stations publish hourly. The stand-in for air and weather is a model, not a measurement, and is labelled.
- How many cars there are follows the counters. Where each one drives is invented, and they move three times faster than life.
- Landmarks are simplified sketches from public dimensions; ships, cranes and planes are still decoration. The walls of the castle of Sagunto follow the relief, not a survey. The trees are one in eight of the municipal inventory.
- Bikes, traffic and parking are city services and end at its limits. The page says so outside.
- I found no reuse terms for three sources. The Metrobús file is public and listed as official in the [Mobility Database](https://mobilitydatabase.org), but carries no licence. The [EMT layer](https://geoportal.valencia.es/server/rest/services/EMT/Seguimiento_EMT/MapServer) has an empty copyright field; the city's [open data policy](https://www.valencia.es/web/gobierno-abierto/cas/datos-abiertos/reutilizacion/politica-de-uso-datos-abiertos/politica-de-uso) is CC BY 4.0 but covers what its catalogue lists, and I did not find the layer there. Metrovalencia's [legal notice](https://www.metrovalencia.es/es/aviso-legal/) does not mention its data, and the GTFS file carries no licence. The [national access point](https://nap.transportes.gob.es/licencia-datos) has a licence for the data taken from there, which ours is not. Ask all three before any commercial use.
- Buses that only serve one town and the long lines of the Generalitat beyond the metropolitan area are not here yet.
- The live buses of Metrobús come from the service behind its [web app](https://metrobus.softoursistemas.com). It is open but not documented and has no published terms, so it may change or go away; then the timetable speaks. It answers per stop, so there is no map of all its buses. The page asks for one stop at a time, every 15 seconds, and visitors share the answers.
- Renfe's live map has no published terms for reuse; the open GTFS-Realtime feed stands behind it. Either could go away.
- Metrovalencia publishes straight lines between stations, so its trains, like Renfe's, are routed over the rails in OpenStreetMap. A few stretches at the edge of the map are still straight.
- River and rain gauges (SAIH Júcar) are left out because the service rejects automated requests. Noise is left out: I found no live public feed.
- Weather warnings are repeated from AEMET as a convenience. This is not an emergency service.

## Data and licences

| Data | Source | Licence |
| --- | --- | --- |
| Buildings, streets, walks, metro entrances, parks | [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors, [OpenMapTiles](https://www.openmaptiles.org/), served by [OpenFreeMap](https://openfreemap.org) | ODbL, CC BY 4.0 |
| Traffic, vehicle counts, parking, air, weather, trees | [Ajuntament de València](https://opendata.vlci.valencia.es) | CC BY 4.0 |
| Falles, fountains, toilets, shelters | [Ajuntament de València](https://opendata.vlci.valencia.es) | CC BY 4.0 |
| Valenbisi | JCDecaux, GBFS feed | Licence Ouverte |
| Valenbisi, stand-in | [CityBikes](https://citybik.es) | No terms stated |
| Bus timetable and routes | EMT València, [GTFS](https://opendata.vlci.valencia.es) in the city's open data portal | CC BY 4.0 |
| Metrobús timetable and routes | [Autoritat de Transport Metropolità de València](https://metgovalencia.com), [GTFS](https://gateway.softoursistemas.com/auth/public/gtfs/atmv-publico/active) | No terms found, see limits |
| City buses, live | EMT València, on the [city's map server](https://geoportal.valencia.es) | No terms found, see limits |
| Trains, timetable, live feed and notices | [Renfe Data](https://data.renfe.com) | CC BY 4.0 |
| Metro and tram timetable | [Metrovalencia (FGV)](https://www.metrovalencia.es), GTFS | No terms found, see limits |
| Weather warnings | © [AEMET](https://www.aemet.es/es/nota_legal) | Reuse with attribution |
| Hills | [Terrain Tiles](https://registry.opendata.aws/terrain-tiles/) (SRTM, EU-DEM, IGN) | Open, with attribution |
| Air and weather, stand-in | [Open-Meteo](https://open-meteo.com), CAMS | CC BY 4.0, free for non-commercial use |

`public/region/`, `public/places.json`, `public/terreta.json`, `public/streets/`, `src/data/transit/`, `src/data/tracks.json`, `src/data/network.json` and `scripts/data/rails.json` are derived from this data and keep its licences. Fonts: Oldenburg and Alegreya Sans, SIL Open Font License.

The code is MIT. Made by [João Meneses](https://devmeneses.com) ([GitHub](https://github.com/meneeses)).
