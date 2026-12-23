# València live

![The model by day](docs/day.png)

A 3D model of Valencia, in the browser, showing what the city is doing now: bikes per station, traffic, air, weather and parking, lit by the real position of the sun. Every data source has a plug you can pull, to watch the breaker open, the fallback take over and the page say how old its data is.

| By night | With two plugs pulled |
| --- | --- |
| ![Night](docs/night.png) | ![Two sources unplugged](docs/unplugged.png) |

## Run it

Node 22.18 or newer. No keys, no accounts, no server.

```sh
npm install
npm run dev          # http://localhost:5303
npm test             # unit tests, no network
npm run check:live   # asks the real providers once and checks their answers
npm run build        # static files in dist/
```

`BASE_PATH=/valencia-live/ npm run build` builds for GitHub Pages; the default is `/`. `SITE_URL` sets the absolute address used by the social card. The workflow in `.github/workflows/ci.yml` tests and builds on every push, and publishes only when started by hand with the deploy box ticked.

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
| `src/domain/` | The normalised model, the one-line summary, the sun. |
| `src/scene/` | The city in three.js. |
| `src/ui/` | React components and copy in English and Spanish. |
| `scripts/` | Builds the city file from map tiles, records fixtures, checks the live providers. |

## Decisions and trade-offs

**The browser talks to the providers directly.** All of them allow it (CORS) and need no key, so the site is static files and costs nothing to host. The price: every visitor makes their own requests, there is no shared cache, and a provider that drops CORS breaks us. I would add a small proxy when a source needs a key, when traffic gets near a provider's limit (CityBikes allows 300 requests an hour per address, Open-Meteo 10,000 a day), or to share one breaker and one cache between all visitors.

**The breaker sits inside the retry.** It counts real attempts, and when it opens half way through a retry loop the loop ends. Failures that a retry cannot fix, such as a changed schema, open it at once.

**The plug breaks `fetch`, not the interface.** An unplugged source goes dead, hangs or answers nonsense below the timeout, retry and breaker, so what you see is the code that handles a real outage. Plugging it back in only removes the fault: recovery waits for the breaker's own probe.

**Failed data stays, with its age.** A reading is live, held or a snapshot, and the page says which. The bundled snapshot is dated and appears only when nothing was ever received on that device.

**A slow source is worse than a dead one.** The fallback is asked only after the first choice has used its three tries, up to about 20 seconds when it hangs. Asking both at once would be faster and would double the load on free public services.

**Provider timestamps are not taken on trust.** Parking lists 25 car parks and only 8 were still reporting when I checked, so records past a maximum age are dropped. The traffic state layer has no timestamp at all, and the interface says so. A per-street vehicle count layer was left out because it never changed in half an hour of watching; the individual counters are used instead.

**The city is one file built ahead of time.** Map tiles become a binary of about 840 KB that a worker unpacks. No tile server is needed at run time, but new buildings need a rebuild (`npm run city:fetch`, then `city:build`).

## Tests

Vitest, with fake timers and answers recorded from the real providers: breaker transitions, retry timing, fallback and recovery, stale labels, schema drift, the mapping of every adapter, the summary, the sun against known values, and the city file itself. The scene and the components have no automated tests; they were checked by hand in Edge. `npm run check:live` is kept out of the suite because a provider's bad day is not a bug here.

## Limits

- The light slider moves the sun only. There is no history: the data is always the latest.
- The city says the traffic state is refreshed every three minutes. It gives no time for it, so the age shown is that of the answer.
- Air stations publish hourly. The stand-in for air and weather is a model, not a measurement, and is labelled.
- How many cars there are follows the counters. Where each one drives is invented, and they move three times faster than life.
- Landmarks are simplified sketches. The trees are one in eight of the municipal inventory.
- Buses and noise are left out: I found no live public feed for either.

## Data and licences

| Data | Source | Licence |
| --- | --- | --- |
| Buildings, streets, parks | [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors, [OpenMapTiles](https://www.openmaptiles.org/), served by [OpenFreeMap](https://openfreemap.org) | ODbL, CC BY 4.0 |
| Traffic, vehicle counts, parking, air, weather, trees | [Ajuntament de València](https://opendata.vlci.valencia.es) | CC BY 4.0 |
| Valenbisi | JCDecaux, GBFS feed | Licence Ouverte |
| Valenbisi, stand-in | [CityBikes](https://citybik.es) | No terms stated |
| Air and weather, stand-in | [Open-Meteo](https://open-meteo.com), CAMS | CC BY 4.0, free for non-commercial use |

`public/city.bin.gz` and `src/data/network.json` are derived from this data and keep its licences. Fonts: Oldenburg and Alegreya Sans, SIL Open Font License.

The code is MIT. Made by [João Meneses](https://devmeneses.com) ([GitHub](https://github.com/meneeses)).
