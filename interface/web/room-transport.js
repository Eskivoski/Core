"use strict";

// Pure adapter for the replacement board. Session controls, invitations, retry
// IDs and the authorized all-side replay belong to the enclosing room shell.
function projectMidwayBoard(snapshot) {
  const { board, game, roomId, scenario, definition, saveVersion, historyVersion,
    epoch, version, revision, mode, speed, paused, pauseReason, pauseVote, waitingForResume,
    ready, joined, rivalConnected, rivalLeft } = snapshot;
  const { human: side, phase, time, bases, flights, airWaveRoutes, organization,
    operationalGroups, taskForces, midwayIntel, results } = game;
  const { map, zone, scale, limitMinutes, speeds, visibleContacts, capabilities } = board;
  const contacts = visibleContacts.map(id => game.intel[side][id]);
  return structuredClone({
    roomId, scenario, definition, saveVersion, historyVersion, epoch, version, revision,
    side, mode, phase, ready, joined, rivalConnected, rivalLeft, waitingForResume,
    clock: { time, limitMinutes, scale, speed, speeds, paused, pauseReason, pauseVote },
    map, zone, capabilities, bases, flights, airWaveRoutes, organization, operationalGroups,
    taskForces, contacts, midwayIntel, events: game.events[side], results,
    ...(capabilities.coordination && { coordinated: game.coordinated }),
    chat: snapshot.chat.map(({ seq, side, at, text }) => ({ seq, side, at, text }))
  });
}

// Do not forward service actions, local controls or uncommitted drafts
// through /orden. The room still checks phase, ownership and all arguments.
function supportsMidwayCommand({ capabilities, speeds }, cmd) {
  switch (cmd?.kind) {
    case "ready": case "pause": case "deploy": case "restoreDeployment": case "patrolSetup":
    case "course": case "shadow": case "cancel": case "returnWave": return true;
    case "organization": return capabilities.organization;
    case "taskForce": return capabilities.taskForce;
    case "flightProfile": return capabilities.flightProfile;
    case "launchPriority": return capabilities.missions;
    case "coordinate": case "coordDecision": return capabilities.coordination;
    case "speed": return speeds.includes(cmd.speed);
    case "order": {
      const { kind, payload, requiresStrike, route } = cmd.order ?? {};
      if (!capabilities.missions && (payload !== undefined || requiresStrike !== undefined ||
          (kind === "attack" && route !== undefined))) return false;
      return ["route", "search", "patrol", "intercept", "follow", "escort", "attack",
        "retarget", "transfer", "return"].includes(kind);
    }
    default: return false;
  }
}

