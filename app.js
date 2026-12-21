import * as maplibregl from "https://unpkg.com/maplibre-gl@6.23.0/dist/maplibre-gl.mjs";

const { TRIP, PLACES, ALONG = {} } = window;
// Trip-wide settings from data.js, with the defaults the page was built around.
const TIME_ZONE = TRIP.timeZone || "UTC";
const REGION = TRIP.region || {};
const BASE = PLACES[TRIP.base];
if ("scrollRestoration" in history) history.scrollRestoration = "manual";
const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const mobileQuery = window.matchMedia("(max-width: 900px)");

// The plan's colour on the map; the same value as --pine in styles.css.
const PINE = "#1f5b45";

/* ---------------- Time helpers ---------------- */

// "HH:MM" (24-hour) -> minutes after midnight, or null if it is not a clean time.
const toMin = (t) => {
  const m = typeof t === "string" ? /^([01]\d|2[0-3]):([0-5]\d)$/.exec(t) : null;
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};
// "60 min" -> 60; anything else -> null.
const stayMin = (s) => {
  const m = typeof s === "string" ? /^(\d+)\s*min$/.exec(s.trim()) : null;
  return m ? Number(m[1]) : null;
};

const params = new URLSearchParams(location.search);
const NOW_OVERRIDE = /^(\d{4}-\d{2}-\d{2})T([01]\d|2[0-3]):([0-5]\d)$/.exec(params.get("now") || "");
const TODAY_OVERRIDE = /^\d{4}-\d{2}-\d{2}$/.test(params.get("today") || "") ? params.get("today") : null;

// Today's date and the minute of the day in the trip's time zone (TRIP.timeZone), whatever the phone is set to.
// For testing: ?now=YYYY-MM-DDTHH:MM (trip time, fixed), or ?today=YYYY-MM-DD (that date, the real clock).
function nowInfo() {
  if (NOW_OVERRIDE) return { date: NOW_OVERRIDE[1], min: Number(NOW_OVERRIDE[2]) * 60 + Number(NOW_OVERRIDE[3]) };
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", { timeZone: TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
      .formatToParts(new Date())
      .map((p) => [p.type, p.value])
  );
  return { date: TODAY_OVERRIDE || `${parts.year}-${parts.month}-${parts.day}`, min: Number(parts.hour) * 60 + Number(parts.minute) };
}
const dateLabel = (iso) =>
  new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", weekday: "short", day: "numeric", month: "short" }).format(new Date(`${iso}T12:00:00Z`)).replace(",", "");
const hhmm = (min) => `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;

/* ---------------- Data helpers ---------------- */

// Resolve every stop to its place and give each placed stop a number within its day.
const days = TRIP.days.map((day) => {
  let n = 0;
  const stops = day.stops.map((s, i) => {
    const place = s.place ? PLACES[s.place] : null;
    const stop = {
      ...s,
      id: `${day.id}-stop-${i + 1}`,
      dayId: day.id,
      name: place ? place.name : s.name,
      place,
    };
    if (place) stop.num = ++n;
    return stop;
  });
  return { ...day, stops };
});
const dayById = new Map(days.map((d) => [d.id, d]));
const dayByDate = new Map(days.map((d) => [d.date, d]));
const stopById = new Map(days.flatMap((d) => d.stops).map((s) => [s.id, s]));

const mapsUrl = (place) =>
  `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(place.q)}`;

// "Along the way": our own suggestions per day. Not the plan, and not on the shared list until someone adds one.
// Two kinds: "see" (architecture, buildings, nature) first, then "eat" (eat & shop), each in the data's order.
const KIND_LABEL = { see: "See", eat: "Eat & shop" };
const suggestions = days.flatMap((day) =>
  (ALONG[day.id]?.places || [])
    .map((p, i) => ({
      ...p,
      kind: p.kind === "eat" ? "eat" : "see",
      id: `${day.id}-along-${i + 1}`,
      dayId: day.id,
      date: day.date,
      pinned: Number.isFinite(p.lat) && Number.isFinite(p.lon),
      mapsUrl: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(p.ja || p.name)}`,
    }))
    .sort((a, b) => (a.kind === b.kind ? 0 : a.kind === "see" ? -1 : 1))
);
const suggestionById = new Map(suggestions.map((s) => [s.id, s]));
const suggestionsOn = (dayId) => suggestions.filter((s) => s.dayId === dayId);

const legText = (leg) => `About ${leg.min} drive · about ${leg.km} km`;

const startNow = nowInfo();
const todayDay = dayByDate.get(startNow.date);

/* ---------------- Render the itinerary ---------------- */

const el = (tag, attrs = {}, ...children) => {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === "class") node.className = v;
    else if (k === "style") node.style.cssText = v;
    else node.setAttribute(k, v);
  }
  for (const c of children.flat()) if (c != null && c !== false) node.append(c);
  return node;
};

const SVG_NS = "http://www.w3.org/2000/svg";
// A decoration from the sprite in index.html.
function icon(name, cls) {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("class", cls);
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  const use = document.createElementNS(SVG_NS, "use");
  use.setAttribute("href", `#i-${name}`);
  svg.append(use);
  return svg;
}

document.title = TRIP.title;
document.getElementById("trip-title").textContent = TRIP.title;
if (TRIP.timeLabel) document.querySelector(".now-label").textContent = TRIP.timeLabel;
document.getElementById("trip-subtitle").textContent = TRIP.subtitle;
document.getElementById("trip-note").textContent = TRIP.note || "";
document.getElementById("trip-credit").textContent = TRIP.credit || "";
document.getElementById("trip-facts").append(
  ...(TRIP.facts || []).flatMap((f) => [el("dt", {}, f.label), el("dd", {}, f.lines.map((l) => el("span", {}, l)))])
);

const daysRoot = document.getElementById("days");
// One record per day: its section, the list of fixed stops (never rebuilt), and the "Added by us" group.
const parts = new Map(); // date -> { day, section, ol, fixed, group, todayTag, doneTag, sig }

// "Now" / "Next" lives in the time column, under the time.
const nowTag = () => el("span", { class: "now-tag", hidden: "" });

// A day's "Along the way" block: collapsed at first. The frame is built once; renderAlong fills the cards.
function alongShell(day) {
  const info = ALONG[day.id];
  if (!info || !(info.places?.length || info.notes?.length)) return null;
  const count = el("span", { class: "along-count" });
  const list = el("ol", { class: "along-list", "aria-label": `Along the way, ${day.dateText}` });
  const empty = el("p", { class: "along-empty", hidden: "" }, "Everything suggested here is on the day now.");
  const root = el(
    "details",
    { class: "along", id: `${day.id}-along` },
    el("summary", { class: "along-summary" }, icon("sparkle", "along-mark"), el("span", { class: "along-title" }, "Along the way"), count),
    el(
      "div",
      { class: "along-body" },
      el("p", { class: "along-intro" }, "Ideas from us, not part of the plan. Add one and it joins the day for everyone."),
      info.notes?.length
        ? el("div", { class: "along-notes" }, el("p", { class: "along-notes-title" }, "Good to know"), el("ul", {}, info.notes.map((n) => el("li", {}, n))))
        : null,
      list,
      empty,
      el("p", { class: "along-foot" }, TRIP.alongFoot || "Check hours before you go.")
    )
  );
  return { root, count, list, empty, sig: null };
}

for (const day of days) {
  if (day.freeIntro) {
    daysRoot.append(
      el(
        "div",
        { class: "interlude", id: "free-intro" },
        el("h2", { class: "interlude-title" }, day.freeIntro.title),
        el("p", { class: "interlude-text" }, el("span", { class: "interlude-dates" }, day.freeIntro.dates), " · ", day.freeIntro.text)
      )
    );
  }
  const meta = [day.hours, day.vehicleNote].filter(Boolean);
  const todayTag = el("span", { class: "today", hidden: "" }, "Today");
  const doneTag = el("span", { class: "done-tag", hidden: "" }, "Done");
  // One small decoration per heading: a snowflake, or the icon of the day's badge ("star" or "tree"), if it has one.
  const badge = day.badge;
  const deco = badge?.icon ? icon(badge.icon, `kicker-deco is-${badge.icon}`) : icon("flake", "kicker-deco");
  const fixed = [];
  const ol = el(
    "ol",
    { class: "stops" },
    day.stops.map((s) => {
      const pin = s.place
        ? el("button", { class: "pin", type: "button", tabindex: "-1", "aria-hidden": "true", "data-stop": s.id }, day.free ? "" : String(s.num))
        : el("span", { class: "pin is-unplaced", "aria-hidden": "true" }, "–");
      const name = s.place
        ? el("button", { class: "stop-name", type: "button", "data-stop": s.id, "aria-label": `${s.name}, show on map` }, s.name)
        : el("span", { class: "stop-name" }, s.name);
      const li = el(
        "li",
        { class: "stop", id: s.id },
        el("span", { class: "stop-time" }, el("span", {}, s.time || ""), nowTag()),
        el("span", {}, pin),
        el(
          "div",
          { class: "stop-body" },
          name,
          s.stay && el("p", { class: "stop-stay" }, `Suggested stay about ${s.stay}`),
          s.tbc && el("p", { class: "stop-tbc" }, "Location to be confirmed"),
          s.desc && el("p", { class: "stop-desc" }, s.desc),
          s.place && el("a", { class: "maps-link", href: mapsUrl(s.place), target: "_blank", rel: "noopener" }, "Google Maps"),
          s.leg && el("p", { class: "leg" }, legText(s.leg))
        )
      );
      fixed.push({ li, stopId: s.id, min: toMin(s.time), stay: stayMin(s.stay) });
      return li;
    })
  );
  const group = el("div", { class: "ours", "data-date": day.date });
  // "Add to this day" sits under the heading and again at the very end, so a long day never needs a long scroll.
  const addSlot = (where) =>
    el(
      "div",
      { class: `day-add is-${where}` },
      el(
        "button",
        { class: "day-add-btn", type: "button", "data-day-add": day.date, "data-slot": where, "aria-label": `Add a place to ${day.dateText}` },
        el("span", { class: "day-add-plus", "aria-hidden": "true" }, "+"),
        "Add to this day"
      )
    );
  const addTop = addSlot("top");
  const addBottom = addSlot("bottom");
  const along = alongShell(day);
  const section = el(
    "section",
    { class: `day${day.free ? " is-free" : ""}${badge?.highlight ? " is-highlight" : ""}`, id: day.id, "aria-labelledby": `${day.id}-title` },
    el(
      "header",
      { class: "day-head" },
      el(
        "p",
        { class: "day-kicker" },
        deco,
        el("strong", {}, day.label),
        el("span", {}, day.dateText),
        badge && el("span", { class: badge.highlight ? "badge-pill" : "badge-tag" }, badge.text),
        todayTag,
        doneTag
      ),
      el("h2", { class: "day-title", id: `${day.id}-title` }, day.title),
      meta.length ? el("p", { class: "day-meta" }, meta.map((m) => el("span", {}, m))) : null
    ),
    addTop,
    ol,
    day.total && el("p", { class: "day-total" }, `Day total: ${day.total.charAt(0).toLowerCase()}${day.total.slice(1)}`),
    day.totalNote && el("p", { class: "day-total" }, day.totalNote),
    group,
    along?.root,
    addBottom
  );
  parts.set(day.date, { day, section, ol, fixed, group, addTop, addBottom, along, todayTag, doneTag, sig: null });
  daysRoot.append(section);
}

/* ---------------- Map ---------------- */

const caption = document.getElementById("globe-caption");
const message = document.getElementById("globe-message");

const allPlaced = days.flatMap((d) => d.stops.filter((s) => s.place));
const boundsOf = (points) => {
  const b = new maplibregl.LngLatBounds();
  points.forEach((p) => b.extend(p));
  return b;
};
const stopPoint = (s) => [s.place.lon, s.place.lat];
const tripBounds = boundsOf(allPlaced.map(stopPoint));
// Where the opening drift across the globe heads before it flies in to the trip: TRIP.region.mapCenter, else the trip's middle.
const MAP_CENTER = REGION.mapCenter || tripBounds.getCenter().toArray();

const map = new maplibregl.Map({
  container: "map",
  style: "https://tiles.openfreemap.org/styles/positron",
  center: reducedMotion ? tripBounds.getCenter() : [MAP_CENTER[0] - 28, MAP_CENTER[1] - 11], // start west of the region, then drift in
  zoom: reducedMotion ? 5 : 1.7,
  attributionControl: false,
  maxPitch: 60,
  renderWorldCopies: false,
});
// The top-right corner belongs to the Maybe panel, so the map's own controls sit top-left.
map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-left");
map.addControl(
  new maplibregl.AttributionControl({
    compact: true,
    customAttribution: 'Place search: <a href="https://photon.komoot.io" target="_blank" rel="noopener">Photon by komoot</a> and <a href="https://nominatim.org" target="_blank" rel="noopener">Nominatim</a>',
  }),
  "top-left"
);

const maybeRoot = document.getElementById("maybe");
const MAYBE_PANEL_SPACE = 330; // the floating panel's width plus its margin
// True when the desktop panel is open over the right side of the globe.
const panelCovers = () => !mobileQuery.matches && !maybeRoot.classList.contains("is-collapsed");

const padding = () => {
  const mobile = mobileQuery.matches;
  return mobile
    ? { top: 60, bottom: Math.min(document.querySelector(".globe-bar").offsetHeight + 14, 150), left: 40, right: 40 }
    : { top: 90, bottom: 150, left: 90, right: panelCovers() ? MAYBE_PANEL_SPACE + 20 : 90 };
};
const camera = (fn) => (reducedMotion ? { ...fn, duration: 0, animate: false } : fn);

let introDone = false;
let activeDayId = null;
const markers = [];
let popup = null;

function routeFeatures() {
  return days
    .filter((d) => !d.free)
    .map((d) => ({
      type: "Feature",
      properties: { day: d.id },
      geometry: { type: "LineString", coordinates: d.stops.filter((s) => s.place).map(stopPoint) },
    }));
}

map.on("style.load", () => {
  map.setProjection({ type: "globe" });
});

map.on("load", () => {
  map.addSource("routes", { type: "geojson", data: { type: "FeatureCollection", features: routeFeatures() } });
  map.addLayer({
    id: "routes",
    type: "line",
    source: "routes",
    layout: { "line-join": "round", "line-cap": "round" },
    paint: { "line-color": PINE, "line-width": 2.25, "line-opacity": 0.8 },
  });

  for (const day of days) {
    for (const s of day.stops) {
      if (!s.place) continue;
      // MapLibre owns the outer element's transform and opacity, so the look lives on an inner element.
      const dot = el("span", { class: "marker" }, day.free ? "" : String(s.num));
      const node = el(
        "button",
        { class: "marker-hit", type: "button", "aria-label": day.free ? `${day.dateText}, ${day.title}: ${s.name}` : `${day.label}, stop ${s.num}: ${s.name}`, "data-day": day.id },
        dot
      );
      node.addEventListener("click", (e) => {
        e.stopPropagation();
        focusStop(s.id, { fromMap: true });
      });
      const marker = new maplibregl.Marker({ element: node }).setLngLat(stopPoint(s)).addTo(map);
      markers.push({ marker, node, dot, day, stopId: s.id });
    }
  }

  makeAlongMarkers();
  mapLoaded = true;
  syncItemMarkers();
  applyNow();

  // Start with the attribution folded into its small (i) button.
  document.querySelector(".maplibregl-ctrl-attrib")?.classList.remove("maplibregl-compact-show");
  runIntro();
});

