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

  // Power and altitude set the cost per NM. A formation changes the number
  // of miles flown per minute, without changing the selected power setting.
  function limitPerformance(stage, cap) {
    const speed = Math.min(stage.speed, cap);
    const rate = stage.costPerMile == null ? stage.rate : speed * stage.costPerMile / 60;
    return { ...stage, speed, rate };
  }

  function planUntil(plan, minutes) {
    const prefix = [];
    for (const stage of plan) {
      if (minutes <= 0) break;
      const duration = Math.min(stage.duration, minutes);
      prefix.push({ ...stage, duration });
      minutes -= duration;
    }
    return prefix;
  }

  function planAfter(plan, minutes) {
    for (const [index, stage] of plan.entries()) {
      if (minutes < stage.duration) {
        return [{ ...stage, duration: stage.duration - minutes }, ...plan.slice(index + 1)];
      }
      minutes -= stage.duration;
    }
    throw new RangeError("Invalid flight plan or elapsed time");
  }

  // Plans end with an indefinite level stage. Split the common leg whenever
  // any member changes speed, retaining the subject's own cost per mile.
  function formationPlan(plan, peers) {
    if (!peers.length) return plan;
    const stages = [plan, ...peers].map(member => member.map(stage => ({ ...stage })));
    const result = [];
    for (;;) {
      const duration = Math.min(...stages.map(member => member[0].duration));
      const speed = Math.min(...stages.map(member => member[0].speed));
      result.push({ ...limitPerformance(stages[0][0], speed), duration });
      if (!Number.isFinite(duration)) return result;
      for (const member of stages) {
        member[0].duration -= duration;
        if (member[0].duration === 0) member.shift();
      }
    }
  }

  // First crossing of an expanding circle. Track velocities are NM/min.
  function timeToContact(observer, contact, speed, range = 0) {
    const x = contact.pos.x - observer.x, y = contact.pos.y - observer.y;
    const { x: vx, y: vy } = contact.velocity ?? { x: 0, y: 0 };
    const rate = speed / 60;
    const a = vx * vx + vy * vy - rate * rate;
    const b = 2 * (x * vx + y * vy - rate * range);
    const c = x * x + y * y - range * range;
    if (c <= 0) return 0;
    if (Math.abs(a) < 1e-7) return b < 0 ? -c / b : Infinity;
    const discriminant = b * b - 4 * a * c;
    if (discriminant < 0) return Infinity;
    const root = Math.sqrt(discriminant);
    const first = (-b - root) / (2 * a), last = (-b + root) / (2 * a);
    return Math.min(first >= 0 ? first : Infinity, last >= 0 ? last : Infinity);
  }

  return { remainingWaveRoute, isFloatplane, floatplaneBase, launchReadyAt,
    limitPerformance, planUntil, planAfter, formationPlan, timeToContact };
})();

if (typeof module !== "undefined") module.exports = EskivoskiFlightOperations;