// The room client owns ordering and retries. The mounted board only sees
// accepted snapshots, newly delivered messages and operation status.
const createMidwayRoomTransport = ({ basePath, roomId, boundRoomId, identity, controlView, installed, preview }, view) => {
  const api = basePath + "/api/partida/" + roomId;
  const scenarioId = identity.scenario.id;
  const query = "?scenarioId=" + encodeURIComponent(scenarioId);
  const renewalKey = "midway-play-renewal:" + roomId;
  const retiredEpochs = new Set();
  let room, viewTag = null, lastChatSeq = 0;
  let connected = false, blocked = false, leaving = false;
  let busy = false, chatBusy = false, changingPlaySession = false;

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
    if (viewTag && url.startsWith(basePath + "/api/")) {
      (options.headers ??= {})["X-Midway-View"] = viewTag;
    }
    const result = await fetch(url + query, options);
    const denied = room && roomRequest && [401, 403, 404].includes(result.status);
    const payload = await result.json().catch(error => {
      if (denied) leavePrivateView();
      throw error;
    });
    if (leaving) throw new Error("View closed");
    if (roomRequest && controlView && ["control_available", "control_occupied", "control_other_room"].includes(payload.error)) {
      blocked = true;
      connected = false;
      view.controlConflict(payload);
    }
    if (room && roomRequest && payload.error === "play_session_closed") {
      leavePrivateView(payload.error);
      throw new Error("Play session closed");
    }
    if ((installed && roomRequest && result.status === 404 && payload.error === "missing") ||
        payload.error === "session_changed" || payload.error === "session_expired" ||
        (denied && payload.error !== "unfinished") || (room && roomRequest && payload.error === "incompatible_room")) {
      leavePrivateView(payload.error);
      throw new Error("View changed");
    }
    if (url === basePath + "/api/access" && result.ok) viewTag = result.headers.get("X-Midway-View");
    if (roomRequest && room && payload.game && payload.game.human !== room.game.human) {
      leavePrivateView();
      throw new Error("Player changed");
    }
    if (roomRequest && (payload.game || payload.frames)) {
      if (payload.roomId !== roomId || payload.scenario?.id !== scenarioId ||
          (boundRoomId && (boundRoomId !== roomId ||
            payload.scenario.version !== identity.scenario.version ||
            payload.scenario.ruleset !== identity.scenario.ruleset ||
            payload.scenario.rulesVersion !== identity.scenario.rulesVersion ||
            payload.definition?.schemaVersion !== identity.definition.schemaVersion ||
            payload.definition?.sha256 !== identity.definition.sha256 ||
            payload.saveVersion !== identity.saveVersion || payload.historyVersion !== identity.historyVersion))) {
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

  function receive(snapshot) {
    if (leaving || blocked || !snapshot?.game || retiredEpochs.has(snapshot.epoch) ||
        (room && snapshot.epoch === room.epoch && snapshot.version < room.version)) return;
    const previous = room;
    room = snapshot;
    const newEpoch = Boolean(previous && room.epoch !== previous.epoch);
    // A poll and a POST can straddle renewal or restart and finish out of order.
    if (newEpoch) retiredEpochs.add(previous.epoch);
    const change = {
      firstView: !previous,
      changed: !previous || newEpoch || room.version !== previous.version,
      newEpoch,
      phaseChanged: Boolean(previous && previous.game.phase !== room.game.phase),
      enteredWait: Boolean(room.waitingForResume && !previous?.waitingForResume)
    };
    view.snapshot(room, change);
    view.boardSnapshot?.(projectMidwayBoard(room), change);
    for (const entry of room.chat ?? []) {
      if (entry.seq <= lastChatSeq) continue;
      view.chatMessage(entry);
      lastChatSeq = entry.seq;
    }
    if (!previous) view.chatReady();
  }

  async function postCommand(cmd) {
    if (busy || !connected || !room || blocked || leaving || room.playSession?.status === "warning" ||
        (room.waitingForResume && cmd.kind !== "pause")) return { status: "blocked" };
    const id = crypto.randomUUID();
    busy = true;
    view.commandStarted();
    let error = null;
    try {
      const result = await retryPost(api + "/orden", {
        cmd, epoch: room.epoch, revision: room.revision, id
      });
      if (retiredEpochs.has(result.data.epoch)) {
        error = "conflict";
        return { id, status: error };
      }
      receive(result.data);
      if (result.ok) return { id, status: "accepted", data: result.data };
      if (result.status === 409) error = "conflict";
      return { id, status: error ?? "rejected" };
    } catch { error = "retry"; }
    finally {
      busy = false;
      view.commandFinished(error);
    }
    return { id, status: "unknown" };
  }

  async function remote(cmd) {
    return (await postCommand(cmd)).data ?? null;
  }

  async function sendChat(message) {
    if (!message || chatBusy || !connected || !room?.joined || room.mode !== "pvp" || room.waitingForResume) return;
    chatBusy = true;
    view.chatSending(true);
    try {
      const result = await retryPost(api + "/chat", { message, id: crypto.randomUUID() });
      if (!result.ok) throw new Error("Chat rejected");
      view.chatSent();
      receive(result.data);
    } catch {
      view.chatFailed();
    } finally {
      chatBusy = false;
      view.chatSending(false);
    }
  }

  async function loadReplay() {
    if (room?.game.phase !== "end") throw new Error("Game unfinished");
    const result = await request(api + "/repeticion");
    if (!result.ok) throw new Error("Replay unavailable");
    return result.data;
  }

  function pendingRenewal(value) {
    try {
      if (value === undefined) return Number(sessionStorage.getItem(renewalKey));
      if (value === null) sessionStorage.removeItem(renewalKey);
      else sessionStorage.setItem(renewalKey, String(value));
    } catch { /* The warning still works if browser storage is disabled. */ }
    return 0;
  }

  async function enterBoard(snapshot) {
    blocked = false;
    connected = true;
    receive(snapshot);
    const renewal = pendingRenewal();
    if (renewal && room.playSession?.status === "warning" && room.playSession.expiresAt === renewal) {
      await renewPlaySession(renewal);
    } else if (renewal) pendingRenewal(null);
    if (!leaving && !blocked) setTimeout(poll, 500);
  }

  async function poll() {
    try {
      const response = await request(api + "/estado");
      connected = response.ok;
      if (connected) receive(response.data);
    } catch { connected = false; }
    if (!leaving && !blocked) {
      if (!connected) view.disconnected?.();
      setTimeout(poll, connected ? 500 : 1600);
    }
  }

  async function renewPlaySession(expiresAt) {
    if (changingPlaySession) return;
    changingPlaySession = true;
    pendingRenewal(expiresAt);
    view.sessionPending("renew", true);
    try {
      const result = await request(api + "/renew-play", { epoch: room.epoch });
      pendingRenewal(null);
      receive(result.data);
      if (result.data.playSession?.status !== "active") throw new Error("Play session changed");
    } catch {
      if (!leaving) {
        pendingRenewal(null);
        view.sessionFailed();
      }
    } finally {
      changingPlaySession = false;
      view.sessionPending("renew", false);
    }
  }

  async function exitPlaySession(destination) {
    if (changingPlaySession) return;
    changingPlaySession = true;
    view.sessionPending("exit", true);
    try {
      const result = await request(api + "/leave-play", { epoch: room.epoch });
      if (!result.ok) throw new Error("Play session did not close");
      if (destination) {
        leaving = true;
        view.navigate(destination);
      } else leavePrivateView("play_session_closed");
    } catch {
      view.sessionFailed();
    } finally {
      changingPlaySession = false;
      view.sessionPending("exit", false);
    }
  }

  function leavePrivateView(reason) {
    if (leaving) return;
    leaving = true;
    connected = false;
    const retryRenewal = Boolean(reason === "session_expired" && roomId && pendingRenewal());
    if (!retryRenewal) pendingRenewal(null);
    view.closed(reason, retryRenewal);
  }

  return {
    // Only this port and boardSnapshot cross into the new presentation.
    board: {
      async command({ epoch, revision }, cmd) {
        if (!room?.board || epoch !== room.epoch || revision !== room.revision) return { status: "conflict" };
        if (!supportsMidwayCommand(room.board, cmd)) return { status: "unavailable" };
        const { id, status, data } = await postCommand(structuredClone(cmd));
        return { id, status, accepted: data?.accepted?.slice() };
      },
      preview(draft) {
        if (!room || leaving || blocked || !preview) return null;
        return structuredClone(preview(room.game, draft));
      },
      sendChat
    },
    api, request, remote, enterBoard, sendChat, loadReplay, renewPlaySession, exitPlaySession, leavePrivateView,
    get connected() { return connected; },
    get busy() { return busy; },
    get leaving() { return leaving; },
    get hasViewTag() { return Boolean(viewTag); },
    get hasPendingRenewal() { return Boolean(pendingRenewal()); },
    stop() { leaving = true; }
  };
};
