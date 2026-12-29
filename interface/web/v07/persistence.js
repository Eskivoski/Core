import { labels, languages } from "./labels.js";
import { completedReplay, replayTime } from "./replay.js";

const $ = id => document.getElementById(id);
const viewer = new URL(MidwayScenarioBases["midway-1942"] + "/v07/review.html", location.origin);

function enable(id, value) {
  $(id).disabled = !value;
  $(id).setAttribute("aria-disabled", String(!value));
}

// Session-only controller. Never give the viewer the transport, seat projection,
// room URL, private chart or the unfiltered replay response.
export function persistence({ transport, board, dialogs }) {
  const review = $("battle-review");
  const status = document.createElement("p");
  status.id = "checkpoint-status";
  status.className = "small";
  status.setAttribute("role", "status");
  document.querySelector("header").append(status);
  let current, revision, receipt, message, pending, archive, dirty;
  const label = key => labels[key][languages.indexOf($("language").value)];
  const ready = () => current && !pending && dialogs.active();
  const finished = () => current?.game.phase === "end";
  const canSave = () => ready() && !current.waitingForResume;
  function refresh() {
    if (!current) return;
    enable("save-game", canSave() && !finished());
    enable("save-final-game", canSave() && finished());
    enable("load-game", ready());
    enable("import-replay", ready() && current.game.phase !== "play");
    const supported = current.scenario.id === "midway-1942";
    for (const id of ["export-replay", "replay-toggle"]) {
      $(id).hidden = !supported;
      enable(id, supported && ready() && finished());
    }
    $("save-game").title = $("save-final-game").title = label("saveNotes");
    const text = message ? label(message).replace("{0}", receipt) : "";
    if (status.textContent !== text) status.textContent = text;
  }
  function changed() {
    dirty = true;
    message = "saveNotes";
    refresh();
  }
  async function save() {
    if (!canSave()) return;
    const { epoch, revision: seatRevision } = current;
    const chart = board.privateChart();
    pending = true;
    message = null;
    refresh();
    const result = await transport.request(transport.api + "/checkpoint",
      { epoch, revision: seatRevision, chartRevision: revision, chart }).catch(() => null);
    if (current?.epoch !== epoch) return;
    pending = false;
    if (result?.ok && result.data.chartRevision === revision + 1) {
      revision++;
      receipt = replayTime(result.data.time);
      dirty = JSON.stringify(chart) !== JSON.stringify(board.privateChart());
      message = dirty ? "saveNotes" : "checkpoint";
    } else message = [400, 413].includes(result?.status) ? "checkpointSize" : "checkpointFailed";
    refresh();
    return message === "checkpoint";
  }

  function show(data) {
    const frame = document.createElement("iframe");
    frame.title = label("replayReadOnly");
    frame.onload = () => {
      frame.onload = null;
      if (frame.isConnected) frame.contentWindow.postMessage({ data, language: $("language").value }, location.origin);
    };
    frame.src = viewer;
    review.append(frame);
    review.showModal();
  }
  function download(data) {
    const link = document.createElement("a");
    const file = new Blob([JSON.stringify(data)], { type: "application/json" });
    link.href = URL.createObjectURL(file);
    link.download = "midway-" + data.scenario.version + "-" + data.scenario.rulesVersion + "-replay.json";
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }
  async function open(action) {
    if (!ready() || !finished() || current.scenario.id !== "midway-1942") return;
    const { epoch } = current;
    pending = true;
    message = null;
    refresh();
    try {
      const loaded = archive ?? completedReplay(await transport.loadReplay(), current);
      if (current?.epoch !== epoch || !dialogs.active() || !finished()) return;
      archive = loaded;
      action(archive);
    } catch {
      if (current?.epoch === epoch) message = "replayInvalid";
    } finally {
      if (current?.epoch === epoch) {
        pending = false;
        refresh();
      }
    }
  }
  $("save-game").onclick = $("save-final-game").onclick = save;
  $("load-game").onclick = dialogs.switchGame;
  $("import-replay").onclick = () => window.open(viewer, "_blank", "noopener,noreferrer");
  $("replay-toggle").onclick = () => open(show);
  $("export-replay").onclick = () => open(download);
  $("close-review").onclick = () => review.close();
  review.onclose = () => { if (!review.open) review.querySelector("iframe")?.remove(); };
  function clear() {
    current = archive = pending = message = receipt = null;
    dirty = false;
    status.textContent = "";
    review.close();
    review.querySelector("iframe")?.remove();
  }
  return {
    clear, changed, refresh,
    beforeSwitch: () => !pending && (!dirty || save()),
    snapshot(state) {
      if (state.epoch !== current?.epoch || state.playSession.status !== "active") {
        clear();
        revision = state.chartRevision ?? 0;
      }
      current = state;
      refresh();
    },
    get chart() { return current?.privateChart; }
  };
}
