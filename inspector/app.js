// The model inspector page. It only draws what pipeline/inspector.py wrote:
// no part of the model is repeated here (docs/INSPECTOR.md).
"use strict";

// ---- Words and colors ----------------------------------------------------

// Checked for color blindness. Snow and frozen are pale, so every line has a dark edge.
const RATINGS = {
  d: { name: "Dry", color: "#f2b035" },
  t: { name: "Tacky (hero dirt)", color: "#23a86a" },
  p: { name: "Damp", color: "#1f4fae" },
  m: { name: "Muddy", color: "#8a3a1c" },
  f: { name: "Frozen", color: "#86d6f3" },
  s: { name: "Snow", color: "#fafafa" },
};
// Capital letters mean frozen, and which rating it would have if it thawed now.
const shown = letter => ("TPM".includes(letter) ? "f" : letter);
function ratingWords(letter) {
  const name = RATINGS[letter.toLowerCase()].name.replace(" (hero dirt)", "").toLowerCase();
  return shown(letter) === "f" ? `frozen (${name} if it thawed)` : name;
}

const OFFICIAL = {
  dry: ["Dry / tacky", "#2e9e4f"], frozen_ok: ["Frozen or snow, OK", "#7cc894"], mixed: ["Muddy further out", "#e8c022"],
  freeze_thaw: ["Frozen, then muddy", "#e8821e"], muddy: ["Muddy, do not use", "#c4161c"], closed: ["Closed", "#222222"],
  not_evaluated: ["Not evaluated", "#9a9a9a"], unknown: ["Unknown", "#9a9a9a"],
};
const SOILS = { sandy: "Sandy", loam: "Loam", clay: "Clay", all_weather: "All-weather surface" };
const ON_SOIL = { sandy: "sandy soil", loam: "loam", clay: "clay", all_weather: "an all-weather surface" };
const FACING = { N: "North", NE: "North", NW: "North", E: "East", W: "West", S: "South", SE: "South", SW: "South", flat: "Flat" };
const MANY = ["#2a78d6", "#e87ba4", "#1baf7a", "#eda100", "#4a3aa7", "#eb6834", "#7a7a7a", "#111111"];

const LIGHT_TO_DARK = ["#d8e8fb", "#0b3a82"];
const COLD_TO_WARM = ["#1f4fae", "#e6e6e3", "#c4451c"];

// Every way to color the map. "hourly" layers follow the time slider.
const LAYERS = {
  rating: { title: "Rating", group: "Hour by hour", hourly: true, categories: Object.values(RATINGS).map(r => [r.name, r.color]),
    at: (i, h) => RATINGS[shown(frames.rating[i][h])].name, tip: (i, h) => ratingWords(frames.rating[i][h]) },
  wetness: { title: "Wetness (100% = mud starts)", group: "Hour by hour", hourly: true, range: [0, 2], format: percent },
  snow_cm: { title: "Snow depth", group: "Hour by hour", hourly: true, range: [0, 60], format: v => `${Math.round(v)} cm` },
  ground_c: { title: "Ground temperature", group: "Hour by hour", hourly: true, range: [-10, 10], colors: COLD_TO_WARM,
    format: v => `${v.toFixed(0)} °C` },
  subsoil: { title: "Subsoil fullness", group: "Hour by hour", hourly: true, range: [0, 1], format: percent },
  soil: { title: "Soil", group: "Fixed", categories: [["Sandy", "#eda100"], ["Loam", "#1baf7a"], ["Clay", "#8a3a1c"],
    ["All-weather surface", "#7a7a7a"]], at: i => SOILS[pieces[i].soil] },
  clay_pct: { title: "Clay in the soil", group: "Fixed", range: [0, 40], format: v => `${Math.round(v)}%` },
  aspect: { title: "Direction the slope faces", group: "Fixed", categories: [["North", "#1f4fae"], ["East", "#23a86a"],
    ["South", "#f2b035"], ["West", "#8a3a1c"], ["Flat", "#bdbdbd"]], at: i => FACING[pieces[i].aspect] },
  slope_deg: { title: "Steepness of the hillside", group: "Fixed", range: [0, 30], format: v => `${Math.round(v)}°` },
  sun: { title: "Sun received, against open flat ground", group: "Fixed", range: [0, 2], colors: COLD_TO_WARM, format: percent },
  canopy_pct: { title: "Tree cover", group: "Fixed", range: [0, 60], format: v => `${Math.round(v)}%` },
  elev_m: { title: "Elevation", group: "Fixed", range: [800, 2200], format: v => `${Math.round(v)} m` },
  weather_point: { title: "Weather point used", group: "Fixed", at: i => pieces[i].weather_point },
  gauge: { title: "Foothills rain gauge used", group: "Fixed", at: i => pieces[i].gauge },
};

// Only on a private build (pipeline.inspector --private).
const AGREEMENT = {
  title: "Model against Ridge to Rivers", group: "Private", hourly: true,
  categories: [["Model wetter", "#1f4fae"], ["Model drier", "#e0701a"], ["Wrong about snow", "#4a3aa7"],
    ["Partly agrees", "#a9b8ae"], ["Agrees", "#6fae8d"], ["Not counted that day", "#e4e4e1"]],
  at: (i, h) => verdict(judgedOn(pieces[i].segment.id, h)),
};
const verdict = r => !r ? "Not counted that day" : r.credit === 1 ? "Agrees" : r.credit > 0 ? "Partly agrees"
  : { wetter: "Model wetter", drier: "Model drier", snow: "Wrong about snow" }[r.direction];

