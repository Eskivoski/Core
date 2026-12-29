import { describe } from "./lobby.js";
const $ = id => document.getElementById(id);
const { tr } = MidwayText;

// Shell-only details. Invitation material, control credentials and lease
// timestamps must never enter a board model or a saved game link.
export function seatDialogs({ installed, roomId, roomPath, games, navigate, myGames, transport, enter, redraw, dispose, saveChart }) {
  const { api, request } = transport;
  const control = $("view-control"), transfer = $("view-control-transfer");
  const warning = $("play-session-warning"), renew = $("play-session-renew"), exit = $("play-session-leave");
  const picker = $("switch-room"), confirm = $("switch-confirm"), cancel = $("switch-cancel");
  const review = $("switch-review"), status = $("switch-status");
  const fresh = $("new-game");
  const invitation = $("invitation");
  $("setup").append(invitation);
  if (installed) {
    exit.dataset.session = "playSessionMyGames";
    exit.textContent = tr(exit.dataset.session);
  }
  let lease, epoch, pending, transaction, switching = false, token, countdown, deadline;
  const active = () => lease?.status === "active" && !pending && !switching && !control.open &&
    !transport.leaving && !transport.busy && transport.connected;

  function newGame(path) {
    if (!active()) return;
    $("new-game-status").textContent = "";
    $("reset-confirm").onclick = () => {
      if (active()) transport.exitPlaySession(path);
    };
    fresh.showModal();
  }
  $("reset-cancel").onclick = () => fresh.close();
  fresh.oncancel = event => { if (pending) event.preventDefault(); };

  function closePicker() {
    transaction = null;
    picker.close();
  }
  cancel.onclick = closePicker;
  picker.oncancel = event => {
    if (switching) event.preventDefault();
    else transaction = null;
  };
  async function switchGame() {
    if (!active()) return;
    const opening = transaction = { epoch };
    const list = $("switch-list");
    list.hidden = false;
    list.replaceChildren();
    review.hidden = confirm.hidden = true;
    status.textContent = tr("onlineConnecting");
    picker.showModal();
    const rows = await games();
    if (!picker.open || transaction !== opening || transport.leaving) return;
    const source = rows?.find(row => row.id === roomId);
    if (!source) {
      status.textContent = tr("accountGamesFailed");
      return;
    }
    for (const game of rows.filter(row => row.id !== roomId)) {
      const row = document.createElement("li");
      const button = document.createElement("button");
      button.textContent = describe(game);
      button.onclick = () => {
        transaction = { epoch: opening.epoch, destination: game.id };
        list.hidden = true;
        review.textContent = tr("switchReview", describe(source), describe(game));
        review.hidden = confirm.hidden = false;
        confirm.focus();
      };
      row.append(button);
      list.append(row);
    }
    status.textContent = list.childElementCount ? "" : tr("switchEmpty");
  }
  confirm.onclick = async () => {
    if (!active() || !transaction?.destination || transaction.epoch !== epoch) return;
    const selection = transaction;
    confirm.disabled = cancel.disabled = true;
    const saved = await saveChart();
    confirm.disabled = cancel.disabled = false;
    if (selection !== transaction || !active()) return;
    if (!saved) {
      status.textContent = tr("switchSaveFailed");
      return;
    }
    const { destination } = selection;
    if (!installed) {
      await transport.exitPlaySession(roomPath(destination));
      if (!transport.leaving) status.textContent = tr("switchRetry");
      return;
    }
    switching = confirm.disabled = cancel.disabled = true;
    status.textContent = "";
    const result = await request(api + "/switch-room", { destination, epoch, confirm: true }).catch(() => null);
    if (result?.ok && result.data.switched === destination) {
      transport.stop();
      dispose();
      navigate(roomPath(destination));
      return;
    }
    switching = confirm.disabled = cancel.disabled = false;
    status.textContent = tr(!result ? "switchRetry" : result.data.error === "switch_save" ?
      "switchSaveFailed" : "switchUnavailable");
    redraw();
  };

  function updateTimer() {
    const seconds = Math.max(0, Math.ceil((deadline - performance.now()) / 1000));
    $("play-session-time").textContent = Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0");
  }
  warning.oncancel = event => event.preventDefault();
  renew.onclick = () => transport.renewPlaySession(lease.expiresAt);
  exit.onclick = () => transport.exitPlaySession();
  control.oncancel = event => event.preventDefault();
  transfer.onclick = async () => {
    if (!token || transfer.disabled) return;
    transfer.disabled = true;
    $("view-control-status").textContent = "";
    try {
      const result = await request(api + "/entrar", { controlTransfer: token });
      if (!result.ok) throw new Error();
      control.close();
      token = null;
      await enter(result.data);
    } catch { $("view-control-status").textContent = tr("onlineRetry"); }
    finally { transfer.disabled = false; }
  };
  $("share-games").onclick = async () => {
    if (!active()) return;
    const result = await request(api + "/release-control", {}).catch(() => null);
    if (!result?.ok) return;
    transport.stop();
    dispose();
    myGames();
  };
  $("copy-invite").onclick = async () => {
    const input = $("invite-url");
    input.select();
    try {
      await navigator.clipboard.writeText(input.value);
      $("copy-invite").textContent = tr("onlineCopied");
    } catch { /* Leave the link selected for manual copy. */ }
  };
  function snapshot(next) {
    lease = next.playSession;
    if (epoch !== next.epoch || lease.status !== "active") {
      closePicker();
      fresh.close();
    }
    epoch = next.epoch;
    const waiting = next.mode === "pvp" && !next.joined && next.game.phase === "setup";
    invitation.hidden = !waiting && !next.invitationQuota;
    $("share-games").hidden = !installed || !waiting;
    $("legacy-link").hidden = installed || !next.invite;
    const url = !installed && next.invite ? location.origin + roomPath(roomId) + "#invite=" + next.invite : "";
    if ($("invite-url").value !== url) $("invite-url").value = url;
    const quota = next.invitationQuota;
    $("invitation-quota").textContent = quota ? tr("onlineInvitationQuota", quota.used, quota.limit) : "";
    if (lease.status === "warning") {
      deadline = performance.now() + lease.closesAt - lease.now;
      if (!warning.open) {
        $("play-session-status").textContent = "";
        warning.showModal();
        countdown = setInterval(updateTimer, 250);
      }
      updateTimer();
    } else {
      clearInterval(countdown);
      warning.close();
    }
  }

  return {
    active, newGame, switchGame, snapshot,
    sessionPending(action, value) {
      pending = renew.disabled = exit.disabled = value;
      $("reset-confirm").disabled = $("reset-cancel").disabled = Boolean(value);
      if (value) $("play-session-status").textContent = "";
      if (!value && warning.open) renew.focus();
      redraw();
    },
    sessionFailed() {
      const element = warning.open ? $("play-session-status") : $("new-game-status");
      if (element) element.textContent = tr("onlineRetry");
    },
    controlConflict(payload) {
      const lost = Boolean(epoch);
      if (lost) {
        dispose();
        document.body.replaceChildren(control);
        document.body.hidden = false;
      }
      token = lost ? null : payload.transfer;
      transfer.hidden = !token;
      $("view-control-title").textContent = tr(payload.error === "control_other_room" ? "controlOtherRoom" :
        payload.error === "control_occupied" ? lost ? "controlMoved" : "controlOccupied" : "controlDisconnected");
      if (!control.open) control.showModal();
    },
    clear() {
      clearInterval(countdown);
      closePicker();
      warning.close();
      lease = token = null;
    }
  };
}