function runIntro() {
  const finish = () => {
    introDone = true;
    updateActiveDay(true);
  };
  if (reducedMotion) {
    map.fitBounds(tripBounds, { padding: padding(), duration: 0 });
    finish();
    return;
  }
  // A slow drift across the whole Earth, then in to the trip.
  map.easeTo({ center: MAP_CENTER, zoom: 1.9, duration: 2600, easing: (t) => t });
  map.once("moveend", () => {
    if (follow.state !== "off") return finish(); // Follow me took over the camera
    const cam = map.cameraForBounds(tripBounds, { padding: padding() });
    map.flyTo({ ...cam, duration: 3200, curve: 1.6, essential: false });
    map.once("moveend", finish);
  });
}

function setDim(dayId) {
  for (const { node, dot, day } of markers) {
    const dim = dayId && day.id !== dayId;
    dot.classList.toggle("is-dim", Boolean(dim));
    node.style.zIndex = dim ? "0" : "2";
  }
  // Our own additions follow their day; Maybe pins are never dimmed.
  const date = dayId ? dayById.get(dayId)?.date : null;
  for (const m of itemMarkers.values()) {
    if (m.kind !== "ours") continue;
    const dim = Boolean(date) && m.day !== date;
    m.pin.classList.toggle("is-dim", dim);
    m.node.style.zIndex = dim ? "1" : "4";
  }
  if (map.getLayer("routes")) {
    map.setPaintProperty("routes", "line-opacity", dayId ? ["case", ["==", ["get", "day"], dayId], 0.95, 0.18] : 0.8);
  }
  shownAlongDay = dayId && dayById.has(dayId) ? dayId : null;
  showAlongPins();
}

/* "Along the way" pins: a small plum sparkle, only for the day in view (never in Whole trip, where
   two dozen of them would bury the plan), and gone once that place has been added to the list. */
const alongMarkers = new Map(); // suggestion id -> { marker, node }
let shownAlongDay = null;

function makeAlongMarkers() {
  // Some suggestions share a spot with a plan stop or with each other (two at the airport):
  // nudge those sideways so every pin can be seen and tapped.
  // Only pins shown together can collide: the plan's (all days) and the same day's suggestions.
  const keyOf = (lat, lon) => `${lat.toFixed(4)},${lon.toFixed(4)}`;
  const planSpots = new Set(Object.values(PLACES).map((p) => keyOf(p.lat, p.lon)));
  const taken = new Map();
  for (const s of suggestions) {
    if (!s.pinned) continue;
    const key = `${s.dayId}|${keyOf(s.lat, s.lon)}`;
    const n = taken.get(key) ?? (planSpots.has(keyOf(s.lat, s.lon)) ? 1 : 0);
    taken.set(key, n + 1);
    const node = el(
      "button",
      { class: "along-hit", type: "button", "aria-label": `Along the way, ${dayById.get(s.dayId).dateText}: ${s.name}` },
      icon("sparkle", "along-pin")
    );
    node.style.display = "none";
    node.addEventListener("click", (e) => {
      e.stopPropagation();
      focusAlong(s.id, { fromMap: true });
    });
    const marker = new maplibregl.Marker({ element: node, offset: [n * 18, n ? -6 : 0] }).setLngLat([s.lon, s.lat]).addTo(map);
    alongMarkers.set(s.id, { marker, node });
  }
}

function showAlongPins() {
  const taken = addedNames();
  for (const [id, m] of alongMarkers) {
    const s = suggestionById.get(id);
    m.node.style.display = s.dayId === shownAlongDay && !isTaken(s, taken) ? "" : "none";
  }
}

// A day's points: its fixed stops plus anything we added to it that has a pin.
function dayPoints(day) {
  return [...day.stops.filter((s) => s.place).map(stopPoint), ...itemsOn(day.date).filter(hasPin).map((i) => [i.lon, i.lat])];
}

function fitDay(day) {
  const points = dayPoints(day);
  const b = boundsOf(points);
  const sw = b.getSouthWest();
  const ne = b.getNorthEast();
  if (points.length === 1 || (sw.lng === ne.lng && sw.lat === ne.lat)) {
    map.flyTo(camera({ center: points[0], zoom: 10, duration: 1600 }));
  } else {
    // A free day stays around the base, so it may come in closer than a touring day.
    map.fitBounds(b, camera({ padding: padding(), duration: 1600, maxZoom: day.free ? 13.5 : 9.5 }));
  }
}

// The whole trip, including every pin of ours and every Maybe pin.
function wholeBounds() {
  const b = boundsOf(allPlaced.map(stopPoint));
  for (const item of allItems) if (hasPin(item)) b.extend([item.lon, item.lat]);
  return b;
}

function showWholeTrip() {
  map.fitBounds(wholeBounds(), camera({ padding: padding(), duration: 1600 }));
}

/* ---------------- Scroll spy ---------------- */

let suppressCameraUntil = 0;

const globeHeight = () => document.querySelector(".globe").getBoundingClientRect().height;

function readingLine() {
  if (mobileQuery.matches) {
    const globeH = globeHeight();
    return globeH + (window.innerHeight - globeH) * 0.25;
  }
  return window.innerHeight * 0.25;
}

function currentDayId() {
  // At the very bottom the last day may never reach the reading line, so it wins there.
  const atBottom = window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 4;
  if (atBottom && window.scrollY > 0) return days[days.length - 1].id;
  const line = readingLine();
  let current = null;
  for (const d of days) {
    const top = document.getElementById(d.id).getBoundingClientRect().top;
    if (top <= line) current = d.id;
  }
  return current;
}

function updateActiveDay(force = false) {
  if (!introDone) return;
  const id = currentDayId();
  if (id === activeDayId && !force) return;
  activeDayId = id;
  document.querySelectorAll(".day").forEach((s) => s.classList.toggle("is-active", s.id === id));
  setDim(id);
  const day = id ? dayById.get(id) : null;
  // While the map is following this phone, reading down the days must not pull it away.
  if (followingCentred()) return;
  caption.textContent = day ? `${day.label} · ${day.dateText}` : "Whole trip";
  if (Date.now() < suppressCameraUntil) return;
  if (popup) { popup.remove(); popup = null; }
  if (day) fitDay(day);
  else showWholeTrip();
}

const nowbar = document.getElementById("nowbar");
let ticking = false;
window.addEventListener("scroll", () => {
  if (ticking) return;
  ticking = true;
  requestAnimationFrame(() => {
    ticking = false;
    nowbar.classList.toggle("is-stuck", window.scrollY > 8);
    updateActiveDay();
  });
}, { passive: true });

/* ---------------- Today: where we are in the trip ---------------- */

const clockText = document.getElementById("now-text");
const btnToday = document.getElementById("btn-today");
let centredDate = startNow.date; // the date the page last brought into view on its own

function scrollToTodayIfHidden() {
  const node = document.getElementById(todayDay.id);
  const top = node.getBoundingClientRect().top;
  const topLimit = mobileQuery.matches ? globeHeight() : 0;
  // Leave it alone if today's heading is already near the top (for example a reload that kept its place).
  const nearTop = top >= topLimit && top < topLimit + window.innerHeight / 3;
  if (!nearTop) node.scrollIntoView({ behavior: "instant", block: "start" });
}

// Jump to today's section and fit the map to it.
function goToToday({ smooth = true } = {}) {
  const day = dayByDate.get(nowInfo().date);
  if (!day) return;
  if (popup) { popup.remove(); popup = null; }
  suppressCameraUntil = Date.now() + 1600;
  document.getElementById(day.id).scrollIntoView({ behavior: smooth && !reducedMotion ? "smooth" : "instant", block: "start" });
  if (!introDone) return; // the intro ends on whatever day is in view
  activeDayId = day.id;
  setDim(day.id);
  caption.textContent = `${day.label} · ${day.dateText}`;
  fitDay(day);
}
btnToday.addEventListener("click", () => goToToday());

// Mark today, past days, and within today what is done, happening now or next.
// Only classes and small tags change: nothing is redrawn and nothing scrolls.
let lastNowKey = "";
function applyNow() {
  const now = nowInfo();
  lastNowKey = `${now.date} ${now.min}`;
  clockText.textContent = `${dateLabel(now.date)}, ${hhmm(now.min)}`;
  btnToday.hidden = !dayByDate.has(now.date);

  for (const p of parts.values()) {
    const d = p.day.date;
    p.section.classList.toggle("is-today", d === now.date);
    p.section.classList.toggle("is-past", d < now.date);
    p.todayTag.hidden = d !== now.date;
    p.doneTag.hidden = !(d < now.date);
  }
  for (const n of daysRoot.querySelectorAll(".stop.is-done, .stop.is-now, .stop.is-next")) n.classList.remove("is-done", "is-now", "is-next");
  for (const t of daysRoot.querySelectorAll(".now-tag:not([hidden])")) t.hidden = true;
  for (const m of markers) m.dot.classList.remove("is-now");
  for (const m of itemMarkers.values()) m.pin.classList.remove("is-now");

  const part = parts.get(now.date);
  if (!part) {
    nowTarget = null;
    updateDistance();
    return;
  }
  // Everything today with a time we can read: fixed stops and our own timed additions.
  const entries = [
    ...part.fixed.filter((f) => f.min != null).map((f) => ({ li: f.li, start: f.min, stay: f.stay ?? 15, stopId: f.stopId })),
    ...itemsOn(now.date)
      .filter((i) => toMin(i.time) != null)
      .map((i) => ({ li: document.getElementById(`ours-${i.id}`), start: toMin(i.time), stay: 60, itemId: i.id })),
  ]
    .filter((e) => e.li)
    .sort((a, b) => a.start - b.start);
  let current = null;
  let next = null;
  entries.forEach((e, i) => {
    const following = entries[i + 1];
    const end = Math.min(e.start + e.stay, following ? following.start : Infinity);
    if (end <= now.min) e.li.classList.add("is-done");
    else if (e.start <= now.min && !current) current = e;
    else if (e.start > now.min && !next) next = e;
  });
  const mark = current ? [current, "is-now", "Now"] : next ? [next, "is-next", "Next"] : null;
  nowTarget = null;
  if (mark) {
    const [e, , label] = mark;
    const s = e.stopId && stopById.get(e.stopId);
    const item = e.itemId && allItems.find((i) => i.id === e.itemId);
    if (s?.place) nowTarget = { label, name: s.name, lng: s.place.lon, lat: s.place.lat };
    else if (item && hasPin(item)) nowTarget = { label, name: item.name, lng: item.lon, lat: item.lat };
  }
  updateDistance();
  if (!mark) return;
  const [e, cls, text] = mark;
  e.li.classList.add(cls);
  const tag = e.li.querySelector(".now-tag");
  tag.textContent = text;
  tag.hidden = false;
  if (e.stopId) markers.find((m) => m.stopId === e.stopId)?.dot.classList.add("is-now");
  if (e.itemId) itemMarkers.get(e.itemId)?.pin.classList.add("is-now");
}

// Once a minute is enough; check a little more often so the change lands close to the minute.
setInterval(() => {
  const now = nowInfo();
  if (`${now.date} ${now.min}` !== lastNowKey) applyNow();
}, 10000);

// Coming back to the page on another day: bring the new day into view.
function onReturn() {
  applyNow();
  const now = nowInfo();
  if (now.date !== centredDate && dayByDate.has(now.date)) {
    centredDate = now.date;
    goToToday({ smooth: false });
  }
}

/* ---------------- Stop focus ---------------- */

function showPopup(lngLat, offset, ...content) {
  if (popup) popup.remove();
  popup = new maplibregl.Popup({ offset, maxWidth: "260px", focusAfterOpen: false })
    .setLngLat(lngLat)
    .setDOMContent(el("div", {}, ...content))
    .addTo(map);
}

function openPopup(s) {
  const meta = [s.time ? `${s.time}` : dayById.get(s.dayId).dateText, s.stay ? `stay about ${s.stay}` : null].filter(Boolean).join(" · ");
  showPopup(stopPoint(s), 18, el("p", { class: "popup-kicker is-plan" }, "Plan"), el("p", { class: "popup-name" }, s.name), el("p", { class: "popup-meta" }, meta));
}

function clearFocused() {
  document.querySelectorAll(".stop.is-focused").forEach((n) => n.classList.remove("is-focused"));
  if (highlightedAlong) markAlong(null);
}

function focusStop(stopId, { fromMap = false } = {}) {
  const s = stopById.get(stopId);
  if (!s || !s.place) return;
  clearFocused();
  setHighlight(null);
  const row = document.getElementById(stopId);
  row.classList.add("is-focused");

  if (fromMap) {
    // Scroll the list; keep the camera where it is while the scroll changes the active day.
    suppressCameraUntil = Date.now() + 1500;
    row.scrollIntoView({ behavior: reducedMotion ? "auto" : "smooth", block: "center" });
    openPopup(s);
    return;
  }
  activeDayId = s.dayId;
  setDim(s.dayId);
  const day = dayById.get(s.dayId);
  caption.textContent = `${day.label} · ${day.dateText}`;
  map.flyTo(camera({ center: stopPoint(s), zoom: Math.max(map.getZoom(), 12.5), duration: 1500 }));
  openPopup(s);
}

/* ---------------- Buttons ---------------- */

document.getElementById("btn-whole").addEventListener("click", () => {
  if (popup) { popup.remove(); popup = null; }
  activeDayId = "__whole__"; // the next scroll re-evaluates the day
  setDim(null);
  caption.textContent = "Whole trip";
  showWholeTrip();
});

let messageTimer = 0;
function say(text, clearAfter = 0) {
  clearTimeout(messageTimer);
  message.textContent = text;
  if (clearAfter) messageTimer = setTimeout(() => { message.textContent = ""; }, clearAfter);
}

/* ---------------- Follow me ----------------
   A live dot for this phone only. The position stays in this page: it is never sent anywhere and
   never stored. Test hooks: ?fakepos=lat,lon (one fix), ?fakepath=1 (a short walk, a fix every
   2 s), ?fakeerror=denied|unavailable|timeout|insecure|unsupported. */

const btnFollow = document.getElementById("btn-locate");
const btnRecentre = document.getElementById("btn-recentre");
const legendYou = document.getElementById("legend-you");
const nowDist = document.getElementById("now-dist");

