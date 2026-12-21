// The trip, as data. This is the one file to edit for your own trip: the page and the server both read it.
// This copy holds a made-up example: five winter days around Sapporo, Hokkaido, in February 2027.
// Coordinates come from OpenStreetMap Nominatim. Times are local to TRIP.timeZone.

// Every place a stop can point at. `q` is the Google Maps search for the "Google Maps" link.
const PLACES = {
  station: { name: "Sapporo Station", q: "Sapporo Station, Sapporo, Hokkaido", lat: 43.0687, lon: 141.3508 },
  airport: { name: "New Chitose Airport", q: "New Chitose Airport, Chitose, Hokkaido", lat: 42.7868, lon: 141.683 },
  odori: { name: "Odori Park", q: "Odori Park, Sapporo, Hokkaido", lat: 43.0599, lon: 141.3475 },
  tvtower: { name: "Sapporo TV Tower", q: "Sapporo TV Tower, Sapporo, Hokkaido", lat: 43.0611, lon: 141.3564 },
  canal: { name: "Otaru Canal", q: "Otaru Canal, Otaru, Hokkaido", lat: 43.202, lon: 141.0006 },
  musicbox: { name: "Otaru Music Box Museum", q: "Otaru Music Box Museum, Otaru, Hokkaido", lat: 43.1906, lon: 141.0078 },
  tengu: { name: "Mount Tengu Ropeway", q: "Tenguyama Ropeway, Otaru, Hokkaido", lat: 43.1779, lon: 140.9752 },
  asahikawa: { name: "Asahikawa Station", q: "Asahikawa Station, Asahikawa, Hokkaido", lat: 43.7636, lon: 142.3596 },
  zoo: { name: "Asahiyama Zoo", q: "Asahiyama Zoo, Asahikawa, Hokkaido", lat: 43.7686, lon: 142.4793 },
  ramen: { name: "Asahikawa Ramen Village", q: "Asahikawa Ramen Village, Asahikawa, Hokkaido", lat: 43.7817, lon: 142.4141 },
  shikotsu: { name: "Lake Shikotsu Visitor Center", q: "Shikotsuko Visitor Center, Chitose, Hokkaido", lat: 42.7727, lon: 141.4041 },
};

