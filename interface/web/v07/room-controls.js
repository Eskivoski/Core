import { languages, labels } from "./labels.js";
import { edition, localize } from "./lobby.js";

const $ = id => document.getElementById(id);
const { tr } = MidwayText;
const copy = {
  decline: ["Decline", "Rechazar", "Ablehnen", "拒绝", "Recusar"],
  ready: ["Both players must be ready to start.", "Ambos jugadores deben estar listos para empezar.",
    "Beide Spieler müssen startbereit sein.", "双方准备就绪后才能开始。", "Ambos os jogadores devem estar prontos."],
  solo: ["Your side is fixed for this game.", "Tu bando es fijo en esta partida.",
    "Deine Seite steht für diese Partie fest.", "本局阵营已固定。", "Seu lado está definido para esta partida."]
};

function insert(after, id) {
  const button = document.createElement("button");
  button.id = id;
  $(after).after(button);
  return button;
}

// Only the projected seat and the M07-03 command port enter the toolbar.
export function createRoomControls({ board, newGame, switchGame, available }) {
  const heading = document.querySelector("header .kicker");
  heading.id = "room-edition";
  const status = document.createElement("p");
  status.id = "room-status";
  status.setAttribute("role", "status");
  document.querySelector("header").append(status);
  const decline = insert("pause", "decline");
  const games = insert("reset", "switch-games");
  games.hidden = !switchGame;
  games.onclick = switchGame;
  $("reset").onclick = newGame;
  $("side").disabled = true;
  let model, error;
  const label = key => (copy[key] ?? labels[key])[languages.indexOf($("language").value)];
  function enable(element, enabled) {
    element.disabled = !enabled;
    element.setAttribute("aria-disabled", String(!enabled));
  }

  function render(next = model) {
    if (!next) return;
    model = next;
    if (MidwayText.getLanguage() !== $("language").value) localize($("language").value);
    const { side, phase, mode, ready, clock, rivalConnected, joined, waitingForResume } = next;
    const { paused, pauseVote } = clock;
    const pvp = mode === "pvp";
    const own = pauseVote === side;
    const rival = side === "jp" ? "us" : "jp";
    const setup = phase === "setup";
    const { connected, active } = available();
    const modeName = tr(pvp ? "modePvp" : mode === "demo" ? "modeDemo" : "modeAi");
    heading.textContent = [edition(next.scenario), modeName, tr(side)].join(" · ");
    document.title = tr("headingTitle") + " · " + heading.textContent;
    $("start").textContent = pvp ? tr(ready[side] ? "onlineUnready" : "onlineReady") : label("start");
    const hint = document.querySelector('#setup [data-text="setupHint"]');
    if (hint) {
      const instructions = labels.chartSetup ? label("chartSetup") + " " : "";
      hint.textContent = instructions + label(pvp ? "ready" : "solo");
    }
    enable($("start"), active && setup);
    enable($("speed"), active && phase !== "end" && clock.speeds.length > 0);
    enable($("reset"), active);
    $("reset").textContent = tr("newGame");
    games.textContent = tr("accountGames");
    enable(games, active);
    const canPause = active && phase === "play" && rivalConnected && !next.coordinated?.some(p => p.awaiting);
    enable($("pause"), canPause);
    $("pause").textContent = !pvp ? label(paused ? "resume" : "pause") : own ? tr("onlineWithdraw") :
      pauseVote ? tr(paused ? "onlineAcceptResume" : "onlineAcceptPause") :
        tr(paused ? "onlineRequestResume" : "onlineRequestPause");
    decline.hidden = !pvp || pauseVote !== rival;
    decline.textContent = label("decline");
    enable(decline, canPause && !decline.hidden);
    const info = !connected ? "onlineReconnecting" : error ||
      (!rivalConnected && next.rivalLeft ? "switchRivalLeft" : setup && !joined ? "onlineWait" :
        setup && ready[side] ? "onlineReadyWait" : setup && ready[rival] ? "onlineRivalReady" :
        phase !== "play" ? "" : own ? "onlinePausePending" : !rivalConnected ? "onlineRivalOffline" :
          waitingForResume ? "onlineRestored" : paused ? "onlinePaused" : "");
    const text = info ? tr(info) : "";
    if (status.textContent !== text) status.textContent = text;
  }

  async function submit(command) {
    if (!model || !available().active) return;
    const sent = model;
    error = "";
    const result = await board.command(sent, command);
    if (!model || sent.epoch !== model.epoch) return;
    error = result.status === "accepted" ? "" : result.status === "conflict" ? "onlineStateChanged" :
      result.status === "rejected" ? "onlineRejected" : "onlineRetry";
    render();
  }
  $("start").onclick = () => submit({ kind: "ready" });
  const vote = () => ({ kind: "pause", paused: model.clock.paused, expectedVote: model.clock.pauseVote });
  $("pause").onclick = () => submit(vote());
  decline.onclick = () => submit({ ...vote(), decline: true });
  return {
    render, speed: speed => submit({ kind: "speed", speed }),
    clear() { model = null; error = ""; }
  };
}
