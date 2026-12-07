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

  return { isFloatplane, floatplaneBase, launchReadyAt };
})();

if (typeof module !== "undefined") module.exports = EskivoskiFlightOperations;