const FLOWS = {
  rain: ["Rain", "#2a78d6"], melt: ["Snowmelt", "#86d6f3"], heave: ["Frost heave", "#4a3aa7"],
  drainage: ["Drained", "#8a3a1c"], evaporation: ["Evaporated", "#eda100"], runoff: ["Ran off", "#8a8a8a"],
};
const INFLOWS = ["rain", "melt", "heave"], OUTFLOWS = ["drainage", "evaporation", "runoff"];

// ---- State ----------------------------------------------------------------

let facts, frames;              // pieces.json and frames.json
let own = null, ownDay = null;  // private.json, if there is one, and the day its list shows
const pieces = [];              // every piece, in the model's order, with its segment as .segment
let layer = "rating", hour = 0, selected = null, playing = null;
const traces = new Map();       // segment id -> its trace file, once asked for
const $ = id => document.getElementById(id);

// ---- Small helpers ----------------------------------------------------------

function percent(v) { return `${Math.round(v * 100)}%`; }

function escape(text) {
  return String(text ?? "").replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
}

// R2R's notes sometimes hold a raw HTML link. Show it as a link, but only to an https
// address, and everything else as plain text. The app does the same (TrailNoteText).
function noteText(note) {
  let html = "", from = 0;
  for (const link of note.matchAll(/<a\s[^>]*?href\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))[^>]*>(.*?)<\/a>/gis)) {
    const address = (link[1] ?? link[2] ?? link[3]).trim(), label = escape(link[4].trim() || address);
    html += escape(note.slice(from, link.index))
      + (/^https:\/\/[^/]/i.test(address) ? `<a href="${escape(address)}" target="_blank" rel="noopener">${label}</a>` : label);
    from = link.index + link[0].length;
  }
  return html + escape(note.slice(from));
}

function decode(name, text, h) {
  const [low, step] = facts.levels[name];
  return low + (text.charCodeAt(h) - facts.first_character) * step;
}

// The hours are Boise clock times without a time zone. Reading them as UTC and
// writing them as UTC keeps them unchanged wherever the page is opened.
function clock(text, options = { weekday: "short", month: "short", day: "numeric", hour: "numeric" }) {
  return new Date(text.slice(0, 16) + "Z").toLocaleString("en-US", { ...options, timeZone: "UTC" });
}

function mix(colors, share) {
  const at = Math.min(Math.max(share, 0), 1) * (colors.length - 1), i = Math.min(Math.floor(at), colors.length - 2);
  const part = hex => [1, 3, 5].map(k => parseInt(hex.slice(k, k + 2), 16));
  const a = part(colors[i]), b = part(colors[i + 1]);
  return `rgb(${a.map((v, k) => Math.round(v + (b[k] - v) * (at - i))).join(",")})`;
}

function layerValue(name, i, h) {
  const l = LAYERS[name];
  if (l.at) return l.at(i, h);
  return l.hourly ? decode(name, frames[name][i], h) : pieces[i][name];
}

function layerColor(name, i, h) {
  const l = LAYERS[name], value = layerValue(name, i, h);
  if (value === null || value === undefined) return "#bdbdbd";
  if (l.categories) return (l.categories.find(c => c[0] === value) || [0, "#bdbdbd"])[1];
  return mix(l.colors || LIGHT_TO_DARK, (value - l.range[0]) / (l.range[1] - l.range[0]));
}

function layerWords(name, i, h) {
  const l = LAYERS[name];
  if (l.tip) return l.tip(i, h);
  const value = layerValue(name, i, h);
  if (value === null || value === undefined) return "no data";
  return l.format ? l.format(value) : value;
}

const stops = code => code === "muddy" || code === "closed";
const officialName = code => (OFFICIAL[code] || OFFICIAL.unknown)[0];

// The last status of that day that counts for judging the model.
const dayOf = h => facts.hours[h].slice(0, 10);
const judgedOn = (id, h) => own.judged.findLast(r => r.segment === id && dayOf(r.hour) === dayOf(h));

// ---- Tooltip ------------------------------------------------------------------

function showTip(event, text) {
  const tip = $("tip");
  tip.textContent = text;
  tip.hidden = false;
  tip.style.left = Math.max(8, Math.min(event.clientX + 14, innerWidth - tip.offsetWidth - 8)) + "px";
  tip.style.top = Math.max(8, Math.min(event.clientY + 14, innerHeight - tip.offsetHeight - 8)) + "px";
}
const hideTip = () => { $("tip").hidden = true; };

// ---- Map ------------------------------------------------------------------------

let map, lines = [], highlight;