const fakeHooks = (() => {
  const q = new URLSearchParams(location.search);
  const pos = q.get("fakepos")?.split(",").map(Number);
  return {
    pos: pos && pos.length === 2 && pos.every(Number.isFinite) ? pos : null,
    path: q.get("fakepath") === "1",
    error: q.get("fakeerror"),
  };
})();
const faking = Boolean(fakeHooks.pos || fakeHooks.path || fakeHooks.error);

// The same shape as navigator.geolocation, fed by the test hooks. Extra hooks:
// ?fakeerror=unavailable-then-fix (two "position unavailable" errors, then fixes, as iPhones often do),
// and ?findwait=<seconds> to shorten the 60 s search before Follow me gives up.
// Every call is noted in window.__geoCalls (only while faking), so a test can see which options were used.
function fakeGeolocation() {
  const timers = new Map();
  let nextId = 1;
  const codes = { denied: 1, unavailable: 2, timeout: 3 };
  const fail = (code) => ({ code, PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2, TIMEOUT: 3 });
  let errorsLeft = fakeHooks.error === "unavailable-then-fix" ? 2 : 0;
  const always = codes[fakeHooks.error]; // this error on every try, as a phone with no signal would
  const start = fakeHooks.pos || (BASE ? [BASE.lat, BASE.lon] : [0, 0]); // the base, unless ?fakepos= says otherwise
  let step = 0;
  const fix = () => {
    // A walk south-east from the start, about 120 m a step; heading and speed as a phone reports them.
    const lat = start[0] - step * 0.0008;
    const lon = start[1] + step * 0.0011;
    const pos = { coords: { latitude: lat, longitude: lon, accuracy: fakeHooks.path ? 18 + (step % 3) * 10 : 35, heading: fakeHooks.path && step ? 135 : null, speed: fakeHooks.path && step ? 4 : null }, timestamp: Date.now() };
    if (fakeHooks.path) step++;
    return pos;
  };
  window.__geoCalls = [];
  return {
    watchPosition(ok, onError, opts = {}) {
      const id = nextId++;
      window.__geoCalls.push({ fn: "watch", high: Boolean(opts.enableHighAccuracy), at: Date.now() });
      timers.set(id, setTimeout(function tick() {
        if (always === 1) return onError(fail(1)); // denied: once, and the watch is over
        if (always || errorsLeft > 0) {
          if (!always) errorsLeft--;
          onError(fail(always || 2));
          timers.set(id, setTimeout(tick, always ? 3000 : 1000));
          return;
        }
        ok(fix());
        if (fakeHooks.path) timers.set(id, setTimeout(tick, 2000));
      }, 700));
      return id;
    },
    getCurrentPosition(ok, onError, opts = {}) {
      window.__geoCalls.push({ fn: "once", high: Boolean(opts.enableHighAccuracy), at: Date.now() });
      setTimeout(() => {
        if (always) return onError(fail(always));
        if (errorsLeft > 0) {
          errorsLeft--;
          return onError(fail(2));
        }
        ok(fix());
      }, 900);
    },
    clearWatch(id) {
      clearTimeout(timers.get(id));
      timers.delete(id);
    },
  };
}

const geo = faking ? fakeGeolocation() : navigator.geolocation;

const follow = {
  state: "off", // off | waiting | on
  centred: true, // false once the map was moved by hand
  watchId: null,
  marker: null,
  parts: null, // { root, accuracy, wedge }
  fix: null, // the last fix we accepted: { lng, lat, accuracy, heading, speed }
  goodSeen: false,
  firstShown: false,
  lastApplied: 0,
  applyTimer: 0,
  coarse: false, // watching with network location (after an error before the first fix)
  sharpening: false, // back on high accuracy after a coarse first fix
  findTimer: 0,
};
// Before the first fix, phones (iPhones especially) often report "unavailable" or "timed out" once
// or twice. Keep looking, with coarse location, for this long before giving up.
const FIND_LIMIT_MS = Number(params.get("findwait")) > 0 ? Number(params.get("findwait")) * 1000 : 60000;
const FINE = { enableHighAccuracy: true, maximumAge: 5000, timeout: 20000 };
const COARSE = { enableHighAccuracy: false, maximumAge: 60000, timeout: 30000 };
const NO_FIX_MESSAGE =
  "Couldn't get your position. On iPhone: Settings › Privacy & Security › Location Services must be on, and Safari Websites set to While Using with Precise Location. If you opened this from WhatsApp, open it in Safari instead. On Android: allow Location for your browser.";
const followingCentred = () => follow.state === "on" && follow.centred;

function setFollowState(state) {
  follow.state = state;
  btnFollow.dataset.state = state;
  btnFollow.setAttribute("aria-pressed", String(state !== "off"));
  btnFollow.textContent = state === "off" ? "Follow me" : state === "waiting" ? "Finding you…" : "Following";
  btnFollow.setAttribute("aria-label", state === "off" ? "Follow me on the map" : "Stop following me");
  legendYou.hidden = state === "off";
  btnRecentre.hidden = !(state === "on" && !follow.centred);
  updateDistance();
}

function startWatch() {
  if (follow.watchId != null) geo.clearWatch(follow.watchId);
  follow.watchId = geo.watchPosition(onFix, onFixError, follow.coarse ? COARSE : FINE);
}
function stopWatch() {
  if (follow.watchId != null) geo.clearWatch(follow.watchId);
  follow.watchId = null;
}

function startFollowing() {
  const supported = fakeHooks.error === "unsupported" ? false : Boolean(geo);
  const secure = fakeHooks.error === "insecure" ? false : window.isSecureContext;
  if (!supported) return say("This browser cannot share a location, so Follow me is not available here.");
  if (!secure) return say("Follow me needs the secure (https://) address of this page.");
  say("");
  follow.centred = true;
  follow.goodSeen = false;
  follow.firstShown = false;
  follow.fix = null;
  follow.coarse = false;
  follow.sharpening = false;
  setFollowState("waiting");
  startWatch();
  clearTimeout(follow.findTimer);
  follow.findTimer = setTimeout(() => {
    if (follow.state === "waiting" && !follow.fix) stopFollowing(NO_FIX_MESSAGE);
  }, FIND_LIMIT_MS);
}

function stopFollowing(text = "") {
  stopWatch();
  clearTimeout(follow.findTimer);
  clearTimeout(follow.applyTimer);
  follow.marker?.remove();
  follow.marker = null;
  follow.fix = null;
  setFollowState("off");
  if (caption.textContent === "Following you") updateActiveDay(true);
  say(text);
}

btnFollow.addEventListener("click", () => (follow.state === "off" ? startFollowing() : stopFollowing()));

function onFix(pos) {
  if (follow.state === "off") return;
  const { latitude, longitude, accuracy, heading, speed } = pos.coords;
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return;
  // A wildly vague fix (wifi or cell guess) after a good one would make the dot jump: skip it.
  if (follow.goodSeen && accuracy > 2000) return;
  if (accuracy <= 2000) follow.goodSeen = true;
  follow.fix = { lng: longitude, lat: latitude, accuracy, heading, speed };
  if (follow.state === "waiting") {
    clearTimeout(follow.findTimer);
    setFollowState("on");
    say("");
  }
  if (follow.coarse && !follow.sharpening) {
    // The first, coarse fix is in: quietly ask for high accuracy again to sharpen it.
    follow.coarse = false;
    follow.sharpening = true;
    startWatch();
  } else if (follow.sharpening && !follow.coarse) {
    follow.sharpening = false; // a high-accuracy fix arrived
  }
  // At most about one map update a second.
  const wait = 1000 - (Date.now() - follow.lastApplied);
  clearTimeout(follow.applyTimer);
  if (wait <= 0) applyFix();
  else follow.applyTimer = setTimeout(applyFix, wait);
}

function onFixError(err) {
  if (follow.state === "off") return;
  if (err.code === 1) {
    return stopFollowing("Location is blocked for this site. Allow it in the browser's site settings (iPhone: Settings › Privacy › Location Services › Safari), then tap Follow me.");
  }
  // After a fix, a slow or missing update is normal on the move: keep the last dot and keep listening.
  // If sharpening to high accuracy fails, go back to the coarse watch that worked.
  if (follow.fix) {
    if (follow.sharpening) {
      follow.sharpening = false;
      follow.coarse = true;
      startWatch();
    }
    return;
  }
  // Before the first fix: "unavailable" or "timed out" is common on a phone. Keep looking (the 60 s
  // timer set in startFollowing gives up), and switch once to coarse location, which comes far more
  // readily, with one direct request alongside so a recent cached position can land at once.
  say("Still looking for your position…");
  if (!follow.coarse) {
    follow.coarse = true;
    startWatch();
    geo.getCurrentPosition?.(onFix, () => {}, COARSE);
  }
}

function makeYouMarker() {
  const accuracy = el("span", { class: "you-accuracy" });
  const wedge = el("span", { class: "you-wedge", hidden: "" });
  const root = el("div", { class: "you-marker", role: "img", "aria-label": "You are here" }, accuracy, wedge, el("span", { class: "you-dot" }));
  follow.parts = { root, accuracy, wedge };
  follow.marker = new maplibregl.Marker({ element: root, rotationAlignment: "map", pitchAlignment: "map" });
}

// Ground metres per screen pixel at this latitude and zoom (512-pixel tiles).
const metresPerPixel = (lat, zoom) => (40075016.686 * Math.cos((lat * Math.PI) / 180)) / (512 * 2 ** zoom);

function sizeAccuracy() {
  if (!follow.fix || !follow.parts) return;
  const px = Math.min(1600, (2 * follow.fix.accuracy) / metresPerPixel(follow.fix.lat, map.getZoom()));
  follow.parts.accuracy.style.width = follow.parts.accuracy.style.height = `${Math.max(px, 0)}px`;
}
map.on("zoom", sizeAccuracy);

function applyFix() {
  const f = follow.fix;
  if (!f || follow.state !== "on") return;
  follow.lastApplied = Date.now();
  if (!follow.marker) makeYouMarker();
  follow.marker.setLngLat([f.lng, f.lat]).addTo(map); // addTo again is harmless
  sizeAccuracy();
  // A heading wedge only when the phone knows which way it is going, faster than walking pace.
  const moving = Number.isFinite(f.heading) && Number.isFinite(f.speed) && f.speed > 1.8;
  follow.parts.wedge.hidden = !moving;
  follow.marker.setRotation(moving ? f.heading : 0);
  updateDistance();
  if (follow.centred) centreOnMe(!follow.firstShown);
  follow.firstShown = true;
}

// The camera moves made here carry { follow: true }, so any other move counts as "by hand".
function centreOnMe(first = false) {
  const f = follow.fix;
  if (!f) return;
  if (popup) { popup.remove(); popup = null; }
  caption.textContent = "Following you";
  const offset = panelCovers() ? [-MAYBE_PANEL_SPACE / 2, 0] : mobileQuery.matches ? [0, -40] : [0, -50];
  const zoom = first || map.getZoom() < 9 ? Math.max(map.getZoom(), 13) : map.getZoom();
  if (first) map.flyTo(camera({ center: [f.lng, f.lat], zoom, offset, duration: 1800 }), { follow: true });
  else map.easeTo(camera({ center: [f.lng, f.lat], zoom, offset, duration: 800 }), { follow: true });
}

map.on("movestart", (e) => {
  if (e.follow || follow.state !== "on" || !follow.centred) return;
  follow.centred = false;
  btnRecentre.hidden = false;
  if (caption.textContent === "Following you") {
    const day = activeDayId && dayById.get(activeDayId);
    caption.textContent = day ? `${day.label} · ${day.dateText}` : "Whole trip";
  }
});

btnRecentre.addEventListener("click", () => {
  follow.centred = true;
  btnRecentre.hidden = true;
  centreOnMe();
});

// The browser may pause the watch while the page is hidden; start it again when it comes back.
window.addEventListener("pagehide", stopWatch);
window.addEventListener("pageshow", () => { if (follow.state !== "off") startWatch(); });
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && follow.state !== "off") startWatch();
});

