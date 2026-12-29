import { createBoard } from "./board.js";
import { labels, languages } from "./labels.js";
import { projectReplay, replayTime, validateReplay } from "./replay.js";

const $ = id => document.getElementById(id);
const tr = key => labels[key][languages.indexOf($("language").value)];
const local = window === top;
const controls = document.createElement("section");
controls.id = "replay-controls";
controls.hidden = true;
controls.innerHTML = `
  <select id="replay-view" data-label="replayView">
    <option value="jp" data-text="jp"></option><option value="us" data-text="us"></option>
    <option value="all" data-text="all"></option>
  </select>
  <select id="replay-speed" data-label="replaySpeed">
    <option>4</option><option>8</option><option>16</option><option>32</option>
  </select>
  <button id="replay-play" class="primary"></button>
  <input id="replay-position" type="range" min="0" step="1" value="0" data-label="replayTimeline">
  <output id="replay-time" for="replay-position"></output>
  <button id="replay-last" data-text="replayLast"></button>`;
document.querySelector(".map-area").append(controls);
const file = document.createElement("input");
file.type = "file";
file.id = "replay-file";
file.accept = ".json,application/json";
file.hidden = true;
$("toolbar").append(file);
const error = document.createElement("p");
error.setAttribute("role", "alert");
document.querySelector("header").append(error);
const position = $("replay-position"), play = $("replay-play"), view = $("replay-view"), speed = $("replay-speed");
const language = $("language");
let data, index, cursor, request, previous, epoch = 0, selection = 0;
const board = createBoard("../midway-v07-assets/", { review: true });
// Module evaluation can still be waiting for the asset manifest at iframe load.
const embeddedReplay = !local && new Promise(resolve => {
  function receive(event) {
    if (event.origin !== location.origin || event.source !== parent) return;
    window.removeEventListener("message", receive);
    resolve(event.data);
  }
  window.addEventListener("message", receive);
});
function localize() {
  document.documentElement.lang = language.value;
  document.querySelector("h1").textContent = tr("headingTitle");
  document.title = document.querySelector(".kicker").textContent = tr("replayReadOnly");
  $("import-replay").textContent = tr("replayFile");
  $("import-replay").setAttribute("aria-disabled", "false");
  $("previous").setAttribute("aria-label", tr("previous"));
  $("next").setAttribute("aria-label", tr("next"));
  language.setAttribute("aria-label", tr("language"));
  for (const [i, duration] of [4, 8, 16, 32].entries()) {
    speed.options[i].value = duration;
    speed.options[i].textContent = tr("minutes").replace("{0}", duration);
  }
  play.textContent = tr(request ? "pause" : "replayPlay");
  if (error.textContent) error.textContent = tr("replayInvalid");
}
function stop() {
  cancelAnimationFrame(request);
  request = null;
  play.textContent = tr("replayPlay");
}
function setup(renderer) {
  function show(n) {
    index = n;
    renderer.boardSnapshot(projectReplay(data, index, view.value, epoch));
    position.value = index;
    const label = replayTime(data.frames[index].time);
    $("replay-time").textContent = label;
    position.setAttribute("aria-valuetext", label);
    $("tab-contacts").hidden = view.value === "all";
    localize();
  }
  function load(recording, lang) {
    validateReplay(recording);
    stop();
    epoch++;
    if (languages.includes(lang)) language.value = lang;
    data = recording;
    view.value = data.human;
    position.max = data.frames.length - 1;
    error.textContent = "";
    controls.hidden = $("game-area").hidden = false;
    show(0);
  }
  function tick(now) {
    const end = data.frames.length - 1;
    cursor = Math.min(end, cursor + Math.max(0, now - previous) * end / (60000 * Number(speed.value)));
    previous = now;
    if (Math.floor(cursor) !== index) show(Math.floor(cursor));
    if (cursor === end) stop();
    else request = requestAnimationFrame(tick);
  }
  position.oninput = () => { stop(); show(Number(position.value)); };
  $("replay-last").onclick = () => { stop(); show(data.frames.length - 1); };
  view.onchange = () => { epoch++; show(index); };
  play.onclick = () => {
    if (request) return stop();
    if (index === data.frames.length - 1) show(0);
    cursor = index;
    previous = performance.now();
    request = requestAnimationFrame(tick);
    play.textContent = tr("pause");
  };
  window.addEventListener("pagehide", stop);
  language.addEventListener("change", localize);
  if (local) {
    $("import-replay").onclick = () => file.click();
    file.onchange = async () => {
      const intent = ++selection;
      const chosen = file.files[0];
      file.value = "";
      if (!chosen) return;
      try {
        if (chosen.size > 64 * 1024 * 1024) throw new Error("Recording too large");
        const recording = JSON.parse(await chosen.text());
        if (intent === selection) load(recording);
      } catch {
        if (intent === selection) error.textContent = tr("replayInvalid");
      }
    };
  } else {
    embeddedReplay.then(message => {
      try { load(message.data, message.language); }
      catch { error.textContent = tr("replayInvalid"); }
    });
  }
}
$("game-area").hidden = true;
$("import-replay").hidden = !local;
$("import-replay").disabled = true;
document.body.hidden = false;
localize();
try {
  setup(await board);
  $("import-replay").disabled = false;
} catch {
  error.textContent = tr("replayInvalid");
}
