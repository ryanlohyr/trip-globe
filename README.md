# trip-globe

A one-page itinerary for a group trip. The days and stops are listed on one side and drawn on a 3D globe on the other (on a phone, the map is on top and the list scrolls under it). Everyone with the link shares one list of "Maybe" places that any of you can add to, move onto a day at a set time, or remove. The trip itself is a single data file. This repository ships with a made-up five-day example around Sapporo; replace it with your own.

![The example trip on a computer](docs/desktop.png)

## Features

- The itinerary, day by day, with times, suggested stay lengths, drive legs and a Google Maps link per stop.
- A MapLibre globe that flies to each day as you scroll, with numbered pins and a "Whole trip" view.
- The trip's own clock: "Today", "Now" and "Next" follow the trip's time zone, whatever the phone is set to.
- A shared Maybe list: add a place by name, by a pasted Google Maps link, or from the map search; put it on a day (top, bottom or at a time) and move it back.
- Place search on the map (Photon, then Nominatim), limited to the trip's region, showing how far a result is from your base.
- "Along the way": optional suggestions per day that anyone can add to that day.
- "Where am I" / Follow me: a live dot for your own phone. Your position stays on the device.
- A phone layout with a bottom sheet, and a quiet winter theme (snow can be turned off; it stops for reduced motion).

<img src="docs/phone.png" alt="The example trip on a phone" width="300">

## Run it locally

Needs Node.js 18 or newer. There are no dependencies and no build step.

```sh
node server.js
# or: npm start
```

Then open http://localhost:3000.

Environment variables:

| Variable | Default | What it does |
| --- | --- | --- |
| `PORT` | `3000` | Port to listen on. |
| `DATA_DIR` | `./.data` | Where the shared list is kept (`maybe.json`). Created on first run from `seed.json`. |
| `GEOCODER_UA` | `trip-globe/0.1` | User-Agent sent to Photon and Nominatim. Set it to name your copy and give a contact, as their policies ask. |

The server only serves `index.html`, `styles.css`, `app.js` and `data.js`, plus the small JSON API under `/api/`. If you add a file the page needs, add it to the `STATIC` list in `server.js`.

## Put in your own trip

Edit `data.js`. Both the page and the server read it (the server runs it once at start-up in a sandbox to get the dates and the region). It sets three things:

- `PLACES`: every place a stop can point at, by key: `{ name, q, lat, lon }`. `q` is the Google Maps search text.
- `TRIP`: the title and settings, and the days.
- `ALONG`: optional "Along the way" suggestions by day id. Use `{}` for none.

The trip-wide settings:

| Field | Meaning |
| --- | --- |
| `title`, `subtitle` | The heading. `title` is also the browser tab title. |
| `timeZone`, `timeLabel` | IANA time zone for the clock, Today and Now/Next, and its label (for example `"Asia/Tokyo"`, `"Japan time"`). |
| `base` | A key of `PLACES`. Distances in search are "from your base"; the free days and fake positions start there. |
| `region.name` | Used in messages such as "Nothing found in ...". |
| `region.countryCodes` | Optional. Limits the plain name lookup when adding by name (for example `"jp"`). |
| `region.searchBounds` | `{ south, west, north, east }`. Place search only returns places inside it. |
| `region.addBounds` | Same shape. A pin sent with a new item must be inside it. Defaults to `searchBounds`. |
| `region.mapCenter` | `[lon, lat]` the opening drift across the globe heads for. Defaults to the trip's middle. |
| `facts`, `note`, `credit`, `alongFoot` | Optional text under the heading and under "Along the way". |

A day:

```js
{
  id: "day-2", label: "Day 2", date: "2027-02-07", dateText: "Sun 7 Feb",
  title: "Otaru", hours: "About 09:00–17:30", vehicleNote: "Rental car",
  stops: [
    { place: "station", time: "09:00", leg: { min: "50 min", km: 40 } },
    { place: "canal", time: "10:00", stay: "60 min", desc: "Old stone warehouses along the canal." },
    { name: "Somewhere without a pin", time: "13:00", tbc: true },
  ],
  total: "About 1 hr of driving · about 45 km",
  // optional: free: true, freeIntro: { title, dates, text }, totalNote,
  // badge: { text: "Christmas Day", icon: "star", highlight: true }   (icon: "star" or "tree")
}
```

