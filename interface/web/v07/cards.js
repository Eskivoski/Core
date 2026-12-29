import { symbolId } from "./chart.js";

const aircraft = {
  us: ["wildcat", "sbd", "sbdScout", "tbd", "pby", "buffalo", "vindicator", "avenger", "marauder", "fortress"],
  jp: ["zero", "val", "kate", "kateScout", "d4y", "e13a"]
};
const ships = {
  us: { enterprise: "Enterprise", hornet: "Hornet", yorktown: "Yorktown" },
  jp: { akagi: "Akagi", kaga: "Kaga", soryu: "Sōryū", hiryu: "Hiryū", tone: "Tone", chikuma: "Chikuma" }
};
const roles = {
  Caza: "fighter", Picado: "aircraftCardDiveBomber", Torpedero: "torpedoBomber",
  Explorador: "scout", "Hidroavión explorador": "aircraftCardScoutFloatplane",
  "Bombardeo horizontal": "aircraftCardLevelBomber"
};

export function createGuide({ byId, node, assets, root, tr, icon, listen, profile }) {
  const panel = byId("aircraft-card"), list = byId("aircraft-guide-list");
  const toggle = byId("toggle-aircraft-guide");
  let active, language;
  toggle.replaceChildren(icon("ww2-pacific.wildcat"));

  function show(type) {
    active = type;
    panel.hidden = !type;
    for (const row of list.querySelectorAll("button")) {
      row.setAttribute("aria-pressed", row.dataset.guideType === type);
    }
    if (!type) return;
    const spec = profile(type), key = symbolId({ type }), symbol = assets.symbols[key];
    byId("aircraft-card-title").textContent = spec.label +
      (type.endsWith("Scout") ? " (" + tr("aircraftCardRecon") + ")" : "");
    const portrait = byId("aircraft-portrait");
    const file = assets.files[symbol.portrait];
    const image = new Image();
    image.alt = "";
    image.onerror = () => { if (image.parentNode === portrait) image.replaceWith(icon(key)); };
    if (file) image.src = new URL(file.href, root);
    portrait.replaceChildren(file ? image : icon(key));
    byId("aircraft-card-role").textContent = tr(roles[spec.role] ?? spec.role);
    const facts = [];
    if (spec.cruise != null) facts.push(["aircraftCardCruise", tr("aircraftCardKnots", spec.cruise)]);
    facts.push(["aircraftCardSpeed", tr("aircraftCardKnots", spec.speed)],
      spec.cruise == null ? ["endurance", tr("minutes", spec.fuel)] :
        ["aircraftCardEndurance", tr("aircraftCardMiles", spec.fuel)],
      ["aircraftCardService", tr("minutes", spec.service)]);
    if (spec.fighterAmmoMinutes != null) {
      facts.push(["aircraftCardAmmo", tr("aircraftCardAmmoDuration", spec.fighterAmmoMinutes)]);
    }
    byId("aircraft-card-data").replaceChildren(...facts.map(([key, value]) => {
      const row = node("div");
      row.append(node("dt", tr(key)), node("dd", value));
      return row;
    }));
    panel.scrollTop = 0;
  }
  function close() {
    const row = list.querySelector('[aria-pressed="true"]');
    show(null);
    (list.hidden ? toggle : row)?.focus({ preventScroll: true });
  }
  listen(list, "click", event => {
    const row = event.target.closest("[data-guide-type]");
    if (row) show(row.dataset.guideType);
  });
  listen(byId("close-aircraft-card"), "click", close);
  listen(toggle, "click", () => { if (!list.hidden) show(null); });
  // Handle Escape before the chart's draft cancellation shortcut.
  listen(document, "keydown", event => {
    if (event.key !== "Escape" || list.hidden || document.querySelector("dialog[open]")) return;
    event.preventDefault();
    if (active) close();
    else { toggle.click(); toggle.focus(); }
  });
  return {
    reset() { language = active = null; panel.hidden = true; },
    render() {
      if (language === document.documentElement.lang) return;
      language = document.documentElement.lang;
      const scroll = list.scrollTop;
      list.replaceChildren();
      for (const [side, types] of Object.entries(aircraft)) {
        const heading = node("li", tr(side), "guide-faction");
        heading.dataset.faction = side;
        list.append(heading);
        for (const type of types) {
          const spec = profile(type);
          if (!spec) {
            // Detached seats may omit performance data. Still show the symbol.
            const row = node("li", "", "guide-ship");
            row.dataset.faction = side;
            const symbol = assets.symbols[symbolId({ type })];
            row.append(icon(symbolId({ type })), symbol.shape +
              (type.endsWith("Scout") ? " " + tr("scoutVariantShort") : ""));
            list.append(row);
            continue;
          }
          const row = node("li"), button = node("button");
          button.dataset.guideType = type;
          button.dataset.faction = side;
          button.setAttribute("aria-controls", panel.id);
          const title = spec.label.replace(/^\S+ /, "") +
            (type.endsWith("Scout") ? " " + tr("scoutVariantShort") : "");
          button.append(icon(symbolId({ type })), node("span", title));
          row.append(button);
          list.append(row);
        }
        for (const [id, label] of Object.entries(ships[side])) {
          const row = node("li", "", "guide-ship");
          row.dataset.faction = side;
          row.append(icon(symbolId({ id })), node("span", label));
          list.append(row);
        }
      }
      show(active);
      list.scrollTop = scroll;
    }
  };
}