function buildMap() {
  map = L.map("map", { preferCanvas: true, renderer: L.canvas({ tolerance: 6 }) });
  L.tileLayer("https://basemap.nationalmap.gov/arcgis/rest/services/USGSTopo/MapServer/tile/{z}/{y}/{x}",
    { maxZoom: 18, maxNativeZoom: 16, attribution: "USGS The National Map" }).addTo(map);
  const everything = L.latLngBounds(pieces.flatMap(p => p.line));
  map.fitBounds(everything);
  for (const p of pieces) L.polyline(p.line, { color: "#333", weight: 6, interactive: false }).addTo(map);
  highlight = L.polyline([], { color: "#d6249f", weight: 13, opacity: 1, interactive: false }).addTo(map);
  lines = pieces.map((p, i) => L.polyline(p.line, { weight: 4, opacity: 1 }).addTo(map)
    .on("click", () => select(i))
    .on("mousemove", e => showTip(e.originalEvent, pieceTip(i)))
    .on("mouseout", hideTip));
  // R2R's muddy and closed always show, whatever the layer (CLAUDE.md).
  const mark = (line, code) => {
    if (stops(code)) L.polyline(line, { color: code === "closed" ? "#000" : "#c4161c", weight: 2.5, dashArray: "5 6",
      interactive: false }).addTo(map);
  };
  for (const p of pieces) mark(p.line, p.segment.official.code);
  // Trails new on R2R's map, which the model doesn't cover yet: plain gray.
  for (const s of facts.not_modeled) {
    L.polyline(s.lines, { color: "#8a8a8a", weight: 5 }).addTo(map).on("mouseout", hideTip)
      .on("mousemove", e => showTip(e.originalEvent, `${s.trail}\nRidge to Rivers: ${officialName(s.official.code)}\nNot in the model yet`));
    mark(s.lines, s.official.code);
  }
}

function pieceTip(i) {
  const s = pieces[i].segment;
  return `${s.trail}\nRidge to Rivers: ${officialName(s.official.code)}\n${LAYERS[layer].title}: ${layerWords(layer, i, hour)}`;
}

function paint() {
  lines.forEach((line, i) => {
    const color = layerColor(layer, i, hour);
    if (line.options.color !== color) line.setStyle({ color });
  });
}

function drawLegend() {
  const l = LAYERS[layer];
  let html = "";
  if (l.categories) {
    html = l.categories.map(([name, color]) => `<span class="key"><i class="swatch" style="background:${color}"></i>${escape(name)}</span>`).join("");
  } else {
    const colors = l.colors || LIGHT_TO_DARK;
    html = `<span class="key">${escape(l.title)}: ${l.format(l.range[0])}<i class="ramp" style="background:linear-gradient(90deg,${colors.join(",")})"></i>${l.format(l.range[1])} or more</span>`;
  }
  $("legend").innerHTML = html + `<span class="key"><i class="swatch mark"></i>R2R: muddy</span>
    <span class="key"><i class="swatch mark closed"></i>R2R: closed</span>`;
}

// ---- Time ------------------------------------------------------------------------

function setHour(h) {
  hour = Math.min(Math.max(Number(h), 0), facts.hours.length - 1);
  $("hour").value = hour;
  const when = clock(facts.hours[hour]);
  $("hour-text").textContent = when + (hour > facts.now ? " (forecast)" : "");
  $("hour").setAttribute("aria-valuetext", when);
  if (LAYERS[layer].hourly) paint();
  drawPanel();
}

function play(on) {
  clearInterval(playing);
  playing = on ? setInterval(() => (hour + 1 < facts.hours.length ? setHour(hour + 1) : play(false)), 180) : null;
  $("play").textContent = on ? "Pause" : "Play";
}

// ---- Panel ------------------------------------------------------------------------

async function select(i) {
  selected = i;
  highlight.setLatLngs(pieces[i].line);
  const id = pieces[i].segment.id;
  if (!traces.has(id)) {
    $("panel").innerHTML = `<h2>${escape(pieces[i].segment.trail)}</h2><p class="quiet">Loading…</p>`;
    try {
      const answer = await fetch(`data/trace/${id}.json`);
      if (!answer.ok) throw new Error(answer.status);
      traces.set(id, await answer.json());
    } catch (error) {
      if (selected === i) $("panel").innerHTML = `<h2>${escape(pieces[i].segment.trail)}</h2>
        <p>The details for this trail didn't load. Check your connection and click it again.</p>`;
      return;
    }
  }
  if (selected !== i) return;
  if (traces.get(id).generated_at !== facts.generated_at) {
    play(false);
    $("panel").innerHTML = `<h2>This page has been updated</h2><p>Reload it to see the newest estimates.</p>
      <button id="reload" type="button">Reload</button>`;
    $("reload").onclick = () => location.reload();
    traces.delete(id);
    return;
  }
  drawPanel();
}

function shareBar(indexes) {
  const totals = {};
  let all = 0;
  for (const i of indexes) {
    const key = shown(frames.rating[i][hour]);
    totals[key] = (totals[key] || 0) + pieces[i].length_m;
    all += pieces[i].length_m;
  }
  const parts = Object.keys(RATINGS).filter(k => totals[k]);
  return `<div class="shares">${parts.map(k => `<i style="flex:${totals[k]};background:${RATINGS[k].color}"></i>`).join("")}</div>
    <span class="quiet">${parts.map(k => `${percent(totals[k] / all)} ${RATINGS[k].name.replace(" (hero dirt)", "").toLowerCase()}`).join(", ")}</span>`;
}

function sum(list, from, to) {
  let total = 0;
  for (let h = Math.max(from, 0); h <= to; h++) total += list[h];
  return total;
}