`date` must be `YYYY-MM-DD`; the server accepts items only on those dates. A `badge` adds a small label next to the date; with `highlight: true` the day is drawn as a card.

`seed.json` is the starting Maybe list, copied to `DATA_DIR/maybe.json` the first time the server starts. Later edits to `seed.json` do nothing until you delete `maybe.json`.

## The shared list has no login

There are no accounts and no passwords. Anyone who has the link can add, move and remove items on the shared list, and the change is seen by everyone. Share the link only with the people on the trip, and do not post it publicly. The server limits how fast one address can add, move and search, and caps the list at 60 items, but that is not access control.

Adding a passcode (or another simple way to keep strangers out) would be a welcome contribution.

## Place search

The search box on the map goes through this server, which asks [Photon](https://photon.komoot.io) (komoot's search over OpenStreetMap data) first and [Nominatim](https://nominatim.openstreetmap.org) if Photon fails or finds nothing. Both are free public services with usage policies: read the [Nominatim usage policy](https://operations.osmfoundation.org/policies/nominatim/) and [Photon's terms](https://photon.komoot.io) before you deploy. The server sends at most about one request per second to them in total, caches answers for ten minutes, and limits each visitor to 30 searches in ten minutes. A pasted Google Maps link is resolved by following its redirects (only Google Maps hosts are followed) and reading the position from the final URL.

## Test hooks

Add these to the page's URL to try things without travelling:

| Hook | What it does |
| --- | --- |
| `?today=2027-02-07` | Pretend it is that date (the real clock time). |
| `?now=2027-02-07T10:30` | Pretend it is that date and time in the trip's time zone (fixed). |
| `?fakepos=43.06,141.35` | Follow me gets one fix at that position. |
| `?fakepath=1` | Follow me walks a short path from the base (or from `fakepos`), a fix every 2 s. |
| `?fakeerror=denied` | Follow me fails with that error: `denied`, `unavailable`, `timeout`, `insecure`, `unsupported`, or `unavailable-then-fix` (two failures, then fixes, as iPhones often do). |
| `?findwait=5` | Give up looking for a first fix after 5 s instead of 60 s. |

## Deploy

Any host that runs Node 18+ and gives you a persistent disk will do. Point `DATA_DIR` at a directory on that disk (on hosts such as Railway, a mounted volume) so the shared list survives restarts and redeploys. Set `PORT` if the host does not. Serve it over HTTPS: browsers only give the page your location on a secure origin. If you run it behind a proxy, the per-address limits read `X-Forwarded-For`.

## Privacy

- Your location never leaves your device. Follow me uses the browser's location in the page only; it is not sent to the server and not stored.
- Search text is sent to this server and from there to Photon and Nominatim. The server does not log or store queries, apart from the ten-minute answer cache in memory.
- Items on the shared list (name, note, position, link) are stored in `DATA_DIR/maybe.json` on the server.
- The page loads the map style and tiles from OpenFreeMap, MapLibre GL JS from unpkg, and fonts from Google Fonts, so those services see your visit.

## Credits and third-party licences

No third-party code is in this repository. These are loaded at run time:

- [MapLibre GL JS](https://github.com/maplibre/maplibre-gl-js) 6.23.0, from unpkg.com. BSD 3-Clause licence.
- Map style and vector tiles from [OpenFreeMap](https://openfreemap.org) (the Positron style). Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), ODbL. The map shows the attribution.
- Place search by [Photon](https://photon.komoot.io) (komoot) and [Nominatim](https://nominatim.openstreetmap.org), both over OpenStreetMap data, ODbL.
- Fonts [Shippori Mincho](https://fonts.google.com/specimen/Shippori+Mincho) and [Hanken Grotesk](https://fonts.google.com/specimen/Hanken+Grotesk), from Google Fonts. SIL Open Font License 1.1.

The sample coordinates in `data.js` and `seed.json` come from Nominatim (OpenStreetMap data, ODbL).

## Licence

MIT. See [LICENSE](LICENSE).
