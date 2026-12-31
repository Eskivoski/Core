// Browser interchange only. Nothing here creates a state, restores RNG or
// chooses a simulation reader. Room identity has already been checked by the
// transport when constructing an export.
const format = "Midway-room-replay";
const prototype = "Midway-Dec-24-12-v01";
const aircraft = new Set(["zero", "val", "kate", "kateScout", "d4y", "e13a", "wildcat", "sbd",
  "sbdScout", "tbd", "pby", "buffalo", "vindicator", "avenger", "marauder", "fortress"]);
const sides = ["jp", "us"];
const finite = Number.isFinite;
const text = value => typeof value === "string" && value.length <= 256;
const id = value => text(value) && /^[a-z0-9][a-z0-9_.:-]*$/i.test(value) && !Object.hasOwn(Object.prototype, value);
const point = p => finite(p?.x) && finite(p?.y) && Math.abs(p.x) < 1000 && Math.abs(p.y) < 1000;
const list = (items, max) => Array.isArray(items) && items.length <= max;
const tick = n => Number.isInteger(n * 4) && finite(n) && n >= 0 && n <= 420;
const scalar = v => v == null || typeof v === "boolean" || text(v) || finite(v);
const record = v => v && typeof v === "object" && !Array.isArray(v);
const fields = (item, keys) => Object.fromEntries(keys.filter(k => item[k] != null).map(k => [k, item[k]]));
const validName = name => record(name) && Object.values(name).every(scalar) &&
  ["title", "label", "designation", "unitType", "observedClass", "qualifier"].every(k => name[k] == null || text(name[k]));
const optionalNumbers = (item, keys) => keys.every(k => item[k] == null || finite(item[k]));

function check(condition) {
  if (!condition) throw new Error("Invalid Midway replay");
}

export function replayTime(minutes) {
  const seconds = Math.round((270 + minutes) * 60);
  return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
    .map(n => String(n).padStart(2, "0")).join(":");
}

function validateFrame(frame, previous, v07) {
  check(tick(frame?.time) && frame.time >= previous && list(frame.ships, 16) &&
    list(frame.flights, 512) && frame.flights.length && record(frame.midwayIntel) &&
    Object.values(frame.midwayIntel).every(scalar));
  const bases = new Map(), ids = new Set();
  for (const b of frame.ships) {
    check(id(b?.id) && !ids.has(b.id) && sides.includes(b.side) && text(b.name) && point(b.pos) &&
      finite(b.hp) && finite(b.heading) && ["island", "carrier", "cruiser"].includes(b.kind) &&
      optionalNumbers(b, ["deck", "installations", "disabledUntil", "lostAt", "capacity", "aboard"]) &&
      (b.capacityUnit == null || text(b.capacityUnit)) &&
      list(b.route, 64) && b.route.every(point) && (!b.counter || validName(b.counter)));
    if (b.id === "midway") check(b.side === "us" && b.island && b.kind === "island" &&
      list(b.runways, 3) && b.runways.length === 3 && b.runways.every(finite));
    else check(!b.island && b.kind !== "island");
    ids.add(b.id);
    bases.set(b.id, b.side);
  }
  check(bases.has("midway") && [...bases.values()].includes("jp"));
  for (const g of frame.flights) {
    check(id(g?.id) && !ids.has(g.id) && aircraft.has(g.type) && sides.includes(g.side) &&
      bases.get(g.base) === g.side && validName(g.name) && text(g.name.title) &&
      Number.isInteger(g.initial) && Number.isInteger(g.count) && g.count >= 0 && g.count <= g.initial &&
      optionalNumbers(g, ["until", "lostAt", "heading", "serviceAmmo"]) &&
      (!g.counter || record(g.counter) && Object.keys(g.counter).length === 1 && validName(g.counter.part) &&
        Number.isSafeInteger(g.counter.part.index) && Number.isSafeInteger(g.counter.part.total)) &&
      (g.origin == null || bases.get(g.origin) === g.side) &&
      ["ready", "launching", "service", "air", "lost"].includes(g.state) &&
      (g.pos == null || point(g.pos)) && (g.lostPosition == null || point(g.lostPosition)) &&
      list(g.airborne, 128) && g.airborne.every(e => point(e?.pos) && (e.mapPos == null || point(e.mapPos)) &&
        (!v07 || !Object.hasOwn(e, "returning") || typeof e.returning === "boolean") &&
        finite(e.heading ?? g.heading) && finite(e.fuel) && Number.isInteger(e.count) && e.count > 0 &&
        (e.ammo == null || finite(e.ammo)) && text(e.kind)));
    ids.add(g.id);
  }
  for (const side of sides) {
    const contacts = frame.contacts?.[side];
    check(list(contacts, 1024) && contacts.every(c => id(c?.id) && ["air", "naval"].includes(c.kind) &&
      point(c.pos) && (c.mapPos == null || point(c.mapPos)) &&
      (c.lostPosition == null || point(c.lostPosition)) && tick(c.seen) && c.seen <= frame.time &&
      (c.lostAt == null || tick(c.lostAt) && c.lostAt <= frame.time) &&
      optionalNumbers(c, ["heading", "number", "assessedAt", "sunkAt", "observedLosses"]) &&
      (c.damage == null || text(c.damage)) && (c.source == null || text(c.source)) &&
      (c.observedClass == null || ["carrier", "cruiser", "vessel"].includes(c.observedClass)) &&
      (c.label == null || text(c.label)) && (c.airGroup == null || id(c.airGroup)) &&
      (c.unitType == null || aircraft.has(c.unitType) || ["carrier", "cruiser"].includes(c.unitType))));
  }
}