// One plain sentence (or a few) for why the piece is rated as it is.
function why(piece, trace, k, letter) {
  const soil = facts.soils[piece.soil], water = trace.water[k][hour], where = ON_SOIL[piece.soil];
  if (letter === "s") return `Snow: about ${Math.round(trace.snow[k][hour] * .5)} cm on the ground.`;
  const words = ratingWords(letter), text = [];
  text.push(`${words[0].toUpperCase()}${words.slice(1)}: ${water.toFixed(1)} mm of water near the surface. Mud starts at ${soil.muddy} mm on ${where}.`);
  const biggest = INFLOWS.map(f => [sum(trace[f][k], hour - 71, hour), FLOWS[f][0].toLowerCase()]).sort((a, b) => b[0] - a[0])[0];
  if (water >= soil.tacky && biggest[0] >= .5) text.push(`Most of the water that arrived in the last 3 days was ${biggest[1]} (${biggest[0].toFixed(1)} mm).`);
  const frozen = shown(letter) === "f";
  if (frozen) {
    const more = facts.thaw_heave_fraction * trace.subsoil[k][hour];
    if (more >= .05) text.push(`A thaw would bring up about ${more.toFixed(1)} mm more from below.`);
  }
  if (frozen || (letter === "d" && trace.ground_c[k][hour] < 0 && water > 0)) text.push("The ground is frozen, so it can't drain or dry.");
  else if (trace.subsoil[k][hour] >= .9 * soil.subsoil && water >= soil.tacky) text.push("The subsoil is nearly full, so the surface can barely drain.");
  return text.join(" ");
}

// ---- Charts (all share the same hours across) --------------------------------------

const WIDTH = 396, LEFT = 34, RIGHT = 4;
const x = h => LEFT + (h + .5) / facts.hours.length * (WIDTH - LEFT - RIGHT);

function frame(name, height, body, withDays = false) {
  let days = "";
  facts.hours.forEach((t, h) => {
    if (!t.endsWith("T00:00")) return;
    days += `<line class="grid" x1="${x(h - .5)}" x2="${x(h - .5)}" y1="0" y2="${height}"/>`;
    if (withDays) days += `<text x="${x(h + 11.5)}" y="${height + 12}" text-anchor="middle">${clock(t, { weekday: "short" })}</text>`;
  });
  return `<svg class="chart" data-chart="${name}" viewBox="0 0 ${WIDTH} ${height + (withDays ? 16 : 0)}" aria-hidden="true">
    ${days}${body}<line class="cursor" x1="${x(hour)}" x2="${x(hour)}" y1="-2" y2="${height + 2}"/></svg>`;
}

function curve(name, values, low, high, height, format, extra = "") {
  const y = v => height - (Math.min(Math.max(v, low), high) - low) / (high - low) * height;
  const points = values.map((v, h) => `${x(h).toFixed(1)},${y(v).toFixed(1)}`).join(" ");
  return frame(name, height, `<text x="${LEFT - 5}" y="9" text-anchor="end">${format(high)}</text>
    <text x="${LEFT - 5}" y="${height}" text-anchor="end">${format(low)}</text>${typeof extra === "function" ? extra(y) : extra}
    <polyline class="curve" points="${points}"/>`);
}

function strips(letters, history) {
  const cell = (x1, x2, y, h, color, more = "") => `<rect x="${x1.toFixed(2)}" y="${y}" width="${Math.max(x2 - x1, .6).toFixed(2)}" height="${h}" fill="${color}" ${more}/>`;
  let body = `<text x="${LEFT - 5}" y="14" text-anchor="end">Model</text><text x="${LEFT - 5}" y="38" text-anchor="end">R2R</text>`;
  for (let h = 0, from = 0; h < letters.length; h++) {
    if (letters[h + 1] === letters[h]) continue;
    const [a, b] = [x(from - .5), x(h + .5)];
    body += cell(a, b, 2, 18, RATINGS[shown(letters[h])].color);
    if (shown(letters[h]) === "f") body += cell(a, b, 14, 6, RATINGS[letters[h].toLowerCase()].color);
    from = h + 1;
  }
  // R2R's statuses fade over 3 days, because they get less certain as weather passes.
  for (let h = 0; h <= facts.now; h++) {
    const status = officialAt(history, h);
    if (!status) continue;
    const days = (Date.parse(facts.hours[h] + "Z") - Date.parse(status[0] + "Z")) / 864e5;
    body += cell(x(h - .5), x(h + .5) + .3, 26, 18, (OFFICIAL[status[1]] || OFFICIAL.unknown)[1],
      `fill-opacity="${Math.max(1 - days / 3 * .7, .3).toFixed(2)}"`);
  }
  body += `<rect x="${LEFT}" y="2" width="${WIDTH - LEFT - RIGHT}" height="18" fill="none" class="grid"/>`;
  return frame("rating", 46, body, true);
}

function officialAt(history, h) {
  return history.filter(([when]) => when <= facts.hours[h]).at(-1);
}