// While following on a trip day: how far, in a straight line, to today's Now or Next place.
let nowTarget = null; // { label, name, lng, lat }, set by applyNow
function formatDistance(m) {
  if (m < 950) return `${Math.max(10, Math.round(m / 10) * 10)} m`;
  if (m < 9500) return `${(m / 1000).toFixed(1)} km`;
  return `${Math.round(m / 1000)} km`;
}
function straightLine(a, b) {
  const R = 6371008.8;
  const rad = (d) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLon = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
function updateDistance() {
  const show = follow.state === "on" && follow.fix && nowTarget;
  nowDist.hidden = !show;
  if (show) nowDist.textContent = `${nowTarget.label}: ${nowTarget.name} · ${formatDistance(straightLine(follow.fix, nowTarget))} away in a straight line`;
  updateNearby();
}

// While following on a trip day: the nearest of today's "Along the way" places, if within 10 km.
// One quiet line; it never notifies. Tapping it opens that card.
const NEARBY_M = 10000;
const nowNear = document.getElementById("now-near");
function updateNearby() {
  let best = null;
  const day = follow.state === "on" && follow.fix ? dayByDate.get(nowInfo().date) : null;
  if (day) {
    for (const s of visibleSuggestions(day.id)) {
      if (!s.pinned) continue;
      const d = straightLine(follow.fix, { lat: s.lat, lng: s.lon });
      // A sight beats something to eat; within a kind, the nearer one wins.
      const better = !best || (s.kind === "see" && best.s.kind !== "see") || (s.kind === best.s.kind && d < best.d);
      if (d <= NEARBY_M && better) best = { s, d };
    }
  }
  nowNear.hidden = !best;
  if (!best) return;
  nowNear.dataset.along = best.s.id;
  nowNear.textContent = `Nearby: ${best.s.name} · ${formatDistance(best.d)}`;
  nowNear.setAttribute("aria-label", `Nearby: ${best.s.name}, ${formatDistance(best.d)} in a straight line. Show it in the itinerary.`);
}
nowNear.addEventListener("click", () => {
  const id = nowNear.dataset.along;
  if (!id) return;
  markAlong(id);
  revealAlongCard(id);
});

// On a trip day, open on today's section; the globe follows it after its intro.
if (todayDay) scrollToTodayIfHidden();

/* ---------------- Snow over the whole page ---------------- */

// One fixed canvas over everything, pointer-events: none. Three depths of flakes:
// far and middle ones are small and see-through, so text reads through them;
// the few big soft near ones only show over the map, away from the reading column and the Maybe list.
// Off under reduced motion; paused when the tab is hidden; about 30 frames a second.
const SNOW_KEY = "snow";
const snowToggle = document.getElementById("snow-toggle");
const snowToggleText = document.getElementById("snow-toggle-text");
let snowWanted = true;
try { snowWanted = localStorage.getItem(SNOW_KEY) !== "off"; } catch {}
let snow = null;

function makeFlakeSprite() {
  // A white flake with a cool blue-grey rim, so it shows on cream paper as well as on the light map.
  const R = 32;
  const c = document.createElement("canvas");
  c.width = c.height = R * 2;
  const g = c.getContext("2d");
  const grad = g.createRadialGradient(R, R, 0, R, R, R);
  grad.addColorStop(0, "rgba(255, 255, 255, 1)");
  grad.addColorStop(0.38, "rgba(246, 249, 253, 1)");
  grad.addColorStop(0.62, "rgba(128, 152, 182, 0.95)");
  grad.addColorStop(0.82, "rgba(128, 152, 182, 0.35)");
  grad.addColorStop(1, "rgba(128, 152, 182, 0)");
  g.fillStyle = grad;
  g.fillRect(0, 0, R * 2, R * 2);
  return c;
}

const LAYERS = [
  // per px² of viewport, cap, radius range, fall speed (px/s), sway, opacity
  { name: "far", per: 5500, cap: 220, r: [1.6, 2.4], vy: [16, 26], sway: [4, 10], a: [0.6, 0.8] },
  { name: "mid", per: 18000, cap: 70, r: [2.6, 3.4], vy: [30, 44], sway: [8, 16], a: [0.75, 0.9] },
  { name: "near", per: 110000, cap: 12, r: [4.5, 7], vy: [48, 66], sway: [14, 26], a: [0.75, 0.95], openOnly: true },
];

function setupSnow() {
  if (reducedMotion) return;
  const canvas = el("canvas", { class: "snow", "aria-hidden": "true" });
  document.body.append(canvas);
  const ctx = canvas.getContext("2d");
  const sprite = makeFlakeSprite();
  const globe = document.querySelector(".globe");
  const rand = (lo, hi) => lo + Math.random() * (hi - lo);
  let w = 0;
  let h = 0;
  let flakes = [];
  let raf = 0;
  let last = 0;
  let t0 = performance.now();

  const make = (layer, top) => ({
    layer,
    x: Math.random() * w,
    y: top ? rand(-40, -8) : Math.random() * h,
    r: rand(...layer.r),
    vy: rand(...layer.vy),
    sway: rand(...layer.sway),
    phase: Math.random() * Math.PI * 2,
    speed: rand(0.3, 0.8),
    a: rand(...layer.a),
  });

  const resize = () => {
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    w = window.innerWidth;
    h = window.innerHeight;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const want = LAYERS.map((l) => Math.round(Math.min(l.cap, (w * h) / l.per)));
    flakes = flakes.filter((f) => f.x <= w + 20);
    LAYERS.forEach((l, i) => {
      const have = flakes.filter((f) => f.layer === l);
      for (let k = have.length; k < want[i]; k++) flakes.push(make(l, false));
      for (let k = want[i]; k < have.length; k++) flakes.splice(flakes.indexOf(have[k]), 1);
    });
  };

  // How much of a near flake may show at (x, y): 1 out over the map, 0 over text, fading at the edges.
  const FADE = 36;
  const inside = (r, x, y) => Math.max(0, Math.min(x - r.left, r.right - x, y - r.top, r.bottom - y));
  let open = null;
  let covers = [];
  const readZones = () => {
    open = globe.getBoundingClientRect();
    covers = [];
    const panel = maybeRoot.getBoundingClientRect();
    if (panel.width && panel.height) covers.push(panel);
  };
  const nearFactor = (x, y) => {
    let f = Math.min(1, inside(open, x, y) / FADE);
    for (const c of covers) f *= 1 - Math.min(1, inside({ left: c.left - FADE, right: c.right + FADE, top: c.top - FADE, bottom: c.bottom + FADE }, x, y) / FADE);
    return f;
  };

  const draw = (t) => {
    raf = requestAnimationFrame(draw);
    if (t - last < 33) return;
    const dt = Math.min((t - last) / 1000, 0.1);
    last = t;
    const s = (t - t0) / 1000;
    const wind = 7 * Math.sin(s / 7) + 4 * Math.sin(s / 2.9); // a slow, changing breeze
    readZones();
    ctx.clearRect(0, 0, w, h);
    for (const f of flakes) {
      f.y += f.vy * dt;
      f.x += wind * dt * (f.vy / 40);
      f.phase += f.speed * dt;
      if (f.y > h + 10) Object.assign(f, make(f.layer, true));
      if (f.x < -20) f.x += w + 40;
      else if (f.x > w + 20) f.x -= w + 40;
      const x = f.x + Math.sin(f.phase) * f.sway;
      let a = f.a;
      if (f.layer.openOnly) {
        a *= nearFactor(x, f.y);
        if (a <= 0.02) continue;
      }
      ctx.globalAlpha = a;
      ctx.drawImage(sprite, x - f.r, f.y - f.r, f.r * 2, f.r * 2);
    }
    ctx.globalAlpha = 1;
  };

  const start = () => {
    if (raf || !snowWanted || document.hidden) return;
    canvas.hidden = false;
    last = performance.now();
    raf = requestAnimationFrame(draw);
  };
  const stop = (hide) => {
    cancelAnimationFrame(raf);
    raf = 0;
    if (hide) {
      ctx.clearRect(0, 0, w, h);
      canvas.hidden = true;
    }
  };

  window.addEventListener("resize", resize);
  resize();
  document.addEventListener("visibilitychange", () => (document.hidden ? stop(false) : start()));
  snow = { start, stop };
  if (snowWanted) start();
  else canvas.hidden = true;
}

function renderSnowToggle() {
  snowToggleText.textContent = snowWanted ? "Snow: on" : "Snow: off";
  snowToggle.setAttribute("aria-pressed", String(snowWanted));
  snowToggle.setAttribute("aria-label", snowWanted ? "Snow on" : "Snow off");
}
if (!reducedMotion) {
  snowToggle.hidden = false;
  renderSnowToggle();
  snowToggle.addEventListener("click", () => {
    snowWanted = !snowWanted;
    try { localStorage.setItem(SNOW_KEY, snowWanted ? "on" : "off"); } catch {}
    renderSnowToggle();
    if (!snow) return;
    if (snowWanted) snow.start();
    else snow.stop(true);
  });
}

/* ---------------- Maybe and "Added by us": one shared list of places ---------------- */

// Every item lives in one list on the server. `day: null` (or no `day`) means it is still in Maybe;
// a date means we added it to that day of the itinerary, optionally with a `time` ("HH:MM").

const maybeBody = document.getElementById("maybe-body");
const maybeList = document.getElementById("maybe-list");
const maybeCount = document.getElementById("maybe-count");
const maybeEmpty = document.getElementById("maybe-empty");
const maybeLoadError = document.getElementById("maybe-load-error");
const maybeFlash = document.getElementById("maybe-flash");
const maybeToggle = document.getElementById("maybe-toggle");
const maybeClose = document.getElementById("maybe-close");
const maybeForm = document.getElementById("maybe-form");
const maybeStatus = document.getElementById("maybe-status");
const maybeAdd = maybeForm.querySelector(".maybe-add");
const btnMaybe = document.getElementById("btn-maybe");
const addedCount = document.getElementById("added-count");
const addedList = document.getElementById("added-list");
const addedEmpty = document.getElementById("added-empty");
const panelTabs = [...document.querySelectorAll(".panel-tab")];
const TAB_KEY = "panel-tab";
const COLLAPSED_KEY = "maybe-collapsed";

let mapLoaded = false;
let allItems = [];
let itemsSig = "";
let localVersion = 0; // bumped on every change made here, so a slower refresh cannot undo it
let renderPending = false;
let highlightedId = null;
let armedId = null;
let armTimer = 0;
let flashTimer = 0;
let staged = null; // { id, day, time }: a Maybe item with a day picked, waiting for "Add"
let editing = null; // { id, value }: an added item whose time is being edited
let dayAdd = null; // { date, slot }: where the form is open
let newId = null; // the place just added, briefly marked
let newTimer = 0;
const itemMarkers = new Map(); // id -> { marker, node, pin, kind, day }

const dayOf = (item) => (item.day && dayByDate.has(item.day) ? item.day : null);
const timeOf = (item) => (dayOf(item) && toMin(item.time) != null ? item.time : null);
const undecided = () => allItems.filter((i) => !dayOf(i));
const itemsOn = (date) => allItems.filter((i) => dayOf(i) === date);
const hasPin = (item) => item.lat != null && item.lon != null;
const safeHref = (url) => {
  try {
    const u = new URL(url);
    return u.protocol === "https:" ? u.href : null;
  } catch {
    return null;
  }
};
const whenText = (item) => [dayByDate.get(item.day)?.dateText, timeOf(item)].filter(Boolean).join(" · ");

/* Panel (desktop) and sheet (mobile) */

function setCollapsed(collapsed, save = true) {
  maybeRoot.classList.toggle("is-collapsed", collapsed);
  maybeToggle.setAttribute("aria-expanded", String(!collapsed));
  maybeToggle.setAttribute("aria-label", collapsed ? "Show the list" : "Hide the list");
  if (save) {
    try { localStorage.setItem(COLLAPSED_KEY, collapsed ? "1" : "0"); } catch {}
  }
}
try { setCollapsed(localStorage.getItem(COLLAPSED_KEY) === "1", false); } catch {}

maybeToggle.addEventListener("click", () => {
  if (!mobileQuery.matches) setCollapsed(!maybeRoot.classList.contains("is-collapsed"));
});

function openSheet() {
  maybeRoot.classList.add("is-sheet-open");
  btnMaybe.setAttribute("aria-expanded", "true");
}
function closeSheet() {
  const hadFocus = maybeRoot.contains(document.activeElement);
  maybeRoot.classList.remove("is-sheet-open");
  btnMaybe.setAttribute("aria-expanded", "false");
  if (hadFocus) btnMaybe.focus();
}
function openPanel() {
  if (mobileQuery.matches) openSheet();
  else if (maybeRoot.classList.contains("is-collapsed")) setCollapsed(false);
}
function openPanelFromDay() {
  selectTab("maybe");
  openPanel();
  document.getElementById("tab-maybe").focus();
}

/* Two tabs: Maybe (no day yet) and Added (on a day). Each keeps its own scroll position. */

let currentTab = "maybe";
const tabScroll = { maybe: 0, added: 0 };
function selectTab(name, { save = true } = {}) {
  if (name !== "maybe" && name !== "added") return;
  if (name !== currentTab) tabScroll[currentTab] = maybeBody.scrollTop;
  for (const tab of panelTabs) {
    const on = tab.dataset.tab === name;
    tab.setAttribute("aria-selected", String(on));
    tab.tabIndex = on ? 0 : -1;
    document.getElementById(tab.getAttribute("aria-controls")).hidden = !on;
  }
  maybeRoot.dataset.tab = name;
  if (name !== currentTab) {
    currentTab = name;
    maybeBody.scrollTop = tabScroll[name];
  }
  if (save) {
    try { localStorage.setItem(TAB_KEY, name); } catch {}
  }
}
try { selectTab(localStorage.getItem(TAB_KEY) || "maybe", { save: false }); } catch {}

for (const tab of panelTabs) {
  tab.addEventListener("click", () => {
    selectTab(tab.dataset.tab);
    if (!mobileQuery.matches && maybeRoot.classList.contains("is-collapsed")) setCollapsed(false);
  });
  tab.addEventListener("keydown", (e) => {
    const i = panelTabs.indexOf(tab);
    const to =
      e.key === "ArrowRight" ? panelTabs[(i + 1) % panelTabs.length]
      : e.key === "ArrowLeft" ? panelTabs[(i - 1 + panelTabs.length) % panelTabs.length]
      : e.key === "Home" ? panelTabs[0]
      : e.key === "End" ? panelTabs[panelTabs.length - 1]
      : null;
    if (!to) return;
    e.preventDefault();
    selectTab(to.dataset.tab);
    to.focus();
  });
}

btnMaybe.addEventListener("click", () => {
  if (maybeRoot.classList.contains("is-sheet-open")) return closeSheet();
  openSheet();
  maybeClose.focus();
});
maybeClose.addEventListener("click", closeSheet);
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && maybeRoot.classList.contains("is-sheet-open")) closeSheet();
});
mobileQuery.addEventListener("change", () => {
  if (!mobileQuery.matches) closeSheet();
});

/* The day menu: a native select, so phones show their own picker. */

function daySelect({ id, current, chosen = "", placeholder, label }) {
  return el(
    "select",
    { class: "day-select", "data-move": id, "data-key": `move:${id}`, "aria-label": label },
    el("option", { value: "", selected: chosen ? null : "", disabled: "" }, placeholder),
    days.map((d) =>
      el(
        "option",
        { value: d.date, disabled: d.date === current ? "" : null, selected: d.date === chosen ? "" : null },
        d.date === current ? `${d.dateText} (this day)` : d.dateText
      )
    )
  );
}

/* Rendering: the Maybe list */

function stageRow(item) {
  const day = dayByDate.get(staged.day);
  return el(
    "div",
    { class: "maybe-stage" },
    el(
      "label",
      { class: "stage-time" },
      el("span", {}, "Time ", el("em", {}, "optional")),
      el("input", { type: "time", class: "time-input", "data-stage": item.id, "data-key": `stage-time:${item.id}`, value: staged.time || "" })
    ),
    el("button", { class: "stage-add", type: "button", "data-stage-add": item.id, "data-key": `stage-add:${item.id}` }, `Add to ${day.dateText}`),
    el("button", { class: "link-btn", type: "button", "data-stage-cancel": item.id, "data-key": `stage-cancel:${item.id}` }, "Cancel")
  );
}

function maybeRow(item) {
  const pinned = hasPin(item);
  const armed = item.id === armedId;
  const href = safeHref(item.mapsUrl);
  const isStaged = staged?.id === item.id;
  return el(
    "li",
    { class: `maybe-item${item.id === highlightedId ? " is-highlighted" : ""}${isStaged ? " is-staged" : ""}`, id: `maybe-${item.id}`, "data-id": item.id },
    el("span", { class: `maybe-glyph${pinned ? "" : " is-nopin"}`, "aria-hidden": "true" }),
    el(
      "div",
      { class: "maybe-main" },
      pinned
        ? el("button", { class: "maybe-name", type: "button", "data-key": `name:${item.id}`, "aria-label": `${item.name}, show on map` }, item.name)
        : el("span", { class: "maybe-name" }, item.name),
      item.note && el("p", { class: "maybe-note", title: item.note }, item.note),
      el(
        "div",
        { class: "maybe-meta" },
        daySelect({ id: item.id, current: null, chosen: isStaged ? staged.day : "", placeholder: "Add to a day", label: `Add ${item.name} to a day` }),
        href && el("a", { class: "maps-link", href, target: "_blank", rel: "noopener noreferrer", "data-key": `maps:${item.id}` }, "Google Maps"),
        !pinned && el("span", { class: "maybe-nopin" }, "no pin"),
        el(
          "button",
          { class: `maybe-remove${armed ? " is-armed" : ""}`, type: "button", "data-remove": item.id, "data-key": `remove:${item.id}`, "aria-label": `Remove ${item.name}` },
          armed ? "Remove?" : "Remove"
        )
      ),
      isStaged && stageRow(item)
    )
  );
}