// Validate the whole stream before switching the displayed recording. Ignore
// standalone audit content. Even a well-formed file is not proof of an outcome.
export function validateReplay(data) {
  check(data?.version === 1 && sides.includes(data.human) &&
    !["state", "seats", "players", "history", "roomId", "chat", "notes"].some(k => Object.hasOwn(data, k)) &&
    ["jp", "us", "draw"].includes(data.results?.winner) && finite(data.results.jp) && finite(data.results.us));
  if (data.format === prototype) {
    check(Array.isArray(data.audit) && !["scenario", "definition", "saveVersion", "historyVersion"].some(k => Object.hasOwn(data, k)));
  } else {
    const s = data.scenario;
    check(data.format === format && s?.id === "midway-1942" && s.ruleset === "aeronaval.midway" &&
      [1, 2, 3, 4, 6].includes(s.version) && s.rulesVersion === Math.max(1, s.version - 1) &&
      data.definition?.schemaVersion === 1 && text(data.definition.sha256) && /^[a-f0-9]{64}$/.test(data.definition.sha256) &&
      [1, 2].includes(data.saveVersion) && data.saveVersion === data.historyVersion);
  }
  check(list(data.frames, 4096) && data.frames.length && data.frames[0]?.time === 0 && list(data.reports, 50000));
  const v07 = data.format === prototype || data.scenario.version === 6;
  let previous = 0;
  for (const frame of data.frames) {
    validateFrame(frame, previous, v07);
    previous = frame.time;
  }
  if (data.format === format) check(data.endTime === previous);
  check(data.reports.every(e => sides.includes(e?.side) && tick(e.time) && e.time <= previous &&
    text(e.key) && /^ev[A-Za-z0-9]+$/.test(e.key) && list(e.args, 32) &&
    e.args.every(v => scalar(v) || validName(v))));
  return data;
}

const contactFields = ["id", "kind", "pos", "mapPos", "label", "source", "seen", "live", "unitType",
  "observedClass", "heading", "number", "damage", "closed", "assessedAt", "sunk", "sunkAt", "eliminated",
  "observedLosses", "airGroup", "lostAt", "lostPosition"];
const shipFields = ["id", "side", "name", "kind", "island", "pos", "heading", "route", "hp", "deck",
  "installations", "runways", "disabledUntil", "lostAt", "capacity", "capacityUnit", "aboard"];
const groupFields = ["id", "side", "name", "type", "base", "origin", "home", "count", "initial", "state",
  "pos", "lostAt", "lostPosition", "serviceBlocked", "until", "airborne", "heading", "serviceAmmo", "transferDestination"];

// Keep only fields used to draw or inspect the completed battle. Contact
// handles are local to the recording, including when a ship is still unknown.
export function completedReplay(payload, seat) {
  const { game, scenario, definition, saveVersion, historyVersion } = seat;
  check(game.phase === "end" && payload.roomId === seat.roomId && payload.frames.at(-1)?.time === game.time);
  const handles = new Map();
  function handle(key) {
    if (!handles.has(key)) handles.set(key, "c-" + handles.size);
    return handles.get(key);
  }
  const frames = payload.frames.map(f => ({
    time: f.time, midwayIntel: f.midwayIntel,
    ships: f.ships.map(b => ({ ...fields(b, shipFields),
      ...(b.counter && { counter: fields(b.counter, ["designation", "formation"]) }) })),
    flights: f.flights.map(g => ({ ...fields(g, groupFields),
      ...(g.counter?.part && { counter: { part: g.counter.part } }) })),
    contacts: Object.fromEntries(sides.map(side => [side, f.contacts[side].map(c => ({
      ...fields(c, contactFields), id: handle(side + ":" + c.id),
      ...(c.airGroup && { airGroup: handle(side + ":group:" + c.airGroup) })
    }))]))
  }));
  return validateReplay({ format, version: 1, scenario, definition, saveVersion, historyVersion,
    endTime: game.time, human: game.human, results: game.results, frames, reports: payload.reports });
}

// A single, detached perspective at a time. Japan sees the printed island
// and its own assessment. It does not get the US runways or installations.
export function projectReplay(data, index, side, epoch) {
  const f = data.frames[index];
  const all = side === "all";
  check(f && (all || sides.includes(side)));
  const visible = unit => all || unit.side === side;
  const byId = units => Object.fromEntries(units.map(unit => [unit.id, unit]));
  const bases = byId(f.ships.filter(visible).map(b => fields(b, [...shipFields, "counter"])));
  const flights = byId(f.flights.filter(visible).map(g => ({
    ...fields(g, [...groupFields, "counter"]), elements: [],
    // At takeoff the standalone writer may only have a group heading.
    airborne: g.airborne.map(e => ({ ...e, heading: e.heading ?? g.heading }))
  })));
  if (side === "jp") {
    const { id, name, pos } = f.ships.find(b => b.id === "midway");
    bases.midway = { id, name, pos, side: "us", kind: "island", island: true, hp: f.midwayIntel.destroyed ? 0 : 100 };
  }
  const large = data.format === prototype || data.scenario.version === 6;
  return structuredClone({
    replay: true, phase: "end", side, epoch, version: index, revision: 0, ready: {}, capabilities: {},
    scenario: data.scenario ?? { id: "midway-1942" }, results: data.results,
    clock: { time: f.time, limitMinutes: data.frames.at(-1).time, paused: true, speeds: [], speed: 1, scale: 3 },
    map: large ? { width: 385, height: 280 } : { width: 275, height: 200 },
    bases, flights,
    contacts: all ? [] : f.contacts[side].map(c => fields(c, contactFields)),
    midwayIntel: side === "jp" ? f.midwayIntel : null,
    events: data.reports.filter(e => visible(e) && e.time <= f.time).reverse(), chat: []
  });
}