const BUCKET = 6;                      // hours per bar
function flowBars(trace, k) {
  const height = 110, bars = [];
  for (let from = 0; from < facts.hours.length; from += BUCKET) {
    const to = Math.min(from + BUCKET, facts.hours.length) - 1;
    bars.push([from, to, Object.fromEntries(Object.keys(FLOWS).map(f => [f, sum(trace[f][k], from, to)]))]);
  }
  const total = (flows, names) => names.reduce((t, f) => t + flows[f], 0);
  const top = Math.max(2, ...bars.map(b => Math.max(total(b[2], INFLOWS), total(b[2], OUTFLOWS))));
  const middle = height / 2, scale = middle / top;
  let body = `<text x="${LEFT - 5}" y="9" text-anchor="end">+${top.toFixed(0)}</text><text x="${LEFT - 5}" y="${height}" text-anchor="end">−${top.toFixed(0)}</text>`;
  for (const [from, to, flows] of bars) {
    for (const [names, direction] of [[INFLOWS, -1], [OUTFLOWS, 1]]) {
      let at = middle;
      for (const f of names) {
        const size = flows[f] * scale;
        if (size < .3) continue;
        body += `<rect x="${x(from - .5) + 1}" width="${x(to + .5) - x(from - .5) - 2}" y="${direction < 0 ? at - size : at}" height="${Math.max(size - .6, .4)}" fill="${FLOWS[f][1]}"/>`;
        at += direction * size;
      }
    }
  }
  return frame("flows", height, body + `<line class="zero" x1="${LEFT}" x2="${WIDTH - RIGHT}" y1="${middle}" y2="${middle}"/>`);
}

function whatIfBars(trace, k) {
  const letterNow = frames.rating[selected][hour], now = decode("wetness", frames.wetness[selected], hour);
  const all = Object.entries(trace.what_if).map(([factor, runs]) => {
    const letter = runs.rating[k][hour];
    const hours = [...runs.rating[k]].filter((l, h) => l !== frames.rating[selected][h]).length;
    const same = runs.wetness[k] === frames.wetness[selected];
    return { words: facts.factors[factor], same, change: decode("wetness", runs.wetness[k], hour) - now, letter, hours };
  }).sort((a, b) => Math.abs(b.change) - Math.abs(a.change) || b.hours - a.hours);
  const matters = r => r.hours > 0 || !r.same;
  const rows = all.filter(matters), none = all.filter(r => !matters(r));
  const noEffect = none.length ? `<p class="quiet">No effect on this piece in these 10 days: ${none.map(r => escape(r.words)).join("; ")}.</p>` : "";
  if (!rows.length) return noEffect;
  const widest = Math.max(.25, ...rows.map(r => Math.abs(r.change))), middle = WIDTH / 2, half = middle - 48, step = 36;
  let body = "";
  rows.forEach((r, n) => {
    const y = n * step, size = Math.abs(r.change) / widest * half, right = r.change > 0;
    const rating = r.letter === letterNow ? "same rating now" : `now: ${ratingWords(r.letter)}`;
    body += `<text class="value" x="0" y="${y + 13}">${escape(r.words[0].toUpperCase() + r.words.slice(1))}</text>
      <text x="${WIDTH}" y="${y + 13}" text-anchor="end">${rating}, ${r.hours} h differ</text>`;
    body += `<line class="zero" x1="${middle}" x2="${middle}" y1="${y + 17}" y2="${y + 29}"/>`;
    if (size > .5) body += `<rect x="${right ? middle : middle - size}" y="${y + 18}" width="${size}" height="10" rx="2" fill="${right ? "#2a78d6" : "#eb8a2f"}"/>`;
    body += `<text class="value" x="${right ? middle + size + 5 : middle - size - 5}" y="${y + 27}" text-anchor="${right ? "start" : "end"}">${r.change > 0 ? "+" : r.change < 0 ? "−" : ""}${Math.round(Math.abs(r.change) * 100)}</text>`;
  });
  return `<svg viewBox="0 0 ${WIDTH} ${rows.length * step}" role="img" aria-label="Change in wetness without each factor, in points">${body}</svg>${noEffect}`;
}

// ---- Private build: disagreements and ride notes ---------------------------------------

function modelWords(r) {
  return r.snow >= .5 ? `${percent(r.snow)} snow` : `${percent(r.muddy)} muddy`;
}

