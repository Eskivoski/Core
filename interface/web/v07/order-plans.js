// Run beside the transport, with the public rules for this room. Keep the
// retained intelligence needed for strike eligibility outside the renderer.
export function previewOrders(rules, seat, draft) {
  const { human, flights, bases } = seat;
  if (draft.kind === "strikeTargets") {
    if (!rules.coordination) return null;
    return {
      naval: rules.navalStrikeUnlocked(seat, human),
      midway: draft.ids.every(id => {
        const group = flights[id];
        return group && (rules.TYPES[group.type].fighter || rules.canAttackMidway(seat, group));
      })
    };
  }
  if (draft.kind === "options") {
    const { id } = draft;
    const g = flights[id];
    if (!g) return null;
    return {
      priority: rules.canPrioritizeLaunch(seat, human, g),
      route: !rules.strikeNeedsContact(seat, g),
      wave: rules.isWaveMember(g),
      scouts: rules.visualScouts(seat, g).map(c => c.id),
      transfers: Object.values(bases).filter(b => b.side === human &&
        rules.validOrder(seat, g, { kind: "transfer", target: b.id })).map(b => b.id)
    };
  }
  if (draft.kind === "members") {
    const groups = draft.retarget ? rules.waveGroups(seat, human, draft.wave) :
      rules.waveReturnGroups(seat, human, draft.wave, draft.withRoute);
    return groups.map(g => g.id);
  }
  if (draft.kind === "shadow") return rules.canShadow(seat, bases[draft.id], draft.target);
  if (draft.kind === "forecast") {
    const g = flights[draft.id];
    const order = draft.order ?? g?.order;
    if (!g || !order || !rules.validOrder(seat, g, order)) return null;
    if (order.kind === "follow" && !rules.canFollow(seat, g, order.target)) return null;
    const plan = rules.previewBoard(seat, { ...draft, kind: "order" });
    if (order.kind !== "search") return { estimate: plan };
    return plan && { search: plan, estimate: rules.flightEstimate(seat, g, order) };
  }
  return rules.previewBoard(seat, draft);
}

export const forceActions = {
  navalCreate: "create", navalJoin: "join", navalCourse: "course",
  navalWithdrawal: "withdraw", navalDissolve: "dissolve"
};

export function navalSelection(seat, ids) {
  if (!seat.capabilities.taskForce) return { forces: [], actions: [] };
  const forces = (seat.taskForces ?? []).filter(f => f.memberIds.some(id => ids.includes(id)));
  const free = ids.filter(id => !forces.some(f => f.memberIds.includes(id)));
  const actions = forces.length === 0 && free.length >= 2 ? ["navalCreate"] :
    forces.length !== 1 ? [] : free.length ? ["navalJoin"] : ["navalCourse", "navalWithdrawal", "navalDissolve"];
  return { forces, free, actions };
}

export function organizationChoices(seat, group) {
  if (!seat.capabilities.organization || !group?.counter?.entryId) return [];
  const offer = seat.organization?.units.find(u => u.id === group.id);
  const choices = [];
  for (const action of offer?.actions ?? []) {
    const amount = action === "split" || action === "reorganize";
    if (amount && group.count < 2) continue;
    if (action === "split") choices.push({ action, amount });
    if (action === "reassign" && seat.phase === "play") {
      for (const assignmentId of offer.assignments ?? []) {
        if (seat.bases[assignmentId]?.side === seat.side) choices.push({ action, assignmentId });
      }
    }
    if (action === "merge" || action === "reorganize") {
      for (const to of offer.targets?.[action] ?? []) {
        const part = seat.flights[to];
        if (part?.count && to !== group.id && part.counter?.entryId === group.counter.entryId) {
          choices.push({ action, to, amount });
        }
      }
    }
  }
  return choices;
}

export const targets = {
  attack: "mapAttack", attackRoute: "mapAttack", retarget: "mapAttack",
  intercept: "mapIntercept", follow: "mapFollow", shadow: "mapShadow",
  transfer: "mapTransfer", escort: "mapEscort"
};

export const waveOf = g => g.package ?? g.order?.escortPackage;

export function targetUnit(seat, id) {
  if (!id) return;
  if (seat.bases[id] || seat.flights[id]) return seat.bases[id] ?? seat.flights[id];
  return seat.contacts.find(c => c.id === id && !c.sunk && !c.eliminated);
}

export function orderCommand(draft) {
  const { mode, ids, wave, route, target, payload, requiresStrike, force } = draft;
  if (force) return { ...force, ...(route.length && { route }) };
  if (mode === "course") return { kind: mode, ids, route };
  if (mode === "shadow") return { kind: mode, id: ids[0], target };
  if (mode === "withdrawalRoute") return { kind: "returnWave", wave, route };
  const kind = mode === "attackRoute" ? "attack" : mode;
  const order = { kind, ...(target && { target }), ...(route.length && { route }),
    ...(payload && { payload }), ...(requiresStrike && { requiresStrike }) };
  return { kind: "order", ids, order, ...(mode === "retarget" && { id: draft.member }) };
}

// Do not send a Kate-only field into the individual forecast for other
// members. The room applies this same distinction inside a mixed order.
export function flightForecast(port, group, order) {
  if (order?.kind === "retarget") order = { kind: "attack", target: order.target };
  if (order?.payload && (group.type !== "kate" || group.state === "air")) {
    const { payload, ...plain } = order;
    order = plain;
  }
  return port.preview({ kind: "forecast", id: group.id, order });
}

export function canFollowContact(port, group, contact) {
  return !!(port?.preview && group.state === "air" && contact.kind === "naval" && contact.live &&
    !contact.sunk && !contact.eliminated && flightForecast(port, group, { kind: "follow", target: contact.id }));
}

export function remainingRoutes(seat, unit) {
  if (!unit.type) return unit.route?.length ? [[unit.pos, ...unit.route]] : [];
  const wave = seat.airWaveRoutes?.find(w => w.memberIds.includes(unit.id));
  const legs = unit.elements.filter(e => e.status === "air");
  if (legs.length) return legs.map(e => [e.pos, ...(wave?.route ?? e.route ?? [])]);
  const points = wave?.route ?? unit.order?.route;
  return points?.length ? [[seat.bases[unit.base].pos, ...points]] : [];
}
