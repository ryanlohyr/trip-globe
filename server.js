// A small server for the trip page: the site's own static files, plus the shared "Maybe" list.
// No dependencies; Node 18+.

import http from "node:http";
import { readFile, writeFile, rename, mkdir } from "node:fs/promises";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { randomBytes } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 3000;
const DATA_DIR = path.resolve(ROOT, process.env.DATA_DIR || "./.data");
const DATA_FILE = path.join(DATA_DIR, "maybe.json");
const SEED_FILE = path.join(ROOT, "seed.json");

// The trip lives in data.js, which the page loads too. The server reads its dates and region from
// the same file: data.js is run once at start-up in an empty sandbox and only its `window.TRIP` is kept.
function loadTrip() {
  const sandbox = { window: {} };
  vm.runInNewContext(readFileSync(path.join(ROOT, "data.js"), "utf8"), sandbox, { filename: "data.js", timeout: 1000 });
  const trip = sandbox.window.TRIP;
  if (!trip || !Array.isArray(trip.days)) throw new Error("data.js must set window.TRIP with a days list");
  return trip;
}
const TRIP = loadTrip();
const REGION = TRIP.region || {};
const box = (b) => b && [b.south, b.west, b.north, b.east].every(Number.isFinite) ? b : null;
// Place search and the "prefer" box of the name lookup use searchBounds; a pin sent with an item must fall in addBounds.
const SEARCH_BOX = box(REGION.searchBounds) || { south: -90, west: -180, north: 90, east: 180 };
const ADD_BOX = box(REGION.addBounds) || SEARCH_BOX;
const inBox = (b, lat, lon) => lat >= b.south && lat <= b.north && lon >= b.west && lon <= b.east;
const inSearchBox = (lat, lon) => inBox(SEARCH_BOX, lat, lon);

const LIMITS = { items: 60, name: 80, note: 140, mapsUrl: 600, body: 4 * 1024 };
const RATE = { max: 20, windowMs: 10 * 60 * 1000 };
// Moving an item between days is cheap (no lookups), so it gets a roomier allowance than adding.
const RATE_MOVE = { max: 120, windowMs: 10 * 60 * 1000 };

// The days of the trip (each day's `date` in data.js). An item's `day` is one of these, or null (still in Maybe).
const TRIP_DATES = new Set(TRIP.days.map((d) => d.date).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)));
const validDay = (v) => typeof v === "string" && TRIP_DATES.has(v);
// A time of day on that day, 24-hour "HH:MM". Only an item on a day can have one.
const validTime = (v) => typeof v === "string" && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(v);
// Generic on purpose: with a full desktop-browser string, maps.app.goo.gl answers 200 with an
// interstitial page instead of the 302 to the place.
const USER_AGENTS = [
  "Mozilla/5.0",
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1",
];
// Nominatim and Photon ask every app to identify itself. Set GEOCODER_UA to name your copy (and a contact).
const NOMINATIM_UA = process.env.GEOCODER_UA || "trip-globe/0.1";

/* ---------------- Static files: only these, nothing else ---------------- */

const STATIC = {
  "/": ["index.html", "text/html; charset=utf-8"],
  "/index.html": ["index.html", "text/html; charset=utf-8"],
  "/styles.css": ["styles.css", "text/css; charset=utf-8"],
  "/app.js": ["app.js", "text/javascript; charset=utf-8"],
  "/data.js": ["data.js", "text/javascript; charset=utf-8"],
};

/* ---------------- Storage ---------------- */

let items = [];
let writeChain = Promise.resolve();

const newId = () => randomBytes(6).toString("base64url");