function drawDisagreements() {
  const days = [...new Set(own.judged.map(r => dayOf(r.hour)))].sort();
  if (!days.includes(ownDay)) ownDay = days.at(-1);
  const segments = Object.fromEntries(facts.segments.map(s => [s.id, s]));
  const length = r => segments[r.segment].pieces.reduce((t, p) => t + p.length_m, 0);
  const rows = own.judged.filter(r => dayOf(r.hour) === ownDay && segments[r.segment]).sort((a, b) => length(b) - length(a));
  const misses = rows.filter(r => r.credit === 0);
  const list = (title, direction) => {
    const some = misses.filter(r => r.direction === direction);
    return some.length ? `<h3>${title}: ${some.length}</h3><ul class="list">${some.map(r => `<li><button type="button" data-row="${own.judged.indexOf(r)}">
      <strong>${escape(segments[r.segment].trail)}</strong> <span class="quiet">${(length(r) / 1609).toFixed(1)} mi</span><br>
      R2R: ${officialName(r.code)}. Model at ${clock(facts.hours[r.hour], { hour: "numeric" })}: ${modelWords(r)}</button></li>`).join("")}</ul>` : "";
  };
  $("panel").innerHTML = `<h2>Where the model and Ridge to Rivers disagree</h2>
    <p class="quiet">Private: only in builds made with --private. A disagreement counts as the model's miss
      unless a ride note says otherwise (docs/GROUND_TRUTH.md).</p>
    ${days.length ? `<label>Day <select id="own-day">${days.map(d => `<option ${d === ownDay ? "selected" : ""} value="${d}">${clock(d + "T00:00", { weekday: "short", month: "short", day: "numeric" })}</option>`).join("")}</select></label>
      <p>${rows.length} statuses counted: ${rows.filter(r => r.credit === 1).length} agree, ${rows.length - misses.length - rows.filter(r => r.credit === 1).length} partly, ${misses.length} disagree.</p>`
      : "<p>No status in these days counts yet.</p>"}
    ${own.held_back.length ? `<p class="quiet">Not listed: ${own.held_back.map(d => clock(d + "T00:00", { month: "short", day: "numeric" })).join(", ")}. Every third week is kept aside to test the model fairly.</p>` : ""}
    ${list("Model wetter", "wetter")}${list("Model drier", "drier")}${list("Wrong about snow", "snow")}
    <h3>Your ride notes</h3>
    ${own.notes.length ? `<ul class="list">${own.notes.map((n, i) => `<li><button type="button" data-note="${i}"><strong>${escape(n.trail)}</strong>, ${clock(n.at)}<br>
      You: ${escape(n.rating)}. Model: ${escape(n.model)}${n.note ? `<br><span class="quiet">${escape(n.note)}</span>` : ""}</button></li>`).join("")}</ul>` : "<p>None in these days.</p>"}
    <p><a href="note.html">Add a ride note</a></p>`;
  if (days.length) $("own-day").onchange = e => {
    ownDay = e.target.value;
    setHour(own.judged.find(r => dayOf(r.hour) === ownDay).hour);
  };
  const open = (i, h) => { play(false); showTrail(i, pieces[i].segment.indexes); setHour(h); };
  $("panel").querySelectorAll("[data-row]").forEach(b => { b.onclick = () => {
    const r = own.judged[b.dataset.row];
    open(segments[r.segment].indexes[0], r.hour);
  }; });
  $("panel").querySelectorAll("[data-note]").forEach(b => { b.onclick = () => {
    const n = own.notes[b.dataset.note], far = p => n.place ? Math.min(...p.line.map(at => map.distance(at, n.place))) : 0;
    const some = pieces.map((p, i) => i).filter(i => pieces[i].segment.trail === n.trail || pieces[i].segment.trail.startsWith(n.trail + " ("));
    if (some.length) open(some.reduce((a, b) => far(pieces[b]) < far(pieces[a]) ? b : a), n.hour);
  }; });
}

// ---- Putting the panel together ------------------------------------------------------

function officialBox(segment) {
  const official = segment.official;
  // A closed or muddy section elsewhere on the trail must not go unnoticed.
  const others = [...new Set(facts.segments.filter(s => s !== segment && s.trail === segment.trail && stops(s.official.code)
    && s.official.code !== official.code).map(s => officialName(s.official.code)))];
  const age = (Date.parse(facts.official_as_of) - Date.parse(official.updated_at)) / 864e5;
  const days = age < 1 ? "less than a day" : `${Math.floor(age)} day${age < 2 ? "" : "s"}`;
  return `<div class="official ${stops(official.code) || others.length ? "stop" : ""}">
    ${others.length ? `<strong>Another section of this trail: ${others.join(", and another: ")}.</strong><br>` : ""}<strong>Ridge to Rivers says${others.length ? " for this section" : ""}: ${escape(official.condition || "no status")}</strong>
    ${official.updated_at ? `<br><span class="quiet">Set ${clock(official.updated_at)}, ${days} old at our last check.</span>` : ""}
    ${official.notes ? `<br>${noteText(official.notes)}` : ""}</div>`;
}

function ledgerTable(trace, k) {
  const from = Math.max(hour - 71, 0), row = (name, value, total = "") => `<tr class="${total}"><th scope="row">${name}</th><td>${value}</td></tr>`;
  const before = from ? trace.water[k][from - 1] : trace.water_before[k];
  const signed = (f, sign) => { const v = sum(trace[f][k], from, hour); return v < .05 ? "0.0" : (sign > 0 ? "+" : "−") + v.toFixed(1); };
  return `<table>${row(from ? `Water at ${clock(facts.hours[from - 1])}` : "Water at the start", before.toFixed(1), "total")}
    ${INFLOWS.map(f => row(FLOWS[f][0], signed(f, 1))).join("")}${OUTFLOWS.map(f => row(FLOWS[f][0], signed(f, -1))).join("")}
    ${row(`Water at ${clock(facts.hours[hour])}`, trace.water[k][hour].toFixed(1), "total")}</table>`;
}

function inputsTable(p) {
  const rows = [
    ["Elevation", `${p.elev_m} m`],
    ["Soil used by the model", SOILS[p.soil]],
    ["Soil survey (USDA)", `${p.native_soil ? SOILS[p.native_soil] : "no data, treated as loam"}${p.clay_pct == null ? "" : `, ${Math.round(p.clay_pct)}% clay`}`],
    ["Hillside", p.aspect === "flat" ? "flat" : `faces ${p.aspect}, ${Math.round(p.slope_deg)}° steep`],
    ["Sun, against open flat ground", p.sun == null ? "no data" : percent(p.sun)],
    ["Tree cover", p.canopy_pct == null ? "no data" : `${p.canopy_pct}%`],
    ["Weather point", p.weather_point],
    ["Rain gauge", `${p.gauge}, and the airport`],
  ];
  return `<table>${rows.map(([a, b]) => `<tr><th scope="row">${a}</th><td>${escape(b)}</td></tr>`).join("")}</table>`;
}