// Re-render a part of the page without losing keyboard focus inside it.
function keepFocus(root, fn) {
  const active = document.activeElement;
  const key = root.contains(active) ? active.getAttribute("data-key") : null;
  fn();
  if (key && !root.contains(document.activeElement)) root.querySelector(`[data-key="${CSS.escape(key)}"]`)?.focus({ preventScroll: true });
}

function renderMaybe() {
  const list = undecided();
  if (staged && !list.some((i) => i.id === staged.id)) staged = null;
  const n = list.length;
  maybeCount.textContent = String(n);
  maybeEmpty.hidden = n > 0;
  const keepScroll = maybeBody.scrollTop;
  keepFocus(maybeList, () => maybeList.replaceChildren(...list.map(maybeRow)));
  maybeBody.scrollTop = keepScroll;
}

/* Rendering: the Added tab, every place we put on a day, grouped by day in trip order */

function addedRow(item) {
  const pinned = hasPin(item);
  const href = safeHref(item.mapsUrl);
  const time = timeOf(item);
  return el(
    "li",
    { class: `added-item${item.id === highlightedId ? " is-highlighted" : ""}`, id: `added-${item.id}`, "data-id": item.id },
    el("span", { class: `added-glyph${pinned ? "" : " is-nopin"}`, "aria-hidden": "true" }),
    time ? el("span", { class: "added-time" }, time) : el("span", { class: "added-time is-none" }, "no time"),
    el(
      "div",
      { class: "maybe-main" },
      el("button", { class: "maybe-name", type: "button", "data-show-added": item.id, "data-key": `show:${item.id}`, "aria-label": `${item.name}, ${whenText(item)}, show in the itinerary` }, item.name),
      item.note && el("p", { class: "maybe-note", title: item.note }, item.note),
      el(
        "div",
        { class: "maybe-meta" },
        daySelect({ id: item.id, current: item.day, placeholder: "Move to another day", label: `Move ${item.name} to another day` }),
        href && el("a", { class: "maps-link", href, target: "_blank", rel: "noopener noreferrer", "data-key": `maps:${item.id}` }, "Google Maps"),
        !pinned && el("span", { class: "maybe-nopin" }, "no pin"),
        el("button", { class: "link-btn", type: "button", "data-back": item.id, "data-key": `back:${item.id}` }, "Back to Maybe")
      )
    )
  );
}

function renderAdded() {
  const groups = days
    .map((day) => {
      const list = itemsOn(day.date);
      const timed = list.filter((i) => timeOf(i)).sort(byTime);
      return { day, list: [...timed, ...list.filter((i) => !timeOf(i))] };
    })
    .filter((g) => g.list.length);
  const n = groups.reduce((sum, g) => sum + g.list.length, 0);
  addedCount.textContent = String(n);
  addedEmpty.hidden = n > 0;
  const keepScroll = maybeBody.scrollTop;
  keepFocus(addedList, () =>
    addedList.replaceChildren(
      ...groups.map((g) =>
        el(
          "section",
          { class: "added-day", "aria-label": g.day.dateText },
          el("h3", { class: "added-day-title" }, g.day.dateText),
          el("ol", { class: "maybe-list" }, g.list.map(addedRow))
        )
      )
    )
  );
  maybeBody.scrollTop = keepScroll;
  btnMaybe.textContent = `Places (${allItems.length})`;
}

/* Rendering: our places inside each day */

function timeEditor(item) {
  return el(
    "div",
    { class: "time-edit" },
    el(
      "label",
      { class: "stage-time" },
      el("span", {}, "Time"),
      el("input", { type: "time", class: "time-input", "data-edit": item.id, "data-key": `edit:${item.id}`, value: editing.value || "" })
    ),
    el("button", { class: "stage-add", type: "button", "data-time-save": item.id, "data-key": `save:${item.id}` }, "Save"),
    timeOf(item) && el("button", { class: "link-btn", type: "button", "data-time-clear": item.id, "data-key": `clear:${item.id}` }, "Clear time"),
    el("button", { class: "link-btn", type: "button", "data-time-cancel": item.id, "data-key": `cancel:${item.id}` }, "Cancel")
  );
}

// One of our places, laid out like a stop: time | marker | card. `inline` = sitting among the fixed stops.
function oursRow(item, inline) {
  const pinned = hasPin(item);
  const href = safeHref(item.mapsUrl);
  const time = timeOf(item);
  const isEditing = editing?.id === item.id;
  return el(
    "li",
    { class: `stop is-ours${inline ? " is-inline" : ""}${item.id === highlightedId ? " is-highlighted" : ""}${item.id === newId ? " is-new" : ""}`, id: `ours-${item.id}`, "data-id": item.id },
    el(
      "span",
      { class: "stop-time" },
      time ? el("button", { class: "time-btn", type: "button", "data-time-edit": item.id, "data-key": `time:${item.id}`, "aria-label": `${time}, change the time of ${item.name}` }, time) : "",
      nowTag()
    ),
    el("span", { class: "ours-pin-cell" }, el("span", { class: `ours-glyph${pinned ? "" : " is-nopin"}`, "aria-hidden": "true" })),
    el(
      "div",
      { class: "stop-body ours-card" },
      inline && el("p", { class: "ours-rowtag" }, "Added by us"),
      pinned
        ? el("button", { class: "ours-name", type: "button", "data-ours": item.id, "data-key": `name:${item.id}`, "aria-label": `${item.name}, show on map` }, item.name)
        : el("span", { class: "ours-name" }, item.name),
      item.note && el("p", { class: "ours-note" }, item.note),
      isEditing
        ? timeEditor(item)
        : el(
            "div",
            { class: "ours-actions" },
            href && el("a", { class: "maps-link", href, target: "_blank", rel: "noopener noreferrer", "data-key": `maps:${item.id}` }, "Google Maps"),
            !pinned && el("span", { class: "ours-nopin" }, "no pin"),
            !time && el("button", { class: "link-btn", type: "button", "data-time-edit": item.id, "data-key": `settime:${item.id}` }, "Set time"),
            daySelect({ id: item.id, current: item.day, placeholder: "Move to another day", label: `Move ${item.name} to another day` }),
            el("button", { class: "link-btn", type: "button", "data-back": item.id, "data-key": `back:${item.id}` }, "Back to Maybe")
          )
    )
  );
}

const byTime = (a, b) => toMin(a.time) - toMin(b.time);

// Timed places join the day's timeline among the fixed stops; the rest wait in "Added by us" below.
// The fixed stops' own nodes are never touched, so their order, numbers and look stay as they are.
function renderDay(part, list) {
  const { day, ol, fixed, group } = part;
  for (const n of ol.querySelectorAll(":scope > .stop.is-ours")) n.remove();
  const timed = list.filter((i) => timeOf(i)).sort(byTime);
  const untimed = list.filter((i) => !timeOf(i));
  const canInterleave = fixed.some((f) => f.min != null);
  const inline = canInterleave ? timed : [];
  const below = canInterleave ? untimed : [...timed, ...untimed];
  for (const item of inline) {
    const m = toMin(item.time);
    const next = fixed.find((f) => f.min != null && f.min > m);
    ol.insertBefore(oursRow(item, true), next ? next.li : null);
  }
  let content = [];
  if (below.length) {
    content = [
      el("p", { class: "ours-tag" }, el("span", { class: "key key-ours", "aria-hidden": "true" }), "Added by us"),
      el("ol", { class: "stops ours-list", "aria-label": `Added by us, ${day.dateText}` }, below.map((i) => oursRow(i, false))),
    ];
  } else if (day.free && !list.length) {
    // Only the free days invite additions when empty; a full touring day stays as it was.
    content = [el("p", { class: "ours-empty" }, "Nothing added yet. ", el("button", { class: "ours-open", type: "button", "data-open-maybe": "" }, "Add something from Maybe"))];
  }
  group.replaceChildren(...content);
  group.classList.toggle("has-items", below.length > 0);
}

// Keep what is on screen where it is while groups above it grow or shrink.
function keepScrollAnchor(fn) {
  const topLimit = mobileQuery.matches ? globeHeight() : nowbar.getBoundingClientRect().bottom;
  let anchorId = null;
  let anchorTop = 0;
  for (const n of daysRoot.querySelectorAll(".day[id], .interlude[id], .stop[id]")) {
    const top = n.getBoundingClientRect().top;
    if (top >= topLimit) {
      anchorId = n.id;
      anchorTop = top;
      break;
    }
  }
  fn();
  const anchor = anchorId && document.getElementById(anchorId);
  if (!anchor) return;
  const delta = anchor.getBoundingClientRect().top - anchorTop;
  if (Math.abs(delta) > 0.5) window.scrollBy({ top: delta, behavior: "instant" });
}

function renderOurs() {
  const changed = [];
  for (const part of parts.values()) {
    const list = itemsOn(part.day.date);
    const editId = editing && list.some((i) => i.id === editing.id) ? editing.id : null;
    const sig = JSON.stringify([list, editId]);
    if (sig === part.sig) continue;
    part.sig = sig;
    changed.push([part, list]);
  }
  if (!changed.length) return;
  keepScrollAnchor(() => {
    for (const [part, list] of changed) keepFocus(part.section, () => renderDay(part, list));
  });
}

// While someone has a day menu or a time field open, a refresh must not pull it out from under them.
const isChoosing = () => document.activeElement?.matches?.("select.day-select, input.time-input") ?? false;

// Save, Clear, Add and Cancel are deliberate: some browsers (Safari) do not move focus to a clicked
// button, so let go of the time field first or the redraw they ask for would wait on it.
function releaseField() {
  if (isChoosing()) document.activeElement.blur();
}

// `local`: a change made on this phone, drawn at once. Background refreshes also wait while the
// "Add to this day" form is open, so nothing moves under someone who is typing.
function render({ local = false } = {}) {
  if (isChoosing() || (dayAdd && !local)) {
    renderPending = true;
    return;
  }
  renderPending = false;
  if (editing && !allItems.some((i) => i.id === editing.id && dayOf(i))) editing = null;
  renderMaybe();
  renderAdded();
  renderOurs();
  renderAlong();
  syncItemMarkers();
  showAlongPins();
  if (introDone && activeDayId && dayById.has(activeDayId)) setDim(activeDayId);
  applyNow();
}
document.addEventListener("focusout", () => {
  if (renderPending) setTimeout(() => { if (renderPending) render(); }, 0);
});

function setItems(items, { local = false } = {}) {
  if (local) localVersion++;
  const sig = JSON.stringify(items);
  if (sig === itemsSig) return; // nothing changed: leave the DOM (and any focus in it) alone
  itemsSig = sig;
  allItems = items;
  if (highlightedId && !items.some((i) => i.id === highlightedId)) highlightedId = null;
  if (armedId && !items.some((i) => i.id === armedId && !dayOf(i))) armedId = null;
  render({ local });
}

/* Pins: a hollow diamond for Maybe, a filled rounded square for ours */

function syncItemMarkers() {
  if (!mapLoaded) return;
  const seen = new Set();
  for (const item of allItems) {
    if (!hasPin(item)) continue;
    seen.add(item.id);
    let m = itemMarkers.get(item.id);
    if (!m) {
      // As with the stops, MapLibre owns the outer element, so the shape is an inner element.
      const pin = el("span", { class: "item-pin" });
      const node = el("button", { class: "item-hit", type: "button" }, pin);
      const id = item.id;
      node.addEventListener("click", (e) => {
        e.stopPropagation();
        const current = allItems.find((i) => i.id === id);
        if (current && dayOf(current)) focusOurs(id, { fromMap: true });
        else focusMaybe(id, { fromMap: true });
      });
      m = { marker: new maplibregl.Marker({ element: node }).setLngLat([item.lon, item.lat]).addTo(map), node, pin };
      itemMarkers.set(item.id, m);
    }
    m.day = dayOf(item);
    m.kind = m.day ? "ours" : "maybe";
    m.pin.className = `item-pin is-${m.kind}${item.id === highlightedId ? " is-highlighted" : ""}`;
    m.node.style.zIndex = m.kind === "ours" ? "4" : "3"; // above the day markers, dimmed or not
    m.node.setAttribute("aria-label", m.day ? `Added by us, ${whenText(item)}: ${item.name}` : `Maybe: ${item.name}`);
    m.marker.setLngLat([item.lon, item.lat]);
  }
  for (const [id, m] of itemMarkers) {
    if (!seen.has(id)) {
      m.marker.remove();
      itemMarkers.delete(id);
    }
  }
}

/* Row <-> pin */

function setHighlight(id) {
  highlightedId = id;
  document.querySelectorAll(".maybe-item.is-highlighted, .added-item.is-highlighted, .stop.is-ours.is-highlighted").forEach((n) => n.classList.remove("is-highlighted"));
  if (id) {
    document.getElementById(`maybe-${id}`)?.classList.add("is-highlighted");
    document.getElementById(`ours-${id}`)?.classList.add("is-highlighted");
    document.getElementById(`added-${id}`)?.classList.add("is-highlighted");
  }
  for (const [mid, m] of itemMarkers) m.pin.classList.toggle("is-highlighted", mid === id);
}

function scrollRowIntoPanel(id) {
  const row = document.getElementById(`maybe-${id}`);
  if (!row) return;
  const r = row.getBoundingClientRect();
  const b = maybeBody.getBoundingClientRect();
  if (r.top >= b.top && r.bottom <= b.bottom) return;
  maybeBody.scrollTo({
    top: maybeBody.scrollTop + (r.top - b.top) - Math.max(0, (b.height - r.height) / 2),
    behavior: reducedMotion ? "auto" : "smooth",
  });
}

function openMaybePopup(item) {
  showPopup([item.lon, item.lat], 14, el("p", { class: "popup-kicker is-maybe" }, "Maybe"), el("p", { class: "popup-name" }, item.name), item.note && el("p", { class: "popup-meta" }, item.note));
}

function openOursPopup(item) {
  showPopup(
    [item.lon, item.lat],
    14,
    el("p", { class: "popup-kicker is-ours" }, `Added by us · ${whenText(item)}`),
    el("p", { class: "popup-name" }, item.name),
    item.note && el("p", { class: "popup-meta" }, item.note)
  );
}

function focusMaybe(id, { fromMap = false } = {}) {
  const item = allItems.find((i) => i.id === id);
  if (!item) return;
  clearFocused();
  setHighlight(id);
  if (fromMap) {
    selectTab("maybe");
    openPanel();
    scrollRowIntoPanel(id);
    if (hasPin(item)) openMaybePopup(item);
    return;
  }
  if (!hasPin(item)) return;
  // Centre the pin in the part of the globe the open panel does not cover.
  const offset = panelCovers() ? [-MAYBE_PANEL_SPACE / 2, 0] : [0, 0];
  map.flyTo(camera({ center: [item.lon, item.lat], zoom: Math.max(map.getZoom(), 14), offset, duration: 1500 }));
  openMaybePopup(item);
}

