"use strict";

(() => {
  const M = Midway;
  const { tr, groupName, contactName, unitName, setLanguage, getLanguage } = MidwayText;
  const $ = id => document.getElementById(id);
  function midwayEdition(scenario) {
    if (scenario?.id !== "midway-1942") return "";
    if (scenario.version === 5 && scenario.rulesVersion === 4) return "editionTwo";
    if (scenario.version === 4 && scenario.rulesVersion === 3) return "editionOne";
    return "";
  }
  const editionTwo = midwayEdition(MidwayIdentity.scenario) === "editionTwo";
  const extendedMapControls = editionTwo;
  const canvas = $("map");
  const ctx = canvas.getContext("2d");
  const baseOf = side => side === "us" ? "yorktown" : "akagi";
  const isBase = id => Object.hasOwn(game.bases, id);
  const roster = () => Object.values(game.flights).filter(g => g.side === game.human);
  const flightLevels = ["lowFlightLevel", "mediumFlightLevel", "highFlightLevel"];
  let fleetOrder = [], draggedBase = null;
  const bases = () => Object.values(game.bases).filter(b => b.side === game.human);
  const palette = getComputedStyle(canvas);
  const factionColor = { us: palette.getPropertyValue("--us").trim(), jp: palette.getPropertyValue("--jp").trim() };
  const contrastButton = $("map-contrast");
  const contrastKey = "midway-chart-contrast";
  let highContrast, selectionColor, oceanColor, mapInk, landColor;
  function setChartContrast(enabled) {
    highContrast = enabled;
    contrastButton.setAttribute("aria-pressed", String(enabled));
    selectionColor = enabled ? "#02080e" : palette.getPropertyValue("--selection").trim();
    oceanColor = enabled ? "#eef7f9" : palette.getPropertyValue("--ocean").trim();
    mapInk = enabled ? "#102d38" : palette.getPropertyValue("--map-ink").trim();
    landColor = enabled ? "#563816" : palette.getPropertyValue("--land").trim();
  }
  let savedContrast = false;
  try { savedContrast = localStorage.getItem(contrastKey) === "true"; } catch { /* Storage is optional. */ }
  setChartContrast(savedContrast);
  contrastButton.addEventListener("keydown", event => {
    if (event.repeat && event.key === "Enter") event.preventDefault();
  });
  contrastButton.addEventListener("click", () => {
    setChartContrast(!highContrast);
    try { localStorage.setItem(contrastKey, String(highContrast)); } catch { /* Keep the in-page setting. */ }
    if (game) renderMap();
  });
  const tabs = ["units", "contacts"];
  const referencePanels = ["controls", "help"];
  const losses = new Set(["evStrikeSunk", "evShipSunk", "evFlightDestroyed", "evStrikeDestroyedBase", "evBaseDestroyed"]);
  const combatResults = new Set(["evIntercept", "evIntercepted", "evInterceptedEscort",
    "evStrike", "evHit", "evHitClosed", "evHitRunway", "evHitDeck", "evCruiserAA"]);
  const routine = new Set(["evStart", "evFuelLoss", "evStrikeReturning", "evLaunch", "evCancelContact", "evCancelIntercept", "evLand", "evDivert", "evNoBase", "evTransferDivertFull", "evTransferDivert", "evCancelTransfer", "evFollowOrdered",
    "evEscortFuel", "evEscortDivert", "evEscortNoRecovery", "evEscortComplete"]);
  let reportFilter = null;
  const followColor = "#95561a";
  const urgentEvents = new Set(["evStrikeHolding", "evUnderIntercept", "evHitClosed", "evShipSunk", "evNoBase", "evCancelContact", "evCancelIntercept", "evCancelTransfer", "evBaseDestroyed"]);
  const urgentMinutes = 12;
  let shownUrgent, dismissedUrgent;
  const viewport = EskivoskiInterface.createMapViewport(canvas, M.MAP);
  const { camera, projection, cursorPosition, mapPosition } = viewport;
  let chart = null;
  let pan = null, dragged = false;
  let deploymentDrag = null;
  let measure = null, measurePointer = null;

  function showTab(active) {
    if (active === "units") marked = null;
    for (const tab of tabs) {
      $("pane-" + tab).hidden = tab !== active;
      $("tab-" + tab).setAttribute("aria-pressed", String(tab === active));
    }
  }
  let game, selection, mode, draft, marked, notice, paused, lastFrame, lastPanel, riskConfirmed, expanded;
  let routeRequiresStrike = false;
  let sprites = [], hoverPoint = null;
  const screen = { to: point => point, scale: 1 };
  const markerInset = 4;
  const counterZoom = 3;
  const stackPicker = $("stack-picker");
  const stackControls = new Map();
  let activeStack = null, pressedStack = null;
  const narrowMap = () => canvas.width < 600;
  const counterSizes = {
    compact: { width: 68, height: 62, padding: 5, title: 13, part: 12, base: 13 },
    narrow: { width: 104, height: 100, padding: 8, title: 18, part: 15, base: 15, clock: 14 },
    wide: { width: 112, height: 108, padding: 8, title: 19, part: 15, base: 16, clock: 15 }
  };
  const markerOffsets = [32, 54, 78, 104, 132].flatMap(distance =>
    Array.from({ length: 16 }, (_, index) => {
      const angle = index * Math.PI / 8;
      return { x: Math.cos(angle) * distance, y: Math.sin(angle) * distance };
    }));
  let searchAim = null;
  let history = [], replayIndex = null, replayCursor = null, replayView = "all";
  const ignoredScouts = new Set();
  let finalFrame = null;
  const replayFrame = () => finalFrame ?? (replayIndex === null ? null : history[replayIndex]);
  const navalWithdrawalMode = () => mode === "navalWithdrawal";
  const navalFormationMode = () => navalWithdrawalMode() ||
    mode === "navalCreate" || mode === "navalCourse" || mode === "navalJoin";
  const navalActions = { navalCreate: "create", navalCourse: "course", navalJoin: "join",
    navalWithdrawal: "withdraw", navalDissolve: "dissolve" };
  let approachTarget = null;
  const routeMode = () => mode === "coordRoute" || mode === "approach" || mode === "route" || mode === "withdrawalRoute" || navalFormationMode();
  const searchMode = () => (game.phase === "play" || game.phase === "setup") && mode === "search";
  let navalDraft;

  const profiles = {
    ...MidwayUnitArt,
    // Fixed class exemplars, identical for both viewers regardless of the actual hull.
    cvContact: MidwayUnitArt.enterprise ?? MidwayUnitArt.carrier,
    caContact: MidwayUnitArt.tone ?? MidwayUnitArt.chikuma,
    vessel: "M-12.6 -.9L0 -4.5L12.6 -.9L9 5.4H-9Z M-7.2 -2.7V-5.4H-4.5V-7.2H4.5V-5.4H7.2V-2.7L0 -4.95Z M-14.4 6.3H14.4V7.2H-14.4Z M-.9 -2.7H.9V4.5H-.9Z",
    aircraftContact: "M16 0Q15 -2 9 -2H4L-1 -16H-5L-4 -2L-12 -1L-14 -6H-16V6H-14L-12 1L-4 2L-5 16H-1L4 2H9Q15 2 16 0Z",
    cruiser: "M17 0 Q12 3.5 8 3.8 L4 3.8 4 5.2 -5 5.2 -5 3.8 -12 3.2 -16 1.4 -16-1.4 -12-3.2 -5-3.8 -5-5.2 4-5.2 4-3.8 8-3.8 Q12-3.5 17 0Z"
  };
  const deckDetails = {
    carrier: "M-11 0 H11",
    cruiser: "M-12 0 H-7 M-4-1.4 H4 V1.4 H-4Z M7 0 H12",
    island: "M-9 4 L-5 2 -2 5 M4 6 L9 6 7 2Z"
  };
  const paths = Object.fromEntries(Object.entries(profiles).map(([name, shape]) => [name, new Path2D(shape)]));
  const detailPaths = Object.fromEntries(Object.entries(deckDetails).map(([name, shape]) => [name, new Path2D(shape)]));
  const japaneseShipNames = { akagi: "Akagi", kaga: "Kaga", soryu: "Sōryū", hiryu: "Hiryū", tone: "Tone", chikuma: "Chikuma" };
  const americanShipNames = { enterprise: "Enterprise", hornet: "Hornet", yorktown: "Yorktown" };
  const shipIcon = (kind, id) => kind === "carrier" && Object.hasOwn(americanShipNames, id) ? id :
    (kind === "carrier" || kind === "cruiser") && Object.hasOwn(japaneseShipNames, id) ? id : kind;
  const reconMark = { x: 14.5, y: -14.5, radius: 2.5 };
  const profileFor = type => type === "sbdScout" ? "sbd" : type === "kateScout" ? "kate" : type;
  const silhouetteSizes = new Map();

  function mapIconScale(type, extent, fallback) {
    const shape = profileFor(type);
    if (!extent || !paths[shape]) return fallback;
    if (!silhouetteSizes.has(shape)) {
      const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      const path = document.createElementNS(svg.namespaceURI, "path");
      svg.style.cssText = "position:absolute;visibility:hidden;width:0;height:0";
      path.setAttribute("d", profiles[shape]);
      svg.append(path);
      document.body.append(svg);
      const { width, height } = path.getBBox();
      svg.remove();
      silhouetteSizes.set(shape, Math.max(width, height));
    }
    return extent / silhouetteSizes.get(shape);
  }

  function iconMarkup(type, cssClass = "", counter = false) {
    const shape = counter ? type : profileFor(type);
    const profile = profiles[shape];
    const drawing = type === "unknownTrack" ? '<text x="0" y="12" text-anchor="middle" fill="currentColor" font-size="32" font-weight="bold">?</text>' :
      profile ? '<path fill="currentColor"' + (shape === "vessel" ? ' fill-rule="evenodd"' : "") + ' d="' + profile + '"/>' +
      (!counter && deckDetails[shape] ? '<path class="icon-detail" d="' + deckDetails[shape] + '"/>' : "") :
      '<circle r="7" fill="none" stroke="currentColor" stroke-width="2"/><circle r="2" fill="currentColor"/>';
    const marker = M.TYPES[type]?.scout
      ? '<circle cx="' + reconMark.x + '" cy="' + reconMark.y + '" r="' + reconMark.radius + '" fill="none" stroke="currentColor" stroke-width="1.9"/>'
      : "";
    const viewBox = counter && !M.TYPES[type] && type !== "island" ? "-18 -9 36 18" : "-18 -18 36 36";
    return '<svg class="unit-icon ' + cssClass + '" viewBox="' + viewBox + '" aria-hidden="true" focusable="false">' + drawing + marker + '</svg>';
  }

  function aircraftReferenceLabel(type) {
    const names = { kate: "Kate", kateScout: "Kate", sbd: "Dauntless", sbdScout: "Dauntless" };
    const name = names[type] ?? unitTypeLabel(type);
    return M.TYPES[type]?.scout && Object.hasOwn(names, type)
      ? name + " " + (getLanguage() === "es" ? (type === "sbdScout" ? "Exp" : "Expl") : tr("scoutVariantShort"))
      : name;
  }

  function aircraftReferenceMarkup(type, wrapper = "span") {
    return '<' + wrapper + ' class="legend-unit">' + iconMarkup(type) + esc(aircraftReferenceLabel(type)) + '</' + wrapper + '>';
  }

  function displayedBase(id) {
    const replay = replayFrame();
    return replay ? replay.ships.find(base => base.id === id) : game.bases[id];
  }

  function counterText(counter) {
    const part = counter.part;
    return {
      name: unitName(counter.designation),
      assignment: unitName(displayedBase(counter.assignmentId)?.name) || counter.formation || "",
      part: part ? (part.sparse ? String(part.index) : part.index + "/" + part.total) : ""
    };
  }

  const partLabel = part => part.sparse ? tr("counterPartNumber", part.index) : tr("counterPart", part.index, part.total);

  // These timers describe facility and sortie preparation in the active view.
  // In particular, "until" can survive takeoff and is not a return deadline.
  function counterCountdown(unit, spoken = false) {
    const replay = replayFrame();
    const view = replay || game;
    const side = replay ? replayView : game.human;
    if ((side !== "all" && unit.side !== side) || !Number.isFinite(view.time) || (!replay && game.phase !== "play")) return "";
    let key, deadline;
    if (unit.kind) {
      if (!(unit.hp > 0) || !(unit.island ? unit.installations > 0 : unit.deck > 0) || M.facility(view, unit)) return "";
      key = unit.island ? "counterRunway" : "counterDeck";
      deadline = unit.disabledUntil;
    } else {
      if (unit.state === "air" || unit.state === "lost") return "";
      const base = displayedBase(unit.base);
      if (!base || base.side !== unit.side || !(base.hp > 0)) return "";
      if (unit.state === "service" && !(replay ? unit.serviceBlocked : M.serviceBlocked(view, base))) {
        key = "counterService";
        deadline = unit.until;
      } else if (unit.state === "launching" && M.facility(view, base)) {
        key = "counterLaunch";
        deadline = unit.until;
      } else if (unit.state === "ready" && unit.sorties === 0) {
        key = "counterAvailable";
        deadline = unit.firstLaunchAt;
      }
    }
    if (!Number.isFinite(deadline) || deadline <= view.time) return "";
    const seconds = Math.ceil((deadline - view.time) * 60 - 1e-6);
    if (seconds <= 0) return "";
    const minutes = Math.floor(seconds / 60), remainder = fmt(seconds % 60);
    return tr(key, spoken ? tr("minutesSeconds", minutes, remainder) : fmt(minutes) + ":" + remainder);
  }

  function counterLabel(unit, { name, assignment, part }) {
    const { counter } = unit;
    return [name, part && partLabel(counter.part),
      assignment && tr("counterAssignment", assignment), counterCountdown(unit, true)].filter(Boolean).join(" · ");
  }

  function counterMarkup(unit, type, inSelection = false) {
    const counter = unit.counter;
    if (!counter) return iconMarkup(type);
    const text = counterText(counter);
    const { name, assignment, part } = text;
    const printed = !unit.kind;
    const baseCode = unitName(displayedBase(counter.assignmentId)?.counter?.designation);
    const footer = baseCode && baseCode.length <= assignment.length ? baseCode : assignment;
    const label = counterLabel(unit, text);
    const { face, ink } = counter.profile;
    const countdown = inSelection && printed && counterCountdown(unit);
    return '<span class="unit-counter' + (printed ? ' printed-counter' : '') + '" role="img" aria-label="' + esc(label) +
      '" title="' + esc(label) + '" style="--counter-face:' + esc(face) + ';--counter-ink:' + esc(ink) + '">' +
      '<span class="counter-heading' + (name.length > (part ? 4 : 5) ? ' long-label' : '') + '"><b>' + esc(name) + '</b>' +
      (part ? '<span class="counter-part">' + esc(part) + '</span>' : "") + '</span>' +
      iconMarkup(unit.island ? "island" : counter.silhouetteKey, "", true) +
      '<span class="counter-assignment' + (footer.length > 6 ? ' long-label' : '') +
      '" title="' + esc(assignment) + '">' + esc(footer) + '</span></span>' +
      (countdown ? '<span class="counter-status-time" aria-hidden="true">' + esc(countdown) + '</span>' : "");
  }

  const aircraftBySide = {
    us: ["wildcat", "sbd", "sbdScout", "tbd", "pby", "buffalo", "vindicator", "avenger", "marauder", "fortress"],
    jp: ["zero", "val", "kate", "kateScout", "d4y", "e13a"]
  };

  function airIconScale(type) {
    if (M.TYPES[type].fighter) return .80;
    if (["fortress", "marauder", "pby"].includes(type)) return .96;
    if (M.TYPES[type].role === "Torpedero" || type === "kateScout") return .88;
    return .86;
  }

  function scoutOffset(scale) {
    return Math.max(reconMark.x * scale, (17 * scale + reconMark.radius + 2) / Math.SQRT2);
  }

  function paintIcon(type, p, heading, color, scale = 1, outline = oceanColor) {
    const shape = profileFor(type);
    const path = paths[shape];
    if (!path) return;
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(heading);
    ctx.scale(scale, scale);
    ctx.strokeStyle = outline;
    ctx.lineJoin = "round";
    ctx.lineWidth = 1.5 / scale;
    ctx.fillStyle = color;
    ctx.stroke(path);
    ctx.fill(path);
    if (detailPaths[shape]) {
      ctx.lineWidth = 1.6 / scale;
      ctx.stroke(detailPaths[shape]);
    }
    ctx.restore();
    if (M.TYPES[type]?.scout) {
      ctx.save();
      ctx.beginPath();
      // Keep the marker clear of the largest rotated silhouette and its outline.
      const offset = scoutOffset(scale);
      ctx.arc(p.x + offset, p.y - offset, reconMark.radius, 0, Math.PI * 2);
      ctx.fillStyle = oceanColor;
      ctx.fill();
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.2;
      ctx.stroke();
      ctx.restore();
    }
  }

  const fmt = value => String(Math.floor(value)).padStart(2, "0");
  const startMinutes = 4 * 60 + 30;
  const dayMinutes = 24 * 60;
  const time = value => {
    const minutes = (startMinutes + value) % dayMinutes;
    return fmt(minutes / 60) + ":" + fmt(minutes % 60);
  };
  const meetingTime = minutes => {
    const seconds = Math.ceil(minutes * 60);
    return time(seconds / 60) + ":" + fmt(seconds % 60);
  };
  const timer = value => tr("minutes", Math.max(0, Math.ceil(value)));
  const fuelAmount = value => M.distanceFuel
    ? tr("equivalentMiles", Math.max(0, Math.floor(value * 10) / 10)) : timer(value);
  function rearmTimer(value) {
    if (value > 5) return timer(value);
    const seconds = Math.max(0, Math.ceil(value * 60 - 1e-6));
    return tr("minutesSeconds", Math.floor(seconds / 60), String(seconds % 60).padStart(2, "0"));
  }
  const compass = angle => String((Math.round(angle * 180 / Math.PI + 450) % 360)).padStart(3, "0") + "°";
  const esc = value => String(value).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
  const first = () => [...selection][0];
  const selectedGroups = () => [...selection].map(id => game.flights[id]).filter(Boolean);
  const selectedShips = () => [...selection].map(id => game.bases[id]).filter(Boolean);
  const hasSelectedScout = groups => groups.some(g => M.TYPES[g.type].scout && g.state !== "lost");
  const plottingAirWave = (groups = selectedGroups()) => !hasSelectedScout(groups) &&
    groups.filter(g => g.count > 0 && !M.strikeNeedsContact(game, g) &&
      (g.state !== "air" || g.elements.length === 1 && g.elements[0].status === "air" &&
        !M.inCombat(g))).length > 1;
  const movableShip = id => game.bases[id]?.side === game.human && game.bases[id].hp > 0 && !game.bases[id].island;

  function navalSelection() {
    // The live view only exposes operational groups when organization and
    // grouping are both enabled. taskForces can be absent until the first creation.
    if (!Array.isArray(game.operationalGroups) || game.phase !== "play" || replayFrame() ||
        room.waitingForResume || !selection.size || ![...selection].every(movableShip)) return null;
    const forces = (game.taskForces ?? []).filter(force =>
      force.side === game.human && force.memberIds.some(id => selection.has(id)));
    const free = [...selection].filter(id => !forces.some(force => force.memberIds.includes(id)));
    return { forces, free };
  }

  function navalOptions(selected) {
    if (!selected) return [];
    const { forces, free } = selected;
    if (!forces.length && free.length >= 2) return ["navalCreate"];
    if (forces.length !== 1) return [];
    return free.length ? ["navalJoin"] : ["navalCourse", "navalWithdrawal", "navalDissolve"];
  }

  function currentNavalDraft() {
    if (!navalDraft || navalDraft.epoch !== room.epoch) return null;
    const selected = navalSelection();
    if (!navalOptions(selected).includes(mode)) return null;
    const force = selected.forces[0];
    if (force?.number !== navalDraft.number || selected.free.length !== navalDraft.free.length ||
        selected.free.some(id => !navalDraft.free.includes(id))) return null;
    return selected;
  }
  const followScouts = () => game.phase === "play" && (!mode || mode === "follow") ?
    selectedGroups().filter(g => M.TYPES[g.type].scout && g.state === "air") : [];
  function selectedWaveMember() {
    const strike = selectedGroups().filter(M.isWaveMember);
    return strike.length && strike.every(g => g.package === strike[0].package) ? strike[0] : null;
  }
  const selectedCruiser = () => selection.size === 1 ? game.bases[first()] : null;
  const canShadowContact = c => M.canShadow(game, selectedCruiser(), c.id);
  const waveNumber = g => g?.package ?? g?.order?.escortPackage;
  const selectedReturnWave = () => {
    const groups = selectedGroups();
    const wave = waveNumber(groups[0]);
    return wave != null && groups.every(g => waveNumber(g) === wave) &&
      M.waveReturnGroups(game, game.human, wave).length ? wave : null;
  };
  const age = c => game.time - c.seen;
  const liveSightings = () => M.visibleContacts(Object.values(game.intel[game.human]), game.time);
  // Older saves can include expired naval tracks. Use the frame clock when rewinding.
  const replaySightings = frame => M.visibleContacts(frame.contacts[replayView] ?? [], frame.time);

  // Resolve only reported information. Live IDs are opaque and replay IDs
  // must never become an identification shortcut on a side's chart.
  const namedHull = new Map(Object.entries({ ...japaneseShipNames, ...americanShipNames })
    .map(([key, name]) => [name, key]));
  function contactSymbol(c, now) {
    const elapsed = Math.max(0, now - c.seen) / M.contactMinutes(c.kind);
    const percent = Math.max(1, Math.round(100 * (1 - elapsed)));
    const freshness = { percent, opacity: 1 - .7 * elapsed, saturation: 1 - .75 * elapsed };
    if (c.kind === "air") return { ...freshness, name: contactName(c), icon: c.unitType || "aircraftContact" };
    const category = c.unitType ?? c.observedClass;
    if (c.label) return { ...freshness, name: unitName(c.label), icon: namedHull.get(c.label) ?? category ?? "vessel" };
    if (category === "carrier" || category === "cruiser") {
      return { ...freshness, name: tr(category), title: category === "carrier" ? "CV" : "CA",
        icon: category === "carrier" ? "cvContact" : "caContact" };
    }
    if (category === "vessel" || c.source === "visual") return { ...freshness, name: tr("vessel"), icon: "vessel" };
    return { ...freshness, name: tr("unknownTrack"), icon: "unknownTrack" };
  }

  function sightingContents(c, now, status) {
    const active = !c.fixed && !c.sunk && !c.eliminated;
    const symbol = active ? contactSymbol(c, now) : { name: contactName(c), icon: shipIcon(c.unitType, c.id) };
    const card = editionTwo && active
      ? '<span class="track-card" aria-hidden="true">' + iconMarkup(symbol.icon) +
        '<small>' + esc(time(c.seen)) + '</small></span>' : iconMarkup(symbol.icon);
    return '<span class="unit-label">' + card + esc(symbol.name) +
      '</span><span class="state">' + esc(status) + (active ? ' · ' + symbol.percent + '%' : '') + '</span>';
  }

  // The full replay uses deployment IDs. Keep them out of the side's
  // contact buttons, including before a sighting is identified.
  const replayContactKeys = new Map();
  function replayContactKey(contact) {
    const identity = JSON.stringify([replayView, contact.id, contact.label]);
    if (!replayContactKeys.has(identity)) replayContactKeys.set(identity, "sighting-" + replayContactKeys.size);
    return replayContactKeys.get(identity);
  }

  function renderSightings(reference, rows) {
    // The fixed airfield remains available even without a single observation.
    updateHTML($("contacts"), reference +
      '<div id="contact-list" class="contacts" role="group" aria-labelledby="tab-contacts">' + rows + '</div>' +
      (rows ? "" : '<span class="empty">' + esc(tr("noContacts")) + '</span>'));
  }

  const message = (key, ...args) => () => tr(key, ...args);

  // Compare only successive private snapshots, never full replay tracks.
  const alarmButton = $("detection-alarm");
  let alarmAudio, alarmSide;
  const echoes = new Set();
  function showAlarm() {
    alarmButton.hidden = !editionTwo || !game || game.phase !== "play" || Boolean(replayFrame());
    alarmButton.disabled = typeof AudioContext !== "function";
    alarmButton.setAttribute("aria-pressed", String(Boolean(alarmSide && alarmSide === game?.human)));
    if (game) alarmButton.title = tr("detectionAlarm") + " · " + tr(game.human);
  }
  function disableAlarm() {
    for (const tone of echoes) tone.stop();
    echoes.clear();
    alarmSide = null;
    showAlarm();
  }
  alarmButton.addEventListener("click", async () => {
    if (alarmSide) return disableAlarm();
    try {
      alarmAudio ??= new AudioContext();
      alarmSide = game.human;
      showAlarm();
      await alarmAudio.resume();
    } catch { disableAlarm(); }
  });
  window.addEventListener("pagehide", disableAlarm);
  function checkDetection(previous) {
    if (!alarmSide || game.human !== alarmSide || previous.human !== alarmSide ||
        previous.phase !== "play" || game.phase !== "play" || replayFrame() ||
        game.time < previous.time || alarmAudio.state !== "running" || echoes.size) return;
    const key = c => c.airGroup ?? c.id;
    const known = new Set(M.visibleContacts(Object.values(previous.intel[alarmSide]), previous.time)
      .filter(c => !c.sunk && !c.eliminated).map(key));
    if (!liveSightings().some(c => c.live && !c.sunk && !c.eliminated && !known.has(key(c)))) return;
    for (const delay of [0, .28]) {
      const start = alarmAudio.currentTime + delay;
      const tone = alarmAudio.createOscillator(), gain = alarmAudio.createGain();
      tone.frequency.value = 880;
      gain.gain.setValueAtTime(0, start);
      gain.gain.linearRampToValueAtTime(.09, start + .012);
      gain.gain.exponentialRampToValueAtTime(.0001, start + .23);
      tone.connect(gain).connect(alarmAudio.destination);
      echoes.add(tone);
      tone.onended = () => { echoes.delete(tone); tone.disconnect(); gain.disconnect(); };
      tone.start(start);
      tone.stop(start + .24);
    }
  }

  function init(view) {
    chart = MidwayChart.create(room.scenario?.id, MidwayUnitConfiguration.map);
    historicalInsetDialog.close();
    historicalInsetButton.hidden = !extendedMapControls || !historicalInset;
    game = view;
    $("japanese-reserve-help").hidden = !MidwayUnitConfiguration.japaneseReserveHelp ||
      room.mode === "pvp" || view.human !== "us";
    clearMapStatus();
    resetChat();
    history = [];
    replayContactKeys.clear();
    fleetOrder = bases().map(b => b.id);
    draggedBase = null;
    measure = measurePointer = null;
    ignoredScouts.clear();
    finalFrame = null;
    replayIndex = replayCursor = null;
    $("tab-contacts").hidden = false;
    $("pane-log").hidden = false;
    reportFilter = null;
    setReportFiltersOpen(false);
    selection = new Set([baseOf(game.human)]);
    setSelectionExpanded(true);
    searchAim = null;
    shownUrgent = dismissedUrgent = null;
    expanded = new Set([baseOf(game.human), game.human === "us" ? "midway" : "tone"]);
    mode = null; draft = []; marked = null; notice = null; paused = room.paused;
    lastFrame = performance.now(); lastPanel = 0; riskConfirmed = false;
    $("multi").checked = false;
    rememberSelection(true);
    showTab("units");
    renderPanels();
    renderMap();
    describeMap();
  }

  function transferStatus(g) {
    const base = game.bases[g.order.target];
    const label = tr(base.island ? "transferTarget" : "transferCarrier", base.name);
    if (!M.aircraftCapacity || base.kind !== "carrier") return label;
    const inbound = g.state === "air" ? g.elements.filter(e =>
      e.status === "air" && e.kind === "transfer" && !e.returning && e.target === base.id)
      .reduce((sum, e) => sum + e.count, 0) : g.count;
    return M.aboard(game, base) + inbound > M.carrierCapacity(base)
      ? label + " · " + tr("deckSpaceWarning", base.name) : label;
  }

  function status(g) {
    if (g.order?.coordination && g.state !== "air") return tr("coordTakeoff") + " " + meetingTime(g.order.launchAt);
    if (g.order?.coordination && g.elements.some(e => e.kind === "rendezvous" && !e.returning &&
        e.posOrder && M.distance(e.pos, e.posOrder) <= 1.5)) return tr("coordHolding");
    if (game.phase === "setup" && g.opening) return tr("airAtStart");
    if (g.firstLaunchAt > game.time && g.sorties === 0) return tr("availableAt", time(g.firstLaunchAt));
    if (g.state === "lost") return tr("lostUnit");
    if (g.state === "service") {
      if (M.serviceBlocked(game, game.bases[g.base])) return tr("serviceBlocked");
      const service = tr(g.order ? "queued" : "rearming", rearmTimer(g.until - game.time));
      return g.order?.kind === "transfer" ? transferStatus(g) + " · " + service : service;
    }
    if (g.state === "launching") {
      const b = game.bases[g.base];
      if (b.island && !M.facility(game, b)) return tr("runwayQueueClosed");
      const departure = tr(g.until > g.launchReadyAt ? "runwayQueue" : "launching", timer(g.until - game.time));
      return g.order?.kind === "transfer" ? transferStatus(g) + " · " + departure : departure;
    }
    if (g.state === "ready" && g.order?.kind === "transfer") return transferStatus(g) + " · " + tr("orderQueued");
    if (g.state === "ready") return tr(g.order ? "orderQueued" : "ready");
    const airborne = g.elements.filter(e => e.status === "air");
    if (M.inCombat(g)) {
      const opponents = new Set();
      for (const e of airborne) {
        for (const id of e.opponents ?? []) {
          const contact = game.intel[g.side][id];
          if (contact) opponents.add(contactName(contact));
        }
      }
      return opponents.size ? tr("engagedWith", [...opponents].join(", ")) : tr("engaged");
    }
    if (airborne.every(e => e.returning)) {
      const legs = airborne.map(e => M.reachable(game, g, e));
      if (legs.some(leg => !leg)) return tr(M.isFloatplane(g.type) ? "noRecoveryBase" : "returnCritical");
      if (legs.some((leg, i) => !M.facility(game, leg.b) && M.distance(airborne[i].pos, leg.b.pos) <= 4)) return tr("holding");
      const eta = timer(Math.max(...legs.map(leg => leg.eta)));
      const diverted = legs.find(leg => leg.b.id !== (g.transferDestination || g.home));
      return diverted ? tr("diverting", diverted.b.name) + " · " + eta : tr("returning") + " · " + eta;
    }
    if (airborne.some(e => e.kind === "orbit" && !e.returning)) return tr("holdingOrders");
    if (airborne.some(e => !e.returning) && airborne.every(e => e.returning || e.orbitSince != null)) return tr(M.TYPES[g.type].fighter ? "fighterOrbit" : "orbiting");
    if (g.order?.kind === "attack") {
      const contact = game.intel[g.side][g.order.target];
      if (g.order.target === "midway") return tr("attackingTarget", game.bases.midway.name);
      if (contact?.live && contact.label) return tr("attackingCarrier", contact.label);
      return tr("attacking");
    }
    if (g.order?.kind === "transfer") return transferStatus(g);
    if (g.order?.kind === "follow") {
      const target = game.intel[g.side][g.order.target];
      const assigned = airborne.filter(e => e.kind === "follow" && !e.returning && e.target === target?.id);
      const observing = assigned.filter(e => M.scoutSeesContact(g, e, target));
      if (target && assigned.length) {
        if (airborne.length === 1) return tr(observing.length ? "trackingTarget" : "reacquiringTarget", contactName(target));
        return tr(observing.length ? "trackingPairs" : "reacquiringPairs",
          observing.length || assigned.length, airborne.length, contactName(target));
      }
      return tr(airborne.some(e => e.kind === "search" && !e.returning) ? "searching" : "airborne");
    }
    const state = { search: "searching", escort: "escorting", follow: "tracking",
      patrol: "patrolling", intercept: "intercepting", transfer: "transferring" };
    return tr(state[g.order?.kind] || "airborne");
  }

  function updateHTML(node, html) {
    if (node._markup === html) return;
    const active = document.activeElement;
    const held = node.contains(active) && active?.dataset.key;
    const scroll = node.scrollTop;
    node._markup = html;
    node.innerHTML = html;
    node.scrollTop = scroll;
    if (held) {
      const replacement = [...node.querySelectorAll("button")].find(button => button.dataset.key === held);
      if (replacement) replacement.focus({ preventScroll: true });
      else if (node.id === "actions" && held === "undo") {
        node.querySelector('[data-key="waypoint-coordinates"]')?.focus({ preventScroll: true });
      } else if (node.id === "actions" && held === "back") {
        const route = node.querySelector('[data-key="route"],[data-key="bearing"],[data-key="withdrawalRoute"]');
        if (route && !route.disabled) route.focus({ preventScroll: true });
      }
      // Another tab can reunite the part currently focused in the fleet.
      else if (node === fleet) $("tab-units").focus();
    }
  }

  function replayTime(value) {
    return time(value) + ":" + fmt((value % 1) * 60);
  }

  function renderPanels() {
    if ((navalFormationMode() || mode === "navalDissolve") && !currentNavalDraft()) {
      mode = null; draft = []; navalDraft = null; notice = message("onlineStateChanged");
    }
    showAlarm();
    showStrikes();
    rememberSelection();
    const organizing = organizationDialog.open || document.activeElement?.dataset.key === "organization";
    if (organizationDialog.open) checkOrganization();
    const replay = replayFrame();
    $("clock").textContent = replay ? replayTime(replay.time) : time(game.time);
    $("replay-controls").hidden = !replay || Boolean(finalFrame && !INTERNAL_REPLAY);
    for (const id of ["replay-speed", "replay-play", "replay-position", "replay-time"]) {
      $(id).hidden = Boolean(finalFrame);
    }
    $("export-replay").hidden = !INTERNAL_REPLAY || game.phase !== "end" || !history.length;
    $("replay-toggle").hidden = !INTERNAL_REPLAY || Boolean(finalFrame);
    $("report-title").textContent = tr("reports");
    if (replay) $("urgent-report").hidden = true;
    $("close-selection").hidden = selection.size === 0;
    $("search-coverage").hidden = !searchMode();
    $("setup").hidden = game.phase !== "setup";
    $("end").hidden = game.phase !== "end";
    renderRoom();
    if (game.phase === "end") {
      const r = game.results;
      updateHTML($("result"), '<p class="result">' + (r.winner === "draw" ? tr("draw") : tr("victory", tr(r.winner))) +
        '</p><p class="small">' + tr("us") + ' ' + r.us + ' · ' + tr("jp") + ' ' + r.jp + '</p>' +
        (r.decidedByObjectives ? '<p class="small">' + tr("objectiveResult") + '</p>' : ""));
      $("replay-toggle").textContent = tr(replay ? "replayClose" : "replayOpen");
      $("replay-toggle").setAttribute("aria-expanded", String(Boolean(replay)));
      $("replay-toggle").setAttribute("aria-disabled", String(replayLoading));
    }
    if (replay && !finalFrame) {
      const position = $("replay-position");
      position.max = history.length - 1;
      position.value = replayIndex;
      const label = replayTime(replay.time);
      if (position.getAttribute("aria-valuetext") !== label) position.setAttribute("aria-valuetext", label);
      if ($("replay-time").textContent !== label) $("replay-time").textContent = label;
      $("replay-play").textContent = tr(replayCursor === null ? "replayPlay" : "pause");
    }
    const instructions = {
      coordTarget: "mapAttack", coordRoute: "coordApproach", plotAttack: "mapAttack", approach: "mapApproach",
      route: plottingAirWave() ? "mapAirWaveRoute" : "mapRoute", withdrawalRoute: "mapAirWaveWithdrawal",
      search: "mapSearchRoute", bearing: "mapBearing", heading: "mapHeading", retarget: "mapAttack",
      navalCreate: "navalMeetingRoute", navalCourse: "navalMeetingRoute", navalJoin: "navalMeetingRoute",
      navalWithdrawal: "navalWithdrawalHelp", navalDissolve: "navalDissolveHelp",
      attack: "mapAttack", intercept: "mapIntercept", escort: "mapEscort", transfer: "mapTransfer", follow: "mapFollow", shadow: "mapShadow"
    };
    const selectedName = unitName(game.bases[first()]?.name) || groupName(game.flights[first()]?.name) || tr(game.human);
    $("map-mode").textContent = game.phase === "setup" ? (mode ? tr(instructions[mode]) : tr("mapSetup", selectedName)) :
      replay ? tr(finalFrame ? "finalInspection" : "replayMap", tr(replayView === "all" ? "fullReplay" : replayView)) :
      game.phase === "end" ? tr("mapEnd") : mode ? tr(instructions[mode]) :
      paused ? tr("mapPaused") : tr("mapPlay", tr(game.human));
    const visibleSide = unit => replayView === "all" || unit.side === replayView;
    const active = replay ? replay.flights.filter(visibleSide) : roster();
    const selectedAircraft = active.filter(unit => selection.has(unit.id) && unit.counter);
    updateHTML($("selected-aircraft"), selection.size > 1 ? selectedAircraft.map(unit =>
      '<li>' + counterMarkup(unit, unit.type, true) + '</li>').join("") : "");
    $("selected-aircraft").hidden = selection.size < 2 || !selectedAircraft.length;
    showUnitParts(active);
    const ships = finalFrame && replayView === game.human
      ? fleetOrder.map(id => finalFrame.ships.find(b => b.id === id))
      : replay ? replay.ships.filter(visibleSide) : fleetOrder.map(id => game.bases[id]);
    let fleetMarkup = "";
    const mapReturn = id => extendedMapControls && selection.size === 1 && selection.has(id)
      ? '<button type="button" class="map-return" data-key="return-map" aria-controls="map">' + esc(tr("backToMap")) + '</button>' : "";
    for (const [index, b] of ships.entries()) {
      const list = active.filter(g => g.base === b.id);
      const stateTime = replay?.time ?? game.time;
      const unavailable = !M.facility(replay || game, b);
      const desc = b.hp <= 0 ? tr(b.island ? "baseDestroyed" : "sunk") :
        unavailable ? tr("disabled") + " · " + timer(b.disabledUntil - stateTime) :
          b.island ? tr("openRunways", M.runwayCount(b)) + (b.installations <= 0 ? " · " + tr("serviceBlocked") : "") : tr(b.kind);
      const occupancy = !replay && M.aircraftCapacity && b.kind === "carrier" && b.hp > 0
        ? " · " + tr("carrierOccupancy", M.aboard(game, b), M.carrierCapacity(b)) : "";
      const show = expanded.has(b.id);
      fleetMarkup += '<div class="base-row"' + (replay ? "" : ' draggable="true" data-base="' + esc(b.id) + '"') + '><button type="button" class="base-button' + (b.island ? " land-marker" : "") + '" data-faction="' + b.side + '" data-key="' + esc(b.id) + '" aria-pressed="' + selection.has(b.id) +
        '"><span class="unit-label">' + counterMarkup(b, shipIcon(b.kind, b.id)) + '<span class="base-name">' +
        esc(unitName(b.name)) + '</span></span><span class="state' + (b.hp <= 0 ? ' danger' : '') + '">' + desc + esc(occupancy) + '</span></button>';
      fleetMarkup += mapReturn(b.id);
      const rosterLabel = list.length + (show ? " −" : " +");
      fleetMarkup += '<button type="button" data-key="expand-' + esc(b.id) + '" class="base-toggle" aria-expanded="' + show +
        '" aria-label="' + esc(rosterLabel + " · " + tr(show ? "collapseGroups" : "expandGroups", b.name)) + '">' + rosterLabel + '</button>';
      if (extendedMapControls && !replay && selection.size === 1 && selection.has(b.id) && ships.length > 1) {
        const move = (direction, key, limit) => '<button type="button" data-key="reorder-' + (direction < 0 ? "up" : "down") +
          '" aria-disabled="' + limit + '" aria-label="' + esc(tr(key, unitName(b.name))) + '">' +
          (direction < 0 ? "↑" : "↓") + '</button>';
        fleetMarkup += '<div class="base-order">' + move(-1, "baseMoveUp", index === 0) +
          move(1, "baseMoveDown", index === ships.length - 1) + '</div>';
      }
      fleetMarkup += '</div>';
      if (!show) continue;
      for (const g of list) {
        const state = replay ? tr(g.state === "air" ? "airborne" : g.state === "lost" ? "lostUnit" : g.serviceBlocked ? "serviceBlocked" : g.state === "service" ? "rearming" : "replayOnBase", rearmTimer(g.until - replay.time)) : status(g);
        const wave = replay ? "" : flightWave(g)?.label;
        const waveLabel = wave ? ' <small class="wave-label">' + esc(wave) + '</small>' : "";
        fleetMarkup += '<button type="button" class="flight-button" data-faction="' + g.side + '" data-key="' + esc(g.id) + '" aria-pressed="' + selection.has(g.id) +
          '"><span class="group-name unit-label">' + counterMarkup(g, g.type) + '<span class="flight-name">' + esc(groupName(g.name)) + waveLabel + '</span></span><span class="state' +
          (state === tr("returnCritical") || state === tr("noRecoveryBase") || g.state === "lost" ? " danger" : "") + '">' + g.count + "/" + g.initial + " · " + esc(state) + "</span></button>";
        fleetMarkup += mapReturn(g.id);
      }
    }
    if (!draggedBase) updateHTML($("fleet"), fleetMarkup);
    if (replay) {
      const reports = finalFrame && !INTERNAL_REPLAY ? game.events[game.human] :
        replayData.reports.filter(item => item.time <= replay.time &&
          (replayView === "all" || item.side === replayView)).slice(-50).reverse();
      renderReports(reports, replayView);
      const detail = $("contact-detail");
      detail.hidden = replayView !== "jp";
      updateHTML(detail, replayView === "jp" ? esc(tr("estimatedInstallations", replay.midwayIntel.installations) +
        " · " + runwayStatus(replay.midwayIntel)) : "");
      if (replayView !== "all") {
        const contacts = [...distinctContacts(replaySightings(replay))];
        const island = replayView === "jp" ? '<button type="button" class="land-marker" data-key="midway" aria-pressed="' +
          (marked === "midway") + '">' + esc(unitName(game.bases.midway.name)) + '</button>' : "";
        renderSightings(island, contacts.map(c => {
          const state = c.sunk ? tr("sunkAt", time(c.sunkAt)) : c.eliminated ? tr("eliminatedContact") :
            c.live ? tr(c.source === "radar" ? "radar" : "visual") : tr("lastKnownAt", time(c.seen));
          const style = c.sunk || c.eliminated ? "sunk-contact" : c.live ? "" : "stale";
          return '<button type="button" class="' + style + '" data-key="' + replayContactKey(c) + '" aria-pressed="' + (marked === c.id) +
            '">' + sightingContents(c, replay.time, state) + '</button>';
        }).join(""));
      } else updateHTML($("contacts"), "");
      const ship = ships.find(b => b.id === first());
      const flight = active.find(g => g.id === first());
      renderSelectionTitle(unitName(ship?.name) || (flight ? groupName(flight.name) : tr("ordersPane")), ship ?? flight);
      showSelectionDetail(ship ?
        (ship.hp <= 0 ? tr(ship.island ? "baseDestroyed" : "sunk") : tr(ship.island ? "facilities" : "hull", Math.ceil(ship.island ? M.installationsPercent(ship) : ship.hp))) :
        flight ? [tr(flight.state === "air" ? "airborne" : flight.state === "lost" ? "lostUnit" :
          flight.serviceBlocked ? "serviceBlocked" : flight.state === "service" ? "rearming" : "replayOnBase",
          rearmTimer(flight.until - replay.time)), ...flightObservations(flight, flight.airborne, replay.time)] :
          tr("selectUnit"), flight);
      $("feedback").hidden = true;
      updateHTML($("actions"), "");
      return;
    }
    const contacts = [...distinctContacts(liveSightings())].sort((a, b) =>
      Number(Boolean(a.sunk || a.eliminated)) - Number(Boolean(b.sunk || b.eliminated)) || Number(b.live) - Number(a.live) ||
      (a.kind === b.kind ? b.seen - a.seen : a.kind === "naval" ? -1 : 1));
    const island = { id: "midway", label: game.bases.midway.name, unitType: "island", fixed: true };
    const scouts = followScouts();
    const row = c => {
      const subtitle = c.fixed ? (game.human === "jp" ? runwayStatus(game.midwayIntel) : tr("island")) :
        c.sunk ? tr("sunkAt", time(c.sunkAt ?? c.seen)) : c.eliminated ? tr("eliminatedContact") : c.live ? tr(c.source === "radar" ? "radar" : "visual") :
        tr("lostContact", timer(Math.floor(age(c))));
      const trackable = c.kind === "naval" && c.live &&
        (mode === "shadow" ? canShadowContact(c) : scouts.some(g => M.canFollow(game, g, c.id)));
      const style = c.fixed ? (game.human === "jp" && game.midwayIntel.destroyed ? "land-marker sunk-contact" : "land-marker") : (c.sunk || c.eliminated) ? "sunk-contact" :
        trackable ? "can-follow" : c.live ? "" : "stale";
      const faction = c.fixed ? game.bases.midway.side : M.other(game.human);
      return '<button type="button" data-key="' + esc(c.id) + '" class="' + style + '" data-faction="' + faction +
        '" aria-pressed="' + (c.id === marked) + '">' +
        sightingContents(c, game.time, trackable ? tr("canFollowContact") : subtitle) + "</button>";
    };
    renderSightings(row(island), contacts.map(row).join(""));
    const inspected = marked === island.id ? island : contacts.find(c => c.id === marked);
    const detail = $("contact-detail");
    detail.hidden = !inspected;
    if (!inspected) updateHTML(detail, "");
    if (inspected) {
      let estimate = tr("noEstimate");
      let assessedAt = inspected.assessedAt;
      if (inspected.fixed) {
        const intel = game.midwayIntel;
        estimate = game.human === "jp" ? tr("estimatedInstallations", intel.installations) : tr("midwayVisible");
        if (game.human === "jp") {
          assessedAt = intel.assessedAt ?? undefined;
          estimate += " · " + runwayStatus(intel);
          if (intel.runwayObservedAt !== null) estimate += " (" + time(intel.runwayObservedAt) + ")";
        }
      } else if (inspected.sunk || inspected.eliminated) {
        estimate = inspected.sunk ? tr("sunkAt", time(inspected.sunkAt ?? inspected.seen)) : tr("eliminatedContact");
        if (inspected.sunk) assessedAt = undefined;
      } else if (inspected.kind === "naval" && !inspected.unitType) {
        estimate = tr("unidentifiedNaval");
      } else if (inspected.damage) {
        estimate = tr("damageEstimate", tr(inspected.damage));
        if (inspected.closed) estimate += " · " + tr("deckClosedEstimate");
      } else if (inspected.observedLosses !== undefined) {
        const n = inspected.observedLosses;
        estimate = tr("lossEstimate", tr(n === 0 ? "lossNone" : n <= 2 ? "lossFew" : n <= 5 ? "lossSeveral" : "lossMany"));
      }
      const active = !inspected.fixed && !inspected.sunk && !inspected.eliminated && contactSymbol(inspected, game.time);
      updateHTML(detail, '<strong>' + esc(active ? active.name + " · " + tr("trackFreshness", active.percent) :
        contactName(inspected)) + '</strong><p class="small">' +
        (inspected.fixed && game.human === "jp" && game.midwayIntel.destroyed
          ? esc(tr("estimatedInstallations", game.midwayIntel.installations)) + ' · <span class="danger">' +
            esc(runwayStatus(game.midwayIntel)) + '</span>' +
            esc((game.midwayIntel.runwayObservedAt === null ? "" : " (" + time(game.midwayIntel.runwayObservedAt) + ")") +
              (assessedAt === undefined ? "" : " · " + tr("assessmentTime", time(assessedAt))))
          : esc(estimate + (assessedAt === undefined ? "" : " · " + tr("assessmentTime", time(assessedAt))))) + '</p>' +
        (inspected.kind === "naval" && !inspected.live && !inspected.sunk
          ? '<p class="small">' + esc(tr("lastKnownAt", time(inspected.seen))) + '</p><button type="button" data-note-contact>' +
            esc(tr("mapNotePlace")) + '</button>' : ''));
    }
    const reports = game.events[game.human];
    renderUrgent(reports);
    renderReports(reports);
    $("feedback").hidden = !notice;
    const feedback = notice ? notice() : "";
    if ($("feedback").textContent !== feedback) $("feedback").textContent = feedback;
    actions();
    checkChartPoint();
    updateMeasurement();
    // The invalidated dialog may have lost its return button in this render.
    if (organizing && notice && document.activeElement === document.body) $("feedback").focus();
  }

  function runwayStatus(intel) {
    if (intel.destroyed) return tr("baseDestroyed");
    return tr(intel.runway === null ? "runwayUnknown" : intel.runway ? "runwayOpen" : "runwayClosed");
  }

  function reportTone(item) {
    if (losses.has(item.key)) return "loss";
    if (combatResults.has(item.key)) return "result";
    return routine.has(item.key) ? "faction" : "notice";
  }

  function setReportFiltersOpen(open) {
    $("report-filters").hidden = !open;
    $("toggle-report-filters").setAttribute("aria-expanded", String(open));
  }

  $("toggle-report-filters").addEventListener("click", () => {
    setReportFiltersOpen($("report-filters").hidden);
  });

  $("report-filters").addEventListener("click", event => {
    const button = event.target.closest("button[data-tone]");
    if (!button) return;
    reportFilter = reportFilter === button.dataset.tone ? null : button.dataset.tone;
    $("log").scrollTop = 0;
    renderPanels();
  });

  function renderReports(reports, viewer = game.human) {
    $("report-filters").dataset.faction = viewer;
    for (const button of $("report-filters").children) {
      button.setAttribute("aria-pressed", String(button.dataset.tone === reportFilter));
    }
    $("toggle-report-filters").classList.toggle("active", reportFilter !== null);
    reports = reports.filter(item => tr.hasKey(item.key) && (!reportFilter || reportTone(item) === reportFilter));
    updateHTML($("log"), reports.length ? reports.map(item => {
      const tone = reportTone(item);
      const side = item.side ? tr(item.side) + " · " : "";
      return '<li data-tone="' + tone + '" data-faction="' + (item.side || viewer) + '"><time>' +
        time(item.time) + '</time>' + esc(side + tr(item.key, ...item.args)) + '</li>';
    }).join("") : '<li>' + esc(tr(reportFilter ? "noFilteredReports" : "noReports")) + '</li>');
  }

  function urgentPosition(report) {
    if (!report?.unit) return null;
    const b = game.bases[report.unit];
    if (b?.side === game.human) return b.pos;
    const g = game.flights[report.unit];
    if (g?.side !== game.human) return null;
    if (M.inMap(report.position)) return report.position;
    if (g.state !== "air") return null;
    return g.elements.find(e => e.id === report.element && e.status === "air")?.pos ?? M.getPosition(g);
  }

  // Polling replaces the report objects even when the alert is unchanged.
  const urgentKey = item => JSON.stringify([item.time, item.key, item.unit, item.element, item.args]);

  function renderUrgent(reports) {
    const latest = reports.find(item => urgentEvents.has(item.key) && (!reportFilter || reportTone(item) === reportFilter));
    shownUrgent = game.phase === "play" && latest && game.time - latest.time <= urgentMinutes &&
      urgentKey(latest) !== dismissedUrgent ? latest : null;
    const banner = $("urgent-report");
    const text = $("urgent-text");
    banner.hidden = !shownUrgent;
    const message = shownUrgent ? tr("urgentReport") + " · " + time(shownUrgent.time) + " — " +
      tr(shownUrgent.key, ...shownUrgent.args) : "";
    if (text.textContent !== message) text.textContent = message;
    const canLocate = Boolean(urgentPosition(shownUrgent));
    $("urgent-locate").disabled = !canLocate;
    const historical = shownUrgent?.position || game.bases[shownUrgent?.unit]?.hp <= 0;
    const label = historical ? "locateReport" : "locateUnit";
    $("urgent-note").textContent = shownUrgent ? tr(canLocate ? label : "cannotLocateUnit") : "";
  }

  $("urgent-locate").addEventListener("keydown", holdMapKey);
  $("urgent-locate").addEventListener("click", () => {
    const pos = urgentPosition(shownUrgent);
    if (!pos) return;
    const id = shownUrgent.unit;
    mode = null;
    camera.x = M.MAP.width / 2 - pos.x;
    camera.y = M.MAP.height / 2 - pos.y;
    select(id, false);
    renderMap();
    confirmMap("chartCentered");
  });

  function setSelectionExpanded(expanded) {
    $("selection-body").hidden = !expanded;
    $("toggle-selection").setAttribute("aria-expanded", String(expanded));
  }

  $("toggle-selection").addEventListener("click", () => {
    setSelectionExpanded($("selection-body").hidden);
  });

  $("close-selection").addEventListener("click", () => {
    selection.clear();
    mode = null; draft = []; notice = null; searchAim = null; riskConfirmed = false;
    renderPanels();
    renderMap();
    canvas.focus({ preventScroll: true });
  });

  $("dismiss-urgent").addEventListener("click", () => {
    if (shownUrgent) dismissedUrgent = urgentKey(shownUrgent);
    renderUrgent(game.events[game.human]);
    canvas.focus({ preventScroll: true });
  });

  const organizationDialog = $("organization");
  const operation = $("organization-action");
  const destination = $("organization-target");
  const quantity = $("organization-count");
  const review = $("organization-review");
  const operationLabels = {
    split: "organizationSplit", reorganize: "organizationReorganize",
    merge: "organizationMerge", reassign: "organizationReassign"
  };
  let proposal, rememberedUnit;

  function organizationAvailable() {
    return !replayFrame() && (game.phase === "play" || game.phase === "setup" && !room.ready[game.human]) &&
      Array.isArray(game.organization?.units);
  }

  // Remember only a single live instance in this tab. The room view must
  // still contain that instance before the client can select it again.
  function rememberSelection(restore = false) {
    if (!organizationAvailable()) return;
    const key = ["midway-selection", scenarioId, roomId, game.human].join(":");
    try {
      if (restore) {
        const id = sessionStorage.getItem(key);
        const unit = id && game.flights[id];
        if (unit?.side === game.human) {
          selection = new Set([id]);
          expanded.add(unit.base);
        }
      }
      const id = selection.size === 1 && game.flights[first()]?.side === game.human ? first() : null;
      if (id === rememberedUnit) return;
      if (id) sessionStorage.setItem(key, id);
      else sessionStorage.removeItem(key);
      rememberedUnit = id;
    } catch { /* Tab storage is optional. */ }
  }

  function organizationOptions() {
    if (room?.waitingForResume) return null;
    if (!organizationAvailable() || mode || selection.size !== 1) return;
    const from = first();
    const flight = game.flights[from];
    if (!flight?.counter?.entryId || flight.side !== game.human || !Number.isSafeInteger(flight.count) || flight.count < 1) return;
    const unit = game.organization.units.find(u => u?.id === from);
    if (!Array.isArray(unit?.actions)) return;
    const options = {};
    for (const action of Object.keys(operationLabels)) {
      if (!unit.actions.includes(action)) continue;
      if ((action === "split" || action === "reorganize") && flight.count < 2) continue;
      if (action === "split") {
        options.split = [];
        continue;
      }
      const base = action === "reassign";
      const ids = base ? unit.assignments : unit.targets?.[action];
      if (!Array.isArray(ids)) continue;
      const targets = [];
      for (const id of new Set(ids)) {
        if (typeof id !== "string" || !id || id === from) continue;
        const target = base ? game.bases[id] : game.flights[id];
        if (target?.side !== game.human) continue;
        if (base) targets.push([id, unitName(target.name)]);
        else if (target.counter?.entryId === flight.counter.entryId &&
            Number.isSafeInteger(target.count) && target.count > 0) {
          const { name, part, assignment } = counterText(target.counter);
          targets.push([id, [name, part, assignment].filter(Boolean).join(" · ") + " (" + target.count + ")"]);
        }
      }
      if (targets.length) options[action] = targets;
    }
    if (!Object.keys(options).length) return;
    // A normal clock tick changes version. Invalidate only on a command
    // revision, epoch, capability or relevant counter change.
    const { count, counter } = flight;
    const peers = roster().filter(g => g.id !== from && g.counter?.entryId === counter.entryId && g.count > 0);
    const strength = peers.map(g => [g.id, g.count]);
    const total = peers.reduce((sum, g) => sum + g.count, count);
    const stamp = JSON.stringify([room.epoch, room.revision, game.phase, from, count, counter, options, strength]);
    return { from, count, total, options, stamp };
  }

  function organizationButton() {
    return organizationOptions() ? '<button type="button" data-key="organization" aria-haspopup="dialog">' +
      esc(tr("organizeUnit")) + '</button>' : "";
  }

  function editOrganization() {
    $("organization-source").hidden = false;
    organizationDialog.setAttribute("aria-describedby", "organization-source");
    $("organization-fields").hidden = false;
    review.hidden = $("organization-edit").hidden = true;
    $("organization-submit").textContent = tr("organizationReview");
    proposal.cmd = null;
  }

  function configureOrganization() {
    const action = operation.value;
    const targets = proposal.options[action];
    destination.replaceChildren(...targets.map(([id, label]) => new Option(label, id)));
    destination.parentElement.hidden = destination.disabled = !targets.length;
    $("organization-destination").textContent = tr(action === "reassign" ? "organizationBase" : "organizationPart");
    quantity.parentElement.hidden = quantity.disabled = action !== "split" && action !== "reorganize";
    quantity.max = proposal.count - 1;
    quantity.value = "1";
    $("organization-quantity").textContent = tr("organizationQuantity", quantity.max);
  }

  function openOrganization() {
    if (!connected || busy || organizationDialog.open) return;
    proposal = organizationOptions();
    if (!proposal) return;
    const flight = game.flights[proposal.from];
    const origin = displayedBase(flight.counter.originId);
    const details = [groupName(flight.name), tr("organizationStrength", flight.count)].map(esc).join("<br>");
    updateHTML($("organization-source"), counterMarkup(flight, flight.type) + "<span>" +
      details + (origin ? '<span id="organization-source-origin">' + esc(tr("counterOrigin", origin.name)) +
        "</span>" : "") + "</span>");
    operation.replaceChildren(...Object.keys(proposal.options).map(key => new Option(tr(operationLabels[key]), key)));
    editOrganization();
    configureOrganization();
    organizationDialog.showModal();
  }

  function checkOrganization() {
    if (!organizationDialog.open) return false;
    if (connected && !busy && proposal.stamp === organizationOptions()?.stamp) return true;
    organizationDialog.close();
    notice = message(connected ? "onlineStateChanged" : "onlineReconnecting");
    return false;
  }

  function organizationResult(cmd, targetLabel) {
    let source = game.flights[cmd.from];
    if (cmd.action === "reassign") {
      const { originId, assignmentId } = source.counter;
      const bases = [
        ["organizationHistoricalOrigin", unitName(game.bases[originId]?.name)],
        ["organizationEffectiveBase", unitName(game.bases[assignmentId]?.name)],
        ["organizationRequestedBase", targetLabel]
      ];
      return "<dl>" + bases.map(([label, name]) =>
        "<div><dt>" + esc(tr(label)) + "</dt><dd>" + esc(name || "—") + "</dd></div>"
      ).join("") + "</dl><p>" + esc(tr("organizationTransferTiming")) + "</p>";
    }

    let target = cmd.to ? game.flights[cmd.to] : null;
    const merging = cmd.action === "merge";
    if (merging && source.counter.part.index < target.counter.part.index) [source, target] = [target, source];
    const moved = merging ? source.count : cmd.count;
    const remaining = source.count - moved;
    const unaffected = proposal.total - source.count - (target?.count ?? 0);
    const counter = (unit, label) => '<div class="organization-counter">' +
      counterMarkup(unit, unit.type) + "<span>" + esc(tr(label)) + "<small>" +
      esc(groupName(unit.name)) + "</small></span></div>";
    const row = (label, before, after) =>
      '<tr><th scope="row">' + label + "</th><td>" + before + "</td><td>" + after + "</td></tr>";
    const removed = merging ? "<small>" + esc(tr("organizationRemoved")) + "</small>" : "";
    const rows = row(counter(source, "organizationSourcePart"), source.count, remaining + removed) +
      (target
        ? row(counter(target, merging ? "organizationSurvivingPart" : "organizationPart"),
          target.count, target.count + moved)
        : row(esc(tr("organizationNewPart")), "—", moved)) +
      (unaffected ? row(esc(tr("organizationOtherParts")), unaffected, unaffected) : "");
    return '<table><caption>' + esc(tr("organizationAircraft")) + '</caption><thead><tr>' +
      ["organizationCurrentPart", "organizationBefore", "organizationAfter"].map(key =>
        '<th scope="col">' + esc(tr(key)) + "</th>").join("") + "</tr></thead><tbody>" + rows +
      "</tbody><tfoot>" + row(esc(tr("organizationTotal")), proposal.total, proposal.total) + "</tfoot></table>";
  }

  function reviewOrganization() {
    const { from, count, options } = proposal;
    const action = operation.value;
    if (!Object.hasOwn(options, action)) return;
    const cmd = { kind: "organization", action, from };
    if (action === "split" || action === "reorganize") {
      cmd.count = quantity.valueAsNumber;
      if (!Number.isSafeInteger(cmd.count) || cmd.count < 1 || cmd.count >= count) return;
    }
    const target = options[action].find(([id]) => id === destination.value);
    if (action !== "split") {
      if (!target) return;
      if (action === "reassign") cmd.assignmentId = target[0];
      else cmd.to = target[0];
    }
    proposal.cmd = cmd;
    $("organization-review-title").textContent = tr(operationLabels[action]);
    updateHTML($("organization-result"), organizationResult(cmd, target?.[1]));
    $("organization-source").hidden = action !== "reassign";
    if (action !== "reassign") organizationDialog.removeAttribute("aria-describedby");
    $("organization-fields").hidden = true;
    review.hidden = $("organization-edit").hidden = false;
    $("organization-submit").textContent = tr("organizationConfirm");
    review.focus();
  }

  async function sendOrganization(cmd) {
    const before = game.flights;
    const source = before[cmd.from];
    organizationDialog.close();
    notice = message("organizationWaiting");
    renderPanels();
    $("feedback").focus();
    const reply = await remote(cmd);
    if (leaving || replayFrame() || game.phase === "end") return;
    // Do not steal a selection the player made while waiting for Core.
    if (selection.size !== 1 || first() !== cmd.from || mode) return;
    if (!reply?.game) {
      if (!game.flights[cmd.from]) selection.clear();
      notice = message(roomError || "cannotOrder");
    } else {
      let id = cmd.action === "merge" && !game.flights[cmd.from] ? cmd.to : cmd.from;
      if (cmd.action === "split") {
        const added = roster().filter(g => !Object.hasOwn(before, g.id) && g.counter?.part && !g.name.diverted &&
          g.counter.entryId === source.counter.entryId && (!g.counter.parentId || g.counter.parentId === cmd.from));
        if (added.length === 1) id = added[0].id;
      }
      const unit = game.flights[id];
      if (unit?.side === game.human) {
        selection = new Set([id]);
        expanded.add(unit.base);
      } else selection.clear();
      notice = () => {
        const counter = game.flights[cmd.from]?.counter;
        return cmd.assignmentId && counter && counter.assignmentId === source.counter.assignmentId ?
          tr("organizationPending", counterText(counter).assignment) : tr("organizationAccepted");
      };
    }
    renderPanels();
    if (document.activeElement === $("feedback")) $("feedback").scrollIntoView({ block: "nearest" });
  }

  operation.addEventListener("change", configureOrganization);
  $("organization-cancel").addEventListener("click", () => organizationDialog.close());
  $("organization-edit").addEventListener("click", () => { editOrganization(); operation.focus(); });
  organizationDialog.addEventListener("keydown", event => {
    event.stopPropagation();
    if (event.key === "Enter" && event.repeat) event.preventDefault();
  });
  $("organization-form").addEventListener("submit", event => {
    event.preventDefault();
    if (!checkOrganization()) return;
    if (!proposal.cmd) reviewOrganization();
    else sendOrganization(proposal.cmd);
  });

  function flightControls(groups) {
    if (!M.draftFlight) return "";
    const owned = groups.filter(g => g.side === game.human && g.count > 0);
    if (!owned.length) return "";
    const option = (key, label, active) =>
      '<button type="button" data-key="' + key + '" aria-pressed="' + active + '">' + esc(tr(label)) + '</button>';
    const controls = (label, buttons) =>
      '<div class="controls flight-controls" role="group" aria-label="' + esc(tr(label)) + '">' + buttons.join("") + '</div>';
    const levels = flightLevels.map((label, level) =>
      option("flightLevel-" + level, label, owned.every(g => g.flightLevel === level)));
    const powers = [false, true].map(maxSpeed =>
      option(maxSpeed ? "flightMaximum" : "flightCruise", maxSpeed ? "flightMaximum" : "flightCruise",
        owned.every(g => g.maxSpeed === maxSpeed)));
    const unit = owned[0];
    const priority = groups.length === 1 && M.canPrioritizeLaunch(game, game.human, unit)
      ? option("launchPriority", "launchPriority", Boolean(unit.launchPriority)) : "";
    return controls("flightAltitude", levels) + controls("flightPower", powers) + priority;
  }

  let strikeDraft = null;
  const coordDialog = $("coord-dialog");
  const coordClock = field => {
    const input = $(field);
    return input.value && input.validity.valid ? input.valueAsNumber / 60000 - startMinutes : NaN;
  };
  function eligibleStrike(groups) {
    return M.coordination && groups.some(g => M.TYPES[g.type].strike) &&
      groups.every(g => g.count && !g.order && !game.coordinated?.some(p => p.ids.includes(g.id)) && ["ready", "service"].includes(g.state) &&
        (M.TYPES[g.type].strike || M.TYPES[g.type].fighter)) &&
      new Set(groups.map(g => g.base)).size > 1;
  }

  function reviewStrike(reset = false) {
    const send = $("coord-send");
    send.disabled = true;
    if (!strikeDraft || (!reset && !$("coord-rows").children.length)) return;
    $("coord-margin").textContent = "";
    const plan = { ...strikeDraft };
    if (!reset) {
      plan.meetAt = coordClock("coord-meet");
      plan.deadline = coordClock("coord-end");
      plan.launches = Object.fromEntries(plan.ids.map((id, i) => [id, coordClock("coord-launch-" + i)]));
      if (![plan.meetAt, plan.deadline, ...Object.values(plan.launches)].every(Number.isFinite)) {
        for (const note of $("coord-rows").querySelectorAll("small")) note.textContent = "";
        $("coord-check").textContent = tr("coordDeadlineInvalid");
        return;
      }
    }
    const result = M.coordinatedForecast(game, game.human, plan);
    if (!Number.isFinite(result?.first)) {
      $("coord-summary").textContent = "";
      $("coord-check").textContent = tr(result ? "coordPreparation" : "coordInvalid");
      for (const note of $("coord-rows").querySelectorAll("small")) note.textContent = "";
      return;
    }
    if (reset) {
      $("coord-meet").value = meetingTime(result.meetAt);
      $("coord-end").value = meetingTime(result.deadline);
      $("coord-rows").innerHTML = result.rows.map((row, i) => {
        const g = game.flights[row.id];
        const name = unitName(game.bases[g.base].name) + " · " + groupName(g.name);
        return '<div class="coord-entry"><strong>' + esc(name) + '</strong><label>' + esc(tr("coordTakeoff")) +
          '<input type="time" step="15" id="coord-launch-' + i + '" value="' + meetingTime(row.launchAt) +
          '" aria-describedby="coord-row-' + i + '" aria-label="' + esc(name + " · " + tr("coordTakeoff")) + '"></label><small id="coord-row-' + i + '"></small></div>';
      }).join("");
    }
    const objective = plan.target === "midway" ? unitName(game.bases.midway.name) : contactName(game.intel[game.human][plan.target]);
    $("coord-summary").textContent = objective + " · " + tr("coordFirst", meetingTime(result.first));
    result.rows.forEach((row, i) => {
      $("coord-launch-" + i).setAttribute("aria-invalid", String(Boolean(row.reason)));
      $("coord-row-" + i).textContent = row.reason ? tr(row.reason) :
        tr("coordArrivalFuel", meetingTime(row.arrival), Math.floor(row.margin));
    });
    const feedback = result.valid ? tr("coordSchedule") :
      tr(result.rows.find(row => row.reason)?.reason ?? "coordDeadlineInvalid");
    if ($("coord-check").textContent !== feedback) $("coord-check").textContent = feedback;
    if (result.valid) {
      const count = result.rows.reduce((sum, row) => sum + game.flights[row.id].count, 0);
      const margin = Math.min(...result.rows.map(row => row.margin));
      $("coord-margin").textContent = tr("coordReadySummary", result.rows.length, count, fuelAmount(margin));
    }
    send.disabled = !result.valid || busy || !connected || room.waitingForResume;
    return send.disabled ? null : result;
  }

  function openStrike() {
    const groups = selectedGroups();
    if (!draft.length || !eligibleStrike(groups)) return;
    strikeDraft = { ids: groups.map(g => g.id), target: approachTarget, point: draft[0], route: draft.slice(1) };
    $("coord-policy").hidden = room.mode !== "pvp";
    $("coord-default").value = "proceed";
    $("coord-rows").replaceChildren();
    $("coord-summary").textContent = "";
    reviewStrike(true);
    coordDialog.showModal();
  }
  coordDialog.addEventListener("input", () => reviewStrike());
  coordDialog.addEventListener("close", () => { strikeDraft = null; });
  $("coord-close").addEventListener("click", () => coordDialog.close());
  $("coord-reset").addEventListener("click", () => reviewStrike(true));
  $("coord-send").addEventListener("click", async () => {
    const plan = reviewStrike();
    if (!plan) return;
    $("coord-send").disabled = true;
    const reply = await remote({ kind: "coordinate", ...strikeDraft, meetAt: plan.meetAt,
      deadline: plan.deadline, launches: plan.rows.map(row => row.launchAt), fallback: $("coord-default").value });
    if (!reply?.accepted?.length) {
      if (coordDialog.open) reviewStrike();
      $("coord-check").textContent = tr("onlineStateChanged");
      return;
    }
    coordDialog.close();
    mode = null; draft = []; notice = null;
    clearAirSelectionAfterOrder();
    renderPanels();
  });

  function showStrikes() {
    const list = $("coord-status");
    const plans = game.phase === "play" ? game.coordinated ?? [] : [];
    list.hidden = !plans.length;
    if (coordDialog.open && (game.phase !== "play" || room.waitingForResume || plans.some(p => p.awaiting))) coordDialog.close();
    updateHTML(list, plans.map(plan => {
      const n = M.coordinatedMembers(game, plan).present.length;
      const button = (decision, label) => '<button type="button" data-plan="' + esc(plan.id) +
        '" data-choice="' + decision + '" data-limit="' + plan.deadline + '">' + esc(tr(label)) + '</button>';
      const text = plan.awaiting ? tr("coordDecision", plan.wave, n, plan.ids.length) :
        tr("coordProgress", plan.wave, n, plan.ids.length, meetingTime(plan.deadline));
      const fallback = room.mode === "pvp" ? " · " + tr(plan.fallback === "cancel" ? "coordCancel" : "coordProceed") : "";
      return "<article><strong>" + esc(text + " · " + tr("coordMeeting") + " " + meetingTime(plan.meetAt) + fallback) +
        "</strong>" + button("locate", "coordLocate") + (game.time >= plan.meetAt ?
          (n ? button("proceed", "coordProceed") : "") + button("wait", "coordWait") : "") +
        button("cancel", "coordCancel") + "</article>";
    }).join(""));
  }
  $("coord-status").addEventListener("click", async event => {
    const button = event.target.closest("button[data-plan]");
    const plan = game.coordinated?.find(item => item.id === button?.dataset.plan);
    if (!plan) return;
    if (button.dataset.choice === "locate") {
      viewport.moveCamera(M.MAP.width / 2 - plan.point.x, M.MAP.height / 2 - plan.point.y);
      renderMap();
      return;
    }
    const ok = await remote({ kind: "coordDecision", plan: plan.id, decision: button.dataset.choice,
      deadline: Number(button.dataset.limit) });
    if (!ok) { notice = message("coordInvalid"); renderPanels(); }
  });

  function actions() {
    const groups = selectedGroups();
    const ships = selectedShips();
    const selected = game.bases[first()];
    const naval = navalSelection();
    const action = (key, text = key, active = mode === key, blocked = false) =>
      '<button type="button" data-key="' + key + '" class="' + (active ? "active" : "") + '"' +
      (blocked ? ' disabled title="' + esc(tr(key === "route" ? "needEnemyContact" : game.human === "jp" ? "needEnemyCarrier" : "needEnemyShip")) + '"' : "") + '>' +
      tr(text) + "</button>";
    const commands = [];
    const addSearchControls = () => {
      if (!searchMode()) return;
      commands.push(action("waypoint-coordinates", "waypointCoordinates"));
      if (draft.length) commands.push(action("undo"), action("confirm"));
    };
    let title = tr("ordersPane"), detail = tr("selectUnit");
    if (game.phase === "setup" && selection.size) {
      const g = game.flights[first()];
      const zone = M.ZONES[game.human];
      if (g?.opening) {
        title = groupName(g.name);
        detail = tr("patrolDetail", g.count, compass(g.opening.heading), fuelAmount(M.patrolStart(g).fuel));
        commands.push(action("bearing"), action("heading"));
        if (mode === "bearing" || mode === "heading") commands.push(action("patrol-coordinates", "chartCoordinates"));
      } else if (g?.firstLaunchAt) {
        title = unitName("Tone") + " · " + groupName(g.name);
        detail = tr("firstLaunch", time(g.firstLaunchAt)) + " · " + tr(g.order ? "searchQueued" : "noLaunchOrder");
        commands.push(action("route"));
        if (g.order) commands.push(action("cancel"));
      } else {
        title = g ? groupName(g.name) : unitName(selected?.name) || tr("deployment");
        detail = tr(game.human === "us" ? "sectorEast" : "sectorWest", zone.inner, zone.outer);
        if (M.aircraftCapacity && selected?.kind === "carrier" && selected.side === game.human) {
          detail += " · " + tr("carrierOccupancy", M.aboard(game, selected), M.carrierCapacity(selected));
        }
        if (extendedMapControls && canDeploy(selected)) commands.push(action("deploy-coordinates", "deployCoordinates"));
      }
      addSearchControls();
      if (mode) commands.push(action("back"));
      renderSelectionTitle(title, selection.size === 1 ? (groups[0] ?? selected) : null);
      showSelectionDetail([detail, ...(g ? flightObservations(g, [], game.time) : [])], g, !g?.opening);
      updateHTML($("actions"), organizationButton() + commands.join("") +
        (!room.ready[game.human] ? flightControls(groups) : ""));
      return;
    }
    if (ships.length > 1) {
      title = tr("shipsSelected", ships.length);
      detail = mode === "route" || !naval ? tr("fleetConvergence") : [];
      if (ships.every(b => movableShip(b.id))) {
        commands.push(action("route", naval ? "navalIndividualCourse" : "route"));
        if (ships.some(b => b.route.length || b.followTarget)) commands.push(action("stop"));
      }
    } else if (selected) {
      title = unitName(selected.name);
      const can = M.facility(game, selected);
      detail = selected.hp <= 0 ? tr(selected.island ? "baseDestroyed" : "sunk") : tr(selected.island ? "facilities" : "hull", Math.ceil(selected.island ? M.installationsPercent(selected) : selected.hp)) +
        " · " + tr(selected.island ? "runway" : selected.kind === "cruiser" ? "airFacilities" : "flightDeck", Math.ceil(selected.deck)) +
        " · " + (selected.island && can ? tr("openRunways", M.runwayCount(selected)) :
          tr(can ? "operational" : "unavailable", timer(selected.disabledUntil - game.time)));
      if (!selected.island && selected.hp > 0) {
        if (selected.kind === "carrier") {
          detail += " · " + tr("carrierOccupancy", M.aboard(game, selected), M.carrierCapacity(selected));
        }
        commands.push(action("route", naval?.forces.length ? "navalIndividualCourse" : "route"));
        if (selected.route.length || selected.followTarget) commands.push(action("stop"));
        if (selected.kind === "cruiser" && selected.side === "jp") {
          detail += " · " + tr("scoutRadius", M.shipVisualRange(selected));
          if (selected.followTarget) detail += " · " + tr("trackingTarget", contactName(game.intel[selected.side][selected.followTarget]));
          if (M.known(game, game.human).some(canShadowContact)) commands.push(action("shadow"));
        }
      }
    } else if (groups.length) {
      title = groups.length === 1 ? unitName(game.bases[groups[0].base].name) + " · " + groupName(groups[0].name) : tr("groupsSelected", groups.length);
      detail = groups.length === 1 ? groupDetail(groups[0]) : tr("groupOrderHelp");
      const activeGroups = groups.filter(g => g.state !== "lost");
      const specs = activeGroups.map(g => M.TYPES[g.type]);
      if (specs.length) commands.push(action("route", plottingAirWave(groups) ? "plotAirWaveRoute" : "route", mode === "route",
        activeGroups.every(g => M.strikeNeedsContact(game, g))));
      if (groups.some(g => M.TYPES[g.type].scout && g.state === "air")) commands.push(action("follow"));
      if (specs.some(s => s.fighter)) commands.push(action("patrol"), action("intercept"), action("escort"));
      const attackers = activeGroups.filter(g => M.TYPES[g.type].strike && (g.state !== "air" || (!g.spent && g.armed)));
      const navalUnlocked = attackers.length > 0 && M.navalStrikeUnlocked(game, game.human);
      if (attackers.length) commands.push(action("attack", "attack", mode === "attack",
        !navalUnlocked && !attackers.some(g => M.canAttackMidway(game, g))));
      if (eligibleStrike(groups)) commands.push(action("coordTarget", "coordAttack",
        mode === "coordTarget" || mode === "coordRoute", !navalUnlocked && !attackers.some(g => M.canAttackMidway(game, g))));
      if (M.draftMissions && attackers.length) commands.push(action("plotAttack", "plotAttack",
        mode === "plotAttack" || mode === "approach", !navalUnlocked && !attackers.some(g => M.canAttackMidway(game, g))));
      if (selectedWaveMember()) commands.push(action("retarget", "retargetWave", mode === "retarget",
        !navalUnlocked && !attackers.some(g => M.canAttackMidway(game, g))));
      const wave = selectedReturnWave();
      if (wave != null) {
        commands.push(action("returnWave"));
        const returning = M.waveReturnGroups(game, game.human, wave);
        const formation = game.airWaveRoutes?.find(route => route.number === wave);
        if (returning.some(g => g.state === "air") && !returning.some(M.inCombat) &&
            (formation ? !formation.withdrawing :
              M.draftMissions && returning.every(g => g.state !== "air" || g.elements.length === 1))) {
          commands.push(action("withdrawalRoute"));
        }
      }
      if (groups.some(g => g.state === "air")) commands.push(action("return"));
      if (groups.some(g => g.state !== "lost" &&
        bases().some(b => M.validOrder(game, g, { kind: "transfer", target: b.id })))) {
        commands.push(action("transfer"));
      }
      if (groups.some(g => g.state !== "air" && g.order)) commands.push(action("cancel"));
    }
    const loss = selected?.hp <= 0 ? selected.pos : groups.length === 1 && groups[0].state === "lost" ? groups[0].lostPosition : null;
    if (loss) commands.push(action("noteLoss", "mapNotePlace"));
    if (!mode && groups.length === 1) {
      const scouts = M.visualScouts(game, groups[0]);
      for (const contact of scouts.filter(c => !ignoredScouts.has(groups[0].id + ":" + c.id))) {
        commands.push('<button type="button" data-key="scout:' + esc(contact.id) + '">' +
          esc(tr("interceptScout", contactName(contact))) + '</button>');
      }
      if (scouts.some(c => !ignoredScouts.has(groups[0].id + ":" + c.id))) commands.push(action("keepOrders", "maintainOrders"));
    }
    if (naval) {
      const { forces, free } = naval;
      const names = ids => ids.map(id => unitName(game.bases[id].name)).join(", ");
      const formations = forces.map(force => tr("navalForceMembers", force.number, names(force.memberIds)));
      if (free.length && (forces.length || ships.length > 1)) formations.push(tr("navalSelectedFreeShips", names(free)));
      detail = [detail].flat().concat(formations);
      if (navalFormationMode() || mode === "navalDissolve") {
        commands.length = 0;
        if (mode === "navalDissolve") commands.push(action("navalKeepCourse"), action("navalStopShips"));
        if (navalWithdrawalMode() && !draft.length) commands.push(action("navalWithdrawAuto"));
      } else {
        commands.push(...navalOptions(naval).map(key => action(key)));
      }
    }
    addSearchControls();
    if (routeMode()) commands.push(action("waypoint-coordinates", "waypointCoordinates"));
    if (routeMode() && draft.length) {
      if (mode === "route" && M.draftMissions && plottingAirWave(groups) && groups.some(g =>
        g.count && M.TYPES[g.type].strike && !M.TYPES[g.type].fighter && !M.strikeNeedsContact(game, g) &&
        (g.state === "air" ? g.armed && !g.spent && g.elements.length === 1 && !M.inCombat(g) : !M.TYPES[g.type].scout))) {
        commands.push('<button type="button" data-key="requireStrike" aria-pressed="' + routeRequiresStrike + '">' +
          esc(tr("routeRequiresStrike")) + "</button>");
      }
      if (mode === "route" && M.draftMissions && groups.some(g => g.type === "kate" &&
          g.count && g.state !== "air" && !M.strikeNeedsContact(game, g))) {
        commands.push(action("bombs", "kateBombs"), action("torpedo", "kateTorpedo"));
      } else if (mode === "coordRoute") commands.push(action("coordReview", "coordSchedule"));
      else commands.push(action("confirm", riskConfirmed ? "confirmRisk" : "confirm"));
      commands.push(action("undo"));
    }
    if (mode === "coordRoute") detail = [detail].flat().concat(tr("coordApproach"));
    if (mode === "approach") {
      const contact = M.contactFor(game, game.human, approachTarget);
      const name = approachTarget === "midway" ? game.bases.midway.name : contact && contactName(contact);
      detail = [detail].flat().concat(name ? tr("attackingTarget", name) : tr("contactExpired"));
      if (name && draft.length) detail.push(...flightForecast(groups, { kind: "attack", target: approachTarget, route: draft }));
    }
    if (draft.length && groups.length && (searchMode() || mode === "route")) {
      const order = { kind: searchMode() ? "search" : "route", route: draft };
      detail = [detail].flat().concat(flightForecast(groups, order));
    }
    if (mode) commands.push(action("back"));
    renderSelectionTitle(title, selection.size === 1 ? (groups[0] ?? selected) : null);
    showSelectionDetail(detail, groups.length === 1 && !selected ? groups[0] : null);
    updateHTML($("actions"), !room?.waitingForResume && (game.phase === "play" || loss)
      ? organizationButton() + commands.join("") + flightControls(groups) : "");
  }

  function renderSelectionTitle(title, unit) {
    const type = unit?.type ?? shipIcon(unit?.kind, unit?.id);
    const colorClass = unit?.island ? "land-marker" : "silhouette-" + unit?.side;
    const icon = unit?.counter ? counterMarkup(unit, type, true) : type ? iconMarkup(type, colorClass) : "";
    updateHTML($("selection-title"), '<span>' + esc(title) + '</span>' +
      (icon ? '<span class="selection-title-counter">' + icon + '</span>' : ""));
    // Midway orders have no declared completion deadline. Keep the counter
    // face free of a mission time and report its absence in the unit panel.
    $("selection-mission-deadline").hidden =
      !(unit?.counter || !$("selected-aircraft").hidden) || !(replayFrame() || game.phase === "play");
  }

  function partBases(flight) {
    const base = id => {
      const b = displayedBase(id);
      return b?.side === flight.side && unitName(b.name);
    };
    const effective = base(flight.counter.assignmentId);
    const requested = flight.transferDestination && base(flight.transferDestination);
    return [effective && tr("organizationEffectiveBase") + ": " + effective,
      requested && tr("organizationRequestedBase") + ": " + requested].filter(Boolean);
  }

  function showUnitParts(active) {
    const panel = $("unit-parts");
    const flight = selection.size === 1 && active.find(g => selection.has(g.id));
    const counter = flight?.counter;
    // Use the perspective-filtered roster, including lost and unavailable parts.
    const parts = counter?.part && counter.entryId && counter.instanceId === flight.id && !flight.name.diverted ?
      active.filter(g => g.side === flight.side && g.counter?.part && g.counter.entryId === counter.entryId &&
        g.counter.instanceId === g.id && !g.name.diverted) : [];
    // Older projections may number diversions without a player split parent.
    const visible = parts.some(g => g.counter.parentId);
    if (!visible && panel.hidden) return;
    const focused = panel.contains(document.activeElement);
    panel.hidden = !visible;
    const summary = panel.querySelector("summary");
    const list = panel.querySelector("ul");
    if (!visible) {
      panel.open = false;
      updateHTML(summary, "");
      updateHTML(list, "");
      if (focused) ($("close-selection").hidden ? $("tab-units") : $("close-selection")).focus();
      return;
    }
    const total = key => parts.reduce((sum, g) => sum + g[key], 0);
    updateHTML(summary, esc(tr("unitParts") + " · " + tr("aircraftCount", total("count"), total("initial"))));
    updateHTML(list, parts.map(g => {
      const { part, originId, instanceId } = g.counter;
      const current = instanceId === counter.instanceId;
      const origin = displayedBase(originId);
      const title = [partLabel(part), current && tr("selectedPart")];
      const lines = [tr("aircraftCount", g.count, g.initial) + (g.state === "lost" ? " · " + tr("lostUnit") : ""),
        origin?.side === g.side && tr("counterOrigin", origin.name), ...partBases(g)];
      return "<li" + (current ? ' aria-current="true"' : "") + "><strong>" +
        esc(title.filter(Boolean).join(" · ")) + "</strong>" +
        lines.filter(Boolean).map(line => "<span>" + esc(line) + "</span>").join("") + "</li>";
    }).join(""));
  }

  function showSelectionDetail(detail, flight, includeCount = true) {
    const count = flight && includeCount ? '<strong class="aircraft-count">' +
      esc(tr("aircraftCount", flight.count, flight.initial)) + '</strong> · ' : "";
    const origin = flight?.counter && displayedBase(flight.counter.originId);
    const lines = [detail].flat();
    if (origin) lines.push(tr("counterOrigin", origin.name));
    if (flight?.counter && !flight.name.diverted && Array.isArray(game.organization?.units) &&
        (flight.counter.part || flight.counter.parentId || flight.transferDestination ||
          flight.counter.assignmentId !== flight.counter.originId)) lines.push(...partBases(flight));
    updateHTML($("selection-detail"), count + lines.map(esc).join(" · "));
  }

  function flightObservations(g, airborne, now) {
    if (!M.draftFlight || g.flightLevel === undefined || g.state === "lost") return [];
    const level = index => tr(flightLevels[index]);
    const lines = [
      tr("flightSetting", level(g.flightLevel), tr(g.maxSpeed ? "flightMaximum" : "flightCruise"))
    ];
    if (g.state === "air") {
      const levels = airborne.filter(e => e.level !== undefined).map(e => e.levelChangeAt != null
        ? tr("flightChangingLevel", level(e.level), level(e.levelTarget), timer(e.levelChangeAt - now))
        : level(e.level));
      if (levels.length) lines.push(tr("flightCurrentLevel", [...new Set(levels)].join(" / ")));
    }
    if (M.draftMissions) {
      const payload = g.order?.payload ?? g.payload;
      if (payload) lines.push(tr(payload === "torpedo" ? "flightTorpedo" : "flightBombs"));
      if (g.launchPriority) lines.push(tr("launchPrioritized"));
      if (M.TYPES[g.type].fighter) {
        const ammo = airborne.map(e => e.ammo).filter(Number.isFinite);
        const remaining = g.state === "air" ? Math.min(...ammo) : g.serviceAmmo ?? M.fighterAmmo;
        if (Number.isFinite(remaining)) lines.push(tr("flightAmmo", timer(remaining)));
      }
    }
    return lines;
  }

  function flightForecast(groups, order) {
    if (!M.draftFlight) return [];
    const estimates = groups.filter(g => g.side === game.human && M.validOrder(game, g, order))
      .map(g => order === g.order && Object.hasOwn(g, "routeEstimate")
        ? g.routeEstimate : M.flightEstimate(game, g, order)).filter(Boolean);
    if (!estimates.length) return [];
    const eta = Math.max(...estimates.map(estimate => estimate.eta ?? Infinity));
    const meeting = Math.max(...estimates.map(estimate => estimate.rendezvousEta ?? -1));
    const confirmed = [...new Set(estimates.map(estimate => estimate.confirmedRendezvousAt).filter(Number.isFinite))];
    const margin = Math.min(...estimates.map(estimate => estimate.returnMargin ?? -Infinity));
    return [
      ...confirmed.map(at => tr("flightMeetingConfirmed", meetingTime(at))),
      meeting > 0 && tr("flightMeetingEta", timer(meeting)),
      Number.isFinite(eta) && tr("flightEta", timer(eta)),
      margin < 0 ? tr("flightFuelWarning") : tr("returnMargin", fuelAmount(M.distanceFuel ? margin : Math.floor(margin)))
    ].filter(Boolean);
  }

  function groupDetail(g) {
    const spec = M.TYPES[g.type];
    const active = g.elements.some(e => e.status === "air" && !e.returning);
    let overview = status(g);
    if (g.state !== "lost" && g.package != null) overview += " · " + tr("waveLabel", g.package);
    if (active && !M.inCombat(g) && g.order?.kind === "intercept") {
      const target = game.intel[g.side][g.order.target];
      if (target && g.elements.some(e => e.target === target.id && (e.kind === "intercept" || e.engagement))) {
        overview += " · " + tr("interceptTarget", contactName(target));
      }
    }
    if (g.state !== "lost" && g.order?.kind === "escort" && (g.state !== "air" || active)) {
      const target = game.flights[g.order.target];
      if (g.order.escortPackage != null) overview += " · " + tr("escortWaveLabel", g.order.escortPackage);
      else if (target) overview += " · " + tr("escortTarget", groupName(target.name));
    }
    if (g.state === "lost") return [overview];
    const flight = flightObservations(g, g.elements.filter(e => e.status === "air"), game.time);
    const forecast = g.order && !draft.length ? flightForecast([g], g.order) : [];
    if (g.state === "air") {
      const f = g.elements.filter(e => e.status === "air");
      const fuel = Math.min(...f.map(e => e.fuel));
      const home = game.bases[g.transferDestination || g.home];
      const originLost = home.hp <= 0 ? tr("homeSunk") :
        M.isFloatplane(g.type) && !M.facility(game, home) ? tr("homeFlightOpsClosed") : "";
      const transfers = f.filter(e => e.kind === "transfer" && !e.returning);
      const transferMargins = new Map();
      for (const e of transfers) {
        const base = game.bases[e.target];
        if (e.noBaseReported || !base) continue;
        const leg = M.flightRendezvous(game, g, e, base);
        transferMargins.set(base, Math.min(transferMargins.get(base) ?? Infinity, e.fuel - M.legFuel(leg)));
      }
      const returningMargins = f.filter(e => !transfers.includes(e)).map(e => {
        const leg = M.reachable(game, g, e);
        return leg ? e.fuel - M.legFuel(leg) : -1;
      });
      const activePairs = f.length > 1 ? tr("activePairs", f.length) : "";
      const detection = spec.scout ? tr(f.length > 1 ? "scoutRadiusApprox" : "scoutRadius",
        f.length ? M.navalDetectionRadius(g, f[0]) : spec.sea) : "";
      const estimates = [...transferMargins].map(([base, margin]) => margin < 0
        ? tr("transferUnreachable", base.name) : tr("transferMargin", base.name, fuelAmount(margin)));
      if (transfers.length && !transferMargins.size) estimates.push(tr("noRecoveryBase"));
      if (returningMargins.length && !forecast.length) {
        const margin = Math.min(...returningMargins);
        estimates.push(margin < 0 ? tr(f.length === 1 ? "noRecoveryBase" : "noBaseGroup")
          : tr("returnMargin", fuelAmount(margin)));
      }
      return [overview, ...flight, tr("minimumFuel", fuelAmount(fuel)), ...forecast, ...estimates,
        activePairs, transfers.length ? "" : originLost, detection].filter(Boolean);
    }
    const planned = M.flightPerformance(g, g.flightLevel ?? 0);
    return [overview, ...flight, ...forecast, tr("groupSpeed", planned.speed),
      M.distanceFuel ? tr("plannedRange", Math.floor(spec.fuel / planned.costPerMile)) : tr("groupEndurance", spec.fuel),
      tr("groupRearm", spec.service)];
  }

  function line(points, t, color, dashed = false) {
    if (points.length < 2) return;
    ctx.save();
    ctx.strokeStyle = color; ctx.lineWidth = 1.45;
    if (dashed) ctx.setLineDash([5, 5]);
    ctx.beginPath();
    points.map(t.to).forEach((p, i) => i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y));
    ctx.stroke();
    ctx.restore();
  }

  function ring(pos, t, radius, color, dash = []) {
    const p = t.to(pos);
    ctx.save(); ctx.setLineDash(dash); ctx.strokeStyle = color;
    ctx.beginPath(); ctx.arc(p.x, p.y, radius * t.scale, 0, Math.PI * 2); ctx.stroke();
    ctx.restore();
  }

  function caption(text, p, color, size = 12) {
    ctx.save();
    ctx.font = "600 " + size + "px system-ui";
    ctx.lineWidth = 3.5; ctx.strokeStyle = oceanColor;
    ctx.strokeText(text, p.x, p.y);
    ctx.fillStyle = color; ctx.fillText(text, p.x, p.y);
    ctx.restore();
  }

  function centeredBox(p, width, height = width) {
    return { x: p.x - width / 2, y: p.y - height / 2, width, height };
  }

  function contains(box, p) {
    return box && p.x >= box.x && p.x <= box.x + box.width && p.y >= box.y && p.y <= box.y + box.height;
  }

  function overlaps(a, b) {
    return a.x < b.x + b.width + 2 && b.x < a.x + a.width + 2 &&
      a.y < b.y + b.height + 2 && b.y < a.y + a.height + 2;
  }

  function nearestDistance(box, p) {
    const dx = Math.max(box.x - p.x, p.x - box.x - box.width, 0);
    const dy = Math.max(box.y - p.y, p.y - box.y - box.height, 0);
    return Math.hypot(dx, dy);
  }

  function crosses(box, from, to) {
    let enter = 0, exit = 1;
    for (const [axis, size] of [["x", "width"], ["y", "height"]]) {
      const start = from[axis], delta = to[axis] - start;
      const low = box[axis] - 1, high = box[axis] + box[size] + 1;
      if (!delta) {
        if (start < low || start > high) return false;
        continue;
      }
      const a = (low - start) / delta, b = (high - start) / delta;
      enter = Math.max(enter, Math.min(a, b));
      exit = Math.min(exit, Math.max(a, b));
      if (enter > exit) return false;
    }
    return true;
  }

  function withinMap(box) {
    return box.x >= markerInset && box.y >= markerInset &&
      box.x + box.width <= canvas.width - markerInset && box.y + box.height <= canvas.height - markerInset;
  }

  function captionWidth(label, size) {
    ctx.save();
    ctx.font = "600 " + size + "px system-ui";
    const width = Math.ceil(ctx.measureText(label).width) + 5;
    ctx.restore();
    return width;
  }

  function islandLabelBounds(p, radius, label) {
    const width = captionWidth(label, 14), height = 22;
    const gap = radius + 3;
    const x = Math.max(markerInset, Math.min(p.x - width / 2, canvas.width - markerInset - width));
    const y = Math.max(markerInset, Math.min(p.y - height, canvas.height - markerInset - height));
    return [
      { x: p.x + gap, y, width, height },
      { x: p.x - gap - width, y, width, height },
      { x, y: p.y + gap, width, height },
      { x, y: p.y - gap - height, width, height }
    ].find(withinMap);
  }

  function paintChart(t) {
    const bounds = chart.paint(ctx, t, getLanguage());
    if (bounds !== undefined) return bounds;

    // B01 predates the bounds contract and always draws Midway above and to the right.
    const p = t.to(MidwayUnitConfiguration.map.anchor);
    const offset = t.scale * 6.4 >= 30 ? 3.1 * t.scale + 5 : 7;
    ctx.save();
    ctx.font = "bold 14px Arial";
    const width = ctx.measureText("Midway").width + 4;
    ctx.restore();
    return { x: p.x + 7, y: p.y - offset - 15, width, height: 21 };
  }

  function paintCompass() {
    ctx.save();
    ctx.translate(24, 36);
    ctx.strokeStyle = mapInk;
    ctx.lineWidth = 1;
    for (let i = 0; i < 4; i++) {
      ctx.beginPath();
      ctx.moveTo(0, -(i === 0 ? 13 : 10));
      ctx.lineTo(3, 0);
      ctx.lineTo(0, 3);
      ctx.lineTo(-3, 0);
      ctx.closePath();
      ctx.fillStyle = i % 2 ? oceanColor : mapInk;
      ctx.fill();
      ctx.stroke();
      ctx.rotate(Math.PI / 2);
    }
    ctx.restore();
    ctx.save();
    ctx.textAlign = "center";
    caption(tr("north"), { x: 24, y: 20 }, mapInk, 12);
    ctx.restore();
  }

  function paintChartFrame(t) {
    const { width, height } = M.MAP;
    const edge = t.to({ x: 0, y: 0 });
    ctx.save();
    ctx.strokeStyle = "#a2b9bb";
    ctx.lineWidth = 1;
    ctx.strokeRect(edge.x, edge.y, width * t.scale, height * t.scale);
    ctx.beginPath();
    for (let x = 10; x < width; x += 10) {
      const px = edge.x + x * t.scale;
      const bottom = edge.y + height * t.scale;
      const tick = x % 50 === 0 ? 7 : 3;
      ctx.moveTo(px, edge.y); ctx.lineTo(px, edge.y + tick);
      ctx.moveTo(px, bottom); ctx.lineTo(px, bottom - tick);
    }
    for (let y = 10; y < height; y += 10) {
      const py = edge.y + y * t.scale;
      const right = edge.x + width * t.scale;
      const tick = y % 50 === 0 ? 7 : 3;
      ctx.moveTo(edge.x, py); ctx.lineTo(edge.x + tick, py);
      ctx.moveTo(right, py); ctx.lineTo(right - tick, py);
    }
    ctx.stroke();
    ctx.restore();
  }

  function paintBase(b, t, selected, scale) {
    const p = t.to(b.pos);
    const color = b.island ? landColor : factionColor[b.side];
    const iconScale = b.island ? Math.max(1.12 * scale, Math.min(2.2, t.scale / 5)) : scale;
    const radius = 18 * iconScale;
    if (b.island) {
      const view = replayFrame() ? replayView : game.human;
      const fixedRadius = chart && !selected && b.hp > 0 ? 6 : radius + 4;
      const label = unitName(b.name);
      const fixedLabel = chart ? null : islandLabelBounds(p, fixedRadius, label);
      sprites.push({ p, radius, fixed: true, fixedRadius, fixedLabel, kind: view === "jp" ? "enemy" : "own", id: b.id, type: b.kind, family: "land",
        unit: view === "jp" ? null : b, selected, color,
        draw: () => {
          if (selected) ring(p, screen, radius + 1, selectionColor);
          if (b.hp <= 0) ring(p, screen, radius + 4, color, [3, 3]);
          if (chart) ring(p, screen, 4, color);
          else {
            paintIcon(b.kind, p, 0, color, iconScale);
            if (fixedLabel) caption(label, { x: fixedLabel.x + 2, y: fixedLabel.y + 16 }, color, 14);
          }
        } });
      return;
    }
    const next = b.route[0];
    const heading = b.heading ?? (next ? Math.atan2(next.y - b.pos.y, next.x - b.pos.x) : 0);
    sprites.push({ p, radius: Math.ceil(radius + 2), kind: "own", id: b.id, type: b.kind, family: "naval",
      color, selected, unit: b, heading, label: unitName(b.name), fontSize: 14,
      paint: (at, extent) => {
        if (selected) ring(at, screen, radius + 1, selectionColor);
        const type = shipIcon(b.kind, b.id);
        paintIcon(type, at, heading, color, mapIconScale(type, extent, iconScale));
      } });
  }

  function paintSearchPattern(route, pattern, color) {
    if (!pattern) return;
    route(pattern.center, color);
    route(pattern.left, "rgba(55,82,92,.66)", true);
    route(pattern.right, "rgba(55,82,92,.66)", true);
  }

  function paintSearchPreview(route) {
    if (!searchMode()) return;
    const points = M.inMap(searchAim) && (!draft.length || M.distance(draft.at(-1), searchAim) > .1) ?
      [...draft, searchAim] : draft;
    if (!points.length) return;
    for (const g of selectedGroups().filter(g => M.TYPES[g.type].scout)) {
      const plan = M.searchPreview(game, g, { kind: "search", route: points });
      paintSearchPattern(route, plan, factionColor[g.side]);
    }
  }

  function flightWave(g) {
    if (M.isWaveMember(g) || (g.package != null && g.elements.some(M.returningFromStrike))) {
      return { number: g.package, label: tr("waveLabel", g.package) };
    }
    const number = g.order?.escortPackage;
    if (g.order?.kind === "escort" && number != null &&
        (g.state !== "air" || g.elements.some(e => e.status === "air" && !e.returning))) {
      return { number, label: tr("escortWaveLabel", number) };
    }
    return null;
  }

  function paintFlight(g, pos, heading, t, marker, selected, engaged = false, label = selected) {
    const p = t.to(pos);
    const color = factionColor[g.side];
    const scale = airIconScale(g.type) * marker;
    let wave;
    if (!replayFrame()) {
      const routeWave = game.airWaveRoutes?.find(route => route.memberIds.includes(g.id));
      wave = routeWave ? { number: routeWave.number, label: tr("waveLabel", routeWave.number) } : flightWave(g);
    }
    const radius = Math.max(13, 18 * scale + (M.TYPES[g.type].scout ? 4 : 0), (engaged ? 19 : selected ? 16 : 0) * marker + 2);
    sprites.push({ p, radius: Math.ceil(radius), iconScale: scale, kind: "own", id: g.id, type: g.type, color, selected, engaged,
      unit: g, family: "air", position: pos, heading, wave,
      label: label ? unitName(M.TYPES[g.type].label) + (editionTwo && wave ? " · " + wave.label : "") : "", fontSize: 12,
      paint: (at, extent, markerState) => {
        if (markerState?.selected ?? selected) ring(at, screen, 16 * marker, selectionColor);
        if (markerState?.engaged ?? engaged) ring(at, screen, 19 * marker, highContrast ? "#a52828" : "#ff716d", [2, 3]);
        paintIcon(g.type, at, heading ?? 0, color, mapIconScale(g.type, extent, scale), extent ? "#fffaf0" : oceanColor);
      } });
  }

  // Only Core can grant membership. A partial, ambiguous or inconsistent
  // projection must leave every marker available for individual layout.
  function stackCandidates(visible, priority) {
    const replay = replayFrame();
    const groups = (replay || game).operationalGroups;
    if (!Array.isArray(groups) || !groups.length || leaving || (!replay && game.phase !== "play")) return;
    const view = replay ? replayView : game.human;
    const flights = new Map(), claimed = new Set(), repeated = new Set();
    for (const sprite of visible) {
      if (sprite.kind !== "own" || !sprite.position || sprite.unit.state !== "air") continue;
      flights.set(sprite.id, flights.has(sprite.id) ? null : sprite);
    }
    // Reject both claims even when the second would fail another check.
    for (const group of groups) {
      if (!Array.isArray(group?.memberIds)) continue;
      for (const id of group.memberIds) {
        if (claimed.has(id)) repeated.add(id);
        claimed.add(id);
      }
    }
    const candidates = new Map();
    for (const group of groups) {
      if (!Array.isArray(group?.memberIds) || group.memberIds.length < 2) continue;
      const { side, memberIds } = group;
      if ((side !== "us" && side !== "jp") || (view !== "all" && side !== view)) continue;
      const members = memberIds.map(id => flights.get(id));
      if (!members.every(s => s && typeof s.id === "string" && s.id && !repeated.has(s.id) &&
          s.unit.side === side && s.unit.counter?.instanceId === s.id &&
          s.position.x === members[0].position.x && s.position.y === members[0].position.y)) continue;
      // Preserve Core order on ties, including the untouched front face.
      const top = members.reduce((a, b) => priority(b) > priority(a) ? b : a);
      const key = JSON.stringify([room.roomId, room.epoch, view, replayIndex, side, memberIds]);
      candidates.set(top, { key, members });
    }
    return candidates;
  }

  // Measure the actual translated lines before reserving the face and its relief.
  // A long designation or part number must never squeeze the text horizontally.
  function counterLayout(sprite, detailed, stack) {
    const { name, assignment, part } = counterText(sprite.unit.counter);
    const countdown = detailed ? sprite.countdown : "";
    const size = detailed ? (narrowMap() ? counterSizes.narrow : counterSizes.wide) : counterSizes.compact;
    const { padding, height } = size;
    const titleFont = "bold " + size.title + "px Arial";
    const partFont = "bold " + size.part + "px Arial";
    const baseFont = size.base + "px Arial";
    const clockFont = countdown && size.clock + "px Arial";
    const measure = (text, font) => {
      ctx.font = font;
      return ctx.measureText(text).width;
    };
    ctx.save();
    const heading = measure(name, titleFont) + (part ? measure(part, partFont) + 5 : 0);
    const badge = stack && tr("stackSize", stack.members.length);
    const badgeFont = detailed ? "bold 15px Arial" : "bold 13px Arial";
    const longest = Math.max(heading, measure(assignment, baseFont), countdown ? measure(countdown, clockFont) : 0,
      badge ? measure(badge, badgeFont) + 18 : 0);
    ctx.restore();
    const width = Math.max(size.width, Math.ceil(longest) + padding * 2);
    const depth = stack ? (stack.members.length > 2 ? 10 : 5) : 0;
    const footer = stack ? (detailed ? 26 : 23) : 0;
    return { name, assignment, part, countdown, titleFont, partFont, baseFont, clockFont, padding, width, height, detailed,
      badge, badgeFont, depth, footer };
  }

  function paintStack({ x, y }, { width, height, depth, footer, badge, badgeFont, detailed }) {
    ctx.save();
    for (let offset = depth; offset > 0; offset -= 5) {
      ctx.beginPath();
      ctx.roundRect(x + offset, y + offset, width, height + footer, detailed ? 10 : 7);
      ctx.fillStyle = offset === 5 ? "#253138" : "#59666c";
      ctx.fill();
      ctx.strokeStyle = "#eef1f2";
      ctx.lineWidth = 1;
      ctx.stroke();
    }
    ctx.font = badgeFont;
    ctx.fillStyle = "#fff";
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    const left = x + 5 + (width - ctx.measureText(badge).width - 18) / 2;
    const center = y + height + 4 + footer / 2;
    ctx.strokeRect(left, center - 6, 9, 9);
    ctx.fillStyle = "#253138";
    ctx.fillRect(left + 3, center - 3, 9, 9);
    ctx.strokeRect(left + 3, center - 3, 9, 9);
    ctx.fillStyle = "#fff";
    ctx.fillText(badge, left + 18, center);
    ctx.restore();
  }

  function paintCounter(sprite, box, layout) {
    if (layout.scale) {
      paintChartCounter(sprite, box, layout);
      return;
    }
    const { x, y } = box;
    const { name, assignment, part, countdown, titleFont, partFont, baseFont, clockFont, padding, width, height, detailed } = layout;
    const counter = sprite.unit.counter;
    const { face, ink } = counter.profile;
    const silhouette = paths[sprite.unit.island ? "island" : counter.silhouetteKey];
    const corner = detailed ? 10 : 7;
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(x, y + 3, width, height, corner);
    ctx.fillStyle = "#3b3d3f";
    ctx.fill();
    ctx.beginPath();
    ctx.roundRect(x, y, width, height, corner);
    ctx.fillStyle = face;
    ctx.fill();
    const rim = highContrast ? "#46606c" : "#ffffff70";
    ctx.strokeStyle = sprite.selected ? selectionColor : sprite.engaged ? "#a52828" : rim;
    ctx.lineWidth = sprite.selected || sprite.engaged ? 2 : 1;
    ctx.stroke();
    if (sprite.selected) {
      ctx.beginPath();
      ctx.roundRect(x + 2, y + 2, width - 4, height - 4, corner - 2);
      ctx.strokeStyle = highContrast ? "#ffffff" : "#ffffffba";
      ctx.lineWidth = 1;
      ctx.stroke();
      if (sprite.engaged) {
        ctx.strokeStyle = "#a52828";
        ctx.lineWidth = 2;
        ctx.setLineDash([2, 3]);
        ctx.stroke();
      }
    }
    ctx.fillStyle = ink;
    const top = y + (detailed ? 21 : 15);
    const bottom = y + height - (detailed ? 8 : 6);
    const center = x + width / 2;
    ctx.textBaseline = "alphabetic";
    ctx.textAlign = part ? "left" : "center";
    ctx.font = titleFont;
    ctx.fillText(name, part ? x + padding : center, top);
    if (part) {
      ctx.textAlign = "right";
      ctx.font = partFont;
      ctx.fillText(part, x + width - padding, top);
    }
    ctx.textAlign = "center";
    ctx.font = baseFont;
    if (assignment) ctx.fillText(assignment, center, bottom);
    const clockLine = bottom - (assignment ? 19 : 0);
    if (countdown) {
      ctx.font = clockFont;
      ctx.fillText(countdown, center, clockLine);
    }
    if (silhouette) {
      const lower = countdown ? clockLine - 14 : bottom - (detailed ? 16 : 12);
      const angle = sprite.heading ?? 0;
      // Fit the catalog ship view box at its current heading between both lines.
      const ship = sprite.unit.kind && !sprite.unit.island;
      const extent = ship ? 38 * Math.abs(Math.sin(angle)) + 20 * Math.abs(Math.cos(angle)) : 36;
      const scale = Math.min((width - padding * 2) / 44, (lower - top - 4) / extent);
      ctx.translate(center, (top + lower) / 2);
      ctx.rotate(angle);
      ctx.scale(scale, scale);
      ctx.fill(silhouette);
    }
    ctx.restore();
  }

  function groupMapMarkers(projection, scaleBar, { navalByScale, airByScale }) {
    const replay = replayFrame();
    if (!replay && game.phase === "setup") return;
    const state = replay || game;
    const perspective = replay ? replayView : game.human;
    const naval = sprites.filter(sprite => sprite.family === "naval" && sprite.p.x >= 0 &&
      sprite.p.x < canvas.width && sprite.p.y >= 0 && sprite.p.y < canvas.height);
    const eligible = new Map(naval.filter(sprite => sprite.unit.navalVisual).map(sprite => [sprite.id, sprite]));
    const representedIds = new Set(naval.filter(sprite => !eligible.has(sprite.id)).map(sprite => sprite.id));

    // A historical label is presentation metadata, never a shared order.
    // Count the full projected roster, including ships outside the viewport.
    const formationSizes = new Map();
    const formationKey = ship => ship.side + ":" + ship.counter.formation;
    for (const ship of replay ? state.ships : Object.values(state.bases)) {
      if (ship.island || !ship.counter?.formation) continue;
      const key = formationKey(ship);
      formationSizes.set(key, (formationSizes.get(key) ?? 0) + 1);
    }
    for (const sprite of eligible.values()) {
      const ship = sprite.unit;
      if (ship.counter?.formation && formationSizes.get(formationKey(ship)) === 1) {
        sprite.singleFormation = ship.counter.formation;
      }
    }

    function group(members, anchor, { side, number, flagshipId, representativeId }) {
      const best = Math.min(...members.map(sprite => sprite.unit.navalVisual.priority));
      const peers = members.filter(sprite => sprite.unit.navalVisual.priority === best);
      const representative = peers.find(sprite => sprite.id === flagshipId) ??
        peers.find(sprite => sprite.id === representativeId) ??
        peers.reduce((a, b) => a.id < b.id ? a : b);
      const key = JSON.stringify([room.roomId, room.epoch, perspective, replayIndex, side,
        number === undefined ? members.map(sprite => sprite.id) : number]);
      const { p, heading } = anchor;
      for (const member of members) {
        representedIds.add(member.id);
        member.covered = member !== representative;
      }
      const ship = representative.unit;
      const formation = ship.counter?.formation;
      const historical = number === undefined && formation &&
        formationSizes.get(formationKey(ship)) === members.length &&
        members.every(member => member.unit.counter?.formation === formation) ? formation : undefined;
      Object.assign(representative, { p, heading, selected: members.some(sprite => sprite.selected),
        stack: { key, members, naval: true, number, historical } });
    }

    for (const force of state.taskForces ?? []) {
      if (perspective !== "all" && force.side !== perspective) continue;
      const members = force.memberIds.map(id => eligible.get(id)).filter(sprite => sprite?.unit.side === force.side);
      if (members.length) group(members, members[0], force);
    }

    if (!navalByScale && !airByScale) return;
    const air = new Map();
    if (airByScale) for (const sprite of sprites) {
      if (sprite.family !== "air" || sprite.unit.state !== "air") continue;
      // A flight plotted at several positions keeps its separate element markers.
      air.set(sprite.id, air.has(sprite.id) ? null : sprite);
    }
    for (const cluster of EskivoskiInterface.midwayVisualGroups(state, {
      projection, scaleBar, perspective, width: canvas.width, height: canvas.height, representedIds,
      airMarkers: [...air.values()].filter(Boolean)
    })) {
      if (cluster.memberIds.length < 2) continue;
      if (cluster.family === "naval") {
        if (!navalByScale) continue;
        const members = cluster.memberIds.map(id => eligible.get(id)).filter(Boolean);
        if (members.length > 1) group(members, eligible.get(cluster.centerId) ?? members[0], cluster);
        continue;
      }
      const members = cluster.memberIds.map(id => air.get(id));
      const center = air.get(cluster.centerId);
      const key = JSON.stringify([room.roomId, room.epoch, perspective, replayIndex, "air", cluster.side, cluster.memberIds]);
      const wave = members.every(member => member.wave?.number === center.wave?.number) ? center.wave : null;
      for (const member of members) member.covered = member !== center;
      Object.assign(center, { selected: members.some(member => member.selected),
        engaged: members.some(member => member.engaged), stack: { key, members, visualAir: true, wave } });
    }
  }

  function airBadges(sprite) {
    const { p, stack } = sprite;
    const wave = stack?.visualAir ? stack.wave : sprite.wave;
    const badges = [];
    function add(text, width, offset, circular) {
      const height = 18;
      const x = Math.max(0, Math.min(canvas.width - width, p.x + 8));
      const y = Math.max(0, Math.min(canvas.height - height, p.y + offset));
      badges.push({ x, y, width, height, text, circular });
    }
    if (stack?.visualAir) add(String(stack.members.length), 18, -22, true);
    if (wave) {
      const text = "O·" + wave.number;
      ctx.save();
      ctx.font = "bold 11px Arial";
      const width = Math.ceil(ctx.measureText(text).width) + 10;
      ctx.restore();
      const offset = stack?.visualAir && p.y > canvas.height - 23 ? -40 : 5;
      add(text, width, offset, false);
    }
    return badges;
  }

  function paintAirBadges(badges, color) {
    ctx.save();
    ctx.font = "bold 11px Arial";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.lineWidth = 1;
    for (const { x, y, width, height, text, circular } of badges) {
      const center = x + width / 2;
      ctx.beginPath();
      if (circular) ctx.arc(center, y + height / 2, height / 2 - 1, 0, Math.PI * 2);
      else ctx.roundRect(x + 1, y + 1, width - 2, height - 2, 3);
      ctx.fillStyle = circular ? "#fffaf0" : "#162329";
      ctx.strokeStyle = circular ? color : "#fffaf0";
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = circular ? "#162329" : "#fffaf0";
      ctx.fillText(text, center, y + height / 2);
    }
    ctx.restore();
  }

  function chartCounterLayout(sprite, width, stack) {
    const { unit } = sprite;
    const { name, assignment, part } = unit.counter ? counterText(unit.counter) : { name: unitName(unit.name) };
    const navalGroup = sprite.stack?.naval ? sprite.stack : null;
    const count = navalGroup ? String(navalGroup.members.length) : sprite.singleFormation ? "1" : "";
    const footer = navalGroup?.number !== undefined ? "TF·" + navalGroup.number :
      navalGroup ? navalGroup.historical : assignment;
    return { name: sprite.family === "naval" ? unitName(unit.name) : name, assignment,
      part, width, height: width * 62 / 68, scale: width / 68, count, footer,
      badge: stack && tr("stackSize", stack.members.length), depth: stack ? (stack.members.length > 2 ? 10 : 5) : 0 };
  }

  function chartCounterBounds(face, { scale, depth }) {
    return { x: face.x - scale, y: face.y - scale, width: face.width + (2 + depth) * scale,
      height: face.height + (4 + depth) * scale };
  }

  const chartCardboard = new Map();
  function chartCardboardFor(face, aircraft) {
    const key = (aircraft ? "air:" : "naval:") + face;
    if (chartCardboard.has(key)) return chartCardboard.get(key);
    // Bake the stock in counter coordinates so panning, replay and zoom reuse the same grain.
    const tile = document.createElement("canvas");
    tile.width = 68;
    tile.height = 65;
    const paper = tile.getContext("2d");
    const thickness = paper.createLinearGradient(0, 60, 0, 65);
    thickness.addColorStop(0, "#ac8960");
    thickness.addColorStop(.55, "#8c6947");
    thickness.addColorStop(1, "#624a35");
    paper.beginPath();
    paper.roundRect(0, 3, 68, 62, 4);
    paper.fillStyle = thickness;
    paper.fill();

    paper.save();
    paper.beginPath();
    paper.roundRect(0, 0, 68, 62, 4);
    paper.clip();
    paper.fillStyle = face;
    paper.fillRect(0, 0, 68, 62);
    // Soften the highlights where light markings sit on dark aircraft stock.
    const light = paper.createLinearGradient(0, 0, 68, 62);
    light.addColorStop(0, aircraft ? "#fff8de24" : "#fff8de48");
    light.addColorStop(.45, "#fff8de00");
    light.addColorStop(1, "#79502a32");
    paper.fillStyle = light;
    paper.fillRect(0, 0, 68, 62);

    // Fade the warm cut edges into the face over a few pixels.
    for (const [x, y, dx, dy, shade] of [
      [0, 0, 6, 0, "#8155263d"], [68, 0, -8, 0, "#81552658"],
      [0, 0, 0, 6, "#81552636"], [0, 62, 0, -9, "#81552660"]
    ]) {
      const edge = paper.createLinearGradient(x, y, x + dx, y + dy);
      edge.addColorStop(0, shade);
      edge.addColorStop(1, "#81552600");
      paper.fillStyle = edge;
      paper.fillRect(0, 0, 68, 62);
    }

    // Seeded grain gives each face the same printed stock and never flickers on redraw.
    const grainHighlight = aircraft ? "#fff8df14" : "#fff8df28";
    let seed = 193;
    for (let y = 0; y < 62; y++) {
      for (let x = 0; x < 68; x++) {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        const tone = seed >>> 28;
        if (tone < 4 || tone >= 12) {
          paper.fillStyle = tone < 4 ? "#5d381816" : grainHighlight;
          paper.fillRect(x, y, 1, 1);
        }
      }
    }
    paper.restore();
    chartCardboard.set(key, tile);
    return tile;
  }

  // Compose once per draw on a reusable surface. Fade the finished piece as
  // a whole so the background does not bleed through the ink a second time.
  const contactTile = document.createElement("canvas");
  contactTile.width = contactTile.height = 92;
  const print = contactTile.getContext("2d");
  print.scale(2, 2);

  function paintContactCounter(sprite, box) {
    const { symbol, enemy } = sprite;
    const { face, ink } = MidwayUnitConfiguration.surfacePalettes?.[enemy] ??
      { face: "#eee6d4", ink: sprite.color };
    print.clearRect(0, 0, 46, 46);
    if (highContrast) {
      print.fillStyle = face;
      print.beginPath();
      print.roundRect(.5, .5, 45, 45, 3);
      print.fill();
      print.strokeStyle = ink;
      print.stroke();
    } else print.drawImage(chartCardboardFor(face, false), 0, 0, 46, 46);
    print.fillStyle = ink;
    if (symbol.icon === "unknownTrack") {
      print.font = "bold 28px Arial";
      print.textAlign = "center";
      print.fillText("?", 23, 28);
    } else {
      print.font = "bold 11px Arial";
      print.textAlign = "left";
      print.fillText(symbol.title ?? symbol.name, 3, 11, 40);
      print.save();
      print.translate(23, 21);
      print.fill(paths[symbol.icon] ?? paths.vessel, "evenodd");
      print.restore();
    }
    print.font = "bold 10.5px Arial";
    print.textAlign = "right";
    print.fillText(symbol.percent + "%", 43, 40);
    ctx.save();
    ctx.globalAlpha = highContrast ? Math.max(.75, symbol.opacity) : symbol.opacity;
    if (symbol.saturation < 1) ctx.filter = "saturate(" + symbol.saturation + ")";
    ctx.drawImage(contactTile, box.x, box.y, box.width, box.height);
    ctx.restore();
    function outline(margin, color, dash) {
      ctx.save();
      ctx.lineWidth = 2;
      ctx.strokeStyle = color;
      ctx.setLineDash(dash);
      ctx.beginPath();
      ctx.roundRect(box.x - margin, box.y - margin, box.width + 2 * margin, box.height + 2 * margin, 5);
      ctx.stroke();
      ctx.restore();
    }
    if (sprite.selected) outline(2, selectionColor, []);
    if (sprite.follow) outline(5, followColor, [3, 3]);
  }

  function paintChartCounter(sprite, { x, y }, { name, assignment, part, scale, depth, badge, count, footer }) {
    const { unit } = sprite;
    const { face, ink } = unit.counter?.profile ?? { face: "#eee6d4", ink: sprite.color };
    const silhouetteKey = unit.navalVisual?.key ?? unit.counter.silhouetteKey;
    const silhouette = paths[sprite.unit.island ? "island" : silhouetteKey];
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(scale, scale);
    const aircraft = sprite.family === "air";
    const outline = sprite.selected ? (aircraft ? ink : selectionColor) : sprite.engaged ? "#ff716d" : null;
    if (!highContrast && (aircraft || sprite.family === "naval")) {
      const stock = chartCardboardFor(face, aircraft);
      for (let offset = depth; offset >= 0; offset -= 5) ctx.drawImage(stock, offset, offset);
      if (outline) {
        ctx.beginPath();
        ctx.roundRect(0, 0, 68, 62, 4);
        ctx.lineWidth = 2;
        ctx.strokeStyle = outline;
        ctx.stroke();
      }
    } else {
      for (let offset = depth; offset >= 0; offset -= 5) {
        ctx.beginPath();
        ctx.roundRect(offset, offset + 3, 68, 62, 4);
        ctx.fillStyle = "#342c24";
        ctx.fill();
        if (offset > 0) {
          ctx.beginPath();
          ctx.roundRect(offset, offset, 68, 62, 4);
          ctx.fillStyle = face;
          ctx.fill();
        }
      }
      ctx.beginPath();
      ctx.roundRect(0, 0, 68, 62, 4);
      ctx.fillStyle = face;
      ctx.fill();
      const finish = ctx.createLinearGradient(0, 0, 50, 62);
      finish.addColorStop(0, "#ffffff36");
      finish.addColorStop(.42, "#ffffff00");
      finish.addColorStop(1, "#39230e46");
      ctx.fillStyle = finish;
      ctx.fill();
      ctx.lineWidth = outline ? 2 : 1;
      ctx.strokeStyle = outline ?? "#534330";
      ctx.stroke();
      ctx.beginPath();
      ctx.roundRect(2, 2, 64, 58, 3);
      ctx.lineWidth = 1;
      ctx.strokeStyle = "#ffffff65";
      ctx.stroke();
    }
    ctx.fillStyle = ink;
    ctx.textBaseline = "alphabetic";
    ctx.textAlign = "left";
    if (sprite.family === "naval") {
      paintNavalLabels(name, footer, count, face, ink);
    } else {
      const edgeLabel = badge || part;
      ctx.font = "bold 13px Arial";
      ctx.fillText(name, 5, 15, edgeLabel ? 39 : 58);
      if (edgeLabel) {
        ctx.textAlign = "right";
        ctx.font = "bold 12px Arial";
        ctx.fillText(edgeLabel, 63, 15, 17);
      }
      ctx.textAlign = "left";
      ctx.font = "13px Arial";
      if (assignment) ctx.fillText(assignment, 5, 55, 36);
    }
    if (silhouette) {
      const angle = sprite.heading ?? 0;
      // Reserve the area between the name and the footer even on a north/south course.
      const vertical = 38 * Math.abs(Math.sin(angle)) + 10 * Math.abs(Math.cos(angle));
      const iconScale = sprite.family === "naval" ? Math.min(1.64, 18 / vertical) : 28 / 36;
      ctx.translate(34, 32);
      ctx.rotate(angle);
      ctx.scale(iconScale, iconScale);
      ctx.fill(silhouette);
    }
    ctx.restore();
  }

  function paintNavalLabels(name, footer, count, face, ink) {
    ctx.save();
    // Lay out the face in the approved 46 px design space, including overrides.
    ctx.scale(68 / 46, 68 / 46);
    if (count && !footer) {
      ctx.beginPath();
      ctx.arc(37, 9, 6.45, 0, Math.PI * 2);
      ctx.fillStyle = "#fffaf0";
      ctx.fill();
      ctx.strokeStyle = ink;
      ctx.lineWidth = 1.15;
      ctx.stroke();
      ctx.fillStyle = ink;
      ctx.font = "bold 10.8px Arial";
      ctx.textAlign = "center";
      ctx.fillText(count, 37, 12.6, 10.8);
    } else {
      ctx.font = "bold 11px Arial";
      ctx.fillText(name, 3, 12, 40);
      if (footer) {
        const width = count ? 26.8 : Math.min(42, Math.max(26.8, ctx.measureText(footer).width + 4));
        ctx.beginPath();
        ctx.roundRect(2, 28, width, 13, 1.6);
        if (count) ctx.rect(30.5, 28, 13, 13);
        ctx.fill();
        ctx.fillStyle = face;
        ctx.textAlign = "center";
        if (count) ctx.fillText(count, 37, 38.4, 11);
        ctx.font = footer.length > 5 ? "bold 9.5px Arial" : "bold 10.3px Arial";
        ctx.fillText(footer, 2 + width / 2, 38, width - 2.3);
      }
    }
    ctx.restore();
  }

  function paintOperationalMarkers(furniture, symbolMetrics) {
    const detailed = camera.zoom >= (narrowMap() ? 7 : 6);
    const representation = MidwayUnitConfiguration.mapRepresentation;
    const useCounter = family => symbolMetrics.modeFor(family) === "counter";
    const airCounters = useCounter("air");
    // Anchor a selected ground operation at its base. Only its counter can be
    // placed there, so overflow cannot make a parked flight appear airborne.
    const pilot = Array.isArray(game.organization?.units);
    if (airCounters && (detailed || pilot)) {
      const replay = replayFrame();
      const flight = id => replay ? replay.flights.find(g => g.id === id) : game.flights[id];
      const selected = selection.size === 1 && flight(first());
      const ids = new Set(selection);
      // Show parked siblings from this projection at their respective bases.
      // A shared designation or an automatic diversion is not a player split.
      if (pilot && selected?.counter?.part && !selected.name.diverted) {
        for (const peer of replay?.flights ?? roster()) {
          if (peer.counter?.part && !peer.name.diverted && peer.side === selected.side &&
              peer.counter.entryId === selected.counter.entryId) ids.add(peer.id);
        }
      }
      for (const id of ids) {
        const unit = flight(id);
        const countdown = detailed && selection.has(id) && unit?.counter && counterCountdown(unit);
        const organized = pilot && unit?.counter && !unit.name.diverted && unit.state !== "lost" && unit.state !== "air" &&
          (replay ? replayView === "all" || unit.side === replayView : unit.side === game.human) &&
          (unit.counter.part || unit.counter.parentId || (!replay && game.organization.units.some(u => u?.id === id))) &&
          !sprites.some(sprite => sprite.id === id);
        if (!countdown && !organized) continue;
        const base = sprites.find(sprite => sprite.kind === "own" && sprite.id === unit.base);
        if (base) sprites.push({ p: base.p, kind: "own", unit, id, type: unit.type, family: "air", color: factionColor[unit.side],
          selected: selection.has(id), counterOnly: true, organized, countdown });
      }
    }
    const area = { x: 0, y: 0, width: canvas.width, height: canvas.height };
    // Clip only the hit target. The canvas crops the face at its true position.
    function visibleBounds(bounds) {
      const x = Math.max(0, bounds.x), y = Math.max(0, bounds.y);
      return { x, y, width: Math.min(area.width, bounds.x + bounds.width) - x,
        height: Math.min(area.height, bounds.y + bounds.height) - y };
    }
    if (game.phase === "setup" && !replayFrame() && representation && useCounter("naval")) {
      // Keep paint and hit order identical even when ships share an exact position.
      for (const sprite of sprites) {
        if (sprite.family === "naval" && sprite.unit?.counter) {
          sprite.deploymentLayer = deploymentDrag?.unit.id === sprite.id ? 3 : sprite.selected ? 2 : 1;
        }
      }
      sprites.sort((a, b) => (a.deploymentLayer ?? 0) - (b.deploymentLayer ?? 0));
    }
    const visible = sprites.filter(sprite => contains(area, sprite.p));
    if (detailed && !representation) for (const sprite of visible) {
      if (sprite.unit?.counter && useCounter(sprite.family)) sprite.countdown ??= counterCountdown(sprite.unit);
    }
    const layered = representation || visible.some(sprite => sprite.stack?.naval);
    const isAirOverlay = sprite => Boolean(layered && (sprite.family === "air" || sprite.contactKind === "air"));
    const anchors = visible.filter(sprite => !sprite.covered && !isAirOverlay(sprite))
      .map(sprite => {
        // A naval report stays at its observed point. Reserve its full face
        // before placing even the selected ship's movable detail card.
        const size = sprite.contactKind === "naval" && useCounter("naval")
          ? symbolMetrics.tokenWidth : sprite.fixed ? 2 * sprite.fixedRadius + 2 : 6;
        return { sprite, box: centeredBox(sprite.p, size) };
      });
    for (const { sprite, box } of anchors) if (sprite.fixed) {
      furniture.push(box);
      if (sprite.fixedLabel) furniture.push(sprite.fixedLabel);
    }
    const placed = [];
    const airBounds = [];
    const symbols = new Map();
    const guides = [];
    const counters = new Set();
    const priority = sprite => 8 * Number(Boolean(sprite.selected)) + 4 * Number(Boolean(sprite.engaged)) +
      2 * Number(Boolean(sprite.countdown)) + Number(Boolean(sprite.label));
    const stacks = airCounters ? stackCandidates(visible, priority) : null;
    const rank = sprite => priority(sprite) * 2 + (stacks?.has(sprite) ? 1 : 0);
    // Keep ordering independent of screen position and snapshot iteration order.
    const ordered = visible.filter(sprite => !sprite.fixed || sprite.countdown ||
      (representation && sprite.unit?.counter && useCounter(sprite.family))).sort((a, b) => rank(b) - rank(a) ||
      (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    for (const sprite of ordered) {
      if (sprite.covered) continue;
      const { p, radius, label, fontSize } = sprite;
      if (isAirOverlay(sprite)) {
        sprite.airOverlay = true;
        const stack = stacks?.get(sprite);
        if (airCounters && sprite.unit?.counter) {
          const layout = chartCounterLayout(sprite, symbolMetrics.tokenWidth, stack);
          const face = centeredBox(p, layout.width, layout.height);
          if (stack) {
            sprite.stack = stack;
            sprite.engaged = stack.members.some(member => member.engaged);
            for (const member of stack.members) if (member !== sprite) member.covered = true;
          }
          sprite.bounds = chartCounterBounds(face, layout);
          sprite.draw = () => paintCounter(sprite, face, layout);
        } else {
          sprite.bounds = centeredBox(p, radius * 2);
          const badges = airBadges(sprite);
          sprite.badges = badges;
          sprite.draw = () => {
            sprite.paint(p, symbolMetrics.silhouetteExtent, sprite);
            if (badges.length) paintAirBadges(badges, sprite.color);
          };
          airBounds.push(...badges);
        }
        sprite.bounds = visibleBounds(sprite.bounds);
        airBounds.push(sprite.bounds);
        sprite.onAnchor = true;
        continue;
      }
      const free = (box, at, onAnchor, clearGuide) => withinMap(box) && !furniture.some(other => overlaps(box, other)) &&
        !placed.some(other => overlaps(box, other) || (clearGuide && !onAnchor && crosses(other, p, at))) &&
        !(clearGuide && guides.some(guide => crosses(box, guide.p, guide.at))) &&
        !anchors.some(anchor => (!onAnchor || anchor.sprite !== sprite) && overlaps(box, anchor.box));
      const mark = (bounds, at, paint, onAnchor = false) => {
        sprite.bounds = bounds;
        sprite.draw = paint;
        sprite.onAnchor = onAnchor;
        if (!onAnchor) guides.push({ p, at, sprite });
        placed.push(bounds);
      };
      // Slide edge candidates along the margin. Keep the projected point intact
      // and run the same anchor, furniture and guide checks after sliding.
      const displacedPoint = (offset, halfWidth, halfHeight) => ({
        x: Math.max(markerInset + halfWidth, Math.min(canvas.width - markerInset - halfWidth, p.x + offset.x)),
        y: Math.max(markerInset + halfHeight, Math.min(canvas.height - markerInset - halfHeight, p.y + offset.y))
      });
      if (sprite.contactKind === "naval" && useCounter("naval")) {
        const face = centeredBox(p, symbolMetrics.tokenWidth);
        sprite.navalCounter = true;
        mark(visibleBounds(face), p, () => paintContactCounter(sprite, face), true);
        continue;
      }
      if (sprite.stack?.naval || (sprite.unit?.counter && useCounter(sprite.family) && !counters.has(sprite.id))) {
        if (sprite.stack?.naval || (representation && sprite.family === "naval")) {
          const layout = chartCounterLayout(sprite, symbolMetrics.tokenWidth);
          const face = centeredBox(p, layout.width, layout.height);
          sprite.navalCounter = true;
          mark(visibleBounds(chartCounterBounds(face, layout)), p, () => paintCounter(sprite, face, layout), true);
          counters.add(sprite.id);
          continue;
        }
        const placeCounter = (detail, stack) => {
          const layout = counterLayout(sprite, detail, stack);
          const width = layout.width + 2 + layout.depth;
          const height = layout.height + 5 + layout.depth + layout.footer;
          return markerOffsets.some(offset => {
            const at = displacedPoint(offset, width / 2, height / 2);
            const box = centeredBox(at, width, height);
            if (!free(box, at, false, true)) return false;
            if (stack) {
              sprite.stack = stack;
              sprite.engaged = stack.members.some(s => s.engaged);
              for (const member of stack.members) if (member !== sprite) member.covered = true;
            }
            const face = { x: box.x + 1, y: box.y + 1 };
            const drawFixed = sprite.draw;
            mark(box, at, () => {
              drawFixed?.();
              if (stack) paintStack(face, layout);
              paintCounter(sprite, face, layout);
            });
            counters.add(sprite.id);
            return true;
          });
        };
        const stack = stacks?.get(sprite);
        if (stack && ((detailed && placeCounter(true, stack)) || placeCounter(false, stack))) continue;
        if (detailed && placeCounter(true)) continue;
        if ((!sprite.fixed || representation) && (!sprite.counterOnly || sprite.organized) && placeCounter(false)) continue;
        if (representation && !sprite.fixed && !sprite.counterOnly) {
          // Keep the declared symbol when there is no collision-free slot.
          const layout = counterLayout(sprite, false);
          const at = displacedPoint({ x: 0, y: 0 }, layout.width / 2 + 1, layout.height / 2 + 3);
          const box = centeredBox(at, layout.width + 2, layout.height + 5);
          mark(box, at, () => paintCounter(sprite, { x: box.x + 1, y: box.y + 1 }, layout), true);
          counters.add(sprite.id);
          continue;
        }
      }
      if (sprite.fixed || sprite.counterOnly) continue;

      const diameter = radius * 2;
      const labelWidth = label ? captionWidth(label, fontSize) : 0;
      const compact = (at, width, left, onAnchor, clearGuide) => {
        const box = centeredBox(at, diameter);
        if (left) box.x -= width;
        box.width += width;
        if (!free(box, at, onAnchor, clearGuide)) return false;
        const captionBox = width && centeredBox({ x: left ? box.x + width / 2 : at.x + radius + width / 2,
          y: at.y }, width, fontSize + 8);
        symbols.set(box, { at, sprite, captionBox });
        mark(box, at, () => {
          sprite.paint(at, representation && (sprite.family === "naval" || sprite.contactKind === "naval")
            ? symbolMetrics.silhouetteExtent : undefined);
          if (width) caption(label, { x: left ? box.x + 2 : at.x + radius + 2, y: at.y + 4 }, sprite.color, fontSize);
        }, onAnchor);
        return true;
      };
      const place = (width, clearGuide) => compact(p, width, false, true, clearGuide) ||
        (width > 0 && compact(p, width, true, true, clearGuide)) ||
        markerOffsets.some(offset => {
          const at = displacedPoint(offset, radius + width / 2, radius);
          const left = offset.x < 0;
          at.x += (left ? 1 : -1) * width / 2;
          return compact(at, width, left, false, clearGuide);
        });
      if (!place(labelWidth, true) && !place(labelWidth, false) && labelWidth) {
        if (!place(0, true)) place(0, false);
      }
    }

    if (stacks || stackControls.size || visible.some(sprite => sprite.stack)) syncStackControls(visible.filter(sprite => !sprite.covered));
    const occupied = [...furniture, ...placed, ...airBounds];
    function blocked(box) {
      return occupied.some(other => {
        if (!overlaps(box, other)) return false;
        // The hit target includes empty space above and below the caption
        // and in the corners around a rotated aircraft.
        const symbol = symbols.get(other);
        if (!symbol) return true;
        const { at, sprite, captionBox } = symbol;
        if (captionBox && overlaps(box, captionBox)) return true;
        const scale = sprite.iconScale;
        if (!scale || sprite.selected || sprite.engaged) return overlaps(box, centeredBox(at, sprite.radius * 2));
        if (nearestDistance(box, at) < 17 * scale + 2) return true;
        const offset = scoutOffset(scale);
        return M.TYPES[sprite.type].scout && overlaps(box, centeredBox({ x: at.x + offset, y: at.y - offset }, 7));
      }) || anchors.some(anchor => overlaps(box, anchor.box));
    }
    return { occupied, blocked,
      draw: coordinates => drawMarkers(furniture, placed, ordered, guides, visible, coordinates) };
  }

  function drawMarkers(furniture, placed, ordered, guides, visible, coordinates) {
    // Guides are drawn below the symbols and end at their actual chart positions.
    ctx.save();
    // Include a pixel around the coordinate halos for antialiased guides.
    const guideClearance = coordinates.map(({ x, y, width, height }) =>
      ({ x: x - 1, y: y - 1, width: width + 2, height: height + 2 }));
    for (const box of [...furniture, ...guideClearance]) {
      ctx.beginPath();
      ctx.rect(0, 0, canvas.width, canvas.height);
      ctx.rect(box.x, box.y, box.width, box.height);
      ctx.clip("evenodd");
    }
    for (const { p, onAnchor, color, selected, engaged, fixed, counterOnly, covered } of ordered) {
      if (onAnchor || fixed || counterOnly || covered) continue;
      const ink = selected ? selectionColor : engaged ? "#a52828" : color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, selected || engaged ? 3 : 2, 0, Math.PI * 2);
      ctx.fillStyle = ink;
      ctx.fill();
    }
    ctx.beginPath();
    ctx.rect(0, 0, canvas.width, canvas.height);
    for (const { x, y, width, height } of placed) ctx.rect(x, y, width, height);
    ctx.clip("evenodd");
    for (const { p, at, sprite } of guides) {
      const color = sprite.selected ? selectionColor : sprite.engaged ? "#a52828" : sprite.color;
      line([p, at], screen, color);
    }
    ctx.restore();
    for (const sprite of visible) if (!sprite.airOverlay) sprite.draw?.();
    for (const sprite of visible) if (sprite.airOverlay) sprite.draw?.();
  }

  function spritesAt(point, ignoreVisualAir = false) {
    const placed = sprites.findLast(sprite => sprite.airOverlay &&
      (!ignoreVisualAir || !sprite.stack?.visualAir) && (contains(sprite.bounds, point) || sprite.badges?.some(box => contains(box, point)))) ??
      sprites.findLast(sprite => sprite.navalCounter && contains(sprite.bounds, point)) ??
      sprites.find(sprite => !sprite.annotation && (!ignoreVisualAir || !sprite.stack?.visualAir) &&
        contains(sprite.bounds, point));
    const fixed = sprites.find(sprite => sprite.fixed && M.distance(sprite.p, point) <= sprite.radius);
    return [placed, fixed].filter(Boolean);
  }

  function closeStack() {
    stackPicker.close();
    activeStack = null;
    updateHTML($("stack-members"), "");
    $("stack-title").textContent = "";
  }

  function navalGroupLabel({ number, members, historical }) {
    const count = tr(members.length === 1 ? "oneShip" : "shipCount", members.length);
    const label = number === undefined ? historical : "TF " + number;
    return label ? label + " · " + count : count;
  }

  function renderStack(stack) {
    const { members, naval } = stack;
    const title = (naval ? navalGroupLabel(stack) : tr("stackSize", members.length)) + " · " + tr(members[0].unit.side);
    if ($("stack-title").textContent !== title) $("stack-title").textContent = title;
    updateHTML($("stack-members"), members.map(({ unit, wave }) =>
      '<li><button type="button" data-key="' + esc(unit.id) + '" aria-pressed="' + selection.has(unit.id) + '">' +
      counterMarkup(unit, naval ? unit.navalVisual.key : unit.type) + '<span>' +
      (naval ? esc(unitName(unit.name)) : esc(groupName(unit.name)) + '<small>' +
        esc(tr("aircraftCount", unit.count, unit.initial)) +
        (stack.visualAir && wave ? " · " + esc(wave.label) : "") + '</small>') + '</span></button></li>').join(""));
  }

  function openStack(key) {
    // A poll or replay tick can supersede the hit before activation.
    renderMap();
    const control = stackControls.get(key);
    if (!control || stackPicker.open) return;
    activeStack = key;
    control.button.focus({ preventScroll: true });
    renderStack(control.stack);
    stackPicker.showModal();
    const list = $("stack-members");
    (list.querySelector('[aria-pressed="true"]') || list.querySelector("button")).focus();
  }

  // Keep the focus target over the entire hit area, including relief and
  // count. Never recreate a focused button just because the group moved.
  function syncStackControls(visible) {
    const shown = new Set();
    for (const { stack, unit, bounds } of visible) {
      if (!stack) continue;
      const { key, members } = stack;
      shown.add(key);
      let control = stackControls.get(key);
      if (!control) {
        const button = document.createElement("button");
        button.type = "button";
        button.setAttribute("aria-haspopup", "dialog");
        button.setAttribute("aria-controls", "stack-picker");
        button.addEventListener("click", () => openStack(key));
        $("map-stacks").append(button);
        control = { button };
        stackControls.set(key, control);
      }
      control.stack = stack;
      const { button } = control;
      const label = stack.visualAir
        ? [tr("stackOpen", tr("stackSize", members.length)), tr(unit.side), stack.wave?.label].filter(Boolean).join(" · ")
        : stack.naval
        ? [navalGroupLabel(stack), tr(unit.side), unitName(unit.name)].join(" · ")
        : [tr("stackOpen", tr("stackSize", members.length)), tr(unit.side),
          counterLabel(unit, counterText(unit.counter))].join(" · ");
      if (button.ariaLabel !== label) button.ariaLabel = label;
      Object.assign(button.style, { left: bounds.x + "px", top: bounds.y + "px",
        width: bounds.width + "px", height: bounds.height + "px" });
      if (key === activeStack) renderStack(stack);
    }
    for (const [key, { button }] of stackControls) {
      if (shown.has(key)) continue;
      if (key === activeStack) closeStack();
      if (document.activeElement === button) canvas.focus({ preventScroll: true });
      button.remove();
      stackControls.delete(key);
    }
  }

  $("stack-close").addEventListener("click", closeStack);
  stackPicker.addEventListener("cancel", event => { event.preventDefault(); closeStack(); });
  stackPicker.addEventListener("keydown", event => {
    event.stopPropagation();
    if (event.key === "Enter" && event.repeat) event.preventDefault();
    if (!["ArrowUp", "ArrowDown"].includes(event.key)) return;
    const buttons = [...$("stack-members").querySelectorAll("button")];
    const index = buttons.indexOf(event.target);
    if (index < 0) return;
    event.preventDefault();
    buttons[(index + (event.key === "ArrowUp" ? -1 : 1) + buttons.length) % buttons.length].focus();
  });
  $("stack-members").addEventListener("click", event => {
    const id = event.target.closest("button")?.dataset.key;
    renderMap();
    const stack = stackControls.get(activeStack)?.stack;
    const member = stack?.members.find(s => s.id === id);
    if (!member) return;
    closeStack();
    // An escort target requires an explicit member choice. Other picker
    // selections must not dispatch a transfer or an order for the visual group.
    if (stack.visualAir && !replayFrame() && mode === "escort" && !selection.has(id)) {
      contactAction(id);
    } else if (!replayFrame() && (stack.visualAir || (stack.naval && movableShip(id)))) {
      chooseUnit(id, event.shiftKey || $("multi").checked, true);
    } else {
      selection = new Set([id]);
      if (member.unit.base) expanded.add(member.unit.base);
      finishSelection(true);
    }
    renderMap();
  });

  function distinctContacts(sightings) {
    const contacts = new Map();
    // Keep the marker at an observed position, even when other pairs remain hidden.
    const priority = c => 8 * Number(Boolean(c.eliminated)) + 4 * Number(c.live) + 2 * Number(c.id === marked) + Number(Boolean(c.unitType));
    for (const c of sightings) {
      const key = c.airGroup ?? c.id;
      const previous = contacts.get(key);
      if (!previous || priority(c) > priority(previous) ||
          (priority(c) === priority(previous) && c.seen > previous.seen)) contacts.set(key, c);
    }
    return contacts.values();
  }

  function paintMeasure(t, furniture, overlays, route) {
    EskivoskiInterface.paintMeasure(measure, t, {
      line: (points, _, color, dashed) => route(points, color, dashed),
      language: getLanguage(), label: amount => tr("mapScale", amount),
      caption(text, p, color, size) {
        furniture.push({ x: p.x - 2, y: p.y - size - 2, width: captionWidth(text, size), height: size + 8 });
        overlays.push(() => caption(text, p, color, size));
      }
    });
  }

  function unitTypeLabel(type, contactKind) {
    if (M.TYPES[type]) return unitName(M.TYPES[type].label);
    if (type && tr.hasKey(type)) return tr(type);
    return tr(contactKind === "naval" ? "unknownNaval" : "unknownAircraft");
  }

  function hoverLabel(occupied) {
    if (!hoverPoint || measurePointer !== null || (pan && dragged) || deploymentDrag?.moved) return;
    const [nearest] = spritesAt(hoverPoint);
    if (!nearest) return;
    const label = nearest.symbol?.name ?? unitTypeLabel(nearest.type, nearest.contactKind);
    ctx.save();
    ctx.font = "600 12px system-ui";
    const width = Math.min(ctx.measureText(label).width + 12, canvas.width - 8);
    const height = 20;
    const target = nearest.bounds ?? centeredBox(nearest.p, nearest.radius * 2);
    const x = Math.max(4, Math.min(target.x, canvas.width - width - 4));
    const box = [target.y - height - 5, target.y + target.height + 5].map(y => ({ x, y, width, height }))
      .find(box => withinMap(box) && !occupied.some(other => overlaps(box, other)));
    ctx.restore();
    if (!box) return;
    occupied.push(box);
    return () => {
      ctx.save();
      ctx.font = "600 12px system-ui";
      ctx.fillStyle = "#162329";
      ctx.fillRect(box.x, box.y, width, height);
      ctx.fillStyle = "#ecf2ed";
      ctx.textBaseline = "middle";
      ctx.fillText(label, box.x + 6, box.y + height / 2, width - 12);
      ctx.restore();
    };
  }

  function paintContacts(t, marker, viewer, contacts, scouts = []) {
    const now = replayFrame()?.time ?? game.time;
    for (const c of distinctContacts(contacts)) {
      if (c.sunk || c.eliminated) continue;
      const p = t.to(c.pos);
      const symbol = contactSymbol(c, now);
      const enemy = M.other(viewer);
      const color = factionColor[enemy];
      const trackRadius = (c.kind === "naval" ? 18 : 15) * marker;
      const selected = c.id === marked;
      const follow = c.kind === "naval" && c.live && scouts.some(g => M.canFollow(game, g, c.id));
      const followRadius = trackRadius + (selected ? 8 : 3);
      const radius = Math.ceil(Math.max(13, trackRadius + (selected ? 6 : 2), follow ? followRadius + 2 : 0,
        (c.kind === "naval" ? 20 : 19) * marker + 2));
      sprites.push({ p, radius, kind: "enemy", id: c.id, type: c.unitType, contactKind: c.kind, color, symbol, enemy, follow,
        selected, label: c.kind === "naval" || selected
          ? symbol.name + (editionTwo && !c.live ? " · " + time(c.seen) : "") : "", fontSize: 12,
        paint: (at, extent) => {
          if (selected) ring(at, screen, trackRadius + 4, selectionColor);
          if (follow) ring(at, screen, followRadius, followColor, [3, 3]);
          ctx.save();
          ctx.globalAlpha = highContrast ? Math.max(.75, symbol.opacity) : symbol.opacity;
          if (symbol.icon === "unknownTrack") {
            ctx.fillStyle = color;
            ctx.textAlign = "center";
            ctx.font = "bold " + (extent ?? 20) + "px Arial";
            ctx.fillText("?", at.x, at.y + 7);
          } else {
            const scale = (M.TYPES[c.unitType] ? airIconScale(c.unitType) : 1) * marker;
            paintIcon(symbol.icon, at, symbol.icon === "vessel" ? 0 : c.heading, color,
              mapIconScale(symbol.icon, extent, scale), c.kind === "air" ? "#fffaf0" : oceanColor);
          }
          ctx.restore();
        } });
    }
  }

  function paintLoss(t, pos, when, name, ship = false) {
    if (!pos || when == null) return;
    const p = t.to(pos);
    sprites.push({ p, radius: 11, annotation: true, selected: true, id: name, color: mapInk,
      label: name + " · " + tr(ship ? "sunkAt" : "lossAt", time(when)), fontSize: 12,
      paint: ({ x, y }) => {
        ring({ x, y }, screen, 9, mapInk);
        line([{ x: x - 4, y: y - 4 }, { x: x + 4, y: y + 4 }], screen, mapInk);
        line([{ x: x + 4, y: y - 4 }, { x: x - 4, y: y + 4 }], screen, mapInk);
      } });
  }

  function paintContactLoss(t, contact) {
    if (contact?.sunk) {
      paintLoss(t, contact.pos, contact.sunkAt ?? contact.seen, contactName(contact), true);
    } else if (contact?.eliminated) {
      // Older replays recorded the final sighting and assessment instead.
      paintLoss(t, contact.lostPosition ?? contact.pos, contact.lostAt ?? contact.assessedAt ?? contact.seen,
        contactName(contact));
    }
  }

  function renderMap() {
    viewport.syncCanvasSize();
    canvas.classList.toggle("zoomed", camera.zoom > 1);
    const level = viewport.zoomLevel();
    const zoomLevel = level + "/9";
    const zoomLabel = tr("mapZoomLevel", level);
    if ($("map-zoom-level").textContent !== zoomLevel) $("map-zoom-level").textContent = zoomLevel;
    if ($("map-zoom-label").textContent !== zoomLabel) $("map-zoom-label").textContent = zoomLabel;
    const width = canvas.width, height = canvas.height;
    const t = projection();
    const marker = Math.min(1.2, Math.max(.83, width / 900));
    ctx.fillStyle = oceanColor;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    sprites = [];
    const furniture = [{ x: 9, y: 7, width: 30, height: 45 }];
    if (!chart) paintChartFrame(t);
    // Keep the existing paint order, but let operational layout finish
    // before the chart chooses any marginal labels.
    const overlays = [];
    const traces = [];
    const waypointLabels = [];
    const routePaths = new Set();
    function route(points, color, dashed) {
      if (points.length < 2) return;
      const path = points.map(t.to);
      traces.push(box => path.some((p, i) => i && crosses(box, path[i - 1], p)));
      overlays.push(() => line(points, t, color, dashed));
    }

    function activeRoute(points, color, dashed) {
      if (points.length < 2) return;
      const key = JSON.stringify([color, dashed, points.map(({ x, y }) => [x, y])]);
      if (routePaths.has(key)) return;
      routePaths.add(key);
      route(points, color, dashed);
    }

    function numberWaypoints(points, color) {
      if (routeMode() && draft.length && points !== draft) return;
      points.forEach((point, index) => {
        const p = t.to(point);
        if (p.x < 0 || p.x > width || p.y < 0 || p.y > height) return;
        const label = String(index + 1);
        if (waypointLabels.some(entry => entry.label === label && M.distance(entry.p, p) < .01)) return;
        waypointLabels.push({ p, label, color });
      });
    }

    function waveRoute(origins, points, color, dashed) {
      if (!points.length) return;
      for (const origin of origins) activeRoute([origin, points[0]], color, dashed);
      activeRoute(points, color, dashed);
      numberWaypoints(points, color);
    }

    function range(pos, radius, color, dash) {
      overlays.push(coordinates => {
        // Break dashed range arcs under the coordinate halos only.
        ctx.save();
        ctx.beginPath();
        ctx.rect(0, 0, width, height);
        for (const box of coordinates) ctx.rect(box.x - 1, box.y - 1, box.width + 2, box.height + 2);
        ctx.clip("evenodd");
        ring(pos, t, radius, color, dash);
        ctx.restore();
      });
    }

    function paintLayers() {
      // Reserve the complete name before placing counters. The compass, scale
      // and measurement boxes are already known even near the viewport edges.
      const layer = chart?.prepare?.(ctx, t, getLanguage(), box => withinMap(box) &&
        !furniture.some(other => overlaps(box, other)));
      const label = layer ? layer.nameBox : chart && paintChart(t);
      if (label) furniture.splice(1, 0, label);
      const representation = MidwayUnitConfiguration.mapRepresentation;
      groupMapMarkers(t, scaleBar, {
        navalByScale: representation?.naval && symbolMetrics.modeFor("naval") === "counter",
        airByScale: representation?.air && symbolMetrics.modeFor("air") === "icon"
      });
      const markers = paintOperationalMarkers(furniture, symbolMetrics);
      updateMapNavigation();
      const hover = hoverLabel(markers.occupied);
      const labels = [];
      for (const { p, label, color } of waypointLabels) {
        const size = captionWidth(label, 13);
        const at = [{ x: 0, y: -13 }, { x: 0, y: 13 }, ...markerOffsets].map(offset =>
          ({ x: p.x + offset.x, y: p.y + offset.y })).find(at => {
          const box = centeredBox(at, size, 17);
          if (!withinMap(box) || markers.blocked(box) || labels.some(other => overlaps(box, other))) return false;
          labels.push(box);
          return true;
        });
        overlays.push(() => {
          ring(p, screen, 4, oceanColor);
          ring(p, screen, 3, color);
          if (!at) return;
          const gap = 8 / M.distance(p, at);
          const end = { x: at.x + (p.x - at.x) * gap, y: at.y + (p.y - at.y) * gap };
          line([p, end], screen, color);
          caption(label, { x: at.x - (size - 5) / 2, y: at.y + 4 }, color, 13);
        });
      }
      const coordinates = layer?.draw(box => markers.blocked(box) || labels.some(label => overlaps(box, label)) ||
        traces.some(crossesLabel => crossesLabel(box)),
        highContrast) ?? [];
      for (const draw of overlays) draw(coordinates);
      markers.draw(coordinates);
      hover?.();
    }

    const island = game.bases.midway;
    if (game.phase === "setup") overlays.push(() => {
      const zone = M.ZONES[game.human];
      const center = t.to(island.pos);
      const start = zone.axis - zone.half, end = zone.axis + zone.half;
      ctx.save();
      ctx.beginPath();
      ctx.arc(center.x, center.y, zone.outer * t.scale, start, end);
      ctx.arc(center.x, center.y, zone.inner * t.scale, end, start, true);
      ctx.closePath();
      ctx.fillStyle = game.human === "us" ? "#daeaf8" : "#deefe3";
      ctx.globalAlpha = chart ? .6 : 1;
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.setLineDash([4, 4]);
      ctx.strokeStyle = factionColor[game.human];
      ctx.stroke();
      ctx.restore();
      if (game.human === "us") ring(island.pos, t, M.PATROL_RADIUS, "#6287a7", [3, 4]);
    });
    paintSearchPreview(route);
    overlays.push(paintCompass);
    const scaleY = height - 24;
    const scaleBar = EskivoskiInterface.mapScaleBar(t);
    const symbolMetrics = EskivoskiInterface.mapSymbolMetrics({
      sizes: MidwayUnitConfiguration.mapSymbolSizes,
      representation: MidwayUnitConfiguration.mapRepresentation,
      level,
      legacyCounter: camera.zoom >= counterZoom
    });
    const endX = 18 + scaleBar.width;
    const scaleLabel = tr("mapScale", scaleBar.miles);
    furniture.push({ x: 16, y: scaleY - 5, width: Math.max(endX - 14, captionWidth(scaleLabel, 11)), height: 24 });
    overlays.push(() => {
      line([{ x: 18, y: scaleY }, { x: endX, y: scaleY }], screen, mapInk);
      for (const x of [18, endX]) line([{ x, y: scaleY - 3 }, { x, y: scaleY + 3 }], screen, mapInk);
      caption(scaleLabel, { x: 18, y: scaleY + 15 }, mapInk, 11);
    });
    const replay = replayFrame();
    if (replay) {
      for (const b of replay.ships) {
        if (replayView !== "all" && b.side !== replayView && !b.island) continue;
        if (b.hp > 0 && b.route.length) route([b.pos, ...b.route], factionColor[b.side], !selection.has(b.id));
        if (b.hp > 0 || b.island) paintBase(b.island && replayView === "jp" ? { ...b, hp: replay.midwayIntel.destroyed ? 0 : 100 } : b,
          t, selection.has(b.id) || marked === b.id, marker);
        else if (selection.has(b.id)) paintLoss(t, b.pos, b.lostAt, unitName(b.name), true);
      }
      for (const g of replay.flights) {
        if (replayView !== "all" && g.side !== replayView) continue;
        if (g.state === "lost" && selection.has(g.id)) paintLoss(t, g.lostPosition, g.lostAt, groupName(g.name));
        if (g.airborne.length === 1 && g.pos) paintFlight(g, g.pos, g.heading, t, marker, selection.has(g.id), g.airborne[0].engaged);
        if (g.airborne.length > 1) for (const e of g.airborne) {
          paintFlight(g, e.pos, e.heading, t, marker * .83, selection.has(g.id), e.engaged, false);
        }
      }
      if (replayView !== "all") {
        const viewContacts = replaySightings(replay);
        paintContacts(t, marker, replayView, viewContacts);
        paintContactLoss(t, viewContacts.find(c => c.id === marked));
      }
      paintMeasure(t, furniture, overlays, route);
      paintLayers();
      return;
    }
    const formationShips = new Set();
    for (const force of game.taskForces ?? []) {
      if (force.side !== game.human) continue;
      const members = force.memberIds.map(id => game.bases[id]).filter(b => b?.side === force.side && b.hp > 0);
      if (!members.length) continue;
      const color = factionColor[force.side];
      const dashed = force.phase === "withdrawing";
      const tracks = members.map(b => {
        formationShips.add(b.id);
        // A scheduled departure can repeat the ship's current position.
        const remaining = b.route[0] && M.distance(b.pos, b.route[0]) === 0 ? b.route.slice(1) : b.route;
        return [b.pos, ...remaining];
      });
      // Draw the common suffix once so different approach lengths cannot
      // superimpose out-of-phase dashes along the shared track.
      const [reference] = tracks;
      let shared = 0;
      for (let i = 1; i <= reference.length && tracks.every(track =>
        track.length >= i && M.distance(track.at(-i), reference.at(-i)) === 0); i++) shared = i;
      for (const track of tracks) activeRoute(track.slice(0, track.length - shared + 1), color, dashed);
      if (shared) activeRoute(reference.slice(-shared), color, dashed);
      if (members.some(b => selection.has(b.id))) {
        const longest = tracks.reduce((longest, track) => track.length > longest.length ? track : longest);
        numberWaypoints(longest.slice(1), color);
      }
    }
    for (const b of bases()) {
      if (b.island || b.hp <= 0) continue;
      if (!formationShips.has(b.id)) {
        route([b.pos, ...b.route], factionColor[b.side], !selection.has(b.id));
        if (selection.has(b.id)) numberWaypoints(b.route, factionColor[b.side]);
      }
      if (selection.has(b.id) && b.hp > 0 && b.kind === "cruiser" && b.side === "jp") {
        range(b.pos, M.shipVisualRange(b), factionColor[b.side], [4, 6]);
      }
      const preview = deploymentDrag?.unit.id === b.id && deploymentDrag.moved && deploymentDrag.valid;
      paintBase(preview ? { ...b, pos: deploymentDrag.pos } : b, t, selection.has(b.id), marker);
    }
    paintBase(island, t, selection.has(island.id) || marked === island.id, marker);
    if (game.phase === "setup") {
      for (const g of roster().filter(g => g.opening)) {
        const preview = deploymentDrag?.unit.id === g.id && deploymentDrag.moved && deploymentDrag.valid;
        const { pos, aim, heading } = M.patrolStart(preview ? deploymentDrag.preview : g);
        const color = factionColor[g.side];
        if (selection.has(g.id)) {
          route([pos, aim], color, true);
        }
        paintFlight(g, pos, heading, t, marker, selection.has(g.id), false, false);
      }
      const scout = game.flights[first()];
      if (scout?.firstLaunchAt && scout.order?.kind === "search" && !searchMode()) {
        paintSearchPattern(route, M.searchPreview(game, scout, scout.order), factionColor[scout.side]);
      }
    }
    if (game.phase !== "setup" && game.human === "us") {
      for (const id of selection) {
        if (game.bases[id]?.hp > 0) range(game.bases[id].pos, M.RADAR, "#41668a", [4, 6]);
      }
    }
    const scouts = followScouts();
    if (game.phase === "play") {
      for (const plan of game.coordinated ?? []) {
        const target = plan.target === "midway" ? game.bases.midway : M.contactFor(game, game.human, plan.target);
        const p = t.to(plan.point);
        route([plan.point, ...plan.route, ...(target ? [target.pos] : [])], selectionColor, true);
        ctx.save();
        ctx.strokeStyle = ctx.fillStyle = selectionColor;
        ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(p.x, p.y, 8, 0, Math.PI * 2); ctx.stroke();
        ctx.font = "bold 13px system-ui";
        ctx.fillText(tr("coordMapWave", plan.wave), p.x + 12, p.y - 7);
        ctx.restore();
      }
    }
    const chartedWaveMembers = new Set();
    if (game.phase === "play" && !searchMode()) {
      for (const wave of game.airWaveRoutes ?? []) {
        if (!wave.route.length || !wave.memberIds.some(id => selection.has(id))) continue;
        const members = wave.memberIds.map(id => game.flights[id]).filter(g => g?.side === game.human);
        members.forEach(g => chartedWaveMembers.add(g.id));
        const origins = members.map(g => M.getPosition(g) ?? game.bases[g.base]?.pos).filter(Boolean);
        waveRoute(origins, wave.route, factionColor[game.human], wave.withdrawing);
      }
    }
    for (const g of roster()) {
      const selected = selection.has(g.id);
      const airborne = g.elements.filter(e => e.status === "air");
      if (game.phase === "play" && selected && !searchMode() && g.order?.kind === "search") {
        const active = airborne.some(e => e.kind === "search" && !e.returning && e.orbitSince == null);
        const pattern = active ? g.searchPattern :
          g.state !== "air" ? M.searchPreview(game, g, g.order) : null;
        paintSearchPattern(route, pattern, factionColor[g.side]);
      }
      if (selected && !searchMode() && g.state !== "air" && !chartedWaveMembers.has(g.id) &&
          (g.order?.kind === "route" || (g.order?.kind === "attack" && g.order.route))) {
        const base = game.bases[g.base];
        activeRoute(base ? [base.pos, ...g.order.route] : g.order.route, factionColor[g.side], false);
        numberWaypoints(g.order.route, factionColor[g.side]);
      }
      if (g.state !== "air" || !airborne.length) continue;
      if (M.TYPES[g.type].scout) {
        const pos = M.getPosition(g);
        const leader = airborne[0];
        if (selected && game.phase === "play") {
          const color = factionColor[g.side];
          const pairScale = airborne.length > 1 ? marker * .82 : marker;
          for (const e of airborne) {
            range(e.pos, M.navalDetectionRadius(g, e), "#496982", [4, 4]);
            if (e.returning && e.landing) {
              route([e.pos, game.bases[e.landing].pos], "#496982", true);
            } else if (e.kind === "follow" && !e.returning) {
              range(e.pos, 20 * pairScale / t.scale, followColor, [3, 3]);
              const c = game.intel[g.side][e.target];
              if (c?.live && M.scoutSeesContact(g, e, c)) route([e.pos, c.pos], followColor);
              else if (e.last) route([e.pos, e.last], followColor, true);
            } else if (e.kind !== "search" && !searchMode() && e.route.length && !chartedWaveMembers.has(g.id)) {
              activeRoute([e.pos, ...e.route], color, e.returning);
              if (!e.returning && (e.kind === "route" || e.kind === "attack")) numberWaypoints(e.route, color);
            }
            paintFlight(g, e.pos, e.heading, t, pairScale, true, Boolean(e.engagement), airborne.length === 1);
          }
        } else {
          paintFlight(g, pos, leader.heading, t, marker, selected, airborne.some(e => e.engagement));
        }
        continue;
      }
      for (const e of airborne) {
        const color = factionColor[g.side];
        if (selected && !chartedWaveMembers.has(g.id)) {
          if (e.returning && e.landing) {
            route([e.pos, game.bases[e.landing].pos], "#496982", true);
          } else if (e.kind !== "search" && e.route.length) {
            activeRoute([e.pos, ...e.route], color, e.returning);
            if (!e.returning && (e.kind === "route" || e.kind === "attack")) numberWaypoints(e.route, color);
          } else if (e.kind !== "search" && e.last) {
            route([e.pos, e.last], "#765436", true);
          }
        }
        paintFlight(g, e.pos, e.heading, t, marker, selected, Boolean(e.engagement), selected && airborne.length === 1);
      }
    }
    paintContacts(t, marker, game.human, liveSightings(), scouts);
    for (const b of selectedShips()) if (!b.island && b.hp <= 0) paintLoss(t, b.pos, b.lostAt, unitName(b.name), true);
    for (const g of selectedGroups()) if (g.state === "lost") paintLoss(t, g.lostPosition, g.lostAt, groupName(g.name));
    paintContactLoss(t, game.intel[game.human][marked]);
    if (routeMode() && draft.length && !game.bases[first()]) {
      const groups = mode === "withdrawalRoute"
        ? M.waveReturnGroups(game, game.human, selectedReturnWave()) : selectedGroups();
      const origins = groups.map(g => M.getPosition(g) ??
        ((mode === "route" || mode === "approach" || mode === "coordRoute") && g.count > 0 ? game.bases[g.base]?.pos : null)).filter(Boolean);
      waveRoute(origins, draft, selectionColor, mode === "withdrawalRoute");
      if (mode === "approach" || mode === "coordRoute") {
        const target = approachTarget === "midway" ? game.bases.midway : M.contactFor(game, game.human, approachTarget);
        if (target?.pos) route([draft.at(-1), target.pos], selectionColor, true);
      }
    } else if ((routeMode() || searchMode()) && draft.length) {
      const b = game.bases[first()];
      if (b && !searchMode()) {
        if (navalFormationMode()) {
          const selected = currentNavalDraft();
          if (selected) {
            const force = selected.forces[0];
            if (navalWithdrawalMode()) {
              const origin = force.phase === "assembling" ? force.meeting : b.pos;
              route([origin, ...draft], selectionColor, true);
            } else {
              for (const id of [...(force?.memberIds ?? []), ...selected.free]) {
                route([game.bases[id].pos, draft[0]], selectionColor, false);
              }
              route(draft, selectionColor, false);
            }
          }
        } else {
          const plans = M.coursePlan(game, game.human, [...selection], draft);
          for (const plan of plans ?? []) {
            route([plan.pos, ...plan.route], M.validCourses(plans) ? selectionColor : "#a13d2f", true);
          }
        }
      }
      if (routeMode()) numberWaypoints(draft, selectionColor);
      else draft.forEach((p, index) => {
        const v = t.to(p);
        furniture.push(centeredBox(v, Math.max(16, 3.8 * t.scale + 3)));
        range(p, 1.9, selectionColor);
        overlays.push(() => caption(String(index + 1), { x: v.x - 3, y: v.y + 4 }, selectionColor, 11));
      });
    }
    paintMeasure(t, furniture, overlays, route);
    if (game.phase === "setup" && deploymentDrag?.moved && !deploymentDrag.valid) {
      const { unit, pos } = deploymentDrag;
      const scale = unit.opening ? airIconScale(unit.type) * marker : marker;
      const p = t.to(pos);
      furniture.push(centeredBox(p, 40 * scale + 4));
      overlays.push(() => {
        ctx.save();
        ctx.globalAlpha = .75;
        paintIcon(unit.type ?? shipIcon(unit.kind, unit.id), p, unit.opening?.heading ?? unit.heading ?? 0, "#a13d2f", scale);
        ctx.restore();
      });
    }
    furniture.push(...mapNotes.paint(t, overlays));
    paintLayers();
  }

  function select(id, multi, fromMap = false) {
    if ((mode === "escort" && !isBase(id) && !selection.has(id)) ||
        (mode === "transfer" && game.bases[id]?.side === game.human)) return contactAction(id);
    chooseUnit(id, multi, fromMap);
  }

  function chooseUnit(id, multi, fromMap) {
    const naval = isBase(id) || isBase(first());
    const deselectLoss = selection.has(id) && (game.flights[id]?.state === "lost" || game.bases[id]?.hp <= 0);
    if (!multi || (naval && (game.phase !== "play" || !movableShip(id) ||
      (selection.size && ![...selection].every(movableShip))))) selection.clear();
    if (deselectLoss || selection.has(id)) selection.delete(id);
    else selection.add(id);
    finishSelection(fromMap);
  }

  function finishSelection(fromMap) {
    marked = null;
    mode = null; draft = []; notice = null; searchAim = null; riskConfirmed = false;
    navalDraft = null;
    if (fromMap) showTab("units");
    renderPanels();
  }

  function clearAirSelectionAfterOrder() {
    const groups = selectedGroups();
    const primary = first();
    if (groups.length && primary && ($("multi").checked || groups.length > 1)) selection = new Set([primary]);
    $("multi").checked = false;
  }

  function describePartialOrder(affected, ids) {
    const skipped = affected.filter(g => !ids.includes(g.id));
    if (!skipped.length) return;
    const success = notice;
    const names = groups => groups.map(g => groupName(g.name)).join(", ");
    notice = () => success() + " " + tr("orderPartial",
      names(ids.map(id => game.flights[id])), names(skipped));
  }

  async function send(o) {
    const target = o.kind === "escort" ? game.flights[o.target] : null;
    const escortWave = target?.order?.kind === "attack" ? target.package : null;
    const member = o.kind === "retarget" ? selectedWaveMember() : null;
    const affected = member ? M.waveGroups(game, game.human, member.package) : selectedGroups();
    const blocked = affected.some(M.inCombat);
    const reply = await remote({ kind: "order", id: member?.id, ids: [...selection], order: o });
    const ids = reply?.accepted ?? [];
    if (!ids.length) {
      notice = message(blocked ? "engagedOrder" : o.kind === "follow" ? "cannotFollow" : "cannotOrder");
      renderPanels();
      return false;
    }
    clearAirSelectionAfterOrder();
    const wave = game.flights[ids[0]].package;
    const contact = game.intel[game.human][o.target];
    const confirmedAt = ids.map(id => game.flights[id].routeEstimate?.confirmedRendezvousAt).find(Number.isFinite);
    if (o.kind === "retarget" || (o.kind === "attack" && wave != null)) {
      const escorts = o.kind === "attack" ? ids.filter(id => game.flights[id].order?.escortPackage === wave).length : 0;
      notice = message(o.kind === "retarget" ? "waveRetargeted" : escorts ? "waveOrderedWithEscort" : "waveOrdered", wave,
        o.target === "midway" ? game.bases.midway.name : contactName(contact), escorts);
    } else if (o.kind === "route" && Number.isFinite(confirmedAt)) {
      notice = message("flightMeetingConfirmed", meetingTime(confirmedAt));
    } else {
      notice = escortWave != null ? message("escortWaveOrdered", escortWave) :
        ids.length === 1 ? message("orderedOne", game.flights[ids[0]].name) : message("orderedMany", ids.length);
    }
    if (blocked) {
      const success = notice;
      notice = () => success() + " " + tr("engagedOrder");
    }
    describePartialOrder(affected, ids);
    mode = null; draft = []; searchAim = null;
    renderPanels();
    return true;
  }

  async function contactAction(id) {
    if (replayFrame()) {
      marked = marked === id ? null : id;
      showTab("contacts");
      renderPanels();
      renderMap();
      return;
    }
    const contact = game.intel[game.human][id];
    if (contact?.sunk || contact?.eliminated) {
      marked = marked === id ? null : id;
      showTab("contacts");
      renderPanels();
      renderMap();
      return;
    }
    if (contact && !M.contactFor(game, game.human, id)) return;
    if (mode === "escort") return send({ kind: "escort", target: id });
    if (mode === "shadow") {
      if (await remote({ kind: "shadow", id: first(), target: id })) {
        mode = null;
        notice = message("trackingTarget", contactName(game.intel[game.human][id]));
      } else notice = message("cannotShadow");
      renderPanels();
      return;
    }
    marked = id;
    if (!mode) {
      showTab("contacts");
      renderPanels();
      return;
    }
    if (mode === "plotAttack" || mode === "coordTarget") {
      const order = { kind: "attack", target: id };
      if (selectedGroups().some(g => g.count && M.validOrder(game, g, order))) {
        approachTarget = id;
        mode = mode === "coordTarget" ? "coordRoute" : "approach";
        notice = null;
        renderPanels();
        $("actions").querySelector('[data-key="waypoint-coordinates"]')?.focus({ preventScroll: true });
        // The approach controls can resize the chart before the next animation frame.
        renderMap();
        return;
      }
      notice = message("cannotOrder");
      renderPanels();
      return;
    }
    if (["attack", "retarget", "intercept", "follow", "transfer"].includes(mode)) send({ kind: mode, target: id });
    else renderPanels();
  }

  async function course(route) {
    const b = game.bases[first()];
    if (!b) return send({ kind: "route", route });
    const ids = [...selection];
    const plans = M.coursePlan(game, game.human, ids, route);
    if (!M.validCourses(plans)) {
      notice = message("navalRouteInvalid");
      riskConfirmed = false;
      renderPanels();
      return false;
    }
    const risk = M.routeRisk(game, plans);
    if (risk.length && !riskConfirmed) {
      notice = () => tr("courseRisk", risk.map(r => groupName(r.name) + " (" +
        (r.destination ? tr("riskDivert", r.destination) : tr("riskNoBase")) + ")").join(", "));
      riskConfirmed = true;
      renderPanels();
      return false;
    }
    if (!await remote({ kind: "course", ids, route })) return false;
    $("multi").checked = false;
    selection = new Set([b.id]);
    mode = null; draft = []; riskConfirmed = false;
    notice = ids.length > 1 ? message(route.length ? "fleetCourseUpdated" : "shipsStopped", ids.length) :
      message(route.length ? "courseUpdated" : "shipStopped");
    renderPanels();
    return true;
  }

  async function submitNavalOrder(trigger, fields) {
    if (!currentNavalDraft() || busy) return false;
    const { control, number, free } = navalDraft;
    const task = navalActions[control];
    const cmd = { kind: "taskForce", action: task, ...fields };
    if (number !== undefined) cmd.number = number;
    if (free.length) cmd.ids = free;
    const hadFocus = document.activeElement === trigger;
    const accepted = await remote(cmd);
    if (leaving) return false;
    if (accepted) {
      const created = task === "create" && accepted.game.taskForces?.find(force =>
        free.every(id => force.memberIds.includes(id)));
      const label = number ?? created?.number;
      mode = null; draft = []; navalDraft = null;
      notice = label === undefined ? message("organizationAccepted") : message("navalOrderAccepted", label);
    } else {
      notice = message("navalOrderRejected");
    }
    renderPanels();
    if (accepted && hadFocus && document.activeElement === document.body) $("feedback").focus();
    return Boolean(accepted);
  }

  async function action(key, trigger) {
    if (key === "coordReview") return openStrike();
    if (Object.hasOwn(navalActions, key)) {
      const selected = navalSelection();
      if (!navalOptions(selected).includes(key)) return;
      navalDraft = { control: key, epoch: room.epoch, number: selected.forces[0]?.number, free: selected.free };
      mode = key;
      draft = []; notice = null; riskConfirmed = false;
      renderPanels();
      const next = mode === "navalDissolve" ? "navalKeepCourse" : "waypoint-coordinates";
      if (document.activeElement === document.body) $("actions").querySelector('[data-key="' + next + '"]')?.focus();
      return;
    }
    if (key === "navalWithdrawAuto" && navalWithdrawalMode() && !draft.length) return submitNavalOrder(trigger, {});
    if ((key === "navalKeepCourse" || key === "navalStopShips") && mode === "navalDissolve") {
      return submitNavalOrder(trigger, { stop: key === "navalStopShips" });
    }
    if (key.startsWith("flightLevel-") || key === "flightCruise" || key === "flightMaximum") {
      const affected = selectedGroups().filter(g => g.side === game.human && g.count > 0);
      const profile = key.startsWith("flightLevel-") ? { level: Number(key.slice("flightLevel-".length)) } :
        { maxSpeed: key === "flightMaximum" };
      const reply = await remote({ kind: "flightProfile", ids: affected.map(g => g.id), ...profile });
      const accepted = reply?.accepted ?? [];
      notice = message(accepted.length ? "flightProfileUpdated" : "cannotOrder");
      if (accepted.length) describePartialOrder(affected, accepted);
      renderPanels();
      return;
    }
    if (key === "launchPriority") {
      const reply = await remote({ kind: "launchPriority", id: first() });
      notice = message(reply ? "launchPrioritized" : "cannotOrder");
      renderPanels();
      if (document.activeElement === document.body && !$("feedback").hidden) $("feedback").focus();
      return;
    }
    if (key === "waypoint-coordinates" && (routeMode() || searchMode())) return openChartPoint("waypoint", trigger);
    if (key === "deploy-coordinates") return openChartPoint("deploy", trigger);
    if (key === "patrol-coordinates") return openChartPoint(mode, trigger);
    if (key === "organization") return openOrganization();
    if (key === "noteLoss") {
      const ship = game.bases[first()];
      const group = game.flights[first()];
      const pos = ship?.hp <= 0 ? ship.pos : group?.lostPosition;
      if (pos) mapNotes.editAt(pos);
      return;
    }
    if (key.startsWith("scout:")) {
      const g = selectedGroups()[0];
      const contact = g && M.visualScouts(game, g).find(c => c.id === key.slice(6));
      if (contact) return send({ kind: "intercept", target: contact.id });
      return;
    }
    if (key === "keepOrders") {
      const g = selectedGroups()[0];
      if (g) for (const c of M.visualScouts(game, g)) ignoredScouts.add(g.id + ":" + c.id);
      renderPanels();
      return;
    }
    if (key === "requireStrike") {
      routeRequiresStrike = !routeRequiresStrike;
      renderPanels();
      $("actions").querySelector('[data-key="requireStrike"]')?.focus({ preventScroll: true });
      return;
    }
    if (key === "undo") { draft.pop(); riskConfirmed = false; notice = null; }
    else if (key === "back") {
      const origin = (navalFormationMode() || mode === "navalDissolve") && navalDraft?.control;
      mode = null; draft = []; notice = null; riskConfirmed = false; searchAim = null;
      navalDraft = null;
      renderPanels();
      if (origin && (document.activeElement === document.body || $("actions").contains(document.activeElement))) {
        $("actions").querySelector('[data-key="' + origin + '"]')?.focus();
      }
      return;
    } else if (key === "confirm" || key === "bombs" || key === "torpedo") {
      if (!draft.length) return;
      const hadFocus = trigger && document.activeElement === trigger;
      const route = draft.slice();
      let accepted;
      if (navalFormationMode()) return submitNavalOrder(trigger, { route });
      if (mode === "approach") accepted = await send({ kind: "attack", target: approachTarget, route });
      else if (mode === "route" && selectedGroups().length) {
        accepted = await send({ kind: "route", route,
          ...(key !== "confirm" ? { payload: key } : {}),
          ...(routeRequiresStrike ? { requiresStrike: true } : {}) });
      }
      else if (mode === "withdrawalRoute") accepted = await recallWave(route);
      else if (searchMode()) accepted = await send({ kind: "search", route });
      else accepted = await course(route);
      if (hadFocus && document.activeElement === document.body && !leaving) {
        const target = accepted ? $("feedback") : $("actions").querySelector('[data-key="' + key + '"]');
        if (target?.getClientRects().length && !target.closest("[inert]")) target.focus();
      }
      return accepted;
    } else if (key === "stop") {
      if (mode !== "route" || draft.length) riskConfirmed = false;
      mode = "route"; draft = [];
      return course(draft);
    } else if (key === "patrol" || key === "return") return send({ kind: key });
    else if (key === "returnWave") return recallWave();
    else if (key === "cancel") {
      const affected = selectedGroups();
      const cancelled = (await remote({ kind: "cancel", ids: affected.map(g => g.id) }))?.accepted ?? [];
      notice = message(cancelled.length ? "missionCancelled" : "noPendingMission");
      if (cancelled.length) {
        clearAirSelectionAfterOrder();
        describePartialOrder(affected, cancelled);
      }
    } else {
      searchAim = null;
      mode = key === "route" && hasSelectedScout(selectedGroups()) ? "search" : key;
      routeRequiresStrike = false;
      draft = []; notice = null; riskConfirmed = false;
      if (["attack", "plotAttack", "coordTarget", "retarget", "intercept", "follow", "shadow"].includes(key)) showTab("contacts");
      if (key === "escort" || key === "transfer") showTab("units");
    }
    renderPanels();
  }

  async function recallWave(route = []) {
    const wave = selectedReturnWave();
    const affected = M.waveReturnGroups(game, game.human, wave);
    const blocked = affected.some(M.inCombat);
    const returned = (await remote({ kind: "returnWave", wave, route }))?.accepted ?? [];
    notice = returned.length ? message("waveReturning", wave) : message(blocked ? "engagedOrder" : "cannotOrder");
    if (returned.length) {
      clearAirSelectionAfterOrder();
      describePartialOrder(affected, returned);
      if (mode === "withdrawalRoute") {
        mode = null; draft = []; riskConfirmed = false;
      }
    }
    renderPanels();
    return returned.length > 0;
  }

  // The description is available on focus. Only a settled navigation action
  // writes to the live region. Neither path reads reports, contacts or unit data.
  const mapView = $("map-view");
  const mapStatus = $("map-status");
  const sectors = [
    ["chartNW", "chartN", "chartNE"],
    ["chartW", "chartMiddle", "chartE"],
    ["chartSW", "chartS", "chartSE"]
  ];
  let statusTimer, pendingStatus = null, heldKey = null;

  function describeMap() {
    if (!game || leaving) return "";
    const third = (offset, size) => offset > size / 6 ? 0 : offset < -size / 6 ? 2 : 1;
    const sector = sectors[third(camera.y, M.MAP.height)][third(camera.x, M.MAP.width)];
    const view = camera.zoom === 1 && camera.x === 0 && camera.y === 0 ? tr("chartOverview") :
      tr("chartView", camera.zoom.toLocaleString(getLanguage(), { style: "percent" }), tr(sector));
    const perspective = replayFrame() ? $("map-mode").textContent : tr(game.human);
    const description = perspective + " · " + view;
    if (mapView.textContent !== description) mapView.textContent = description;
    return view;
  }

  function clearMapStatus() {
    clearTimeout(statusTimer);
    pendingStatus = null;
    if (mapStatus.textContent) mapStatus.textContent = "";
  }

  function scheduleMapStatus() {
    if (!pendingStatus || heldKey) return;
    clearTimeout(statusTimer);
    statusTimer = setTimeout(() => {
      const view = describeMap();
      if (!view) return;
      const { result, returning, perspective } = pendingStatus;
      // Back to map moves focus to the canvas, which already describes the view.
      if (perspective) mapStatus.textContent = $("map-mode").textContent;
      else if (returning) mapStatus.textContent = tr(result);
      else mapStatus.textContent = result ? tr(result) + " · " + view : view;
      pendingStatus = null;
      statusTimer = setTimeout(clearMapStatus, 4000);
    }, 200);
  }

  function confirmMap(result, { returning, perspective, wheel } = {}) {
    clearMapStatus();
    if (!game || leaving) return;
    if (returning || perspective || (!wheel && !heldKey)) describeMap();
    pendingStatus = { result, returning, perspective };
    scheduleMapStatus();
  }

  // Native Enter clicks can repeat too. Wait for keyup even across the
  // initial repeat delay, without handling input or slider keystrokes.
  function holdMapKey(event) {
    if ((event.key === "Enter" && event.target.matches("button")) ||
        event.key === "Home" || Object.hasOwn(directions, event.key)) {
      heldKey = event.key;
    }
  }

  window.addEventListener("keyup", event => {
    if (event.key !== heldKey) return;
    heldKey = null;
    if (pendingStatus) describeMap();
    scheduleMapStatus();
  });
  window.addEventListener("blur", () => {
    heldKey = null;
    clearMapStatus();
    describeMap();
  });
  window.addEventListener("pagehide", () => {
    clearMapStatus();
    mapView.textContent = "";
  });
  window.addEventListener("pageshow", describeMap);
  canvas.addEventListener("focus", describeMap);

  function resetZoom() {
    viewport.reset();
    pan = null;
    canvas.classList.remove("panning");
    renderMap();
  }

  const directions = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
  const panButtons = document.querySelectorAll("[data-pan]");
  document.querySelector(".map-directions").hidden = !extendedMapControls;
  for (const button of panButtons) button.disabled = !extendedMapControls;

  // Use only markers projected for this frame and perspective. Their anchors
  // survive clipping and displacement, even when the counter is off screen.
  function selectedAnchor() {
    if (selection.size !== 1) return null;
    const id = first();
    const marker = key => sprites.find(s => s.kind === "own" && s.id === key && s.unit &&
      Number.isFinite(s.p.x) && Number.isFinite(s.p.y))?.p;
    const anchor = marker(id);
    if (anchor || !organizationAvailable()) return anchor;
    const unit = game.flights[id];
    if (unit?.state === "ready" && game.organization.units.some(u => u?.id === id)) return marker(unit.base);
    return null;
  }

  function updateMapNavigation() {
    const bounds = viewport.cameraBounds(projection().scale);
    const disable = (button, disabled) => {
      if (button.ariaDisabled !== String(disabled)) button.ariaDisabled = String(disabled);
    };
    for (const button of panButtons) {
      const [x, y] = directions[button.dataset.pan];
      disable(button, !extendedMapControls || camera.zoom === 1 || (x ? camera.x * x <= -bounds.x : camera.y * y <= -bounds.y));
    }
    disable($("map-center"), camera.zoom === 1 || !selectedAnchor());
  }

  function panMap(key) {
    if (camera.zoom === 1) return confirmMap();
    const before = { ...camera };
    const [x, y] = directions[key];
    const step = .25 / projection().scale;
    viewport.moveCamera(camera.x - x * canvas.width * step, camera.y - y * canvas.height * step);
    renderMap();
    confirmMap(camera.x === before.x && camera.y === before.y ? "chartLimit" : "chartMoved");
  }

  function centerUnit(returning = false) {
    // Selection may have changed since the last animation frame.
    renderMap();
    const anchor = selectedAnchor();
    if (!anchor) return confirmMap("chartNoCenter", { returning });
    if (camera.zoom === 1) return confirmMap(returning ? "chartBack" : null, { returning });
    const pos = mapPosition(anchor);
    const x = M.MAP.width / 2 - pos.x, y = M.MAP.height / 2 - pos.y;
    viewport.moveCamera(x, y);
    renderMap();
    const centered = Math.abs(camera.x - x) < 1e-6 && Math.abs(camera.y - y) < 1e-6;
    confirmMap(centered ? "chartCentered" : "chartClamped", { returning });
  }

  function navigateMap(event) {
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (event.target !== canvas && !event.target.matches("button")) return;
    holdMapKey(event);
    if (Object.hasOwn(directions, event.key)) panMap(event.key);
    else if (event.key === "Home") {
      resetZoom();
      confirmMap();
    } else return;
    event.preventDefault();
  }

  canvas.addEventListener("keydown", navigateMap);
  document.querySelector(".map-navigation").addEventListener("keydown", navigateMap);
  for (const button of panButtons) button.addEventListener("click", () => !button.disabled && panMap(button.dataset.pan));
  $("map-center").addEventListener("click", () => centerUnit());
  $("zoom-reset").addEventListener("click", () => {
    resetZoom();
    confirmMap();
  });
  for (const [id, direction] of [["zoom-in", 1], ["zoom-out", -1]]) {
    $(id).addEventListener("click", () => {
      viewport.zoomByStep(direction, resetZoom, renderMap);
      confirmMap();
    });
  }
  canvas.addEventListener("wheel", event => {
    if (viewport.zoomWithWheel(event, resetZoom, renderMap)) confirmMap(null, { wheel: true });
  }, { passive: false });

  function addWaypoint(point, announce = false) {
    if (draft.length >= 32) {
      notice = message("waypointLimit", 32);
      renderPanels();
      return;
    }
    const search = searchMode();
    const added = M.inMap(point) && (!draft.length || M.distance(draft.at(-1), point) > .1);
    if (added) draft.push(point);
    if (search) searchAim = point;
    else {
      notice = null;
      riskConfirmed = false;
    }
    if (announce) notice = message(added ? "waypointAdded" : "waypointDuplicate", draft.length);
    renderPanels();
  }

  const chartPoint = $("chart-point");
  const pointForm = $("chart-point-form");
  const pointFields = pointForm.elements;
  const pointStart = $("chart-point-start");
  const pointError = $("chart-point-error");
  const pointSubmit = $("chart-point-submit");
  const measureButton = $("chart-measure");
  const measureClear = $("chart-measure-clear");
  const historicalInset = MidwayUnitConfiguration.historicalInset;
  const historicalInsetDialog = $("historical-inset");
  const historicalInsetButton = $("historical-inset-open");
  const measurementBar = measureButton.parentElement;
  // Keep the pointer measurement in the desktop header.
  if (!extendedMapControls) {
    $("map-mode").after(measurementBar);
    measurementBar.addEventListener("keydown", navigateMap);
  }
  measureButton.hidden = !extendedMapControls;
  measureButton.disabled = historicalInsetButton.disabled = !extendedMapControls;
  historicalInsetButton.addEventListener("click", () => {
    if (!extendedMapControls || !historicalInset) return;
    $("historical-inset-image").src = historicalInset.image;
    historicalInsetDialog.showModal();
  });
  window.addEventListener("pagehide", () => historicalInsetDialog.close());
  let pointRequest = null;

  function updateMeasurement() {
    const complete = measure && measurePointer === null;
    if (!extendedMapControls) measurementBar.hidden = !complete;
    measureClear.hidden = !complete;
    const label = complete
      ? tr("mapScale", M.distance(...measure).toLocaleString(getLanguage(), {
        minimumFractionDigits: 1, maximumFractionDigits: 1
      })) : "";
    const result = $("chart-measure-result");
    if (result.textContent !== label) result.textContent = label;
  }

  function clearMeasurement() {
    if (document.activeElement === measureClear) (measureButton.disabled ? canvas : measureButton).focus({ preventScroll: true });
    measure = measurePointer = null;
    updateMeasurement();
    renderMap();
  }

  function openChartPoint(kind, trigger) {
    if (!extendedMapControls && (kind === "measure" || kind === "deploy")) return;
    if (!game || chartPoint.open) return;
    const measuring = kind === "measure";
    const title = { measure: "controlsMeasureHeading", waypoint: "waypointCoordinates", deploy: "deployCoordinates",
      bearing: "bearing", heading: "heading" }[kind];
    const unit = game.bases[first()] ?? game.flights[first()];
    const center = mapPosition({ x: canvas.width / 2, y: canvas.height / 2 });
    const patrol = unit?.opening && M.patrolStart(unit);
    const projected = selectedAnchor();
    const anchor = (measuring && measure?.[0]) || patrol?.pos || unit?.pos ||
      (projected && mapPosition(projected)) || center;
    const point = measuring ? measure?.[1] ?? center : kind === "heading" ? patrol.aim :
      kind === "waypoint" ? draft.at(-1) ?? anchor : anchor;
    pointRequest = { kind, phase: game.phase, roomId, epoch: room?.epoch, mode,
      selection: [...selection], trigger: trigger?.dataset.key };
    $("chart-point-title").textContent = tr(title);
    $("chart-point-hint").textContent = tr("chartCoordinateHint", M.MAP.width, M.MAP.height);
    const meeting = kind === "waypoint" && navalFormationMode() && !navalWithdrawalMode() && !draft.length;
    $("chart-point-end-label").textContent = tr(measuring ? "measurementEnd" : meeting ? "navalMeetingPoint" : "chartPoint");
    pointSubmit.textContent = tr(measuring ? "measureApply" : kind === "waypoint" ? "waypointAdd" : "applyCoordinates");
    pointStart.hidden = pointStart.disabled = !measuring;
    for (const [field, value, max] of [
      [pointFields.startX, anchor.x, M.MAP.width], [pointFields.startY, anchor.y, M.MAP.height],
      [pointFields.x, point.x, M.MAP.width], [pointFields.y, point.y, M.MAP.height]
    ]) {
      field.max = max;
      field.required = true;
      field.value = Math.max(0, Math.min(max, Number(value.toFixed(3))));
    }
    // Deployment and patrol changes require a deliberately chosen point.
    if (!measuring && kind !== "waypoint") pointFields.x.value = pointFields.y.value = "";
    pointError.textContent = "";
    pointSubmit.disabled = false;
    $("chart-point-cancel").disabled = false;
    chartPoint.showModal();
    (measuring ? pointFields.startX : pointFields.x).focus();
  }

  function closeChartPoint(restore = true) {
    if (!chartPoint.open) return;
    const request = pointRequest;
    pointRequest = null;
    chartPoint.close();
    if (!restore || leaving) return;
    const trigger = request.kind === "measure" ? measureButton :
      [...$("actions").querySelectorAll("button")].find(button => button.dataset.key === request.trigger);
    if (trigger?.getClientRects().length && !trigger.closest("[inert]") && !trigger.disabled) trigger.focus();
    else if (!$("game-area").hidden) canvas.focus();
  }

  function checkChartPoint() {
    const request = pointRequest;
    if (!request || request.kind === "measure") return;
    if (!connected || room?.playSession?.status === "warning" || replayFrame() || request.phase !== game.phase || request.roomId !== roomId || request.epoch !== room?.epoch ||
        request.mode !== mode || request.selection.length !== selection.size ||
        request.selection.some(id => !selection.has(id)) || $("actions").inert && !busy) closeChartPoint();
  }

  measureButton.addEventListener("click", () => openChartPoint("measure"));
  measureClear.addEventListener("click", clearMeasurement);
  $("chart-point-cancel").addEventListener("click", () => closeChartPoint());
  chartPoint.addEventListener("cancel", event => {
    event.preventDefault();
    if (!pointSubmit.disabled) closeChartPoint();
  });
  chartPoint.addEventListener("keydown", event => {
    if (event.key === "Enter" && (event.repeat || event.target.matches("input"))) event.preventDefault();
  });
  pointForm.addEventListener("submit", async event => {
    event.preventDefault();
    checkChartPoint();
    const request = pointRequest;
    if (!request || pointSubmit.disabled) return;
    const point = { x: pointFields.x.valueAsNumber, y: pointFields.y.valueAsNumber };
    if (!M.inMap(point)) return;
    const { kind } = request;
    if (kind === "measure") {
      const start = { x: pointFields.startX.valueAsNumber, y: pointFields.startY.valueAsNumber };
      if (!M.inMap(start)) return;
      measurePointer = null;
      measure = [start, point];
      closeChartPoint();
      updateMeasurement();
      renderMap();
      return;
    }
    if (kind === "waypoint") {
      closeChartPoint();
      addWaypoint(point, true);
      return;
    }
    const deploy = kind === "deploy";
    const unit = deploy ? game.bases[first()] : game.flights[first()];
    const valid = deploy ? canDeploy(unit) && M.inZone(unit.side, point) :
      unit?.opening && M.setOpeningPatrol(game, { ...unit, opening: { ...unit.opening } }, kind, point);
    if (!valid) {
      pointError.textContent = tr(deploy ? "deployWithinZone" : "chartInvalidPatrol");
      return;
    }
    pointSubmit.disabled = $("chart-point-cancel").disabled = true;
    const accepted = await remote(deploy ? { kind: "deploy", id: unit.id, pos: point } :
      { kind: "patrolSetup", id: unit.id, field: kind, pos: point });
    if (pointRequest !== request) return;
    pointSubmit.disabled = $("chart-point-cancel").disabled = false;
    if (!accepted) {
      pointError.textContent = tr("onlineRetry");
      pointSubmit.focus();
      return;
    }
    closeChartPoint();
    if (!deploy) mode = null;
    notice = deploy ? message("shipDeployed", unit.name) :
      message(kind === "bearing" ? "patrolPositionSet" : "patrolHeadingSet");
    renderPanels();
    if (!deploy && document.activeElement === document.body) {
      $("actions").querySelector('[data-key="' + kind + '"]')?.focus();
    }
  });

  function canDeploy(unit) {
    return unit?.side === game.human && unit.kind && !unit.island;
  }

  function deploymentUnitAt(cursor) {
    for (const sprite of spritesAt(cursor)) {
      const unit = game.bases[sprite.id] ?? game.flights[sprite.id];
      if (canDeploy(unit) || (unit?.side === game.human && unit.opening)) return unit;
    }
  }

  function updateDeploymentDrag(drag, cursor) {
    const pos = mapPosition(cursor);
    drag.pos = { x: pos.x + drag.offset.x, y: pos.y + drag.offset.y };
    const onCanvas = cursor.x >= 0 && cursor.y >= 0 && cursor.x <= canvas.width && cursor.y <= canvas.height;
    drag.valid = onCanvas && (drag.preview
      ? M.setOpeningPatrol(game, drag.preview, "bearing", drag.pos)
      : M.inZone(drag.unit.side, drag.pos));
  }

  canvas.addEventListener("contextmenu", event => event.preventDefault());
  canvas.addEventListener("pointerdown", event => {
    if (event.button === 2 && event.isPrimary) {
      event.preventDefault();
      if (pan || deploymentDrag) return;
      const point = mapPosition(cursorPosition(event));
      measure = [point, point];
      measurePointer = event.pointerId;
      canvas.setPointerCapture(event.pointerId);
      renderMap();
      return;
    }
    if (event.button !== 0 || !event.isPrimary || measurePointer !== null) return;
    dragged = false;
    const cursor = cursorPosition(event);
    pressedStack = spritesAt(cursor)[0]?.stack?.key;
    if (game.phase === "setup") {
      const unit = mapNotes.ownsClick(cursor) ? null : deploymentUnitAt(cursor);
      if (unit) {
        const start = mapPosition(cursor);
        const pos = unit.opening ? M.patrolStart(unit).pos : unit.pos;
        const preview = unit.opening ? { ...unit, opening: { ...unit.opening } } : null;
        deploymentDrag = { id: event.pointerId, unit, cursor, preview, moved: false,
          offset: { x: pos.x - start.x, y: pos.y - start.y } };
        canvas.setPointerCapture(event.pointerId);
        return;
      }
    }
    if (camera.zoom <= 1) return;
    pan = { id: event.pointerId, start: cursorPosition(event), x: camera.x, y: camera.y, origin: { ...camera } };
  });

  canvas.addEventListener("pointermove", event => {
    const cursor = cursorPosition(event);
    hoverPoint = event.pointerType === "mouse" ? cursor : null;
    if (deploymentDrag?.id === event.pointerId) {
      const drag = deploymentDrag;
      drag.moved ||= M.distance(cursor, drag.cursor) >= 5;
      if (drag.moved) {
        updateDeploymentDrag(drag, cursor);
        canvas.classList.add("panning");
        renderMap();
      }
      return;
    }
    if (measurePointer === event.pointerId && measure) {
      measure[1] = mapPosition(cursor);
      renderMap();
      return;
    }
    if (pan && pan.id === event.pointerId && (dragged || M.distance(cursor, pan.start) >= 5)) {
      if (!dragged) {
        dragged = true;
        clearMapStatus();
        canvas.setPointerCapture(event.pointerId);
        canvas.classList.add("panning");
      }
      viewport.panTo(pan, cursor);
      searchAim = null;
      renderMap();
      return;
    }
    if (searchMode()) searchAim = mapPosition(cursor);
  });

  function stopPan(event) {
    if (pan?.id !== event.pointerId) return;
    if (dragged) {
      const moved = camera.x !== pan.origin.x || camera.y !== pan.origin.y;
      if (event.type === "pointerup") confirmMap(moved ? "chartMoved" : "chartLimit");
      else describeMap();
    }
    pan = null;
    canvas.classList.remove("panning");
  }

  for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) {
    canvas.addEventListener(type, async event => {
      if (deploymentDrag?.id === event.pointerId) {
        const drag = deploymentDrag;
        deploymentDrag = null;
        canvas.classList.remove("panning");
        if (type === "pointerup" && game.phase === "setup") {
          const cursor = cursorPosition(event);
          if (drag.moved || M.distance(cursor, drag.cursor) >= 5) {
            dragged = true;
            updateDeploymentDrag(drag, cursor);
            const { unit, pos, valid } = drag;
            if (unit.opening) {
              const placed = valid && await remote({ kind: "patrolSetup", id: unit.id, field: "bearing", pos });
              notice = message(placed ? "patrolPositionSet" : "patrolDragInvalid");
            } else {
              const placed = valid && await remote({ kind: "deploy", id: unit.id, pos });
              notice = placed ? message("shipDeployed", unit.name) : message("deployWithinZone");
            }
            renderPanels();
          }
        }
        renderMap();
        return;
      }
      if (measurePointer === event.pointerId) {
        if (type === "pointerup" && measure) measure[1] = mapPosition(cursorPosition(event));
        measurePointer = null;
        updateMeasurement();
        renderMap();
      }
      stopPan(event);
    });
  }
  canvas.addEventListener("pointerleave", event => {
    hoverPoint = null;
    if (!dragged) stopPan(event);
    if (searchMode()) searchAim = null;
  });

  canvas.addEventListener("click", async event => {
    const pressed = pressedStack;
    pressedStack = null;
    if (dragged) {
      dragged = false;
      return;
    }
    const click = cursorPosition(event);
    const world = mapPosition(click);
    if (mapNotes.handleClick(click, world)) return;
    const stack = spritesAt(click)[0]?.stack;
    // A moved or dissolved stack must not turn a tap into a map order.
    if (pressed && pressed !== stack?.key) return;
    if (navalFormationMode() && M.inMap(world)) return addWaypoint(world);
    const attackMode = ["attack", "plotAttack", "coordTarget", "retarget", "intercept", "follow", "shadow"].includes(mode);
    const orderThroughAirGroup = stack?.visualAir && !replayFrame() &&
      (attackMode || mode === "transfer" || searchMode() || (routeMode() && M.inMap(world)));
    if (stack && !orderThroughAirGroup) return openStack(stack.key);
    if (searchMode()) return addWaypoint(world);
    if (game.phase === "setup") {
      if (mode === "bearing" || mode === "heading") {
        const g = game.flights[first()];
        if (await remote({ kind: "patrolSetup", id: g?.id, field: mode, pos: world })) {
          notice = message(mode === "bearing" ? "patrolPositionSet" : "patrolHeadingSet");
          mode = null;
        } else notice = message("patrolInvalidPoint");
        renderPanels(); return;
      }
      // Parked counters can be selected during setup but never dragged
      // as if they were ships or opening patrols.
      const hit = spritesAt(click).find(sprite => sprite.organized)?.id ?? deploymentUnitAt(click)?.id;
      if (hit && hit !== first()) select(hit, false);
      return;
    }
    if (replayFrame()) {
      const [hit] = spritesAt(click);
      if (hit?.kind === "enemy") contactAction(hit.id);
      else if (hit) select(hit.id, false);
      return;
    }
    if (game.phase !== "play") return;
    if (routeMode() && M.inMap(world)) return addWaypoint(world);
    const hits = spritesAt(click, orderThroughAirGroup);
    const hit = attackMode ? hits.find(i => i.kind === "enemy") :
      mode === "transfer" ? hits.find(i => game.bases[i.id]?.side === game.human) : hits[0];
    if (!hit) return;
    if (hit.kind === "enemy") contactAction(hit.id);
    else select(hit.id, event.shiftKey || $("multi").checked, true);
  });

  for (const key of referencePanels) {
    const dialog = $("pane-" + key);
    $("open-" + key).addEventListener("click", () => dialog.showModal());
  }

  for (const tab of tabs) $("tab-" + tab).addEventListener("click", () => {
    showTab(tab);
    renderPanels();
    renderMap();
  });
  const fleet = $("fleet");
  const fleetDropRow = event => {
    const row = event.target.closest(".base-row[data-base]");
    if (row) return row;
    const y = event.clientY;
    return [...fleet.querySelectorAll(".base-row[data-base]")].findLast(row => row.getBoundingClientRect().top <= y);
  };

  function clearFleetDrop() {
    fleet.querySelector(".drop-before, .drop-after")?.classList.remove("drop-before", "drop-after");
  }

  fleet.addEventListener("dragstart", event => {
    const row = event.target.closest(".base-row[data-base]");
    if (!row || !event.dataTransfer) return;
    draggedBase = row.dataset.base;
    event.dataTransfer.setData("text/plain", draggedBase);
    event.dataTransfer.effectAllowed = "move";
  });
  fleet.addEventListener("dragover", event => {
    if (!draggedBase) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    clearFleetDrop();
    const row = fleetDropRow(event);
    if (!row || row.dataset.base === draggedBase) return;
    const box = row.getBoundingClientRect();
    row.classList.add(event.clientY < box.top + box.height / 2 ? "drop-before" : "drop-after");
  });
  fleet.addEventListener("dragleave", event => {
    if (!fleet.contains(event.relatedTarget)) clearFleetDrop();
  });
  fleet.addEventListener("drop", event => {
    if (!draggedBase) return;
    event.preventDefault();
    const row = fleetDropRow(event);
    if (row && row.dataset.base !== draggedBase) {
      const box = row.getBoundingClientRect();
      fleetOrder = fleetOrder.filter(id => id !== draggedBase);
      const offset = event.clientY < box.top + box.height / 2 ? 0 : 1;
      fleetOrder.splice(fleetOrder.indexOf(row.dataset.base) + offset, 0, draggedBase);
    }
    clearFleetDrop();
    draggedBase = null;
    renderPanels();
  });
  fleet.addEventListener("dragend", () => {
    clearFleetDrop();
    draggedBase = null;
    renderPanels();
  });

  fleet.addEventListener("click", event => {
    const b = event.target.closest("button[data-key]");
    if (!b) return;
    const key = b.dataset.key;
    if (key === "return-map") {
      centerUnit(true);
      canvas.focus({ preventScroll: true });
      canvas.scrollIntoView({ block: "center" });
    } else if (key === "reorder-up" || key === "reorder-down") {
      const row = b.closest(".base-row");
      const index = fleetOrder.indexOf(row.dataset.base);
      const target = index + (key === "reorder-up" ? -1 : 1);
      if (replayFrame() || draggedBase || b.ariaDisabled === "true" || index < 0 || !fleetOrder[target]) return;
      [fleetOrder[index], fleetOrder[target]] = [fleetOrder[target], fleetOrder[index]];
      renderPanels();
      $("fleet-order-status").textContent = tr("baseMoved", unitName(game.bases[row.dataset.base].name),
        target + 1, fleetOrder.length);
      document.activeElement?.scrollIntoView({ block: "nearest" });
    } else if (key.startsWith("expand-")) {
      const id = key.slice(7);
      if (expanded.has(id)) expanded.delete(id);
      else expanded.add(id);
      renderPanels();
    } else select(key, event.shiftKey || $("multi").checked);
  });
  $("contact-detail").addEventListener("click", event => {
    const contact = game.intel[game.human][marked];
    if (event.target.closest("[data-note-contact]") && contact?.kind === "naval" && !contact.live) mapNotes.editAt(contact.pos);
  });
  $("contacts").addEventListener("click", event => {
    const b = event.target.closest("button[data-key]");
    if (!b) return;
    const key = b.dataset.key;
    const frame = replayFrame();
    if (!frame || key === "midway") return contactAction(key);
    const contact = replaySightings(frame).find(c => replayContactKey(c) === key);
    if (contact) contactAction(contact.id);
  });
  $("actions").addEventListener("click", event => {
    const b = event.target.closest("button[data-key]");
    if (b) action(b.dataset.key, b);
  });
  $("restore-deployment").addEventListener("click", async event => {
    const button = event.currentTarget;
    const heldFocus = document.activeElement === button;
    if (await remote({ kind: "restoreDeployment" })) {
      mode = null;
      notice = message("deploymentRestored");
      clearMapStatus();
      renderPanels();
    }
    if (heldFocus && document.activeElement === document.body && !button.disabled) button.focus();
  });
  $("start").addEventListener("click", async () => {
    const start = $("start");
    const heldFocus = document.activeElement === start;
    await remote({ kind: "ready" });
    if (heldFocus && document.activeElement === document.body) {
      (start.closest("[hidden]") ? $("game-heading") : start).focus();
    }
  });
  $("live-speed").addEventListener("change", event => remote({ kind: "speed", speed: Number(event.currentTarget.value) }));
  $("pause").addEventListener("click", () => remote({ kind: "pause", paused }));
  document.addEventListener("keydown", event => {
    if (!game || event.key !== "Escape" || event.defaultPrevented || event.target.closest?.("dialog[open]")) return;
    if (mapNotes.cancelPlacement() || mapNotes.dismiss()) return;
    if (measure) clearMeasurement();
    else if (navalFormationMode() || mode === "navalDissolve") {
      event.preventDefault();
      action("back");
    }
  });

  function downloadJson(data, filename, replacer) {
    const url = URL.createObjectURL(new Blob([JSON.stringify(data, replacer)], { type: "application/json" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function setReplayView(view) {
    clearMapStatus();
    replayView = view;
    $("replay-view").value = view;
    $("tab-contacts").hidden = Boolean(replayFrame() && view === "all");
    if (finalFrame) expanded = new Set(view === "all" ? ["yorktown", "akagi"] :
      [baseOf(view), view === "us" ? "midway" : "tone"]);
    selection.clear();
    marked = null;
    showTab("units");
    renderPanels();
    renderMap();
    if (replayFrame()) confirmMap(null, { perspective: true });
    else describeMap();
  }

  $("replay-toggle").addEventListener("keydown", holdMapKey);
  $("replay-view").addEventListener("keydown", holdMapKey);
  $("replay-view").addEventListener("change", event => setReplayView(event.target.value));
  $("export-replay").addEventListener("click", () => {
    if (!INTERNAL_REPLAY || game.phase !== "end" || !history.length) return;
    const data = { format: "Midway-AI-014", version: 1, human: game.human, results: game.results,
      frames: history, reports: replayData.reports, audit: replayData.audit };
    downloadJson(data, "Midway-AI-014-repeticion.json");
  });

  $("replay-toggle").addEventListener("click", async () => {
    if (game.phase !== "end" || replayLoading) return;
    const toggle = $("replay-toggle");
    if (!history.length) {
      replayLoading = true;
      renderRoom();
      try {
        const response = await request(api + "/repeticion");
        if (!response.ok) throw new Error();
        replayData = response.data;
        history = replayData.frames;
      } catch {
        roomError = "onlineUnavailable";
        return;
      } finally {
        replayLoading = false;
        if (!leaving) renderPanels();
      }
    }
    if (leaving || !history.length) return;
    const heldFocus = document.activeElement === toggle;
    replayIndex = replayIndex === null ? 0 : null;
    replayCursor = null;
    selection.clear();
    mode = null; draft = []; marked = null; notice = null;
    (replayIndex === null ? $("end") : $("replay-controls")).append(toggle);
    setReplayView(replayIndex === null ? "all" : game.human);
    if (heldFocus) (replayIndex === null ? $("result-heading") : $("replay-view")).focus();
  });

  function moveReplayTo(index) {
    if (index === replayIndex) return;
    // Do not carry a later identification back to an anonymous sighting,
    // or restore a marker after its contact disappeared from the history.
    if (marked && marked !== "midway") {
      const sighting = frame => replaySightings(frame).find(c => c.id === marked);
      const next = sighting(history[index]);
      if (!next || (!next.label && sighting(replayFrame())?.label)) marked = null;
    }
    replayIndex = index;
    const frame = replayFrame();
    for (const id of selection) {
      if (!frame.flights.some(g => g.id === id) && !frame.ships.some(b => b.id === id)) selection.delete(id);
    }
  }

  $("replay-position").addEventListener("input", event => {
    if (finalFrame || !replayFrame()) return;
    clearMapStatus();
    replayCursor = null;
    moveReplayTo(Number(event.target.value));
    renderPanels();
    renderMap();
  });

  $("replay-play").addEventListener("click", () => {
    if (finalFrame || !replayFrame()) return;
    clearMapStatus();
    if (replayCursor !== null) replayCursor = null;
    else {
      if (replayIndex === history.length - 1) moveReplayTo(0);
      replayCursor = replayIndex;
    }
    renderPanels();
  });

  function frame(now) {
    if (!game) { requestAnimationFrame(frame); return; }
    const elapsed = Math.min(.20, (now - lastFrame) / 1000);
    lastFrame = now;
    if (replayCursor !== null) {
      const duration = Number($("replay-speed").value) * 60;
      replayCursor = Math.min(history.length - 1, replayCursor + elapsed * (history.length - 1) / duration);
      moveReplayTo(Math.floor(replayCursor));
      if (replayIndex === history.length - 1) replayCursor = null;
    }
    if (now - lastPanel >= 210) {
      renderPanels();
      lastPanel = now;
    }
    renderMap();
    requestAnimationFrame(frame);
  }
  const guideButton = $("toggle-aircraft-guide");
  const guideList = $("aircraft-guide-list");
  let guideAircraft = null;
  let guideScroll = 0;

  function renderAircraftGuide() {
    if (guideAircraft) {
      const { speed, cruise, fuel, service } = M.TYPES[guideAircraft];
      guideList.innerHTML = '<li class="guide-detail"><button type="button" class="guide-entry" data-guide-back aria-label="' +
        esc(tr("guideBack")) + '">' + iconMarkup(guideAircraft, aircraftBySide.jp.includes(guideAircraft) ? "silhouette-jp" : "silhouette-us") + "<span>" +
        esc(aircraftReferenceLabel(guideAircraft)) + "</span></button><span>" +
        esc(M.distanceFuel ? tr("profileSpeeds", cruise, speed) : tr("guideSpeed", speed)) + "</span><span>" +
        esc(tr("guideEndurance", fuelAmount(fuel))) + "</span><span>" +
        esc(tr("guideService", tr("minutes", service))) + "</span>" +
        (M.distanceFuel ? "<span>" + esc(tr("flightSpeedHelp")) + "</span>" : "") + "</li>";
      return;
    }
    guideList.innerHTML = Object.entries(aircraftBySide).map(([side, types]) =>
      '<li class="guide-faction" data-faction="' + side + '">' + esc(tr(side)) + "</li>" +
      types.map(type => '<li><button type="button" class="guide-entry" data-guide-type="' + type + '">' +
        iconMarkup(type, "silhouette-" + side) + "<span>" + esc(aircraftReferenceLabel(type)) + "</span></button></li>").join("") +
      (side === "jp" ? Object.entries(japaneseShipNames).map(([id, name]) =>
        '<li class="guide-ship">' + iconMarkup(id, "silhouette-jp") + "<span>" + esc(name) +
        "</span></li>").join("") : Object.entries(americanShipNames).map(([id, name]) =>
        '<li class="guide-ship">' + iconMarkup(id, "silhouette-us") + "<span>" + esc(name) +
        "</span></li>").join(""))
    ).join("");
  }

  function setAircraftGuide(open) {
    guideList.hidden = !open;
    guideButton.setAttribute("aria-expanded", String(open));
    if (!open) {
      guideAircraft = null;
      guideScroll = 0;
      renderAircraftGuide();
    }
  }

  const mapNotes = createMapNotes();

  function createMapNotes() {
    const toggle = $("toggle-map-notes");
    const panel = $("map-notes");
    const place = $("place-map-note");
    const list = $("note-list");
    const card = $("note-card");
    const title = $("note-card-title");
    const location = $("note-card-location");
    const detail = $("note-text");
    const editor = $("note-editor");
    const input = $("note-input");
    const notesBySide = {
      us: { notes: [], nextNumber: 1 },
      jp: { notes: [], nextNumber: 1 }
    };
    const ownNotes = () => notesBySide[game.human].notes;
    const clamp = (value, min, max) => Math.max(min, Math.min(value, max));
    const markerRadius = 10;
    let selected = -1;
    let placing = false;
    let position = null;

    function updatePlacement() {
      place.textContent = tr(placing ? "mapNoteChoosePoint" : "mapNotePlace");
      place.setAttribute("aria-pressed", String(placing));
      canvas.classList.toggle("placing-note", placing);
    }

    function clearPlacement() {
      placing = false;
      position = null;
      editor.hidden = true;
      input.value = "";
      updatePlacement();
    }

    function label(note) {
      const day = 1 + Math.floor((startMinutes + note.time) / dayMinutes);
      const hour = time(note.time);
      const timestamp = day > 1 ? tr("mapNoteDayTime", day, hour) : hour;
      return note.number + " · " + timestamp;
    }

    function renderList() {
      list.replaceChildren(...ownNotes().map((note, index) => {
        const row = document.createElement("button");
        row.type = "button";
        row.className = "note-row";
        row.dataset.noteIndex = index;
        row.setAttribute("aria-pressed", String(index === selected));
        row.textContent = label(note);
        return row;
      }));
    }

    function selectNote(index) {
      const note = ownNotes()[index];
      selected = note ? index : -1;
      for (const row of list.children) {
        row.setAttribute("aria-pressed", String(Number(row.dataset.noteIndex) === selected));
      }
      title.textContent = note ? label(note) : "";
      detail.textContent = note?.text ?? "";
      card.hidden = !note;
      card.scrollTop = 0;
    }

    function setOpen(open) {
      panel.hidden = !open;
      toggle.setAttribute("aria-expanded", String(open));
      clearPlacement();
      selectNote(-1);
      if (open) {
        setAircraftGuide(false);
        renderList();
      } else list.replaceChildren();
    }

    function markerAt(click) {
      if (panel.hidden) return -1;
      const t = projection();
      const notes = ownNotes();
      // Match the order in which markers are painted, with the selection on top.
      if (notes[selected] && M.distance(click, t.to(notes[selected].point)) <= markerRadius + 1) return selected;
      for (let index = notes.length - 1; index >= 0; index--) {
        if (M.distance(click, t.to(notes[index].point)) <= markerRadius) return index;
      }
      return -1;
    }

    function usableWidth() {
      return canvas.width;
    }

    function placeCard(point, width) {
      const inset = 4;
      const gap = markerRadius + 5;
      const height = canvas.height;
      const anchorX = clamp(point.x, 0, width);
      const anchorY = clamp(point.y, 0, height);
      const offscreen = anchorX !== point.x || anchorY !== point.y;
      if (location.hidden !== !offscreen) location.hidden = !offscreen;
      const right = width - inset - anchorX - gap;
      const left = anchorX - gap - inset;
      // With a narrow map, use the space above or below the marker instead.
      let x, y;
      if (Math.max(left, right) >= 144) {
        const onRight = right >= left;
        card.style.maxWidth = (onRight ? right : left) + "px";
        card.style.maxHeight = (height - 2 * inset) + "px";
        x = onRight ? anchorX + gap : anchorX - gap - card.offsetWidth;
        y = clamp(anchorY - 8, inset, height - inset - card.offsetHeight);
      } else {
        const below = height - inset - anchorY - gap;
        const above = anchorY - gap - inset;
        const onBottom = below >= above;
        card.style.maxWidth = Math.max(0, width - 2 * inset) + "px";
        card.style.maxHeight = Math.max(0, onBottom ? below : above) + "px";
        x = clamp(anchorX - card.offsetWidth / 2, inset, width - inset - card.offsetWidth);
        y = onBottom ? anchorY + gap : anchorY - gap - card.offsetHeight;
      }
      card.style.left = x + "px";
      card.style.top = y + "px";
    }

    toggle.addEventListener("click", () => {
      setOpen(panel.hidden);
      renderMap();
    });

    place.addEventListener("click", () => {
      const wasPlacing = placing;
      clearPlacement();
      selectNote(-1);
      placing = !wasPlacing;
      updatePlacement();
    });

    list.addEventListener("click", event => {
      const row = event.target.closest("[data-note-index]");
      if (!row) return;
      clearPlacement();
      selectNote(Number(row.dataset.noteIndex));
      renderMap();
    });

    $("delete-map-note").addEventListener("click", () => {
      if (selected < 0) return;
      ownNotes().splice(selected, 1);
      selectNote(-1);
      renderList();
      place.focus({ preventScroll: true });
      renderMap();
    });

    function cancelPlacement() {
      if (!placing && !position) return false;
      clearPlacement();
      place.focus();
      renderMap();
      return true;
    }

    $("note-cancel").addEventListener("click", cancelPlacement);
    input.addEventListener("input", () => input.setCustomValidity(""));
    editor.addEventListener("submit", event => {
      event.preventDefault();
      const text = input.value.trim();
      if (!text) {
        input.setCustomValidity(tr("mapNoteText"));
        input.reportValidity();
        return;
      }
      if (!position) return;
      const side = notesBySide[game.human];
      side.notes.push({ number: side.nextNumber++, point: position, text, time: game.time });
      setOpen(false);
      toggle.focus();
      renderMap();
    });

    return {
      ownsClick: click => placing || Boolean(position) || markerAt(click) >= 0,
      close: () => setOpen(false),
      clearPlacement,
      snapshot: () => notesBySide,
      restore(notes) {
        notesBySide.us = notes.us;
        notesBySide.jp = notes.jp;
        setOpen(false);
      },
      editAt(point) {
        setOpen(true);
        position = { ...point };
        editor.hidden = false;
        input.setCustomValidity("");
        renderMap();
        input.focus();
      },
      cancelPlacement,
      dismiss() {
        if (selected < 0) return false;
        if (card.contains(document.activeElement)) toggle.focus({ preventScroll: true });
        selectNote(-1);
        renderMap();
        return true;
      },
      localize() {
        updatePlacement();
        if (!panel.hidden) renderList();
        if (selected >= 0) title.textContent = label(ownNotes()[selected]);
      },
      reset() {
        for (const side of Object.values(notesBySide)) {
          side.notes.length = 0;
          side.nextNumber = 1;
        }
        setOpen(false);
      },
      handleClick(click, world) {
        if (position) return true;
        if (placing) {
          if (!M.inMap(world)) return true;
          position = world;
          placing = false;
          editor.hidden = false;
          input.setCustomValidity("");
          updatePlacement();
          renderMap();
          input.focus();
          return true;
        }
        const index = markerAt(click);
        if (index >= 0 || selected >= 0) selectNote(index);
        if (index >= 0) renderMap();
        return index >= 0;
      },
      paint(t, overlays) {
        const bounds = [];
        if (panel.hidden) return bounds;
        const notes = ownNotes();
        if (!notes.length && !position) return bounds;
        function marker(point, label, active) {
          const p = t.to(point);
          bounds.push(centeredBox(p, 2 * markerRadius + 2));
          overlays.push(() => drawMarker(p, label, active));
        }
        function drawMarker(p, label, active) {
          ctx.save();
          ctx.font = "bold 10px system-ui";
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.beginPath();
          ctx.arc(p.x, p.y, active ? markerRadius : markerRadius - 2, 0, Math.PI * 2);
          ctx.fillStyle = active ? "#8edfc8" : "#f3c381";
          ctx.strokeStyle = "#162329";
          ctx.lineWidth = active ? 2 : 1;
          ctx.fill();
          ctx.stroke();
          ctx.fillStyle = "#162329";
          ctx.fillText(label, p.x, p.y, 15);
          ctx.restore();
        }
        notes.forEach((note, index) => {
          if (index !== selected) marker(note.point, String(note.number), false);
        });
        if (selected >= 0) {
          const note = notes[selected];
          marker(note.point, String(note.number), true);
        }
        if (position) marker(position, "+", true);

        if (selected >= 0) placeCard(t.to(notes[selected].point), usableWidth());
        if (position) {
          const p = t.to(position);
          const width = usableWidth();
          editor.style.maxWidth = Math.max(0, width) + "px";
          editor.style.left = clamp(p.x + 12, 0, width - editor.offsetWidth) + "px";
          editor.style.top = clamp(p.y + 10, 0, canvas.height - editor.offsetHeight) + "px";
        }
        for (const control of [card, editor]) if (!control.hidden) {
          bounds.push({ x: control.offsetLeft, y: control.offsetTop, width: control.offsetWidth, height: control.offsetHeight });
        }
        return bounds;
      }
    };
  }

  guideButton.innerHTML = iconMarkup("wildcat");
  guideButton.addEventListener("click", () => {
    const open = guideList.hidden;
    mapNotes.close();
    setAircraftGuide(open);
    hoverPoint = null;
    renderMap();
  });
  guideList.addEventListener("click", event => {
    const row = event.target.closest("button");
    if (!row) return;
    if (row.hasAttribute("data-guide-back")) {
      const type = guideAircraft;
      guideAircraft = null;
      renderAircraftGuide();
      guideList.scrollTop = guideScroll;
      guideList.querySelector('[data-guide-type="' + type + '"]').focus({ preventScroll: true });
    } else if (row.dataset.guideType) {
      guideScroll = guideList.scrollTop;
      guideAircraft = row.dataset.guideType;
      renderAircraftGuide();
      guideList.scrollTop = 0;
      guideList.querySelector("[data-guide-back]").focus({ preventScroll: true });
    }
  });

  const chatToggle = $("chat-toggle");
  const chatPanel = $("chat-panel");
  const chatPreview = $("chat-preview");
  const chatList = $("chat-messages");
  const chatInput = $("chat-input");
  const chatMessages = [];
  let chatUnread = 0, chatBusy = false, lastChatSeq = 0;
  const chatAuthor = entry => tr(entry.side === game.human ? "chatYou" : "chatOpponent");
  const chatText = entry => entry.text;

  function renderChatPreview() {
    const latest = chatMessages.at(-1);
    const preview = latest ? chatAuthor(latest) + ": " + chatText(latest) : tr("chatEmpty");
    if (chatPreview.textContent !== preview) chatPreview.textContent = preview;
    chatPreview.title = preview;
    const badge = $("chat-unread");
    badge.hidden = chatUnread === 0;
    badge.textContent = String(chatUnread);
    chatToggle.setAttribute("aria-label", chatUnread
      ? tr("chatTitle") + " · " + tr("chatUnread", chatUnread) : tr("chatTitle"));
    chatPreview.setAttribute("aria-live", chatPanel.hidden ? "polite" : "off");
  }

  function chatMarkup(entry) {
    return "<li><b>" + esc(chatAuthor(entry)) + ":</b> " + esc(chatText(entry)) + "</li>";
  }

  function addChatMessage(entry) {
    const nearEnd = chatPanel.hidden || chatList.scrollHeight - chatList.clientHeight - chatList.scrollTop < 24;
    chatMessages.push(entry);
    if (chatMessages.length > 100) {
      chatMessages.shift();
      chatList.firstElementChild?.remove();
    }
    chatList.insertAdjacentHTML("beforeend", chatMarkup(entry));
    if (nearEnd || entry.side === game.human) chatList.scrollTop = chatList.scrollHeight;
    if (chatPanel.hidden && entry.side !== game.human) chatUnread++;
    renderChatPreview();
  }

  function toggleChat(open) {
    chatPanel.hidden = !open;
    chatToggle.setAttribute("aria-expanded", String(open));
    if (open) {
      chatUnread = 0;
      chatList.scrollTop = chatList.scrollHeight;
    }
    renderChatPreview();
  }

  function resetChat() {
    chatUnread = lastChatSeq = 0;
    chatMessages.length = 0;
    chatList.innerHTML = "";
    chatInput.value = "";
    toggleChat(false);
  }

  chatToggle.addEventListener("click", () => toggleChat(chatPanel.hidden));
  $("chat-form").addEventListener("submit", async event => {
    event.preventDefault();
    const message = chatInput.value.trim();
    if (!message || chatBusy || !connected || !room?.joined || room.mode !== "pvp" || room.waitingForResume) return;
    chatBusy = true;
    chatInput.readOnly = true;
    try {
      const result = await retryPost(api + "/chat", { message, id: crypto.randomUUID() });
      if (!result.ok) throw new Error();
      chatInput.value = "";
      receive(result.data);
    } catch {
      roomError = "onlineRetry";
      renderRoom();
    } finally {
      chatBusy = chatInput.readOnly = false;
    }
  });
  $("map-chat").addEventListener("keydown", event => {
    if (event.key !== "Escape" || event.isComposing || chatPanel.hidden) return;
    event.stopPropagation();
    toggleChat(false);
    chatToggle.focus();
  });

  const roomId = /^\/partida\/([a-f0-9]{24})$/.exec(location.pathname.slice(MidwayBasePath.length))?.[1];
  const api = MidwayBasePath + "/api/partida/" + roomId;
  const scenarioId = MidwayIdentity.scenario.id;
  const scenarioQuery = id => "?scenarioId=" + encodeURIComponent(id);
  const roomPath = (id, scenario) => MidwayScenarioBases[scenario] + "/partida/" + id + scenarioQuery(scenario);
  const shareGames = $("share-games");
  const roomLink = /^#(invite|return)=([a-f0-9]{64})$/.exec(location.hash);
  if (shareGames && window.top === window && roomId && (!location.hash || roomLink) &&
      location.pathname + location.search === roomPath(roomId, scenarioId)) {
    // The installed Website owns the room bookmark. Pass a legacy secret only
    // in the fragment so the embedded room can validate it as usual.
    const bookmark = "/#play=" + encodeURIComponent(roomPath(roomId, scenarioId));
    location.replace(bookmark + (roomLink ? "&" + roomLink[1] + "=" + roomLink[2] : ""));
    return;
  }
  // Keep the fragment in this page only, including across OTP retries.
  let pendingLink = null;
  if (shareGames && roomId) {
    const hasLink = () => /^#(?:invite|return)=/.test(location.hash);
    if (hasLink()) {
      pendingLink = roomLink ? { [roomLink[1]]: roomLink[2] } : { invite: "" };
      window.history.replaceState(null, "", roomPath(roomId, scenarioId));
    }
    // Opening another link for the same room can be a fragment-only navigation.
    window.addEventListener("hashchange", () => { if (hasLink()) location.reload(); });
  }
  const websiteFrame = () => window.frameElement?.hasAttribute("data-demo-frame");
  const websitePlay = () => websiteFrame() && parent.location.hash.startsWith("#play=");
  const websiteDemo = () => websiteFrame() && parent.location.hash === "#midway-demo";
  function navigateGame(path) {
    // Website #22 owns the bookmark and rechecks the authorized list. Never
    // send invitation fragments to the parent or navigate an unrelated frame.
    if (websitePlay()) parent.location.hash = "#play=" + encodeURIComponent(path);
    else location.assign(path);
  }

  function gameLink(link, path) {
    link.href = path;
    link.onclick = event => {
      if (!websitePlay() || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      navigateGame(path);
    };
  }
  const demoOnly = location.pathname === MidwayBasePath + "/demo" && new URLSearchParams(location.search).has("scenarioId");
  let room, replayData, replayLoading = false, busy = false, connected = false;
  let lobbyMessage = roomId ? "onlineConnecting" : null, roomError = null, copied = false;
  let allowed = { signedIn: false, modes: [], pilotLogin: false };
  let accessMessage = "";
  let awaitingCode = false, myGames = null;
  let viewTag = null, leaving = false;
  // A fresh identifier for each document, including duplicated tabs.
  const controlView = shareGames && roomId ? crypto.randomUUID() : null;
  const controlDialog = $("view-control");
  const transferControl = $("view-control-transfer");
  let controlRevision;
  const playWarning = $("play-session-warning");
  const renewPlay = $("play-session-renew");
  const leavePlay = $("play-session-leave");
  const renewalKey = "midway-play-renewal:" + roomId;
  let warningEnds = 0, warningTimer = null, changingPlaySession = false;
  if (shareGames) leavePlay.dataset.text = "playSessionMyGames";

  controlDialog.addEventListener("cancel", event => event.preventDefault());

  function showControlConflict(payload) {
    connected = false;
    showPlayWarning(null);
    if (organizationDialog.open) organizationDialog.close();
    closeChartPoint(false);
    historicalInsetDialog.close();
    if (switchDialog.open && !switching) switchDialog.close();
    controlRevision = payload.transfer;
    transferControl.hidden = Boolean(room) || !controlRevision;
    const message = payload.error === "control_other_room" ? "controlOtherRoom" :
      payload.error === "control_occupied" ? (room ? "controlMoved" : "controlOccupied") : "controlDisconnected";
    $("view-control-title").textContent = tr(message);
    if (!controlDialog.open) controlDialog.showModal();
  }

  transferControl.addEventListener("click", async () => {
    transferControl.disabled = true;
    $("view-control-status").textContent = "";
    try {
      const result = await request(api + "/entrar", { controlTransfer: controlRevision });
      if (!result.ok) return;
      pendingLink = null;
      controlDialog.close();
      await enterBoard(result.data);
    } catch {
      $("view-control-status").textContent = tr("onlineRetry");
    } finally { transferControl.disabled = false; }
  });

  function pendingRenewal(value) {
    try {
      if (value === undefined) return Number(sessionStorage.getItem(renewalKey));
      if (value === null) sessionStorage.removeItem(renewalKey);
      else sessionStorage.setItem(renewalKey, String(value));
    } catch { /* The warning still works if browser storage is disabled. */ }
    return 0;
  }

  async function enterBoard(snapshot) {
    connected = true;
    receive(snapshot);
    const renewal = pendingRenewal();
    if (renewal && room.playSession?.status === "warning" && room.playSession.expiresAt === renewal) {
      await renewPlaySession(renewal);
    } else if (renewal) pendingRenewal(null);
    if (!leaving && !controlDialog.open) setTimeout(poll, 500);
  }

  function showPlayWarning(session) {
    if (session?.status !== "warning") {
      clearInterval(warningTimer);
      warningTimer = null;
      if (playWarning.open) playWarning.close();
      return;
    }
    warningEnds = performance.now() + session.closesAt - session.now;
    function countdown() {
      const remaining = Math.max(0, Math.ceil((warningEnds - performance.now()) / 1000));
      $("play-session-time").textContent = Math.floor(remaining / 60) + ":" + String(remaining % 60).padStart(2, "0");
    }
    if (!playWarning.open) {
      closeChartPoint(false);
      historicalInsetDialog.close();
      $("play-session-status").textContent = "";
      playWarning.showModal();
      warningTimer = setInterval(countdown, 250);
    }
    countdown();
  }

  playWarning.addEventListener("cancel", event => event.preventDefault());

  async function renewPlaySession(expiresAt) {
    if (changingPlaySession) return;
    changingPlaySession = renewPlay.disabled = leavePlay.disabled = true;
    pendingRenewal(expiresAt);
    $("play-session-status").textContent = "";
    try {
      const result = await request(api + "/renew-play", { epoch: room.epoch });
      pendingRenewal(null);
      receive(result.data);
      if (result.data.playSession?.status !== "active") throw new Error("Play session changed");
    } catch {
      if (!leaving) {
        pendingRenewal(null);
        $("play-session-status").textContent = tr("onlineRetry");
      }
    } finally {
      changingPlaySession = renewPlay.disabled = leavePlay.disabled = false;
      if (playWarning.open && !leaving) renewPlay.focus();
    }
  }

  renewPlay.addEventListener("click", () => renewPlaySession(room.playSession.expiresAt));
  async function exitPlaySession(destination) {
    if (changingPlaySession) return;
    changingPlaySession = renewPlay.disabled = leavePlay.disabled = true;
    try {
      const result = await request(api + "/leave-play", { epoch: room.epoch });
      if (!result.ok) throw new Error("Play session did not close");
      if (destination) {
        leaving = true;
        navigateGame(destination);
      } else leavePrivateView("play_session_closed");
    } catch {
      $("play-session-status").textContent = tr("onlineRetry");
    } finally { changingPlaySession = renewPlay.disabled = leavePlay.disabled = false; }
  }
  leavePlay.addEventListener("click", () => exitPlaySession());
  document.querySelector(".new-game-link").addEventListener("click", event => {
    if (!room?.playSession || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    exitPlaySession(event.currentTarget.getAttribute("href"));
  });

  if (controlView) {
    shareGames.addEventListener("click", async event => {
      if (!room || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      const released = await request(api + "/release-control", {}).catch(() => null);
      if (released?.ok) leaving = true;
      window.top.location.href = shareGames.href;
    });

    window.addEventListener("pagehide", () => {
      if (room && !leaving) request(api + "/release-control", {}, { keepalive: true }).catch(() => {});
    });
  }

  async function request(url, data, { enterControl = false, keepalive = false } = {}) {
    if (leaving) throw new Error("View closed");
    const options = { cache: "no-store", redirect: "error", keepalive };
    if (!keepalive) options.signal = AbortSignal.timeout(5000);
    const roomRequest = roomId && url.startsWith(api + "/");
    if (roomRequest && data) data = { ...data, roomId, scenarioId, side: room?.game.human };
    if (data) Object.assign(options, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Midway": "1" },
      body: JSON.stringify(data)
    });
    if (roomRequest && controlView) {
      (options.headers ??= {})["X-Midway-Control"] = controlView;
      if (enterControl) options.headers["X-Midway-Control-Entry"] = "1";
    }
    // Never send the current account's tag to a previous migration path.
    if (viewTag && url.startsWith(MidwayBasePath + "/api/")) {
      (options.headers ??= {})["X-Midway-View"] = viewTag;
    }
    const result = await fetch(url + scenarioQuery(scenarioId), options);
    const denied = room && roomRequest && [401, 403, 404].includes(result.status);
    const payload = await result.json().catch(error => {
      if (denied) leavePrivateView();
      throw error;
    });
    if (leaving) throw new Error("View closed");
    if (roomRequest && controlView && ["control_available", "control_occupied", "control_other_room"].includes(payload.error)) {
      showControlConflict(payload);
    }
    if (room && roomRequest && payload.error === "play_session_closed") {
      leavePrivateView(payload.error);
      throw new Error("Play session closed");
    }
    if ((shareGames && roomRequest && result.status === 404 && payload.error === "missing") ||
        payload.error === "session_changed" || payload.error === "session_expired" ||
        (denied && payload.error !== "unfinished") || (room && roomRequest && payload.error === "incompatible_room")) {
      leavePrivateView(payload.error);
      throw new Error("View changed");
    }
    if (url === MidwayBasePath + "/api/access" && result.ok) viewTag = result.headers.get("X-Midway-View");
    if (roomRequest && room && payload.game && payload.game.human !== room.game.human) {
      leavePrivateView();
      throw new Error("Player changed");
    }
    if (roomRequest && (payload.game || payload.frames)) {
      if (payload.roomId !== roomId || payload.scenario?.id !== scenarioId ||
          (MidwayRoomId && (MidwayRoomId !== roomId ||
            payload.definition?.sha256 !== MidwayIdentity.definition.sha256 ||
            payload.saveVersion !== MidwayIdentity.saveVersion || payload.historyVersion !== MidwayIdentity.historyVersion))) {
        if (room) leavePrivateView();
        throw new Error("Incompatible room");
      }
    }
    return { ok: result.ok, status: result.status, data: payload };
  }

  async function retryPost(url, data) {
    try { return await request(url, data); }
    catch { return request(url, data); }
  }

  function renderLobby() {
    const status = accessMessage || lobbyMessage;
    const label = status ? tr(status) : "";
    if ($("lobby-status").textContent !== label) $("lobby-status").textContent = label;
    $("pilot-login").hidden = !allowed.pilotLogin || allowed.supabaseLogin || allowed.signedIn;
    $("account-login").hidden = !allowed.supabaseLogin || allowed.signedIn;
    $("account-email").readOnly = awaitingCode;
    $("account-code-label").hidden = $("account-code").hidden = $("account-reset").hidden = !awaitingCode;
    $("account-code").disabled = !awaitingCode;
    $("account-code").required = awaitingCode;
    $("account-submit").textContent = tr(awaitingCode ? "accountSignIn" : "accountSend");
    $("new-room").hidden = Boolean(roomId) || !allowed.modes.length;
    const mode = $("game-mode").value;
    $("mode-hint").hidden = $("new-room").hidden || mode !== "demo";
    const usOption = $("side").querySelector('[value="us"]');
    const sideKey = mode === "pvp" ? "pvpSideUs" : "us";
    if (usOption.dataset.text !== sideKey) {
      usOption.dataset.text = sideKey;
      usOption.textContent = tr(sideKey);
    }
    $("home-link").hidden = !roomId || lobbyMessage === "onlineConnecting" || lobbyMessage === "invitationSignIn";
    $("my-games").hidden = Boolean(roomId) || !allowed.accountSession || !allowed.signedIn;
    if (!$("my-games").hidden) {
      $("my-games-status").textContent = !myGames ? tr("accountGamesFailed") :
        myGames.length ? "" : tr("accountGamesEmpty");
      const list = $("my-games-list");
      const active = list.contains(document.activeElement) ? document.activeElement : null;
      list.replaceChildren(...(myGames ?? []).map(game => {
        const entry = document.createElement("li");
        const link = document.createElement("a");
        gameLink(link, roomPath(game.id, game.scenario.id));
        link.textContent = gameDescription(game);
        entry.append(link);
        return entry;
      }));
      if (active) {
        const replacement = [...list.querySelectorAll("a")].find(link => link.href === active.href);
        (replacement ?? $("my-games-title")).focus({ preventScroll: true });
      }
    }
  }

  const switchDialog = $("switch-room");
  const switchConfirm = $("switch-confirm");
  const switchCancel = $("switch-cancel");
  const switchStatus = $("switch-status");
  let switchSelection, switching = false;

  function gameDescription(game) {
    const mode = game.mode === "demo" ? "modeDemo" : game.mode === "ai" ? "modeAi" : "modePvp";
    const phase = game.phase === "setup" ? "deployment" : game.phase === "end" ? "accountGameFinished" : "resumeGame";
    const date = new Date(game.updatedAt).toLocaleString(document.documentElement.lang);
    const title = game.scenario.id === scenarioId ? tr("headingTitle") : game.scenario.id;
    const edition = midwayEdition(game.scenario);
    const revision = edition ? tr(edition) : game.scenario.id === "midway-1942" &&
      Number.isInteger(game.scenario.version) && Number.isInteger(game.scenario.rulesVersion)
      ? "v" + game.scenario.version + "/" + game.scenario.rulesVersion : "";
    return [title, revision, tr(mode), tr(game.side), tr(phase), date].filter(Boolean).join(" · ");
  }

  function switchDescription(game) {
    return gameDescription(game) + " · " + game.id.slice(0, 8);
  }

  $("switch-games").addEventListener("click", async () => {
    const opening = switchSelection = {};
    switchConfirm.hidden = true;
    $("switch-review").hidden = true;
    const list = $("switch-list");
    list.hidden = false;
    list.replaceChildren();
    switchStatus.textContent = tr("onlineConnecting");
    switchDialog.showModal();
    await loadGames();
    if (!switchDialog.open || leaving || switchSelection !== opening) return;
    const source = myGames?.find(game => game.id === roomId);
    if (!source) {
      switchStatus.textContent = tr("accountGamesFailed");
      return;
    }
    const destinations = myGames.filter(game => game.id !== roomId && game.scenario.id === scenarioId);
    switchStatus.textContent = destinations.length ? "" : tr("switchEmpty");
    for (const game of destinations) {
      const row = document.createElement("li");
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = switchDescription(game);
      button.addEventListener("click", () => {
        switchSelection = { game, epoch: room.epoch };
        list.hidden = true;
        const review = $("switch-review");
        review.textContent = tr("switchReview", switchDescription(source), switchDescription(game));
        review.hidden = false;
        switchConfirm.hidden = false;
        switchConfirm.focus();
      });
      row.append(button);
      list.append(row);
    }
  });

  switchCancel.addEventListener("click", () => switchDialog.close());
  switchDialog.addEventListener("cancel", event => {
    if (switching) event.preventDefault();
  });
  switchConfirm.addEventListener("click", async () => {
    if (!switchSelection?.game || switching) return;
    const { game, epoch } = switchSelection;
    switching = switchCancel.disabled = switchConfirm.disabled = true;
    switchStatus.textContent = "";
    try {
      const result = await request(api + "/switch-room", { confirm: true, destination: game.id, epoch });
      if (result.ok && result.data.switched === game.id) {
        navigateGame(roomPath(game.id, game.scenario.id));
        leaving = true;
        return;
      }
      switchStatus.textContent = tr(result.data.error === "switch_save" ? "switchSaveFailed" : "switchUnavailable");
    } catch {
      switchStatus.textContent = tr("switchRetry");
    } finally {
      switching = switchCancel.disabled = switchConfirm.disabled = false;
      if (controlDialog.open) switchDialog.close();
    }
  });

  function renderRoom() {
    const side = game.human, rival = M.other(side);
    const solo = room.mode !== "pvp";
    const setup = game.phase === "setup";
    const ready = setup && room.ready[side];
    $("player-side").textContent = tr(side);
    $("room-edition").textContent = tr("edition") + " · " + tr(room.mode === "demo" ? "modeDemo" : solo ? "modeAi" : "modePvp");
    const speed = speedMultiplier(room.speed);
    $("room-speed").hidden = solo;
    $("room-speed").textContent = tr("speed") + " " + speed;
    $("live-speed-value").textContent = speed;
    $("live-speed").hidden = !solo;
    labelSpeeds($("live-speed"), room.mode);
    $("live-speed").value = String(room.speed);
    $("live-speed").disabled = busy || !connected || game.phase === "end";
    $("map-chat").hidden = solo || room.waitingForResume;
    $("restore-deployment").disabled = !setup || ready || busy || !connected;
    $("start").disabled = busy || !connected;
    $("start").textContent = tr(solo ? "start" : ready ? "onlineUnready" : "onlineReady");
    $("actions").inert = busy || !connected || ready;
    const pauseButton = $("pause");
    const withdrawing = !solo && room.pauseVote === side;
    pauseButton.disabled = game.phase !== "play" || game.coordinated?.some(p => p.awaiting) || busy || !connected || !room.rivalConnected;
    pauseButton.dataset.action = withdrawing ? "withdraw" : paused ? "resume" : "pause";
    const pauseLabel = tr(solo ? (paused ? "resume" : "pause") : withdrawing ? "onlineWithdraw" : room.pauseVote
      ? (paused ? "onlineAcceptResume" : "onlineAcceptPause") : (paused ? "onlineRequestResume" : "onlineRequestPause"));
    pauseButton.title = pauseLabel;
    $("pause-label").textContent = pauseLabel;
    if (shareGames) shareGames.hidden = solo || !setup || room.joined;
    else {
      $("invite-url").hidden = $("copy-invite").hidden = !room.invite;
      const link = room.invite ? location.origin + roomPath(roomId, scenarioId) + "#invite=" + room.invite : "";
      if ($("invite-url").value !== link) $("invite-url").value = link;
    }
    $("switch-games").hidden = !controlView || room.playSession?.status !== "active";
    $("switch-games").disabled = !connected;
    const quota = room.invitationQuota;
    const quotaLabel = $("invitation-quota");
    quotaLabel.hidden = !quota;
    const quotaText = quota ? tr("onlineInvitationQuota", quota.used, quota.limit) : "";
    if (quotaLabel.textContent !== quotaText) quotaLabel.textContent = quotaText;
    const info = !connected ? "onlineReconnecting" : roomError || (replayLoading ? "onlineReplayLoading" :
      copied && room.invite ? "onlineCopied" : !room.rivalConnected && room.rivalLeft ? "switchRivalLeft" :
      setup && !room.joined ? "onlineWait" :
      ready ? "onlineReadyWait" : setup && room.ready[rival] ? "onlineRivalReady" :
      game.phase !== "play" ? null : room.pauseVote === side ? "onlinePausePending" :
      !room.rivalConnected ? "onlineRivalOffline" : room.waitingForResume ? "onlineRestored" :
      paused ? "onlinePaused" : null);
    const status = $("room-status");
    const label = info ? tr(info) : "";
    if (status.textContent !== label) status.textContent = label;
    $("chat-form").querySelector("button[type=submit]").disabled = solo || !connected || !room.joined;
  }

  function receive(snapshot, reconnecting = false) {
    if (!snapshot?.game || (room && snapshot.epoch === room.epoch && snapshot.version < room.version)) return;
    const firstView = !game;
    const phaseChanged = game && game.phase !== snapshot.game.phase;
    const enteredWait = snapshot.waitingForResume && !room?.waitingForResume;
    const changed = !room || snapshot.epoch !== room.epoch || snapshot.version !== room.version;
    if (phaseChanged || (room && snapshot.epoch !== room.epoch)) clearMapStatus();
    const continuous = !reconnecting && connected && room && snapshot.epoch === room.epoch && !room.waitingForResume && !snapshot.waitingForResume;
    room = snapshot;
    showPlayWarning(room.playSession);
    paused = room.paused;
    if (firstView) {
      const active = document.activeElement;
      const language = $("language");
      $("online-lobby").hidden = true;
      $("game-header").hidden = $("game-area").hidden = false;
      document.querySelector(".new-game-link").before(language.parentElement);
      init(room.game);
      if (active === language) language.focus();
      else if (document.hasFocus()) $("game-heading").focus();
    } else if (changed) {
      const previous = game;
      game = room.game;
      if (coordDialog.open && !busy) reviewStrike();
      if (alarmSide && (alarmSide !== game.human || game.phase !== "play")) disableAlarm();
      else if (continuous && alarmSide) {
        try { checkDetection(previous); } catch { disableAlarm(); }
      }
      if (!replayFrame() && marked && marked !== "midway" && !liveSightings().some(c => c.id === marked)) {
        marked = null;
      }
      if (previous.organization && !replayFrame() && !busy) {
        for (const id of selection) {
          if (previous.flights[id] && !game.flights[id]) {
            selection.delete(id);
            mode = null; draft = []; searchAim = null; riskConfirmed = false;
            notice = message("onlineStateChanged");
          }
        }
      }
    }
    if (phaseChanged || enteredWait) {
      deploymentDrag = null;
      mapNotes.clearPlacement();
      mode = null; draft = []; marked = null; notice = null;
      navalDraft = null;
    }
    const messages = room.chat ?? [];
    for (const entry of messages) {
      if (entry.seq <= lastChatSeq) continue;
      addChatMessage(entry);
      lastChatSeq = entry.seq;
    }
    if (firstView) { chatUnread = 0; renderChatPreview(); }
  }

  async function remote(cmd) {
    if (busy || !connected || !room || room.playSession?.status === "warning" || (room.waitingForResume && cmd.kind !== "pause")) return null;
    busy = true;
    roomError = null;
    renderRoom();
    try {
      const result = await retryPost(api + "/orden", {
        cmd, epoch: room.epoch, revision: room.revision, id: crypto.randomUUID()
      });
      receive(result.data);
      if (result.ok) return result.data;
      if (result.status === 409) roomError = "onlineStateChanged";
    } catch { roomError = "onlineRetry"; }
    finally {
      busy = false;
      renderPanels();
    }
    return null;
  }

  function leavePrivateView(reason) {
    // Drop the old perspective, chat and invitation before rechecking access.
    if (leaving) return;
    leaving = true;
    disableAlarm();
    syncStackControls([]);
    if (organizationDialog.open) organizationDialog.close();
    closeChartPoint(false);
    historicalInsetDialog.close();
    clearMapStatus();
    mapView.textContent = "";
    connected = false;
    document.body.hidden = true;
    const logout = reason === "logout";
    if (reason === "session_expired" && roomId && pendingRenewal()) return location.reload();
    pendingRenewal(null);
    if (shareGames && roomId && (reason === "missing" || reason === "play_session_closed")) {
      if (!websitePlay()) return location.replace("/#my-games");
      parent.history.replaceState(null, "", "/#my-games");
      return parent.location.reload();
    }
    if (reason === "play_session_closed") {
      return location.replace(MidwayBasePath + (room?.mode === "demo" ? "/demo" : "/") + scenarioQuery(scenarioId));
    }
    if (websitePlay() || websiteDemo()) {
      if (logout) parent.history.replaceState(null, "", "#scenarios-title");
      parent.location.reload();
    } else if (reason === "session_expired" || (!roomId && !logout)) {
      location.reload();
    } else {
      // Reloading a revoked room URL can only return an HTTP error.
      location.replace(MidwayBasePath + (logout ? "/login" : "/") + scenarioQuery(scenarioId));
    }
  }

  async function poll() {
    try {
      const response = await request(api + "/estado");
      const reconnecting = !connected;
      connected = response.ok;
      if (connected) receive(response.data, reconnecting);
      if (reconnecting && connected && coordDialog.open && !busy) reviewStrike();
    } catch { connected = false; }
    if (!leaving && !controlDialog.open) setTimeout(poll, connected ? 500 : 1600);
  }

  async function loadGames() {
    const list = await request(MidwayBasePath + "/api/partidas").catch(() => null);
    if (list?.status === 401) return leavePrivateView();
    myGames = list?.ok ? list.data.games.filter(game =>
      /^[a-f0-9]{24}$/.test(game.id) && Object.hasOwn(MidwayScenarioBases, game.scenario?.id)) : null;
  }

  async function resumeLobby() {
    if (leaving || roomId || document.hidden || !allowed.accountSession || !allowed.signedIn) return;
    const current = await request(MidwayBasePath + "/api/access").catch(() => null);
    if (!current?.ok) return;
    const modes = current.data.modes.filter(mode => !demoOnly || mode === "demo");
    if (!current.data.signedIn || modes.join() !== allowed.modes.join()) return leavePrivateView();
    await loadGames();
    if (!leaving) renderLobby();
  }
  document.addEventListener("visibilitychange", resumeLobby);
  window.addEventListener("pageshow", event => { if (event.persisted) resumeLobby(); });

  // Two windows may stay visible while the session changes in one of them.
  // Reuse request's session check and retry transient failures without
  // reloading the lobby or its saved games.
  const lobbyCheckMs = 2000;
  async function checkLobbySession() {
    if (leaving || !viewTag || roomId) return;
    if (!document.hidden) await request(MidwayBasePath + "/api/access/view").catch(() => null);
    if (!leaving) setTimeout(checkLobbySession, lobbyCheckMs);
  }

  async function connect() {
    renderLobby();
    const invite = shareGames ? pendingLink?.invite : new URLSearchParams(location.hash.slice(1)).get("invite");
    try {
      const eligibility = await request(MidwayBasePath + "/api/access");
      if (!eligibility.ok || eligibility.data.scenarioId !== scenarioId) throw new Error("Access check failed");
      allowed = eligibility.data;
      const onlyDemo = allowed.modes.length === 1 && allowed.modes[0] === "demo";
      for (const link of document.querySelectorAll(".new-game-link, #home-link")) {
        gameLink(link, MidwayBasePath + (onlyDemo ? "/demo" : "/") + scenarioQuery(scenarioId));
      }
      if (demoOnly) allowed.modes = allowed.modes.filter(mode => mode === "demo");
      const mode = $("game-mode");
      for (const option of mode.options) option.disabled = !allowed.modes.includes(option.value);
      if (!allowed.modes.includes(mode.value)) mode.value = allowed.modes[0] ?? "";
      if (mode.value) labelSpeeds($("speed"), mode.value);
      if (!allowed.signedIn && !allowed.supabaseLogin) accessMessage = "signInToPlay";
      if (roomId && !allowed.signedIn && allowed.supabaseLogin) {
        lobbyMessage = pendingLink?.return ? "returnSignIn" : invite ? "invitationSignIn" : "signInToPlay";
      }
      if (!roomId && allowed.accountSession && allowed.signedIn) {
        await loadGames();
        if (viewTag && !leaving) setTimeout(checkLobbySession, lobbyCheckMs);
      }
      if (!roomId || !allowed.signedIn) return renderLobby();
      const entry = { enterControl: true };
      let result = pendingLink ? await request(api + "/entrar", pendingLink, { enterControl: Boolean(MidwayRoomId) })
        : await request(api + "/estado", undefined, entry);
      if (pendingLink && controlView && result.ok && MidwayRoomId) {
        result = await request(api + "/estado", undefined, entry);
      }
      if (result.data?.error === "play_session_closed") {
        if (pendingRenewal()) return leavePrivateView("play_session_closed");
        result = await request(api + "/entrar", {});
      }
      if (result.status === 401 && !pendingLink) {
        for (const previous of MidwayPreviousBasePaths) {
          const migration = await request(previous + "/api/partida/" + roomId + "/migrar",
            { prepare: allowed.accountSession }).catch(() => null);
          if (!migration?.ok) continue;
          if (migration.status === 202 && !(await request(api + "/migrar", {})).ok) continue;
          result = await request(api + "/estado");
          if (result.status !== 401) break;
        }
        if (result.status === 401 && invite) result = await request(api + "/entrar", { invite });
      }
      if (result.data?.error === "access") accessMessage = "accountRoomDenied";
      if (result.ok) {
        // A newly admitted player still has the public login page and its
        // preview. Reload without the secret to bind the saved revision.
        if (!MidwayRoomId) return location.replace(roomPath(roomId, scenarioId));
        pendingLink = null;
        if (invite && !shareGames) window.history.replaceState(null, "", roomPath(roomId, scenarioId));
        await enterBoard(result.data);
        return;
      }
      lobbyMessage = result.status === 401 ? "onlineNoSeat" :
        result.data?.error === "invitation_limit" ? "onlineInvitationLimit" :
        result.data?.error === "invitation_scenario" ? "onlineInvitationScenario" :
        pendingLink?.return ? "returnDenied" :
        (pendingLink || invite) && result.status === 403 ? "onlineLinkInvalid" : "onlineUnavailable";
    } catch { lobbyMessage = "onlineUnavailable"; }
    renderLobby();
  }

  $("account-login").addEventListener("submit", async event => {
    event.preventDefault();
    const button = $("account-submit"), code = $("account-code");
    const data = { email: $("account-email").value.trim() };
    const verifying = awaitingCode;
    if (verifying) data.token = code.value.trim();
    button.disabled = $("account-reset").disabled = true;
    try {
      const result = await request(MidwayBasePath + "/api/access/email/" + (verifying ? "verify" : "send"), data);
      if (!result.ok) throw new Error();
      if (verifying) {
        awaitingCode = false;
        event.target.reset();
        accessMessage = "";
        if (!roomId && (websitePlay() || websiteDemo())) return parent.location.reload();
        await connect();
      } else {
        awaitingCode = true;
        accessMessage = "accountSent";
        renderLobby();
        code.focus();
      }
    } catch {
      accessMessage = verifying ? "accountCodeFailed" : "accountSendFailed";
      renderLobby();
    } finally { button.disabled = $("account-reset").disabled = false; }
  });

  $("account-reset").addEventListener("click", () => {
    awaitingCode = false;
    $("account-code").value = "";
    accessMessage = "";
    renderLobby();
    $("account-email").focus();
  });

  $("account-logout").addEventListener("click", async () => {
    const button = $("account-logout");
    button.disabled = true;
    try {
      const result = await request(MidwayBasePath + "/api/access/email/logout", {});
      if (!result.ok) throw new Error();
      leavePrivateView("logout");
    } catch {
      accessMessage = "accountLogoutFailed";
      renderLobby();
      button.disabled = false;
    }
  });

  $("pilot-login").addEventListener("submit", async event => {
    event.preventDefault();
    const form = event.currentTarget;
    const input = $("pilot-reference");
    const button = form.querySelector("button");
    button.disabled = true;
    try {
      const result = await request(MidwayBasePath + "/api/access/session", { reference: input.value.trim() });
      if (!result.ok) throw new Error("Invalid pilot reference");
      input.value = "";
      accessMessage = "";
      await connect();
    } catch {
      accessMessage = "pilotReferenceFailed";
      renderLobby();
    } finally {
      button.disabled = false;
    }
  });

  if (location.pathname === MidwayBasePath + "/demo") $("game-mode").value = "demo";
  $("game-mode").addEventListener("change", () => {
    labelSpeeds($("speed"), $("game-mode").value);
    renderLobby();
  });

  $("new-room").addEventListener("submit", async event => {
    event.preventDefault();
    const button = event.currentTarget.querySelector("button");
    button.disabled = true;
    try {
      const result = await request(MidwayBasePath + "/api/partidas", {
        scenarioId, mode: $("game-mode").value, side: $("side").value, speed: Number($("speed").value)
      });
      if (result.status === 403 && result.data.error === "access") return leavePrivateView();
      if (!result.ok || result.data.scenario?.id !== scenarioId || !/^[a-f0-9]{24}$/.test(result.data.id)) {
        throw new Error("Invalid room");
      }
      navigateGame(roomPath(result.data.id, scenarioId));
    } catch {
      button.disabled = false;
      lobbyMessage = "onlineUnavailable";
      renderLobby();
    }
  });

  $("copy-invite")?.addEventListener("click", async () => {
    const input = $("invite-url");
    input.select();
    try {
      await navigator.clipboard.writeText(input.value);
      copied = true;
      renderRoom();
    } catch { /* The selected link can be copied manually. */ }
  });

  function speedMultiplier(speed) {
    return (Number(speed) === .5 ? "½" : speed) + "×";
  }

  function labelSpeeds(select, mode) {
    const limit = mode === "demo" ? M.DEMO_LIMIT : M.LIMIT;
    for (const option of select.options) {
      const minutes = Math.round(limit / (M.SCALE * Number(option.value)));
      const duration = minutes % 60 ? tr("minutes", minutes) : tr("hours", minutes / 60);
      const label = speedMultiplier(option.value) + " · " + duration;
      if (option.textContent !== label) option.textContent = label;
    }
  }

  function localizePage() {
    const language = getLanguage();
    document.documentElement.lang = language;
    $("language").value = language;
    $("language-code").textContent = language.split("-")[0].toUpperCase();
    labelSpeeds($("speed"), $("game-mode").value);
    labelSpeeds($("live-speed"), room?.mode);
    for (const option of $("replay-speed").options) option.textContent = tr("minutes", option.value);
    for (const node of document.querySelectorAll("[data-text]")) node.textContent = tr(node.dataset.text);
    $("help-ops").textContent = tr("helpOps", M.contactMinutes("air"), M.contactMinutes("naval"));
    $("help-approach").hidden = !M.draftMissions;
    $("new-edition").hidden = !midwayEdition(MidwayIdentity.scenario);
    $("alarm-help").hidden = !editionTwo;
    $("coord-help").hidden = !M.coordination;
    for (const node of document.querySelectorAll("[data-i18n-label]")) node.setAttribute("aria-label", tr(node.dataset.i18nLabel));
    for (const node of document.querySelectorAll("[data-i18n-title]")) node.title = tr(node.dataset.i18nTitle);
    if (historicalInset) {
      const { chartNumber, chartYear, battleYear, boundaryYear, sourceUrl } = historicalInset;
      $("historical-inset-image").alt = tr("historicalInsetAlt");
      $("historical-inset-caption").textContent = tr("historicalInsetCaption", battleYear, chartNumber, chartYear, boundaryYear);
      $("historical-inset-source").href = sourceUrl;
    }
    chatInput.placeholder = tr("chatInput");
    chatList.innerHTML = chatMessages.map(chatMarkup).join("");
    chatList.scrollTop = chatList.scrollHeight;
    renderChatPreview();
    renderAircraftGuide();
    mapNotes.localize();
    $("unit-legend").innerHTML = Object.values(aircraftBySide).flat()
      .map(type => aircraftReferenceMarkup(type)).join("");
  }

  $("language").addEventListener("change", () => {
    clearMapStatus();
    setLanguage($("language").value);
    localizePage();
    if (game) { renderPanels(); renderMap(); describeMap(); }
    else renderLobby();
  });
  localizePage();
  connect();
  requestAnimationFrame(frame);
})();