const keys = (names, table) => `<div class="keys">${names.map(n => `<span class="key"><i class="swatch" style="background:${table[n][1]}"></i>${table[n][0]}</span>`).join("")}</div>`;

function drawPanel() {
  if (selected === null && own) {
    drawDisagreements();
    return;
  }
  if (selected === null) {
    $("panel").innerHTML = `<h2>Why does the model think that?</h2><p>Click a trail, or search for one, to see where its water
      came from and which factors shaped its rating.</p><p>Drag the slider to move through 7 past days and a 3-day forecast.</p>
      <p class="quiet">Past days are worked out again with today's model and the latest weather records. They aren't what the app showed at the time.</p>
      <p class="quiet">The dashed marks are Ridge to Rivers' newest status, whatever hour the slider shows. This page was built ${clock(boise(facts.generated_at))}.</p>`;
    return;
  }
  const p = pieces[selected], segment = p.segment, trace = traces.get(segment.id);
  if (!trace) return;
  const k = p.place, letter = frames.rating[selected][hour], soil = facts.soils[p.soil];
  const wet = trace.water[k].map(v => v / soil.muddy), snow = trace.snow[k].map(v => v * .5);
  const wetTop = Math.max(1.5, Math.ceil(Math.max(...wet) * 2) / 2);
  const history = trace.official, used = [...new Set(history.map(([, code]) => code))].filter(c => OFFICIAL[c]);
  const scroll = $("panel").scrollTop, focused = document.activeElement?.id;
  $("panel").innerHTML = `
    <h2>${escape(segment.trail)}</h2><span class="quiet">${escape(segment.region)}</span>
    ${officialBox(segment)}
    <p class="quiet">Model estimate for ${clock(facts.hours[hour])}</p>
    <div>This section ${shareBar(segment.indexes)}</div>
    ${p.trailPieces.length > segment.indexes.length ? `<div>Whole trail ${shareBar(p.trailPieces)}</div>` : ""}
    <div class="steps"><button id="previous" type="button" ${k ? "" : "disabled"}>Previous</button>
      <span>Piece ${k + 1} of ${segment.indexes.length} (${Math.round(p.length_m)} m)</span>
      <button id="next" type="button" ${k + 1 < segment.indexes.length ? "" : "disabled"}>Next</button></div>
    <p class="why">${escape(why(p, trace, k, letter))}</p>
    <h3>Estimate and Ridge to Rivers' status</h3>${strips(frames.rating[selected], history)}${keys(used, OFFICIAL)}
    <p class="quiet">R2R's color fades as its status gets older. On frozen hours, the lower band is the rating once thawed.</p>
    <h3>Wetness</h3>${curve("wetness", wet, 0, wetTop, 80, percent, y => `<line class="limit" x1="${LEFT}" x2="${WIDTH - RIGHT}" y1="${y(1)}" y2="${y(1)}"/><text x="${WIDTH - RIGHT}" y="${y(1) - 4}" text-anchor="end">mud starts</text>`)}
    <h3>Water in and out, mm per ${BUCKET} hours</h3>${keys(Object.keys(FLOWS), FLOWS)}${flowBars(trace, k)}
    <h3>Ground temperature</h3>${curve("ground_c", trace.ground_c[k], Math.min(-5, Math.floor(Math.min(...trace.ground_c[k]))), Math.max(5, Math.ceil(Math.max(...trace.ground_c[k]))), 56, v => `${v}°C`, y => `<line class="limit" x1="${LEFT}" x2="${WIDTH - RIGHT}" y1="${y(0)}" y2="${y(0)}"/>`)}
    <h3>Subsoil fullness (when full, the surface can't drain)</h3>${curve("subsoil", trace.subsoil[k].map(v => v / soil.subsoil), 0, 1, 44, percent)}
    ${Math.max(...snow) >= .5 ? `<h3>Snow depth</h3>${curve("snow", snow, 0, Math.max(5, Math.ceil(Math.max(...snow))), 44, v => `${v} cm`)}` : ""}
    <h3>What if one factor were different?</h3>
    <p class="quiet">Change in wetness at this hour, in points. Orange is drier, blue is wetter. These don't add up, because factors work together.</p>
    ${whatIfBars(trace, k)}
    <h3>The last 3 days of water, mm</h3>${ledgerTable(trace, k)}
    <h3>What the model knows about this piece</h3>${inputsTable(p)}`;
  $("previous").onclick = () => select(selected - 1);
  $("next").onclick = () => select(selected + 1);
  $("panel").scrollTop = scroll;
  if (focused === "previous" || focused === "next") {
    const button = $(focused).disabled ? $(focused === "next" ? "previous" : "next") : $(focused);
    button.focus();
  }
}

// A UTC time as Boise clock time, in the same form as the hours in the files.
function boise(utc) {
  return new Date(utc).toLocaleString("sv-SE", { timeZone: "America/Boise" }).replace(" ", "T");
}