// Scroll the itinerary to one of our rows and mark it, closing the sheet on a phone first.
function revealOursRow(id) {
  const row = document.getElementById(`ours-${id}`);
  if (!row) return;
  if (maybeRoot.classList.contains("is-sheet-open")) closeSheet();
  suppressCameraUntil = Date.now() + 1500;
  row.scrollIntoView({ behavior: reducedMotion ? "auto" : "smooth", block: "center" });
}

function focusOurs(id, { fromMap = false } = {}) {
  const item = allItems.find((i) => i.id === id);
  if (!item || !dayOf(item)) return;
  clearFocused();
  setHighlight(id);
  if (fromMap) {
    revealOursRow(id);
    if (hasPin(item)) openOursPopup(item);
    return;
  }
  if (!hasPin(item)) return;
  const day = dayByDate.get(item.day);
  activeDayId = day.id;
  setDim(day.id);
  caption.textContent = `${day.label} · ${day.dateText}`;
  const offset = panelCovers() ? [-MAYBE_PANEL_SPACE / 2, 0] : [0, 0];
  map.flyTo(camera({ center: [item.lon, item.lat], zoom: Math.max(map.getZoom(), 14), offset, duration: 1500 }));
  openOursPopup(item);
}

/* "Along the way": cards, pins, adding */

const norm = (name) => String(name || "").trim().toLowerCase();
// Names already on the shared list (on a day or in Maybe): those suggestions step aside until removed.
const addedNames = () => new Set(allItems.map((i) => norm(i.name)));
// A suggestion is taken once its name (or another name it goes by) is on the list.
const isTaken = (s, taken = addedNames()) => [s.name, ...(s.match || [])].some((n) => taken.has(norm(n)));
const visibleSuggestions = (dayId) => {
  const taken = addedNames();
  return suggestionsOn(dayId).filter((s) => !isTaken(s, taken));
};
// The server keeps notes to 140 characters: cut a long "why" at a word.
const noteOf = (s) => (s.why.length <= 140 ? s.why : `${s.why.slice(0, 139).replace(/\s+\S*$/, "")}…`);
const alongState = new Map(); // suggestion id -> { busy, error }, kept across redraws

function alongCard(s) {
  const state = alongState.get(s.id) || {};
  const unconfirmed = s.unconfirmed && el("span", { class: "along-unconf" }, s.unconfirmedText || "hours not confirmed");
  // Small quiet tags: what kind it is, whether it is seen from the car, which route it needs, how exact the pin is.
  const tags = [
    el("span", { class: `along-kind is-${s.kind}` }, KIND_LABEL[s.kind]),
    s.driveBy && el("span", { class: "along-tag is-lookout" }, "Look out for"),
    s.route && el("span", { class: "along-tag" }, s.route),
    s.approx && el("span", { class: "along-tag" }, "pin is approximate"),
  ];
  return el(
    "li",
    { class: "along-card", id: `sugg-${s.id}`, "data-along-id": s.id },
    icon("sparkle", "along-glyph"),
    el(
      "div",
      { class: "along-text" },
      el(
        "p",
        { class: "along-head" },
        s.pinned
          ? el("button", { class: "along-name", type: "button", "data-along": s.id, "data-key": `along:${s.id}`, "aria-label": `${s.name}, show on map` }, s.name)
          : el("span", { class: "along-name" }, s.name),
        s.ja && el("span", { class: "along-ja", lang: "ja" }, s.ja)
      ),
      el("p", { class: "along-tags" }, tags),
      el("p", { class: "along-why" }, s.why),
      s.where && el("p", { class: "along-where" }, s.where),
      s.how && el("p", { class: "along-where" }, el("span", { class: "along-how" }, "Getting there: "), s.how),
      (s.hours || unconfirmed) && el("p", { class: "along-hours" }, s.hours ? el("span", {}, s.hours) : null, unconfirmed),
      el(
        "div",
        { class: "along-actions" },
        el("a", { class: "maps-link", href: s.mapsUrl, target: "_blank", rel: "noopener noreferrer", "data-key": `along-maps:${s.id}` }, "Google Maps"),
        !s.pinned && el("span", { class: "ours-nopin" }, "no map pin"),
        // Seen from the car: nothing to add to the day.
        !s.driveBy && el(
          "button",
          { class: "along-add", type: "button", "data-along-add": s.id, "data-key": `along-add:${s.id}`, "aria-label": `Add ${s.name} to ${dayById.get(s.dayId).dateText}`, ...(state.busy ? { disabled: "" } : {}) },
          state.busy ? "Adding…" : "Add to this day"
        )
      ),
      state.error && el("p", { class: "along-status is-error", role: "status" }, state.error)
    )
  );
}

function renderAlong() {
  const changed = [];
  for (const part of parts.values()) {
    const a = part.along;
    if (!a) continue;
    const list = visibleSuggestions(part.day.id);
    const sig = JSON.stringify([list.map((s) => s.id), list.map((s) => alongState.get(s.id) || null), highlightedAlong]);
    if (sig === a.sig) continue;
    a.sig = sig;
    changed.push([part, list]);
  }
  if (!changed.length) return;
  keepScrollAnchor(() => {
    for (const [part, list] of changed) {
      const a = part.along;
      keepFocus(a.root, () => {
        a.list.replaceChildren(...list.map(alongCard));
        for (const n of a.list.children) n.classList.toggle("is-highlighted", n.dataset.alongId === highlightedAlong);
      });
      const see = list.filter((s) => s.kind === "see").length;
      const eat = list.length - see;
      a.count.textContent = [see && `${see} to see`, eat && `${eat} to eat`].filter(Boolean).map((t) => ` · ${t}`).join("") || " · all added";
      a.empty.hidden = list.length > 0 || !suggestionsOn(part.day.id).length;
    }
  });
}

let highlightedAlong = null;
function markAlong(id) {
  highlightedAlong = id;
  document.querySelectorAll(".along-card.is-highlighted").forEach((n) => n.classList.remove("is-highlighted"));
  if (id) document.getElementById(`sugg-${id}`)?.classList.add("is-highlighted");
  for (const [mid, m] of alongMarkers) m.node.classList.toggle("is-highlighted", mid === id);
}

function openAlongPopup(s) {
  showPopup(
    [s.lon, s.lat],
    12,
    el("p", { class: "popup-kicker is-along" }, `${s.driveBy ? "Look out for" : KIND_LABEL[s.kind]} · ${dayById.get(s.dayId).dateText}`),
    el("p", { class: "popup-name" }, s.name),
    el("p", { class: "popup-meta" }, s.why),
    s.driveBy
      ? s.where && el("p", { class: "popup-meta popup-where" }, s.where)
      : el("button", { class: "popup-add", type: "button", "data-along-add": s.id }, "Add to this day")
  );
}

// Open the day's section and bring the card into view (closing the phone's sheet first).
function revealAlongCard(id) {
  const s = suggestionById.get(id);
  const part = s && parts.get(s.date);
  if (!part?.along) return null;
  part.along.root.open = true;
  renderAlong();
  const card = document.getElementById(`sugg-${id}`);
  if (!card) return null;
  if (maybeRoot.classList.contains("is-sheet-open")) closeSheet();
  suppressCameraUntil = Date.now() + 1500;
  // On a phone the map covers the top of the screen: put the card just under it.
  card.scrollIntoView({ behavior: reducedMotion ? "auto" : "smooth", block: mobileQuery.matches ? "start" : "center" });
  return card;
}

function focusAlong(id, { fromMap = false } = {}) {
  const s = suggestionById.get(id);
  if (!s) return;
  clearFocused();
  setHighlight(null);
  markAlong(id);
  if (fromMap) {
    revealAlongCard(id);
    if (s.pinned) openAlongPopup(s);
    return;
  }
  if (!s.pinned) return;
  const day = dayById.get(s.dayId);
  activeDayId = day.id;
  setDim(day.id);
  caption.textContent = `${day.label} · ${day.dateText}`;
  const offset = panelCovers() ? [-MAYBE_PANEL_SPACE / 2, 0] : [0, 0];
  map.flyTo(camera({ center: [s.lon, s.lat], zoom: Math.max(map.getZoom(), 13), offset, duration: 1500 }));
  openAlongPopup(s);
}

// Adds the suggestion to its day through the same endpoint as the forms. A known position goes with it;
// for the two without one the server looks the place up, and if that fails it is added without a pin
// (keeping its Google Maps link).
async function addAlong(id) {
  const s = suggestionById.get(id);
  if (!s || alongState.get(id)?.busy) return;
  if (s.driveBy || isTaken(s)) return;
  alongState.set(id, { busy: true });
  renderAlong();
  const base = { name: s.name, note: noteOf(s), day: s.date, mapsUrl: s.mapsUrl };
  let r = await sendPlace(s.pinned ? { ...base, lat: s.lat, lon: s.lon } : base);
  if (!r.item && r.status === 422) r = await sendPlace({ ...base, pin: false });
  if (!r.item) {
    alongState.set(id, { error: r.error });
    renderAlong();
    return;
  }
  alongState.delete(id);
  if (popup) { popup.remove(); popup = null; }
  if (highlightedAlong === id) markAlong(null);
  markNew(r.item.id);
  setItems([...allItems.filter((i) => i.id !== r.item.id), r.item], { local: true });
  say(`${r.item.name} added to ${whenText(r.item)}${hasPin(r.item) ? "" : ", without a pin"}.`, 5000);
  const row = document.getElementById(`ours-${r.item.id}`);
  const target = row?.querySelector("button.ours-name") || parts.get(s.date).addBottom.querySelector(".day-add-btn");
  target.focus({ preventScroll: true });
  if (row) revealInItinerary(row);
}

daysRoot.addEventListener("click", (e) => {
  const add = e.target.closest("button[data-along-add]");
  if (add) return addAlong(add.dataset.alongAdd);
  const name = e.target.closest("button[data-along]");
  if (name) return focusAlong(name.dataset.along);
  // Anywhere else on a card (not its links or buttons) also shows it on the map.
  const card = e.target.closest(".along-card");
  if (card && !e.target.closest("a, button")) focusAlong(card.dataset.alongId);
});
// The popup lives in the map, outside the itinerary.
document.getElementById("map").addEventListener("click", (e) => {
  const add = e.target.closest(".maplibregl-popup button[data-along-add]");
  if (add) addAlong(add.dataset.alongAdd);
});

/* Events */

maybeList.addEventListener("click", (e) => {
  const rm = e.target.closest("button[data-remove]");
  if (rm) return onRemove(rm);
  const add = e.target.closest("button[data-stage-add]");
  if (add && staged?.id === add.dataset.stageAdd) {
    releaseField();
    const { id, day, time } = staged;
    staged = null;
    return patchItem(id, { day, time: toMin(time) != null ? time : null }, "maybe");
  }
  if (e.target.closest("button[data-stage-cancel]")) {
    releaseField();
    staged = null;
    return render();
  }
  if (e.target.closest("a, select, input, label, .maybe-stage")) return;
  const row = e.target.closest(".maybe-item");
  if (row) focusMaybe(row.dataset.id);
});

daysRoot.addEventListener("click", (e) => {
  const btn = e.target.closest("button[data-stop]");
  if (btn) return focusStop(btn.dataset.stop);
  const back = e.target.closest("button[data-back]");
  if (back) return patchItem(back.dataset.back, { day: null }, "day");
  const open = e.target.closest("button[data-open-maybe]");
  if (open) return openPanelFromDay();
  const name = e.target.closest("button[data-ours]");
  if (name) return focusOurs(name.dataset.ours);
  const edit = e.target.closest("button[data-time-edit]");
  if (edit) {
    const item = allItems.find((i) => i.id === edit.dataset.timeEdit);
    if (!item) return;
    editing = { id: item.id, value: timeOf(item) || "" };
    render();
    document.querySelector(`input[data-edit="${CSS.escape(item.id)}"]`)?.focus({ preventScroll: true });
    return;
  }
  const save = e.target.closest("button[data-time-save]");
  if (save && editing?.id === save.dataset.timeSave) {
    releaseField();
    const { id, value } = editing;
    editing = null;
    const item = allItems.find((i) => i.id === id);
    const time = toMin(value) != null ? value : null;
    if (item && time !== timeOf(item)) return patchItem(id, { time }, "day");
    return render();
  }
  const clear = e.target.closest("button[data-time-clear]");
  if (clear && editing?.id === clear.dataset.timeClear) {
    releaseField();
    editing = null;
    return patchItem(clear.dataset.timeClear, { time: null }, "day");
  }
  if (e.target.closest("button[data-time-cancel]")) {
    releaseField();
    editing = null;
    render();
  }
});

// Remember what is typed in a time field, so a redraw keeps it.
document.addEventListener("input", (e) => {
  const t = e.target;
  if (!t.matches?.("input.time-input")) return;
  if (t.dataset.stage && staged?.id === t.dataset.stage) staged.time = t.value;
  if (t.dataset.edit && editing?.id === t.dataset.edit) editing.value = t.value;
});
document.addEventListener("keydown", (e) => {
  if (!e.target.matches?.("input.time-input") || e.target.closest(".day-add-form")) return;
  if (e.key === "Enter") {
    e.preventDefault();
    const btn = e.target.closest(".maybe-stage, .time-edit")?.querySelector(".stage-add");
    btn?.focus();
    btn?.click();
  } else if (e.key === "Escape") {
    staged = null;
    editing = null;
    e.target.blur();
    render();
  }
});

function flash(text, showId) {
  clearTimeout(flashTimer);
  maybeFlash.replaceChildren(
    text,
    showId ? " " : "",
    showId ? el("button", { class: "flash-show", type: "button", "data-show": showId }, "Show") : ""
  );
  flashTimer = setTimeout(() => maybeFlash.replaceChildren(), 8000);
}
maybeFlash.addEventListener("click", (e) => {
  const btn = e.target.closest("button[data-show]");
  if (!btn) return;
  maybeFlash.replaceChildren();
  focusOurs(btn.dataset.show, { fromMap: true });
});

document.addEventListener("change", (e) => {
  const sel = e.target.closest?.("select[data-move]");
  if (!sel || !sel.value) return;
  const id = sel.dataset.move;
  const day = sel.value;
  sel.blur(); // the menu is done; let the page re-render around it
  if (maybeList.contains(sel)) {
    // From Maybe: the day is picked; "Add" (one more tap) puts it there, with a time if one was set.
    staged = { id, day, time: staged?.id === id ? staged.time : "" };
    render();
    maybeList.querySelector(`[data-stage-add="${CSS.escape(id)}"]`)?.focus({ preventScroll: true });
    return;
  }
  patchItem(id, { day }, "day");
});