async function loadStore() {
  await mkdir(DATA_DIR, { recursive: true });
  try {
    const parsed = JSON.parse(await readFile(DATA_FILE, "utf8"));
    // Items stored before days existed have no `day`: they are still in Maybe.
    // Items stored before times existed have no `time`: no time set.
    items = (Array.isArray(parsed.items) ? parsed.items : []).map((it) => {
      const day = validDay(it.day) ? it.day : null;
      return { ...it, day, time: day && validTime(it.time) ? it.time : null };
    });
    return;
  } catch (err) {
    if (err.code !== "ENOENT") throw err; // a corrupt file should stop the server, not be silently replaced
  }
  const seed = JSON.parse(await readFile(SEED_FILE, "utf8"));
  const now = new Date().toISOString();
  items = seed.items.map((s) => ({
    id: newId(),
    name: s.name,
    note: s.note || "",
    lat: s.lat ?? null,
    lon: s.lon ?? null,
    mapsUrl: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(REGION.name ? `${s.name} ${REGION.name}` : s.name)}`,
    day: null,
    time: null,
    createdAt: now,
  }));
  await saveStore();
  console.log(`Created ${DATA_FILE} from seed.json (${items.length} items)`);
}

// Writes are queued so two requests never interleave; each write is temp file + rename.
function saveStore() {
  const snapshot = JSON.stringify({ items }, null, 2);
  writeChain = writeChain.then(async () => {
    const tmp = `${DATA_FILE}.${process.pid}.${Date.now()}.tmp`;
    await writeFile(tmp, snapshot);
    await rename(tmp, DATA_FILE);
  });
  return writeChain;
}

/* ---------------- Google Maps link resolver ---------------- */

const FIXED_HOSTS = new Set(["maps.app.goo.gl", "goo.gl", "g.co", "maps.google.com", "www.google.com", "google.com"]);
// www.google.<tld> and maps.google.<tld>: .de, .co.jp, .com.au and the like.
const COUNTRY_HOST = /^(?:www|maps)\.google\.(?:[a-z]{2,3}|co\.[a-z]{2}|com\.[a-z]{2})$/;

export function allowedUrl(raw) {
  let u;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  if (u.protocol !== "https:" || u.username || u.password || (u.port && u.port !== "443")) return null;
  const host = u.hostname.toLowerCase();
  return FIXED_HOSTS.has(host) || COUNTRY_HOST.test(host) ? u : null;
}

const NUM = String.raw`(-?\d{1,3}(?:\.\d+)?)`;
const PAIR = new RegExp(`^\\s*${NUM}\\s*,\\s*\\+?${NUM}\\s*$`);
const validLatLon = (lat, lon) =>
  Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180 && !(lat === 0 && lon === 0);

function pairFrom(text) {
  if (!text) return null;
  const m = PAIR.exec(text);
  if (!m) return null;
  const lat = Number(m[1]);
  const lon = Number(m[2]);
  return validLatLon(lat, lon) ? { lat, lon } : null;
}

function safeDecode(s) {
  try {
    return decodeURIComponent(s.replace(/\+/g, " "));
  } catch {
    return s;
  }
}

// Read what a Google Maps URL says: coordinates (the place's own pin first), a place name, a search text.
export function parseMapsUrl(u) {
  const href = safeDecode(u.href);
  const out = { coords: null, placeName: null, text: null };

  // 1. The place's own position: the last !3d<lat>!4d<lon> pair in the data blob.
  const pins = [...href.matchAll(/!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/g)];
  if (pins.length) {
    const [, lat, lon] = pins[pins.length - 1];
    if (validLatLon(Number(lat), Number(lon))) out.coords = { lat: Number(lat), lon: Number(lon) };
  }

  // 2. Query parameters that hold a "lat,lon" pair, or a text to search for.
  for (const key of ["q", "query", "ll", "destination", "center", "daddr"]) {
    const v = u.searchParams.get(key);
    if (!v) continue;
    const p = pairFrom(v);
    if (p) {
      out.coords ??= p;
    } else if (["q", "query", "destination", "daddr"].includes(key) && !out.text) {
      out.text = v.trim();
    }
  }

  // 3. Path forms: /maps/place/<name>/..., /maps/search/<text or lat,lon>/...
  const segs = u.pathname.split("/").filter(Boolean).map(safeDecode);
  const i = segs.indexOf("place");
  if (segs[0] === "maps" && i > 0 && segs[i + 1] && !segs[i + 1].startsWith("@") && !segs[i + 1].startsWith("data=")) {
    const p = pairFrom(segs[i + 1]);
    if (p) out.coords ??= p;
    else out.placeName = segs[i + 1].trim();
  }
  const s = segs.indexOf("search");
  if (segs[0] === "maps" && s > 0 && segs[s + 1] && !segs[s + 1].startsWith("@")) {
    const p = pairFrom(segs[s + 1]);
    if (p) out.coords ??= p;
    else out.text ??= segs[s + 1].trim();
  }

  // 4. Last resort: the viewport centre, /@<lat>,<lon>,<zoom>z.
  if (!out.coords) {
    const at = /@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/.exec(href);
    if (at && validLatLon(Number(at[1]), Number(at[2]))) out.coords = { lat: Number(at[1]), lon: Number(at[2]) };
  }
  return out;
}

const SHORT_HOSTS = new Set(["maps.app.goo.gl", "goo.gl", "g.co"]);

// Follow a short link's redirects (at most 5), checking every hop against the allowlist.
async function expand(start) {
  let u = start;
  const deadline = AbortSignal.timeout(8000);
  let ua = 0;
  for (let hop = 0; ; hop++) {
    // Once the link is a full Google URL there is nothing more to fetch: the place is in the URL itself.
    if (!SHORT_HOSTS.has(u.hostname.toLowerCase())) return u;
    if (hop === 5) throw new ResolveError("no-location");
    const res = await fetch(u, {
      redirect: "manual",
      signal: deadline,
      headers: { "User-Agent": USER_AGENTS[ua], "Accept-Language": "en" },
    });
    res.body?.cancel().catch(() => {});
    const loc = res.headers.get("location");
    if (res.status >= 200 && res.status < 300 && ua + 1 < USER_AGENTS.length) {
      ua++; // an interstitial page instead of a redirect: ask once more as a phone
      continue;
    }
    if (res.status < 300 || res.status >= 400 || !loc) return u;
    let next = new URL(loc, u);
    // Google's cookie-consent interstitial carries the real destination in ?continue=.
    if (next.hostname === "consent.google.com" && next.searchParams.get("continue")) {
      next = new URL(next.searchParams.get("continue"));
    }
    const ok = allowedUrl(next.href);
    if (!ok) throw new ResolveError("bad-host");
    u = ok;
  }
}

class ResolveError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

/* Free geocoders (Nominatim, Photon): one outbound request a second across the whole server.
   `geoSlot(maxWait)` reserves the next free second and waits for it; with a limit, it gives up
   (returns false) instead of queueing a search behind a long line. */
let geoNext = 0;
async function geoSlot(maxWait = Infinity) {
  const wait = geoNext - Date.now();
  if (wait > maxWait) return false;
  geoNext = Math.max(Date.now(), geoNext) + 1100;
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  return true;
}

async function geocode(q) {
  q = (q || "").trim();
  if (!q) return null;
  await geoSlot();
  const url = new URL("https://nominatim.openstreetmap.org/search");
  url.search = new URLSearchParams({
    format: "json",
    limit: "1",
    ...(REGION.countryCodes ? { countrycodes: REGION.countryCodes } : {}),
    viewbox: `${SEARCH_BOX.west},${SEARCH_BOX.north},${SEARCH_BOX.east},${SEARCH_BOX.south}`, // prefer the region, without excluding the rest
    q,
  }).toString();
  try {
    const res = await fetch(url, { headers: { "User-Agent": NOMINATIM_UA }, signal: AbortSignal.timeout(8000) });
    if (!res.ok) return null;
    const [hit] = await res.json();
    if (!hit) return null;
    const lat = Number(hit.lat);
    const lon = Number(hit.lon);
    return validLatLon(lat, lon) ? { lat, lon } : null;
  } catch {
    return null;
  }
}

// Returns { lat, lon, name } where lat/lon may be null (no pin). Throws ResolveError when a link was given but no place came of it.
export async function resolvePlace({ name, mapsUrl }) {
  if (!mapsUrl) {
    const c = await geocode(name);
    return { lat: c?.lat ?? null, lon: c?.lon ?? null, name };
  }
  const start = allowedUrl(mapsUrl);
  if (!start) throw new ResolveError("bad-host");
  let final;
  try {
    final = await expand(start);
  } catch (err) {
    if (err instanceof ResolveError) throw err;
    throw new ResolveError("unreachable");
  }
  const parsed = parseMapsUrl(final);
  const linkName = parsed.placeName || parsed.text || null;
  let coords = parsed.coords;
  if (!coords && parsed.placeName) coords = await geocode(parsed.placeName);
  if (!coords && parsed.text) coords = await geocode(parsed.text);
  if (!coords && name) coords = await geocode(name);
  if (!coords) throw new ResolveError("no-location");
  return { lat: coords.lat, lon: coords.lon, name: name || linkName, finalUrl: final.href };
}

/* ---------------- Place search ----------------
   GET /api/search?q=…: a pasted Google Maps link is read with the resolver above; anything else
   goes to Photon (komoot's free OpenStreetMap search), then Nominatim if Photon fails or finds
   nothing. Both are limited to TRIP.region.searchBounds from data.js. Queries are never logged or stored, apart
   from a ten-minute in-memory cache of the answers. */

const SEARCH = { min: 2, max: 80, results: 6, timeoutMs: 4500, slotWaitMs: 3000 };
const RATE_SEARCH = { max: 30, windowMs: 10 * 60 * 1000 };
const searchHits = new Map(); // ip -> timestamps of recent searches

const CACHE = { ttlMs: 10 * 60 * 1000, max: 300 };
const searchCache = new Map(); // normalised query -> { at, results }
function cacheGet(key) {
  const hit = searchCache.get(key);
  if (!hit) return null;
  if (Date.now() - hit.at > CACHE.ttlMs) {
    searchCache.delete(key);
    return null;
  }
  return hit.results;
}
function cachePut(key, results) {
  searchCache.delete(key);
  searchCache.set(key, { at: Date.now(), results });
  while (searchCache.size > CACHE.max) searchCache.delete(searchCache.keys().next().value); // oldest first
}

const HAS_JA = /[\u3040-\u30ff\u3400-\u9fff]/;
const metres = (a, b) => {
  const rad = (d) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLon = rad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371008.8 * Math.asin(Math.sqrt(h));
};
// OSM's category words, made readable; the vague ones are dropped.
const kindWord = (v) => {
  if (!v || typeof v !== "string" || ["yes", "unclassified", "residential", "house", "building", "administrative"].includes(v)) return null;
  return v.replace(/_/g, " ");
};
const joinParts = (parts) => [...new Set(parts.map((p) => clean(p)).filter(Boolean))].join(", ");

// "Chuo Ward, Sapporo" (and the Japanese name, when the source gives one that differs).
function detailLine({ name, ja, district, city, region }) {
  const place = joinParts([district, city || region].filter((p) => p && clean(p) !== clean(name)));
  const jaPart = ja && ja !== name ? ja : "";
  return [jaPart, place].filter(Boolean).join(" · ").slice(0, 120);
}

function photonResults(json) {
  const out = [];
  for (const f of json?.features || []) {
    const p = f?.properties || {};
    const [lon, lat] = f?.geometry?.coordinates || [];
    if (!validLatLon(lat, lon) || !inSearchBox(lat, lon)) continue;
    const name = clean(p.name) || joinParts([p.street, p.housenumber]);
    if (!name) continue;
    out.push({
      name: name.slice(0, 80),
      detail: detailLine({ name, district: p.district || p.locality, city: p.city || p.town || p.village, region: p.county || p.state }),
      lat,
      lon,
      kind: kindWord(p.osm_value),
    });
  }
  return out;
}

function nominatimResults(json) {
  const out = [];
  for (const h of Array.isArray(json) ? json : []) {
    const lat = Number(h.lat);
    const lon = Number(h.lon);
    if (!validLatLon(lat, lon) || !inSearchBox(lat, lon)) continue;
    const nd = h.namedetails || {};
    const a = h.address || {};
    const name = clean(nd["name:en"] || h.name || String(h.display_name || "").split(",")[0]);
    if (!name) continue;
    const jaRaw = clean(nd["name:ja"] || nd.name);
    out.push({
      name: name.slice(0, 80),
      detail: detailLine({
        name,
        ja: HAS_JA.test(jaRaw) ? jaRaw : "",
        district: a.suburb || a.city_district || a.quarter || a.neighbourhood,
        city: a.city || a.town || a.village,
        region: a.county || a.province || a.state,
      }),
      lat,
      lon,
      kind: kindWord(h.type),
    });
  }
  return out;
}

// One place, one row: the same name within 300 m, or anything within 25 m whose name contains the other's.
// Bus stops and platforms named after a place go after the place itself.
const MINOR = new Set(["bus stop", "platform", "stop position", "bus station", "taxi"]);
function dedupe(results) {
  const kept = [];
  const ordered = [...results.filter((r) => !MINOR.has(r.kind)), ...results.filter((r) => MINOR.has(r.kind))];
  for (const r of ordered) {
    const n = r.name.toLowerCase();
    const twin = kept.some((k) => {
      const kn = k.name.toLowerCase();
      const d = metres(k, r);
      return (kn === n && d < 300) || (d < 25 && (kn.includes(n) || n.includes(kn)));
    });
    if (!twin) kept.push(r);
  }
  return kept.slice(0, SEARCH.results);
}

class SearchError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

async function fetchJson(url) {
  if (!(await geoSlot(SEARCH.slotWaitMs))) throw new SearchError(429, "busy");
  const res = await fetch(url, {
    headers: { "User-Agent": NOMINATIM_UA, "Accept-Language": "en" },
    signal: AbortSignal.timeout(SEARCH.timeoutMs),
  });
  if (!res.ok) throw new Error(`status ${res.status}`);
  return res.json();
}

// Returns { results, sure }: `sure` is false when only one of the two services answered (an empty
// answer then is not cached, in case the other one would have found it).
async function searchText(q) {
  let photonOk = false;
  let busy = false;
  const photon = new URL("https://photon.komoot.io/api/");
  photon.search = new URLSearchParams({ q, bbox: `${SEARCH_BOX.west},${SEARCH_BOX.south},${SEARCH_BOX.east},${SEARCH_BOX.north}`, limit: "8", lang: "en" }).toString();
  try {
    const found = dedupe(photonResults(await fetchJson(photon)));
    if (found.length) return { results: found, sure: true };
    photonOk = true;
  } catch (err) {
    if (err instanceof SearchError) busy = true;
  }
  const nominatim = new URL("https://nominatim.openstreetmap.org/search");
  nominatim.search = new URLSearchParams({
    q,
    format: "jsonv2",
    viewbox: `${SEARCH_BOX.west},${SEARCH_BOX.north},${SEARCH_BOX.east},${SEARCH_BOX.south}`,
    bounded: "1",
    limit: "8",
    addressdetails: "1",
    namedetails: "1",
    "accept-language": "en",
  }).toString();
  try {
    return { results: dedupe(nominatimResults(await fetchJson(nominatim))), sure: true };
  } catch (err) {
    if (err instanceof SearchError) busy = true;
  }
  if (photonOk) return { results: [], sure: false };
  if (busy) throw new SearchError(429, "The place search is busy just now. Try again in a few seconds.");
  throw new SearchError(502, "The place search is not answering just now. Try again in a moment.");
}

// A pasted link: "maps.app.goo.gl/…" without https:// counts too.
function linkIn(q) {
  const raw = /^https?:\/\//i.test(q) ? q : /^(?:[a-z0-9-]+\.)*(?:goo\.gl|g\.co|google\.[a-z.]{2,6})\//i.test(q) ? `https://${q}` : null;
  if (!raw) return { isLink: false };
  return { isLink: true, url: allowedUrl(raw.replace(/^http:/i, "https:")) };
}

async function searchLink(url) {
  let place;
  try {
    place = await resolvePlace({ name: "", mapsUrl: url.href });
  } catch (err) {
    if (err instanceof ResolveError) throw new SearchError(422, MESSAGES[err.code]);
    throw new SearchError(502, "Couldn't read that link just now. Try again.");
  }
  if (!inSearchBox(place.lat, place.lon)) return [];
  const name = clean(place.name).slice(0, 80) || "Place from your link";
  return [{ name, detail: "From your Google Maps link", lat: place.lat, lon: place.lon, kind: null, mapsUrl: place.finalUrl || url.href }];
}

async function searchPlaces(req, res, params) {
  const q = clean(params.get("q") || "").replace(/\s+/g, " ");
  if (q.length < SEARCH.min) return send(res, 400, { error: "Type at least 2 letters." });
  const link = linkIn(q);
  // Links are long; only plain searches have the 80-character limit.
  if (!link.isLink && q.length > SEARCH.max) return send(res, 400, { error: `Keep the search under ${SEARCH.max} characters.` });
  if (link.isLink && q.length > LIMITS.mapsUrl) return send(res, 400, { error: "That link is too long." });
  if (link.isLink && !link.url) return send(res, 400, { error: MESSAGES["bad-host"] });
  const key = link.isLink ? link.url.href : q.toLowerCase();
  const cached = cacheGet(key);
  if (cached) return send(res, 200, { results: cached });
  if (rateLimited(clientIp(req), searchHits, RATE_SEARCH)) return send(res, 429, { error: "Too many searches just now. Try again in a few minutes." });
  try {
    const { results, sure } = link.isLink ? { results: await searchLink(link.url), sure: true } : await searchText(q);
    if (sure) cachePut(key, results);
    send(res, 200, { results });
  } catch (err) {
    if (err instanceof SearchError) return send(res, err.status, { error: err.message });
    send(res, 502, { error: "The place search is not answering just now. Try again in a moment." }); // never log the query
  }
}

/* ---------------- HTTP ---------------- */

const SECURITY_HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "X-Robots-Tag": "noindex, nofollow",
};

function send(res, status, body, type = "application/json; charset=utf-8") {
  const payload = type.startsWith("application/json") ? JSON.stringify(body) : body;
  res.writeHead(status, { ...SECURITY_HEADERS, "Content-Type": type, "Cache-Control": "no-cache" });
  res.end(payload);
}

const clientIp = (req) => {
  const xff = req.headers["x-forwarded-for"];
  const first = typeof xff === "string" ? xff.split(",")[0].trim() : "";
  return first || req.socket.remoteAddress || "unknown";
};

const hits = new Map(); // ip -> timestamps of recent POSTs
const moveHits = new Map(); // ip -> timestamps of recent PATCHes
function rateLimited(ip, store = hits, rate = RATE) {
  const now = Date.now();
  const recent = (store.get(ip) || []).filter((t) => now - t < rate.windowMs);
  if (recent.length >= rate.max) {
    store.set(ip, recent);
    return true;
  }
  recent.push(now);
  store.set(ip, recent);
  return false;
}
setInterval(() => {
  const now = Date.now();
  for (const [store, rate] of [[hits, RATE], [moveHits, RATE_MOVE], [searchHits, RATE_SEARCH]]) {
    for (const [ip, ts] of store) if (!ts.some((t) => now - t < rate.windowMs)) store.delete(ip);
  }
}, 60_000).unref();

function readJson(req) {
  return new Promise((resolve, reject) => {
    const tooLarge = () => Object.assign(new Error("too large"), { status: 413 });
    if (Number(req.headers["content-length"]) > LIMITS.body) return reject(tooLarge());
    let size = 0;
    let over = false;
    const chunks = [];
    req.on("data", (c) => {
      if (over) return;
      size += c.length;
      if (size > LIMITS.body) {
        over = true;
        chunks.length = 0;
        reject(tooLarge());
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => {
      if (over) return;
      let parsed;
      try {
        parsed = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
      } catch {
        return reject(Object.assign(new Error("bad json"), { status: 400 }));
      }
      // Only a JSON object is a valid body; `null`, numbers and arrays are not.
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return reject(Object.assign(new Error("not an object"), { status: 400 }));
      resolve(parsed);
    });
    req.on("error", reject);
  });
}

const MESSAGES = {
  "no-location": "Couldn't read a location from that link. Paste the link from Google Maps' Share button.",
  unreachable: "Couldn't read a location from that link. Paste the link from Google Maps' Share button.",
  "bad-host": "That isn't a Google Maps link. Paste the link from Google Maps' Share button.",
};

const clean = (v) => (typeof v === "string" ? v.replace(/[\u0000-\u001f\u007f]/g, " ").trim() : "");

async function createItem(req, res) {
  if (rateLimited(clientIp(req))) return send(res, 429, { error: "Too many additions just now. Try again in a few minutes." });
  let body;
  try {
    body = await readJson(req);
  } catch (err) {
    if (err.status === 413) res.setHeader("Connection", "close"); // do not read the rest of an oversized body
    return send(res, err.status || 400, { error: err.status === 413 ? "That is too long." : "Something was wrong with that request." });
  }
  const name = clean(body.name);
  const note = clean(body.note);
  const mapsUrl = clean(body.mapsUrl);
  if (name.length > LIMITS.name) return send(res, 400, { error: `Keep the name under ${LIMITS.name} characters.` });
  if (note.length > LIMITS.note) return send(res, 400, { error: `Keep the note under ${LIMITS.note} characters.` });
  if (mapsUrl.length > LIMITS.mapsUrl) return send(res, 400, { error: "That link is too long." });
  if (!name && !mapsUrl) return send(res, 400, { error: "Add a name or a Google Maps link." });
  if (body.day != null && !validDay(body.day)) return send(res, 400, { error: "That day is not part of the trip." });
  if (body.time != null && !validTime(body.time)) return send(res, 400, { error: "Give the time as HH:MM, 24-hour." });
  if (body.time != null && body.day == null) return send(res, 400, { error: "A time needs a day." });
  if (items.length >= LIMITS.items) return send(res, 400, { error: `The list is full (${LIMITS.items}). Remove something first.` });

  // A known position (the site's own "Along the way" suggestions send one): no lookup needed.
  // Both numbers, inside TRIP.region.addBounds, with a name and only a Google Maps link, if any.
  const givenPin = body.lat != null || body.lon != null;
  if (givenPin) {
    const ok = typeof body.lat === "number" && typeof body.lon === "number" && inBox(ADD_BOX, body.lat, body.lon);
    if (!ok) return send(res, 400, { error: `That position is not in ${REGION.name || "the trip's area"}.` });
    if (!name) return send(res, 400, { error: "Add a name for this place." });
    if (mapsUrl && !allowedUrl(mapsUrl)) return send(res, 400, { error: MESSAGES["bad-host"] });
  }

  // `pin: false`: keep the name and its Google Maps link as given, without a pin (after a lookup found nothing).
  const noPin = !givenPin && body.pin === false;
  if (noPin) {
    if (!name) return send(res, 400, { error: "Add a name for this place." });
    if (mapsUrl && !allowedUrl(mapsUrl)) return send(res, 400, { error: MESSAGES["bad-host"] });
  }

  let place;
  try {
    place = givenPin ? { lat: body.lat, lon: body.lon, name } : noPin ? { lat: null, lon: null, name } : await resolvePlace({ name, mapsUrl });
  } catch (err) {
    if (err instanceof ResolveError) return send(res, 422, { error: MESSAGES[err.code] });
    console.error(err);
    return send(res, 500, { error: "Something went wrong. Try again." });
  }
  const finalName = clean(place.name).slice(0, LIMITS.name);
  if (!finalName) return send(res, 400, { error: "Add a name for this place." });
  if (items.length >= LIMITS.items) return send(res, 400, { error: `The list is full (${LIMITS.items}). Remove something first.` });

  const item = {
    id: newId(),
    name: finalName,
    note,
    lat: place.lat,
    lon: place.lon,
    mapsUrl: mapsUrl || `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(finalName)}`,
    day: body.day ?? null,
    time: body.time ?? null,
    createdAt: new Date().toISOString(),
  };
  items.push(item);
  await saveStore();
  send(res, 201, { item });
}

// Body: { day, time }, either or both. A key that is absent leaves that field as it is.
// day: "YYYY-MM-DD" (a day of the trip) or null to send the item back to Maybe, which also clears its time.
// time: "HH:MM" (24-hour) or null to clear it; only an item on a day can have a time.
async function moveItem(req, res, id) {
  if (rateLimited(clientIp(req), moveHits, RATE_MOVE)) return send(res, 429, { error: "Too many changes just now. Try again in a few minutes." });
  let body;
  try {
    body = await readJson(req);
  } catch (err) {
    if (err.status === 413) res.setHeader("Connection", "close");
    return send(res, err.status || 400, { error: err.status === 413 ? "That is too long." : "Something was wrong with that request." });
  }
  const hasDay = Object.hasOwn(body, "day");
  const hasTime = Object.hasOwn(body, "time");
  if (!hasDay && !hasTime) return send(res, 400, { error: "Say which day or time to change." });
  if (hasDay && body.day !== null && !validDay(body.day)) return send(res, 400, { error: "That day is not part of the trip." });
  if (hasTime && body.time !== null && !validTime(body.time)) return send(res, 400, { error: "Give the time as HH:MM, 24-hour." });
  const item = items.find((it) => it.id === id);
  if (!item) return send(res, 404, { error: "That place is no longer on the list." });
  const day = hasDay ? body.day : item.day ?? null;
  let time = hasTime ? body.time : item.time ?? null;
  if (day === null) {
    if (hasTime && body.time !== null) return send(res, 400, { error: "A time needs a day." });
    time = null; // back in Maybe: no time
  }
  if (item.day !== day || item.time !== time) {
    item.day = day;
    item.time = time;
    await saveStore();
  }
  send(res, 200, { item });
}

async function deleteItem(res, id) {
  const i = items.findIndex((it) => it.id === id);
  if (i === -1) return send(res, 404, { error: "Already removed." });
  items.splice(i, 1);
  await saveStore();
  send(res, 200, { ok: true });
}

async function serveStatic(req, res, pathname) {
  const entry = Object.hasOwn(STATIC, pathname) ? STATIC[pathname] : null;
  if (!entry) return send(res, 404, "Not found", "text/plain; charset=utf-8");
  const [file, type] = entry;
  const data = await readFile(path.join(ROOT, file));
  res.writeHead(200, { ...SECURITY_HEADERS, "Content-Type": type, "Cache-Control": "no-cache", "Content-Length": data.length });
  res.end(req.method === "HEAD" ? undefined : data);
}

const server = http.createServer(async (req, res) => {
  try {
    const { pathname, searchParams } = new URL(req.url, "http://local");
    if (pathname === "/api/search") {
      if (req.method !== "GET") return send(res, 405, { error: "Method not allowed" });
      return await searchPlaces(req, res, searchParams);
    }
    if (pathname === "/api/maybe") {
      if (req.method === "GET") return send(res, 200, { items });
      if (req.method === "POST") return await createItem(req, res);
      return send(res, 405, { error: "Method not allowed" });
    }
    const one = /^\/api\/maybe\/([A-Za-z0-9_-]{1,32})$/.exec(pathname);
    if (one) {
      if (req.method === "DELETE") return await deleteItem(res, one[1]);
      if (req.method === "PATCH") return await moveItem(req, res, one[1]);
      return send(res, 405, { error: "Method not allowed" });
    }
    if (pathname.startsWith("/api/")) return send(res, 404, { error: "Not found" });
    if (req.method !== "GET" && req.method !== "HEAD") return send(res, 405, "Method not allowed", "text/plain; charset=utf-8");
    return await serveStatic(req, res, pathname);
  } catch (err) {
    console.error(err);
    if (!res.headersSent) send(res, 500, { error: "Something went wrong." });
    else res.end();
  }
});

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await loadStore();
  server.listen(PORT, "0.0.0.0", () => console.log(`Listening on http://0.0.0.0:${PORT} (data: ${DATA_FILE})`));
}