export function rosterStatus(model, config, tr, time) {
  const now = model.clock.time;
  const timer = value => tr("minutes", Math.max(0, Math.ceil(value)));
  function service(value) {
    if (value > 5) return timer(value);
    const seconds = Math.max(0, Math.ceil(value * 60 - 1e-6));
    return tr("minutesSeconds", Math.floor(seconds / 60), String(seconds % 60).padStart(2, "0"));
  }
  function runways(base) {
    const threshold = config?.surface.landBase.runwayThreshold;
    if (!base.runways || threshold == null) return;
    return base.installations > 0 ? base.runways.filter(hp => hp >= threshold).length : 0;
  }
  const closed = b => b.hp <= 0 || (b.island ? runways(b) === 0 : b.deck <= 0 || b.disabledUntil > now);
  function baseStatus(base) {
    if (base.hp <= 0) return tr(base.island ? "baseDestroyed" : "sunk");
    const parts = [];
    if (closed(base)) {
      parts.push(tr("disabled"));
      if (base.disabledUntil > now) parts.push(timer(base.disabledUntil - now));
    } else if (!base.island || runways(base) == null) parts.push(tr(base.kind));
    if (base.island && runways(base) != null) parts.push(tr("openRunways", runways(base)));
    if (base.installations <= 0) parts.push(tr("serviceBlocked"));
    if (base.capacity != null) {
      parts.push(tr(base.capacityUnit === "aircraft" ? "deckAircraft" : "deckGroups") +
        " " + base.aboard + "/" + base.capacity);
    }
    return parts.join(" · ");
  }
  function state(g, air) {
    const base = model.bases[g.base];
    if (g.state === "lost") return tr("lostUnit");
    if (model.phase === "setup" && g.opening) return tr("airAtStart");
    if (g.firstLaunchAt > now && !g.sorties) return tr("availableAt", time(g.firstLaunchAt));
    if (g.state === "service") {
      const blocked = base.island ? base.installations <= 0 : model.capabilities.missions && closed(base);
      if (g.serviceBlocked ?? blocked) return tr("serviceBlocked");
      return tr(g.order ? "queued" : "rearming", service(g.until - now));
    }
    if (g.state === "launching") {
      if (closed(base)) return tr(base.island ? "runwayQueueClosed" : "disabled");
      return tr(g.until > g.launchReadyAt ? "runwayQueue" : "launching", timer(g.until - now));
    }
    if (g.state === "ready") return tr(g.order ? "orderQueued" : "ready");
    if (air.some(e => e.engagement || e.engaged)) return tr("engaged");
    // Standalone v.07 has no scenario version. Neither its samples nor old
    // 6/5 frames can distinguish an active mission from the flight home.
    if (model.replay && (model.scenario.version === 6 || model.scenario.version == null)) {
      if (air.length && air.every(e => e.returning === true)) return tr("returning");
      if (!air.length || !air.every(e => e.returning === false && e.kind === air[0].kind)) return tr("airborne");
    }
    if (air.some(e => e.noBaseReported)) return tr("noRecoveryBase");
    if (air.some(e => e.deniedLanding)) return tr("holding");
    if (air.length && air.every(e => e.returning)) {
      const diversion = air.find(e => e.landing && e.landing !== (g.transferDestination || g.home));
      const target = model.bases[diversion?.landing];
      return target ? tr("diverting", target.name) : tr("returning");
    }
    if (air.some(e => !e.returning && e.kind === "orbit")) return tr("holdingOrders");
    if (air.some(e => !e.returning && e.orbitSince != null)) return tr("orbiting");
    const task = g.order?.kind ?? air[0]?.kind;
    return tr(({ search: "searching", attack: "attacking", escort: "escorting", follow: "tracking",
      patrol: "patrolling", intercept: "intercepting", transfer: "transferring" })[task] ?? "airborne");
  }
  function flightStatus(g) {
    const air = g.airborne ?? g.elements.filter(e => e.status === "air");
    const parts = [g.count + "/" + g.initial, state(g, air)];
    const transfer = g.order?.kind === "transfer" && model.bases[g.order.target];
    if (transfer) parts.push(tr("transferTarget", transfer.name));
    if (g.package != null) parts.push(tr("waveLabel", g.package));
    if (g.order?.escortPackage != null) parts.push(tr("escortWaveLabel", g.order.escortPackage));
    const ammo = air.length ? Math.min(...air.map(e => e.ammo)) :
      g.serviceAmmo ?? (g.state !== "lost" ? config?.types[g.type]?.fighterAmmoMinutes : undefined);
    if (Number.isFinite(ammo)) parts.push(ammo ? tr("aircraftCardAmmo") + " " + timer(ammo) : tr("fighterAmmoEmpty"));
    return parts.join(" · ");
  }
  return { baseStatus, flightStatus };
}