// Change an item's day and/or time: shown at once, then saved; put back if the server says no.
async function patchItem(id, changes, from) {
  const item = allItems.find((i) => i.id === id);
  if (!item) return;
  const next = { ...item, ...changes };
  if (next.day === null) next.time = null;
  if (dayOf(next) === dayOf(item) && (next.time ?? null) === (item.time ?? null)) return render();
  if (popup) { popup.remove(); popup = null; }
  if (armedId === id) disarm();
  setItems(allItems.map((i) => (i.id === id ? next : i)), { local: true });

  const when = next.day ? `${dayByDate.get(next.day).dateText}${toMin(next.time) != null ? ` at ${next.time}` : ""}` : null;
  const text =
    from === "maybe" ? `${item.name} is now on ${when}.`
    : next.day === null ? `${item.name} is back in Maybe.`
    : "day" in changes && changes.day !== item.day ? `${item.name} moved to ${when}.`
    : toMin(next.time) != null ? `${item.name} is now at ${next.time}.`
    : `${item.name} has no time now.`;
  if (from === "maybe") flash(text, id);
  else say(text, 5000);

  try {
    const res = await fetch(`/api/maybe/${encodeURIComponent(id)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(changes),
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 404) {
      setItems(allItems.filter((i) => i.id !== id), { local: true });
      const gone = "Someone removed that place just now.";
      from === "maybe" ? flash(gone) : say(gone, 5000);
      return;
    }
    if (!res.ok || !data.item) throw new Error(data.error || String(res.status));
    setItems(allItems.map((i) => (i.id === id ? data.item : i)), { local: true });
  } catch {
    setItems(allItems.map((i) => (i.id === id ? { ...i, day: item.day ?? null, time: item.time ?? null } : i)), { local: true });
    const failed = "Could not save that just now. Try again.";
    from === "maybe" ? flash(failed) : say(failed, 6000);
  }
}

/* Remove: the first tap asks, the second removes. */

function disarm() {
  clearTimeout(armTimer);
  const btn = armedId && maybeList.querySelector(`button[data-remove="${CSS.escape(armedId)}"]`);
  if (btn) {
    btn.textContent = "Remove";
    btn.classList.remove("is-armed");
  }
  armedId = null;
}

async function onRemove(btn) {
  const id = btn.dataset.remove;
  if (armedId !== id) {
    disarm();
    armedId = id;
    btn.textContent = "Remove?";
    btn.classList.add("is-armed");
    armTimer = setTimeout(disarm, 4000);
    return;
  }
  clearTimeout(armTimer);
  armedId = null;
  const before = allItems;
  const gone = before.find((i) => i.id === id);
  setItems(before.filter((i) => i.id !== id), { local: true });
  if (popup && gone && hasPin(gone)) {
    const at = popup.getLngLat();
    if (at.lat === gone.lat && at.lng === gone.lon) { popup.remove(); popup = null; }
  }
  try {
    const res = await fetch(`/api/maybe/${encodeURIComponent(id)}`, { method: "DELETE" });
    if (!res.ok && res.status !== 404) throw new Error(String(res.status));
  } catch {
    setItems(before, { local: true });
    setStatus("Could not remove that just now. Try again.", true);
  }
}

/* Add: the Maybe form, and the same form opened inside a day. Both go through postPlace. */

// A status line with its own timer, so the two forms do not clear each other's messages.
function statusLine(node) {
  let timer = 0;
  return (text, isError = false, clearAfter = 0) => {
    clearTimeout(timer);
    node.textContent = text;
    node.classList.toggle("is-error", isError);
    if (clearAfter) timer = setTimeout(() => { node.textContent = ""; }, clearAfter);
  };
}
const setStatus = statusLine(maybeStatus);

// Same checks and messages for every add form. Returns the new item, or null after saying what went wrong.
async function postPlace(form, button, status, extra = {}) {
  const fd = new FormData(form);
  const body = {
    name: String(fd.get("name") || "").trim(),
    mapsUrl: String(fd.get("mapsUrl") || "").trim(),
    note: String(fd.get("note") || "").trim(),
    ...extra,
  };
  if (!body.name && !body.mapsUrl) {
    status("Add a name or paste a Google Maps link.", true);
    form.elements.name.focus();
    return null;
  }
  button.disabled = true;
  status(body.mapsUrl ? "Finding the place…" : "Looking it up…");
  const r = await sendPlace(body);
  button.disabled = false;
  if (!r.item) status(r.error, true);
  return r.item;
}

// POST one place. Returns { item } or { error, status } with a message fit to show.
async function sendPlace(body) {
  try {
    const res = await fetch("/api/maybe", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.item) return { error: data.error || "Could not add that just now. Try again.", status: res.status };
    return { item: data.item };
  } catch {
    return { error: "Could not reach the server. Try again.", status: 0 };
  }
}

maybeForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const item = await postPlace(maybeForm, maybeAdd, setStatus);
  if (!item) return;
  maybeForm.reset();
  setItems([...allItems.filter((i) => i.id !== item.id), item], { local: true });
  setStatus(hasPin(item) ? "Added." : "Added, without a pin.", false, 4000);
  focusMaybe(item.id);
  scrollRowIntoPanel(item.id);
});

// One form for the whole itinerary, moved to whichever "Add to this day" was tapped.
const field = (label, input) => el("label", { class: "maybe-field" }, el("span", {}, ...label), input);
const dayFormSubmit = el("button", { type: "submit", class: "maybe-add day-add-submit" }, "Add");
const dayFormStatus = el("p", { class: "maybe-status", role: "status", "aria-live": "polite" });
const setDayStatus = statusLine(dayFormStatus);
const dayForm = el(
  "form",
  { class: "day-add-form", novalidate: "" },
  field(["Name"], el("input", { name: "name", type: "text", maxlength: "80", autocomplete: "off" })),
  field(["Google Maps link ", el("em", {}, "optional")], el("input", { name: "mapsUrl", type: "url", inputmode: "url", maxlength: "600", autocomplete: "off", placeholder: "https://maps.app.goo.gl/…" })),
  el(
    "div",
    { class: "day-add-row" },
    field(["Time ", el("em", {}, "optional")], el("input", { name: "time", type: "time", class: "time-input" })),
    field(["Note ", el("em", {}, "optional")], el("input", { name: "note", type: "text", maxlength: "140", autocomplete: "off" }))
  ),
  el(
    "div",
    { class: "maybe-form-foot" },
    dayFormSubmit,
    el("button", { type: "button", class: "link-btn", "data-day-add-cancel": "" }, "Cancel"),
    dayFormStatus
  )
);

function openDayAdd(date, slot) {
  const part = parts.get(date);
  if (!part) return;
  if (dayAdd) closeDayAdd({ keepText: true, restoreFocus: false });
  dayAdd = { date, slot };
  const host = slot === "top" ? part.addTop : part.addBottom;
  host.querySelector(".day-add-btn").hidden = true;
  host.append(dayForm);
  dayFormSubmit.textContent = `Add to ${part.day.dateText}`;
  setDayStatus("");
  document.body.classList.add("is-day-adding");
  dayForm.elements.name.focus({ preventScroll: true });
  // On a phone the map shrinks while the form is open; let that settle, then lift the form to just under
  // the map, so the fields stay in view once the keyboard is up. On a computer, only scroll if it is cut off.
  requestAnimationFrame(() => {
    if (mobileQuery.matches) dayForm.scrollIntoView({ behavior: reducedMotion ? "auto" : "smooth", block: "start" });
    else revealInItinerary(dayForm, "nearest");
  });
}

function closeDayAdd({ keepText = false, restoreFocus = true } = {}) {
  if (!dayAdd) return;
  const part = parts.get(dayAdd.date);
  const host = dayAdd.slot === "top" ? part.addTop : part.addBottom;
  const btn = host.querySelector(".day-add-btn");
  dayAdd = null;
  dayForm.remove();
  if (!keepText) dayForm.reset();
  setDayStatus("");
  btn.hidden = false;
  document.body.classList.remove("is-day-adding");
  if (restoreFocus) btn.focus({ preventScroll: true });
  if (renderPending) render();
}

// Scroll gently only if `node` is not already in the part of the screen the itinerary owns.
function revealInItinerary(node, block = "center") {
  const r = node.getBoundingClientRect();
  const top = mobileQuery.matches ? globeHeight() : nowbar.getBoundingClientRect().bottom;
  if (r.top >= top && r.bottom <= window.innerHeight) return;
  node.scrollIntoView({ behavior: reducedMotion ? "auto" : "smooth", block });
}

daysRoot.addEventListener("click", (e) => {
  const open = e.target.closest("button[data-day-add]");
  if (open) return openDayAdd(open.dataset.dayAdd, open.dataset.slot);
  if (e.target.closest("button[data-day-add-cancel]")) closeDayAdd();
});
dayForm.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    e.stopPropagation();
    closeDayAdd();
  }
});

dayForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!dayAdd) return;
  const { date, slot } = dayAdd;
  const time = dayForm.elements.time.value;
  const item = await postPlace(dayForm, dayFormSubmit, setDayStatus, { day: date, ...(toMin(time) != null ? { time } : {}) });
  if (!item) return;
  closeDayAdd({ restoreFocus: false });
  markNew(item.id);
  setItems([...allItems.filter((i) => i.id !== item.id), item], { local: true });
  say(`${item.name} added to ${whenText(item)}${hasPin(item) ? "" : ", without a pin"}.`, 5000);
  // Focus the new place's name, or (with no pin, so no name button) the "Add to this day" just used.
  // Never a day menu: focus there would hold back refreshes.
  const part = parts.get(date);
  const row = document.getElementById(`ours-${item.id}`);
  (row?.querySelector("button.ours-name") || (slot === "top" ? part.addTop : part.addBottom).querySelector(".day-add-btn")).focus({ preventScroll: true });
  if (row) revealInItinerary(row);
});

// The brief glow on one of our rows: after adding it, or when it is picked from the Added tab.
function markNew(id) {
  clearTimeout(newTimer);
  document.querySelectorAll(".stop.is-ours.is-new").forEach((n) => n.classList.remove("is-new"));
  newId = id;
  const row = document.getElementById(`ours-${id}`);
  if (row) {
    void row.offsetWidth; // restart the animation if it was already running
    row.classList.add("is-new");
  }
  newTimer = setTimeout(() => {
    newId = null;
    document.querySelectorAll(".stop.is-ours.is-new").forEach((n) => n.classList.remove("is-new"));
  }, 3200);
}

// From the Added tab: bring the row into view (closing the sheet on a phone) and fly to the pin.
function showAdded(id) {
  const item = allItems.find((i) => i.id === id);
  if (!item || !dayOf(item)) return;
  revealOursRow(id);
  focusOurs(id);
  markNew(id);
}

addedList.addEventListener("click", (e) => {
  const back = e.target.closest("button[data-back]");
  if (back) return patchItem(back.dataset.back, { day: null }, "day");
  if (e.target.closest("a, select, .link-btn")) return;
  const row = e.target.closest(".added-item");
  if (row) showAdded(row.dataset.id);
});

/* ---------------- Place search ----------------
   Find a place (free OpenStreetMap search through our server, or a pasted Google Maps link) and see
   where it is next to ours. The result is one temporary pin on this device: never stored or shared,
   gone with "Clear", a new search, or a reload. Distances are straight lines. */

const HOME = { name: BASE.name, lat: BASE.lat, lng: BASE.lon };
const searchRoot = document.getElementById("search");
const searchOpenBtn = document.getElementById("search-open");
const searchForm = document.getElementById("search-form");
const searchInput = document.getElementById("search-input");
const searchCloseBtn = document.getElementById("search-close");
const searchDrop = document.getElementById("search-drop");
const searchState = document.getElementById("search-state");
const searchList = document.getElementById("search-results");
const searchCard = document.getElementById("search-card");
const NOTHING_FOUND = REGION.nothingFound || `Nothing found${REGION.name ? ` in ${REGION.name}` : ""}. Try another name or paste a Google Maps link.`;

const search = {
  timer: 0,
  ctrl: null, // the request in flight, cancelled by a newer one
  seq: 0,
  query: "", // the query the shown results belong to
  results: [],
  active: -1,
  pin: null, // { marker, node }
  result: null, // the place the pin shows
  popup: null,
  stage: null, // { day, time }: "Add to a day" with a day picked
  busy: false,
  error: "",
};

const looksLikeLink = (q) => /^(https?:\/\/|(?:[a-z0-9-]+\.)*(?:goo\.gl|g\.co|google\.[a-z.]{2,6})\/)/i.test(q);
const toPoint = (r) => ({ lat: r.lat, lng: r.lon });
const fromHome = (r) => straightLine(HOME, toPoint(r));
const searchMapsUrl = (r) => r.mapsUrl || `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${r.name} ${r.lat.toFixed(6)},${r.lon.toFixed(6)}`)}`;

function setSearchPlaceholder() {
  searchInput.placeholder = mobileQuery.matches ? "Place name or Google Maps link" : "Search a place or paste a Google Maps link";
}
setSearchPlaceholder();

// Our places, to measure against: the plan stops of the day in view (every day's in Whole trip),
// and every pinned place on the list. The base is counted separately.
function ourPlaces() {
  const day = activeDayId && dayById.get(activeDayId);
  const out = [];
  const seen = new Set();
  for (const s of day ? day.stops : days.flatMap((d) => d.stops)) {
    if (!s.place || s.place === BASE || seen.has(s.place)) continue;
    seen.add(s.place);
    out.push({ name: s.name, lat: s.place.lat, lng: s.place.lon });
  }
  for (const i of allItems) if (hasPin(i)) out.push({ name: i.name, lat: i.lat, lng: i.lon });
  return out.filter((p) => straightLine(HOME, p) > 60);
}
function nearestOurs(r, n) {
  const at = toPoint(r);
  return ourPlaces()
    .map((p) => ({ ...p, d: straightLine(p, at) }))
    .sort((a, b) => a.d - b.d)
    .slice(0, n);
}

/* The field: the box on a computer, a magnifier that opens it over the map on a phone */

function openSearchField() {
  searchRoot.classList.add("is-open");
  document.body.classList.add("is-searching");
  searchOpenBtn.setAttribute("aria-expanded", "true");
  searchInput.focus();
  if (search.results.length && searchInput.value.trim() === search.query) showDrop(true);
}
function closeSearchField({ focusButton = true } = {}) {
  showDrop(false);
  if (!searchRoot.classList.contains("is-open")) return;
  searchRoot.classList.remove("is-open");
  document.body.classList.remove("is-searching");
  searchOpenBtn.setAttribute("aria-expanded", "false");
  if (focusButton && mobileQuery.matches) searchOpenBtn.focus();
}
searchOpenBtn.addEventListener("click", openSearchField);
searchCloseBtn.addEventListener("click", () => closeSearchField());
mobileQuery.addEventListener("change", () => {
  setSearchPlaceholder();
  closeSearchField({ focusButton: false });
  if (search.result) openSearchPopup(); // the popup on a computer, the card on a phone
});

function showDrop(open) {
  searchDrop.hidden = !open;
  searchInput.setAttribute("aria-expanded", String(open && search.results.length > 0));
  if (!open) setActive(-1);
}
function setState(text, kind = "") {
  searchState.textContent = text;
  searchState.className = `search-state${kind ? ` is-${kind}` : ""}`;
}
function setActive(i) {
  search.active = i;
  for (const li of searchList.children) li.setAttribute("aria-selected", String(Number(li.dataset.i) === i));
  if (i >= 0) {
    searchInput.setAttribute("aria-activedescendant", `search-opt-${i}`);
    document.getElementById(`search-opt-${i}`)?.scrollIntoView({ block: "nearest" });
  } else {
    searchInput.removeAttribute("aria-activedescendant");
  }
}
function renderResults() {
  searchList.replaceChildren(
    ...search.results.map((r, i) =>
      el(
        "li",
        { class: "search-option", role: "option", id: `search-opt-${i}`, "data-i": String(i), "aria-selected": "false" },
        el("span", { class: "search-opt-name" }, r.name),
        el("span", { class: "search-opt-detail" }, [r.kind, r.detail].filter(Boolean).join(" · ")),
        el("span", { class: "search-opt-dist" }, `${formatDistance(fromHome(r))} from your base`)
      )
    )
  );
  setActive(-1);
}

async function runSearch(raw) {
  clearTimeout(search.timer);
  const q = raw.trim().replace(/\s+/g, " ");
  if (q.length < 2) {
    search.ctrl?.abort();
    search.results = [];
    search.query = "";
    renderResults();
    setState("Type at least 2 letters.");
    showDrop(true);
    return;
  }
  if (q === search.query && search.results.length) return showDrop(true);
  search.ctrl?.abort();
  const ctrl = new AbortController();
  search.ctrl = ctrl;
  const seq = ++search.seq;
  clearSearchPin(); // a new search replaces the last pin
  search.query = q;
  search.results = [];
  renderResults();
  setState(looksLikeLink(q) ? "Reading the link…" : "Searching…", "busy");
  showDrop(true);
  try {
    const res = await fetch(`/api/search?q=${encodeURIComponent(q)}`, { signal: ctrl.signal });
    const data = await res.json().catch(() => ({}));
    if (seq !== search.seq) return;
    if (!res.ok) {
      search.query = ""; // let the same search be tried again
      setState(data.error || (res.status === 429 ? "Too many searches just now. Try again in a few minutes." : "The search is not working just now. Try again."), res.status === 429 ? "limit" : "error");
      return;
    }
    search.results = Array.isArray(data.results) ? data.results : [];
    renderResults();
    const n = search.results.length;
    setState(n ? `${n} ${n === 1 ? "place" : "places"} found` : NOTHING_FOUND, n ? "quiet" : "");
    showDrop(true);
  } catch (err) {
    if (err.name === "AbortError" || seq !== search.seq) return;
    search.query = "";
    setState("Could not reach the server. Try again.", "error");
  }
}

searchInput.addEventListener("input", () => {
  clearTimeout(search.timer);
  const q = searchInput.value.trim();
  if (!q) {
    search.ctrl?.abort();
    search.seq++;
    search.query = "";
    search.results = [];
    renderResults();
    setState("");
    showDrop(false);
    return;
  }
  if (q.length >= 3) search.timer = setTimeout(() => runSearch(searchInput.value), 500);
});
searchInput.addEventListener("focus", () => {
  if (searchInput.value.trim() && searchInput.value.trim() === search.query) showDrop(true);
});
searchForm.addEventListener("submit", (e) => {
  e.preventDefault();
  runSearch(searchInput.value);
});
searchInput.addEventListener("keydown", (e) => {
  const n = search.results.length;
  if ((e.key === "ArrowDown" || e.key === "ArrowUp") && n) {
    e.preventDefault();
    if (searchDrop.hidden) showDrop(true);
    const step = e.key === "ArrowDown" ? 1 : -1;
    setActive(search.active < 0 ? (step > 0 ? 0 : n - 1) : (search.active + step + n) % n);
  } else if (e.key === "Enter") {
    e.preventDefault();
    if (!searchDrop.hidden && search.active >= 0) chooseResult(search.results[search.active]);
    else runSearch(searchInput.value);
  } else if (e.key === "Escape") {
    e.preventDefault();
    e.stopPropagation();
    if (!searchDrop.hidden) showDrop(false);
    else if (searchRoot.classList.contains("is-open")) closeSearchField();
    else if (searchInput.value) {
      searchInput.value = "";
      searchInput.dispatchEvent(new Event("input"));
    }
  }
});
// Keep the focus in the field while a row is clicked, so the list does not close under the pointer.
searchList.addEventListener("mousedown", (e) => e.preventDefault());
searchList.addEventListener("click", (e) => {
  const li = e.target.closest("li[data-i]");
  if (li) chooseResult(search.results[Number(li.dataset.i)]);
});
document.addEventListener("pointerdown", (e) => {
  if (!searchDrop.hidden && !searchRoot.contains(e.target)) showDrop(false);
});

/* The pin, the view, the popup */

function clearSearchPin() {
  if (search.popup && popup === search.popup) {
    popup.remove();
    popup = null;
  }
  search.popup = null;
  hideSearchCard();
  search.pin?.marker.remove();
  search.pin = null;
  search.result = null;
  search.stage = null;
  search.error = "";
  search.busy = false;
}

function chooseResult(r) {
  if (!r || !mapLoaded) return;
  showDrop(false);
  clearSearchPin();
  search.result = r;
  const node = el("button", { class: "search-hit", type: "button", "aria-label": `Search result: ${r.name}` }, el("span", { class: "search-pin" }));
  node.addEventListener("click", (e) => {
    e.stopPropagation();
    openSearchPopup();
  });
  search.pin = { node, marker: new maplibregl.Marker({ element: node, anchor: "bottom" }).setLngLat([r.lon, r.lat]).addTo(map) };
  if (mobileQuery.matches) closeSearchField({ focusButton: false });
  openSearchPopup(); // first: on a phone the card makes the map taller, and the view is fitted to that
  frameSearchResult(r);
  // Keyboard: carry on into the result's actions.
  detailsRoot()?.querySelector("button[data-search-add]")?.focus({ preventScroll: true });
}

// Where the result's details are shown: the map popup on a computer, the bottom card on a phone.
const detailsRoot = () => (mobileQuery.matches ? (searchCard.hidden ? null : searchCard) : search.popup?.getElement());

// The point of the feature: the result together with the base and the two nearest of our places.
function frameSearchResult(r) {
  const points = [[r.lon, r.lat], [HOME.lng, HOME.lat], ...nearestOurs(r, 2).map((p) => [p.lng, p.lat])];
  const pad = padding();
  if (mobileQuery.matches) {
    // Below the clock bar (taller while following) with room for the pin, which stands 30px above
    // its point; above the legend and buttons. If that leaves too little map, give back some of each.
    pad.top = document.querySelector(".now-clock").getBoundingClientRect().bottom + 38;
    pad.bottom = document.querySelector(".globe-bar").offsetHeight + 14;
    const room = globeHeight() - pad.top - pad.bottom;
    if (room < 70) {
      const k = Math.max(0, globeHeight() - 70) / (pad.top + pad.bottom);
      pad.top *= k;
      pad.bottom *= k;
    }
  } else {
    pad.top += 40; // room above for the popup, which opens over the pin, and the search box
  }
  map.fitBounds(boundsOf(points), camera({ padding: pad, maxZoom: 15, duration: 1500 }));
}

function searchPopupContent() {
  const r = search.result;
  const near = nearestOurs(r, 1)[0];
  const dayPicker = el(
    "select",
    { class: "day-select search-day", "aria-label": `Add ${r.name} to a day`, disabled: search.busy ? "" : null },
    el("option", { value: "", selected: search.stage ? null : "", disabled: "" }, "Add to a day"),
    days.map((d) => el("option", { value: d.date, selected: search.stage?.day === d.date ? "" : null }, d.dateText))
  );
  dayPicker.addEventListener("change", () => {
    if (!dayPicker.value) return;
    search.stage = { day: dayPicker.value, time: search.stage?.time || "" };
    refreshSearchPopup();
    detailsRoot()?.querySelector(".search-stage .stage-add")?.focus({ preventScroll: true });
  });
  const addMaybe = el("button", { class: "popup-add", type: "button", "data-search-add": "maybe", disabled: search.busy ? "" : null }, search.busy && !search.stage ? "Adding…" : "Add to Maybe");
  addMaybe.addEventListener("click", () => addSearchResult(null));

  let stage = null;
  if (search.stage) {
    const timeInput = el("input", { type: "time", class: "time-input", value: search.stage.time, "aria-label": "Time, optional" });
    timeInput.addEventListener("input", () => { if (search.stage) search.stage.time = timeInput.value; });
    const go = el("button", { class: "stage-add", type: "button", disabled: search.busy ? "" : null }, search.busy ? "Adding…" : `Add to ${dayByDate.get(search.stage.day).dateText}`);
    go.addEventListener("click", () => addSearchResult(search.stage.day, search.stage.time));
    const cancel = el("button", { class: "link-btn", type: "button" }, "Cancel");
    cancel.addEventListener("click", () => {
      search.stage = null;
      refreshSearchPopup();
    });
    stage = el("div", { class: "maybe-stage search-stage" }, el("label", { class: "stage-time" }, el("span", {}, "Time ", el("em", {}, "optional")), timeInput), go, cancel);
  }

  const clear = el("button", { class: "link-btn search-clear", type: "button" }, "Clear");
  clear.addEventListener("click", () => {
    clearSearchPin();
    if (!mobileQuery.matches) searchInput.focus();
    else searchOpenBtn.focus();
  });

  return el(
    "div",
    { class: "search-popup" },
    el("p", { class: "popup-kicker is-search" }, r.kind ? `Search result · ${r.kind}` : "Search result"),
    el("p", { class: "popup-name" }, r.name),
    r.detail && el("p", { class: "popup-meta" }, r.detail),
    el(
      "p",
      { class: "popup-dist" },
      `${formatDistance(fromHome(r))} from your base, in a straight line`,
      near ? el("br") : null,
      near ? `Nearest of ours: ${near.name} · ${formatDistance(near.d)}` : null
    ),
    el("div", { class: "search-actions" }, addMaybe, dayPicker),
    stage,
    el(
      "div",
      { class: "search-links" },
      el("a", { class: "maps-link", href: searchMapsUrl(r), target: "_blank", rel: "noopener noreferrer" }, "Open in Google Maps"),
      clear
    ),
    search.error && el("p", { class: "popup-error", role: "alert" }, search.error)
  );
}

function hideSearchCard() {
  const hadFocus = searchCard.contains(document.activeElement);
  const wasOpen = !searchCard.hidden;
  searchCard.hidden = true;
  searchCard.replaceChildren();
  if (wasOpen) {
    document.body.classList.remove("has-search-card");
    map.resize();
  }
  if (hadFocus && search.pin) search.pin.node.focus({ preventScroll: true });
}
searchCard.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !e.target.matches("input.time-input")) hideSearchCard();
});