function chartTip(name, h) {
  const p = pieces[selected], trace = traces.get(p.segment.id), k = p.place, soil = facts.soils[p.soil];
  const lines = {
    rating: () => {
      const status = h <= facts.now && officialAt(trace.official, h);
      return `Model: ${ratingWords(frames.rating[selected][h])}` + (status ? `\nR2R: ${officialName(status[1])}, set ${clock(status[0])}` : "");
    },
    wetness: () => `${percent(trace.water[k][h] / soil.muddy)} of the mud level (${trace.water[k][h].toFixed(1)} mm)`,
    flows: () => {
      const from = h - h % BUCKET, to = Math.min(from + BUCKET, facts.hours.length) - 1;
      return `${BUCKET} hours, mm\n` + Object.keys(FLOWS).map(f => `${FLOWS[f][0]}: ${sum(trace[f][k], from, to).toFixed(1)}`).join("\n");
    },
    ground_c: () => `${trace.ground_c[k][h].toFixed(1)} °C`,
    subsoil: () => `${percent(trace.subsoil[k][h] / soil.subsoil)} full`,
    snow: () => `${(trace.snow[k][h] * .5).toFixed(0)} cm`,
  };
  return `${clock(facts.hours[h])}\n${lines[name]()}`;
}

function chartHour(event) {
  const chart = event.target.closest?.(".chart");
  if (!chart) return null;
  const box = chart.getBoundingClientRect(), at = (event.clientX - box.left) / box.width * WIDTH;
  const h = Math.floor((at - LEFT) / (WIDTH - LEFT - RIGHT) * facts.hours.length);
  return h >= 0 && h < facts.hours.length ? [chart.dataset.chart, h] : null;
}

// ---- Start -----------------------------------------------------------------------------

function fillControls() {
  const groups = {};
  for (const [name, l] of Object.entries(LAYERS)) (groups[l.group] ||= []).push(`<option value="${name}">${escape(l.title)}</option>`);
  $("layer").innerHTML = Object.entries(groups).map(([g, options]) => `<optgroup label="${g}">${options.join("")}</optgroup>`).join("");
  $("trails").innerHTML = [...new Set(facts.segments.map(s => s.trail))].sort().map(t => `<option value="${escape(t)}">`).join("");
  $("hour").max = facts.hours.length - 1;
  $("layer").onchange = e => { layer = e.target.value; paint(); drawLegend(); };
  $("hour").oninput = e => { play(false); setHour(e.target.value); };
  $("play").onclick = () => { if (!playing && hour === facts.hours.length - 1) setHour(0); play(!playing); };
  $("to-now").onclick = () => { play(false); setHour(facts.now); };
  $("search").oninput = e => {
    const i = pieces.findIndex(p => p.segment.trail.toLowerCase() === e.target.value.trim().toLowerCase());
    if (i < 0) return;
    showTrail(i, pieces[i].trailPieces);
  };
  $("disagreements").hidden = !own;
  $("disagreements").onclick = () => {
    selected = null;
    highlight.setLatLngs([]);
    $("panel").scrollTop = 0;
    drawPanel();
  };
  $("panel").addEventListener("pointermove", e => { const at = chartHour(e); at ? showTip(e, chartTip(...at)) : hideTip(); });
  $("panel").addEventListener("pointerleave", hideTip);
  $("panel").addEventListener("click", e => { const at = chartHour(e); if (at) { play(false); setHour(at[1]); } });
}

function showTrail(i, indexes) {
  map.fitBounds(L.latLngBounds(indexes.flatMap(j => pieces[j].line)), { padding: [40, 40], maxZoom: 15 });
  select(i);
}

// The app's trails.json, one folder up, is published more often than this page. If it is
// newer, use its statuses, so a new closure shows here just as soon.
async function useNewestStatuses() {
  facts.official_as_of = facts.generated_at;
  try {
    const answer = await fetch("../trails.json", { cache: "no-cache" });
    if (!answer.ok) return;
    const file = await answer.json();
    if (!(Date.parse(file.generated_at) > Date.parse(facts.generated_at))) return;
    const newest = new Map(file.trails.flatMap(t => t.segments).map(s => [s.id, s]));
    for (const s of [...facts.segments, ...facts.not_modeled]) if (newest.has(s.id)) s.official = newest.get(s.id);
    facts.official_as_of = file.generated_at;
  } catch (error) {
    console.warn("trails.json not read; using the statuses from when this page was built", error);
  }
}

async function start() {
  try {
    const load = async name => {
      const answer = await fetch(`data/${name}.json`);
      if (!answer.ok) throw new Error(answer.status);
      return answer.json();
    };
    [facts, frames] = await Promise.all(["pieces", "frames"].map(load));
    if (facts.private) {
      own = await load("private");
      LAYERS.agreement = AGREEMENT;
    }
  } catch (error) {
    $("panel").innerHTML = `<h2>The data didn't load</h2><p>On your own computer, build it with
      <code>python3 -m pipeline.inspector</code>, then open the page through
      <code>python3 -m http.server -d site 8000</code>, not as a file.</p>`;
    return;
  }
  await useNewestStatuses();
  const byTrail = {};
  for (const segment of facts.segments) {
    segment.indexes = [];
    segment.pieces.forEach((p, place) => {
      segment.indexes.push(pieces.length);
      p.trailPieces = byTrail[segment.trail] ||= [];
      p.trailPieces.push(pieces.length);
      pieces.push(Object.assign(p, { segment, place }));
    });
  }
  for (const name of ["weather_point", "gauge"]) {
    LAYERS[name].categories = [...new Set(pieces.map(p => p[name]))].sort().map((v, n) => [v, MANY[n % MANY.length]]);
  }
  $("official-link").href = facts.official_source;
  buildMap();
  fillControls();
  drawLegend();
  paint();
  setHour(facts.now);
}
start();
