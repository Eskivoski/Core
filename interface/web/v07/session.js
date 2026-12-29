import { previewOrders } from "./order-plans.js";
import { createBoard } from "./board.js";
import { createRoomControls } from "./room-controls.js";
import { lobby, localize } from "./lobby.js";
import { seatDialogs } from "./seat.js";
import { persistence } from "./persistence.js";

const installed = document.body.dataset.installed === "true";
const base = MidwayBasePath;
const scenarioId = MidwayIdentity.scenario.id;
const query = "?scenarioId=" + encodeURIComponent(scenarioId);
const roomId = /^\/partida\/([a-f0-9]{24})$/.exec(location.pathname.slice(base.length))?.[1];
const roomPath = (id, scenario = scenarioId) => MidwayScenarioBases[scenario] + "/partida/" + id +
  "?scenarioId=" + encodeURIComponent(scenario);
const bookmark = path => "#play=" + encodeURIComponent(path);
const demo = location.pathname === base + "/demo";
const embedded = window.frameElement?.hasAttribute("data-demo-frame") &&
  (parent.location.hash.startsWith("#play=") || parent.location.hash === "#midway-demo");
let link = (installed ? /^#(invite|return)=([a-f0-9]{64})$/ : /^#(invite)=([a-f0-9]{48})$/).exec(location.hash);

if (installed && window === top && roomId && (!location.hash || link) &&
    location.pathname + location.search === roomPath(roomId)) {
  location.replace("/" + bookmark(roomPath(roomId)) + (link ? "&" + link[1] + "=" + link[2] : ""));
} else {
  start();
}

function start() {
  let pendingLink = roomId && link ? { [link[1]]: link[2] } : null;
  link = null;
  if (roomId && location.hash) history.replaceState(null, "", roomPath(roomId));
  if (roomId) window.addEventListener("hashchange", () => {
    if (location.hash) location.reload();
  });
  const controlView = installed && roomId ? crypto.randomUUID() : null;
  const myGames = () => { window.top.location.href = "/#my-games"; };
  function navigate(path) {
    if (embedded) parent.location.hash = bookmark(path);
    else location.assign(path);
  }

  let view, dialogs, controls, saves, newPath, admitted = false;
  function dispose() {
    transport.stop();
    saves?.clear();
    controls?.clear();
    dialogs?.clear();
    view?.destroy();
    view = null;
    document.body.hidden = true;
  }
  function closed(reason, retry) {
    dispose();
    if (retry) return location.reload();
    if (installed && roomId && ["missing", "play_session_closed"].includes(reason)) {
      if (!embedded) return myGames();
      parent.history.replaceState(null, "", "/#my-games");
      return parent.location.reload();
    }
    if (reason === "play_session_closed") return navigate(newPath);
    if (embedded) {
      if (reason === "logout") parent.history.replaceState(null, "", "#scenarios-title");
      return parent.location.reload();
    }
    if (reason === "session_expired") return location.reload();
    location.replace(base + (reason === "logout" ? "/login" : "/") + query);
  }
  function redraw() {
    controls?.render();
    saves?.refresh();
    view?.chat.status();
  }
  const transport = createMidwayRoomTransport({
    basePath: base, roomId, identity: MidwayIdentity, boundRoomId: MidwayRoomId,
    controlView, installed, preview: (seat, draft) => previewOrders(Midway, seat, draft)
  }, {
    snapshot(state) {
      dialogs.snapshot(state);
      saves.snapshot(state);
    },
    boardSnapshot(model, change) {
      if (change.newEpoch) controls.clear();
      if (change.changed) view.boardSnapshot(model, saves.chart);
      else {
        controls.render(model);
        view.chat.status();
      }
    },
    closed, navigate, commandStarted: redraw, commandFinished: redraw,
    disconnected() { view?.disconnected(); redraw(); },
    sessionPending: (...args) => dialogs.sessionPending(...args),
    sessionFailed: () => dialogs.sessionFailed(),
    controlConflict: payload => dialogs.controlConflict(payload),
    // The projected window is the single source for the history and its sequence.
    chatSending: value => view?.chat.sending(value),
    chatSent: () => view?.chat.sent(),
    chatFailed: () => view?.chat.failed(),
    chatMessage() {}, chatReady() {}
  });
  const { request, api, leavePrivateView } = transport;
  async function games() {
    const list = await request(base + "/api/partidas").catch(() => null);
    if (list?.status === 401) return leavePrivateView();
    if (!list?.ok) return null;
    return list.data.games.filter(game => /^[a-f0-9]{24}$/.test(game.id) &&
      Object.hasOwn(MidwayScenarioBases, game.scenario?.id) && (!roomId || game.scenario.id === scenarioId));
  }
  localize(MidwayText.getLanguage());
  if (document.body.dataset.media !== "true") {
    document.getElementById("open-review").hidden = true;
    document.getElementById("lobby-language").disabled = true;
    document.getElementById("lobby-status").textContent = MidwayText.tr("onlineUnavailable");
    document.body.hidden = false;
    return;
  }
  // Rebind an existing seat after sign-in before requesting its controller.
  // Otherwise the public document takes control and immediately loses it on reload.
  function signedIn() {
    if (!roomId && embedded) return parent.location.reload();
    if (installed && roomId && !MidwayRoomId && !pendingLink) return location.reload();
    return connect();
  }
  const home = lobby({ transport, connect: signedIn, roomId, roomPath, navigate, games, demo });
  if (roomId) {
    dialogs = seatDialogs({ installed, roomId, roomPath, games, navigate, myGames, transport, enter, redraw, dispose,
      saveChart: () => saves.beforeSwitch() });
    window.addEventListener("pagehide", () => {
      if (controlView && admitted && !transport.leaving) {
        request(api + "/release-control", {}, { keepalive: true }).catch(() => {});
      }
      dispose();
    });
  }
  window.addEventListener("pageshow", event => { if (event.persisted) location.reload(); });

  async function enter(snapshot) {
    pendingLink = null;
    // Admission may have used public sign-in assets. Rebind the saved scenario
    // and both format versions before presenting any seat data.
    if (!MidwayRoomId) return location.replace(roomPath(roomId));
    admitted = true;
    document.getElementById("language").value = MidwayText.getLanguage();
    document.getElementById("online-lobby").remove();
    document.body.classList.remove("lobby");
    await transport.enterBoard(snapshot);
  }

  async function join() {
    const entry = { enterControl: true };
    const read = () => request(api + "/estado", undefined, entry);
    let result = pendingLink ? await request(api + "/entrar", pendingLink, { enterControl: Boolean(MidwayRoomId) })
      : await read();
    if (pendingLink && controlView && result.ok && MidwayRoomId) result = await read();
    if (result.data.error === "play_session_closed") {
      if (transport.hasPendingRenewal) return leavePrivateView("play_session_closed");
      result = await request(api + "/entrar", {});
    }
    if (result.status === 401 && !pendingLink) {
      for (const previous of MidwayPreviousBasePaths) {
        const migration = await request(previous + "/api/partida/" + roomId + "/migrar",
          { prepare: transport.hasViewTag }).catch(() => null);
        if (!migration?.ok) continue;
        if (migration.status === 202 && !(await request(api + "/migrar", {})).ok) continue;
        result = await read();
        if (result.status !== 401) break;
      }
    }
    if (result.ok) return enter(result.data);
    home.status(result.status === 401 ? "onlineNoSeat" : result.data.error === "access" ? "accountRoomDenied" :
      result.data.error === "invitation_limit" ? "onlineInvitationLimit" :
      result.data.error === "invitation_scenario" ? "onlineInvitationScenario" :
      pendingLink?.return ? "returnDenied" : pendingLink && result.status === 403 ? "onlineLinkInvalid" : "onlineUnavailable");
  }

  async function connect() {
    try {
      const result = await request(base + "/api/access");
      if (!result.ok || result.data.scenarioId !== scenarioId) throw new Error("Scenario access unavailable");
      const access = result.data;
      newPath = base + (access.modes.length === 1 && access.modes[0] === "demo" ? "/demo" : "/") + query;
      await home.show(access, !access.signedIn ? pendingLink?.return ? "returnSignIn" :
        pendingLink ? "invitationSignIn" : "signInToPlay" : roomId ? "onlineConnecting" : "");
      if (!roomId || !access.signedIn || transport.leaving) return;
      if (MidwayRoomId) {
        controls = createRoomControls({
          board: transport.board, available: () => ({ active: dialogs.active(), connected: transport.connected }),
          switchGame: installed ? dialogs.switchGame : null,
          newGame: () => dialogs.newGame(newPath)
        });
        view = await createBoard(MidwayScenarioBases["midway-1942"] + "/midway-v07-assets/", {
          scenarioId,
          chartChanged: () => saves.changed(),
          languageChanged: () => saves.refresh(),
          chartPort: { ...transport.board, active: dialogs.active }, definition: MidwayUnitConfiguration
        });
        saves = persistence({ transport, board: view, dialogs });
        view.bindRoomControls(controls);
      }
      await join();
    } catch {
      if (!transport.leaving) {
        if (admitted) leavePrivateView();
        else home.status("onlineUnavailable");
      }
    }
  }
  connect();
}