function openSearchPopup() {
  if (!search.result) return;
  const r = search.result;
  if (mobileQuery.matches) {
    if (search.popup && popup === search.popup) { popup.remove(); popup = null; }
    search.popup = null;
    if (maybeRoot.classList.contains("is-sheet-open")) closeSheet();
    const close = el("button", { class: "search-card-close", type: "button", "aria-label": "Close the search result" }, "Close");
    close.addEventListener("click", hideSearchCard);
    searchCard.replaceChildren(close, searchPopupContent());
    if (searchCard.hidden) {
      searchCard.hidden = false;
      // The map grows into the space above the card while it is open.
      document.body.classList.add("has-search-card");
      map.resize();
    }
    return;
  }
  hideSearchCard();
  if (popup) popup.remove();
  // The pin stands on its point, 30px tall: above it the popup clears the pin; below it, the point.
  const up = [0, -34];
  const down = [0, 4];
  const offset = { bottom: up, "bottom-left": up, "bottom-right": up, top: down, "top-left": down, "top-right": down, left: [8, -16], right: [-8, -16], center: [0, -16] };
  popup = new maplibregl.Popup({ offset, maxWidth: "280px", focusAfterOpen: false, className: "search-popup-wrap" })
    .setLngLat([r.lon, r.lat])
    .setDOMContent(searchPopupContent())
    .addTo(map);
  search.popup = popup;
}
// Redraw the open popup in place (keeps its position), or open it again if it was closed.
function refreshSearchPopup() {
  if (!search.result) return;
  if (mobileQuery.matches && !searchCard.hidden) searchCard.lastElementChild.replaceWith(searchPopupContent());
  else if (!mobileQuery.matches && search.popup && popup === search.popup && search.popup.isOpen()) search.popup.setDOMContent(searchPopupContent());
  else openSearchPopup();
}

// Through the same endpoint as every other add, with the exact position.
async function addSearchResult(day, time = "") {
  const r = search.result;
  if (!r || search.busy) return;
  search.busy = true;
  search.error = "";
  refreshSearchPopup();
  const body = {
    name: r.name.slice(0, 80),
    note: (r.detail && r.detail !== "From your Google Maps link" ? r.detail : "").slice(0, 140),
    lat: r.lat,
    lon: r.lon,
    mapsUrl: searchMapsUrl(r),
    ...(day ? { day } : {}),
    ...(day && toMin(time) != null ? { time } : {}),
  };
  const res = await sendPlace(body);
  if (search.result !== r) return; // cleared or replaced meanwhile
  search.busy = false;
  if (!res.item) {
    search.error = res.error;
    refreshSearchPopup();
    return;
  }
  clearSearchPin();
  const item = res.item;
  setItems([...allItems.filter((i) => i.id !== item.id), item], { local: true });
  if (day) {
    say(`${item.name} added to ${whenText(item)}.`, 5000);
    showAdded(item.id); // scroll to the row, fly to the pin, mark it
    document.getElementById(`ours-${item.id}`)?.querySelector("button.ours-name")?.focus({ preventScroll: true });
  } else {
    flash(`${item.name} added to Maybe.`);
    selectTab("maybe");
    if (!mobileQuery.matches) openPanel();
    else say(`${item.name} added to Maybe.`, 5000);
    focusMaybe(item.id);
    scrollRowIntoPanel(item.id);
  }
}

/* Keep the four phones in step */

async function loadItems() {
  const version = localVersion;
  try {
    const res = await fetch("/api/maybe", { cache: "no-store" });
    if (!res.ok) throw new Error(String(res.status));
    const data = await res.json();
    maybeLoadError.hidden = true;
    if (version !== localVersion) return; // a change made here meanwhile; the next refresh will catch up
    setItems(Array.isArray(data.items) ? data.items : []);
  } catch {
    if (!itemsSig) maybeLoadError.hidden = false;
  }
}

setupSnow();
render(); // the empty states for the free days and today's marks, before the first answer arrives
loadItems();
setInterval(() => { if (!document.hidden) loadItems(); }, 30000);
window.addEventListener("focus", () => { loadItems(); onReturn(); });
document.addEventListener("visibilitychange", () => {
  if (document.hidden) return;
  loadItems();
  onReturn();
});