const TRIP = {
  title: "A winter week in Hokkaido",
  subtitle: "Example itinerary · 2 travellers · Sat 6 Feb – Wed 10 Feb 2027",

  // Clock, "Today" and Now/Next all use this time zone, whatever the phone is set to.
  timeZone: "Asia/Tokyo",
  timeLabel: "Japan time",
  // A key of PLACES: where "x km from your base" is measured from, and where ?fakepos starts.
  base: "station",
  region: {
    name: "Hokkaido", // used in messages: "Nothing found in Hokkaido", "That position is not in Hokkaido"
    countryCodes: "jp", // optional: limits the plain name lookup used when adding by name
    // Place search only returns places in this box (degrees).
    searchBounds: { south: 41, west: 139, north: 46, east: 146.5 },
    // A pin sent with a new item must be inside this box. Defaults to searchBounds.
    addBounds: { south: 41, west: 139, north: 46, east: 146.5 },
    // Where the opening drift across the globe heads before it flies in to the trip: [lon, lat].
    mapCenter: [141.5, 43],
    nothingFound: "Nothing found in Hokkaido. Try the Japanese name or paste a Google Maps link.",
  },

  // The fact list under the title. Any labels you like.
  facts: [
    { label: "Base", lines: ["A hotel near Sapporo Station, all five nights"] },
    { label: "Getting around", lines: ["Train on Days 1 and 3", "Rental car on Days 2 and 5"] },
  ],
  note: "This is a sample trip to show how the page works. Times and drive lengths are rough examples.",
  credit: "Sample data for trip-globe",
  alongFoot: "Example suggestions. Check opening hours before you go.",

  // One entry per day, in order. `date` (YYYY-MM-DD) is what the shared list files items under.
  // A stop is { place: <PLACES key> } or { name } for somewhere without a pin, plus optional
  // time ("HH:MM"), stay ("60 min"), desc, tbc, and leg: the drive to the next stop, { min, km }.
  // Optional per day: hours, vehicleNote, total, totalNote, free (a day at your own pace),
  // freeIntro (a heading shown above it), and badge: { text, icon: "star" | "tree", highlight }.
  days: [
    {
      id: "day-1", label: "Day 1", date: "2027-02-06", dateText: "Sat 6 Feb",
      title: "Arrival, Odori Park and the TV Tower", hours: "About 12:00–17:30",
      stops: [
        { place: "airport", time: "12:00", desc: "Land and take the train into the city, about 40 min." },
        { place: "station", time: "13:15", desc: "Leave the bags at the hotel." },
        { place: "odori", time: "14:30", stay: "60 min", desc: "A long, narrow park through the city centre, under snow in February." },
        { place: "tvtower", time: "15:45", stay: "45 min", desc: "Observation deck at the east end of Odori Park, looking down the length of the park." },
        { place: "station", time: "17:30" },
      ],
    },
    {
      id: "day-2", label: "Day 2", date: "2027-02-07", dateText: "Sun 7 Feb",
      title: "Otaru: the canal, music boxes and Mount Tengu", hours: "About 09:00–17:30", vehicleNote: "Rental car",
      stops: [
        { place: "station", time: "09:00", leg: { min: "50 min", km: 40 } },
        { place: "canal", time: "10:00", stay: "60 min", desc: "Old stone warehouses along a restored stretch of canal.", leg: { min: "5 min", km: 1 } },
        { place: "musicbox", time: "11:15", stay: "90 min", desc: "A large music box shop and museum at the end of Sakaimachi Street, with glass and sweet shops on the way.", leg: { min: "10 min", km: 4 } },
        { place: "tengu", time: "14:00", stay: "90 min", desc: "A ropeway up Mount Tengu for a view over the town and the bay.", leg: { min: "55 min", km: 42 } },
        { place: "station", time: "17:30" },
      ],
      total: "About 2 hr of driving · about 87 km",
      totalNote: "Drive times are rough examples.",
    },
    {
      id: "day-3", label: "Day 3", date: "2027-02-08", dateText: "Mon 8 Feb",
      title: "Asahiyama Zoo, Asahikawa", hours: "About 08:30–18:30", vehicleNote: "By train, about 1 hr 30 min each way",
      stops: [
        { place: "station", time: "08:30", desc: "Limited express to Asahikawa." },
        { place: "asahikawa", time: "10:00", desc: "Bus to the zoo, about 40 min." },
        { place: "zoo", time: "11:00", stay: "180 min", desc: "Known for enclosures that let you watch the animals from unusual angles. In winter the penguins go for a walk through the snow." },
        { place: "ramen", time: "15:00", stay: "60 min", desc: "Several Asahikawa ramen shops under one roof." },
        { place: "station", time: "18:30", desc: "Back in Sapporo." },
      ],
    },
    {
      id: "day-4", label: "Day 4", free: true, date: "2027-02-09", dateText: "Tue 9 Feb",
      title: "Sapporo at your own pace",
      freeIntro: { title: "A free day in Sapporo", dates: "Tue 9 Feb", text: "A day at your own pace, from the base at Sapporo Station. Add places from Maybe to fill it." },
      stops: [{ place: "station", time: "" }],
    },
    {
      id: "day-5", label: "Day 5", date: "2027-02-10", dateText: "Wed 10 Feb",
      title: "Lake Shikotsu, then the airport", hours: "About 09:00–12:30", vehicleNote: "Rental car",
      stops: [
        { place: "station", time: "09:00", desc: "Check out.", leg: { min: "1 hr 15 min", km: 60 } },
        { place: "shikotsu", time: "10:15", stay: "90 min", desc: "A deep caldera lake ringed by mountains. The visitor center explains the area's nature.", leg: { min: "40 min", km: 30 } },
        { place: "airport", time: "12:30", desc: "Return the car; the flight home is in the afternoon." },
      ],
      total: "About 1 hr 55 min of driving · about 90 km",
      totalNote: "Drive times are rough examples.",
    },
  ],
};

// "Along the way": optional suggestions per day id, shown in a collapsed block under the day.
// { notes: [strings], places: [{ kind: "see" | "eat", name, ja?, why, where?, how?, hours?, lat?, lon?,
//   approx?, driveBy?, route?, unconfirmed?, unconfirmedText? }] }. A place without lat/lon has no pin.
const ALONG = {
  "day-1": {
    notes: ["Pavements can be icy in February; shoes with good grip help."],
    places: [
      { kind: "see", name: "Sapporo Clock Tower", ja: "札幌市時計台", why: "A wooden building from 1878, first the drill hall of the Sapporo Agricultural College.", where: "Two blocks north of the TV Tower.", lat: 43.0626, lon: 141.3536 },
      { kind: "see", name: "Former Hokkaido Government Office", ja: "北海道庁旧本庁舎", why: "A red-brick government building from 1888.", where: "Between the station and Odori Park, a short walk west.", lat: 43.064, lon: 141.348 },
      { kind: "eat", name: "Nijo Market", ja: "二条市場", why: "A small covered market with seafood bowls.", where: "A few minutes south of the TV Tower.", lat: 43.0582, lon: 141.3585 },
    ],
  },
  "day-2": {
    notes: [],
    places: [
      { kind: "see", name: "Bank of Japan Otaru Museum", ja: "日本銀行旧小樽支店金融資料館", why: "A former bank branch from 1912 with roof domes, now a small museum about money and banking.", where: "In the old banking street, a short walk from the canal." },
      { kind: "eat", name: "Sakaimachi Street", ja: "堺町通り", why: "A street of glass workshops, sweet shops and cafes in old merchant buildings.", where: "Between the canal and the music box museum.", lat: 43.1915, lon: 141.0073, approx: true },
    ],
  },
};

window.PLACES = PLACES;
window.TRIP = TRIP;
window.ALONG = ALONG;
