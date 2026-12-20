"use strict";

const EskivoskiFlightOperations = (() => {
  const isFloatplane = type => type?.recovery === "floatplane";

  function floatplaneBase(type, side, base) {
    return Boolean(isFloatplane(type) && base?.side === side &&
      (base.kind === "cruiser" || base.kind === "carrier"));
  }

  function launchReadyAt(group, now, preparation) {
    return Math.max(now + preparation, group.sorties ? 0 : (group.firstLaunchAt ?? 0));
  }

  function remainingWaveRoute(plan, elapsed) {
    const { rendezvousAt, shared } = plan;
    const remaining = shared.stops.filter(stop => stop.at > elapsed - rendezvousAt).map(stop => stop.pos);
    return elapsed < rendezvousAt ? [shared.origin, ...remaining] : remaining;
  }

  return { remainingWaveRoute, isFloatplane, floatplaneBase, launchReadyAt };
})();

if (typeof module !== "undefined") module.exports = EskivoskiFlightOperations;
