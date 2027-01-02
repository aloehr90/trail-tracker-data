// The ride-note form. It shows nothing from the model, so that the note isn't
// influenced by it (docs/GROUND_TRUTH.md). It sends nothing itself: it opens a filled-in
// issue in the private repo, and .github/workflows/ride-note.yml saves that.
"use strict";

const REPO = "https://github.com/aloehr90/trail-tracker";
const $ = id => document.getElementById(id);
const MAX_METERS = 200;                 // as in pipeline/observations.py
let trails = null, place = null, timeEdited = false;      // trails: name -> its lines

// The page may stay open for hours on a phone, so "now" is set again on every return.
const boiseNow = () => new Date().toLocaleString("sv-SE", { timeZone: "America/Boise" }).slice(0, 16).replace(" ", "T");
function setNow() {
  if (!timeEdited && document.visibilityState === "visible") $("at").value = boiseNow();
}
setNow();
document.addEventListener("visibilitychange", setNow);
window.addEventListener("pageshow", setNow);
$("at").oninput = () => { timeEdited = true; };

fetch("data/pieces.json").then(answer => answer.json()).then(facts => {
  const found = new Map();
  for (const s of facts.segments) found.set(s.trail, [...(found.get(s.trail) || []), ...s.pieces.map(p => p.line)]);
  trails = found;
  $("trails").replaceChildren(...[...found.keys()].sort().map(name => Object.assign(document.createElement("option"), { value: name })));
}).catch(() => say("The list of trails didn't load. Type the exact name on Ridge to Rivers' map, with its capitals."));

function say(text) { $("message").textContent = text; }

function setPlace(found, text) {
  place = found;
  $("place-text").textContent = text;
  $("forget").hidden = !found;
}

$("locate").onclick = () => {
  setPlace(null, "Looking…");
  navigator.geolocation.getCurrentPosition(
    found => setPlace([found.coords.latitude, found.coords.longitude].map(v => Number(v.toFixed(5))),
      `Added, to within ${Math.round(found.coords.accuracy)} m.`),
    () => setPlace(null, "Your location isn't available. The note works without it."),
    { enableHighAccuracy: true, timeout: 15000 });
};
$("forget").onclick = () => setPlace(null, "Removed. The note works without it.");

// How far the place is from the trail's lines, in meters.
function metersAway(lines) {
  const east = 111320 * Math.cos(place[0] * Math.PI / 180), north = 110540;
  let least = Infinity;
  for (const line of lines) {
    const near = line.map(([lat, lon]) => [(lon - place[1]) * east, (lat - place[0]) * north]);
    for (let i = 0; i + 1 < near.length; i++) {
      const [ax, ay] = near[i], [bx, by] = near[i + 1], dx = bx - ax, dy = by - ay;
      const along = dx || dy ? Math.min(Math.max(-(ax * dx + ay * dy) / (dx * dx + dy * dy), 0), 1) : 0;
      least = Math.min(least, Math.hypot(ax + along * dx, ay + along * dy));
    }
  }
  return least;
}

$("form").onsubmit = event => {
  event.preventDefault();
  setNow();
  const typed = $("trail").value.trim();
  const trail = trails ? [...trails.keys()].find(name => name.toLowerCase() === typed.toLowerCase()) : typed;
  if (!trail) {
    say(`"${typed}" isn't on the list. Pick a trail from the suggestions.`);
    $("trail").focus();
    return;
  }
  const at = $("at").value.slice(0, 16);
  if (at > boiseNow()) {
    say("That time is in the future.");
    $("at").focus();
    return;
  }
  if (place && trails && metersAway(trails.get(trail)) > MAX_METERS) {
    say(`The location you added is over ${MAX_METERS} m from ${trail}. Remove it, or pick another trail.`);
    $("forget").focus();
    return;
  }
  say("Opening GitHub…");
  const note = { at, trail, rating: new FormData(event.target).get("rating") };
  if (place) note.place = place;
  if ($("note").value.trim()) note.note = $("note").value.trim();
  if ($("saw").checked) note.saw_model = true;
  const issue = new URLSearchParams({ title: `Ride note: ${trail}`, body: JSON.stringify(note) });
  location.href = `${REPO}/issues/new?${issue}`;
};
