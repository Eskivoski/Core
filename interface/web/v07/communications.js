// The board sees one authorized seat. Neither clock changes nor report
// translations constitute a detection. A split flight has one group handle.
export function createAlarm({ button, assets, root, listen, tr }) {
  let context, buffer, baseline, seat, pending, unavailable = typeof AudioContext !== "function";
  const playing = new Map();

  function stop() {
    baseline = null;
    for (const source of playing.keys()) source.stop();
    playing.clear();
  }

  function reset() {
    stop();
    pending?.abort();
    pending = buffer = null;
    context?.close().catch(() => {});
    context = null;
  }

  function display(model) {
    seat = model;
    const label = tr("detectionAlarmForSide", tr(seat.side));
    button.setAttribute("aria-label", unavailable ? tr("audioUnavailable") : label);
    button.title = unavailable ? tr("audioUnavailable") : label;
    button.setAttribute("aria-pressed", Boolean(context && buffer));
    button.setAttribute("aria-disabled", unavailable || !!pending || !!seat.replay ||
      seat.waitingForResume || seat.phase === "end");
  }

  listen(button, "click", async () => {
    if (button.getAttribute("aria-disabled") === "true") return;
    if (context) {
      const current = baseline;
      reset();
      baseline = current;
      display(seat);
      return;
    }
    const request = pending = new AbortController();
    display(seat);
    try {
      const audio = context = new AudioContext();
      const url = new URL(assets.files[assets.alarm].href, root);
      if (url.origin !== root.origin) throw new Error("Unexpected audio origin");
      await audio.resume();
      if (request !== pending) return;
      const response = await fetch(url, { signal: request.signal, redirect: "error" });
      if (!response.ok) throw new Error("Missing alarm");
      const sample = await audio.decodeAudioData(await response.arrayBuffer());
      if (request !== pending) return;
      buffer = sample;
    } catch {
      if (request !== pending) return;
      unavailable = true;
      reset();
    }
    pending = null;
    display(seat);
  });

  function play() {
    if (!buffer || context.state !== "running") return;
    try {
      const source = context.createBufferSource();
      source.buffer = buffer;
      source.connect(context.destination);
      source.onended = () => { playing.delete(source); source.disconnect(); };
      const start = Math.max(context.currentTime, ...playing.values());
      source.start(start);
      playing.set(source, start + buffer.duration);
    } catch {
      unavailable = true;
      reset();
    }
  }

  listen(document, "visibilitychange", stop);
  return {
    display, reset, stop,
    snapshot(model) {
      if (model.replay || model.waitingForResume || model.phase === "end") reset();
      if (model.phase !== "play" || model.replay || model.waitingForResume || document.hidden) return stop();
      const current = new Set();
      const detected = new Set();
      for (const c of model.contacts) {
        if (c.sunk || c.eliminated) continue;
        const key = c.airGroup || c.id;
        current.add(key);
        if (baseline && c.live && !baseline.has(key)) detected.add(key);
      }
      if (seat && model.clock.time >= seat.clock.time) {
        for (let i = 0; i < detected.size; i++) play();
      }
      baseline = current;
    }
  };
}

export function createChat({ byId, node, listen, port, tr }) {
  const box = byId("map-chat"), panel = byId("chat-panel"), toggle = byId("chat-toggle");
  const list = byId("chat-messages"), input = byId("chat-input"), send = byId("chat-send");
  const preview = byId("chat-preview"), error = byId("chat-error");
  let seat, last, unread = 0, sending = false, failed = false;

  function writable() {
    return !box.hidden && seat.joined && port?.sendChat && !sending && (port.active?.() ?? true);
  }
  function status() {
    input.readOnly = !writable();
    send.setAttribute("aria-disabled", input.readOnly || !input.value.trim());
    error.hidden = !failed;
    error.textContent = failed ? tr("messageFailed") : "";
    const label = tr("chatTitle") + (unread ? " · " + tr("chatUnread", unread) : "");
    const text = tr("chatTitle") + (unread ? " (" + unread + ")" : "");
    if (toggle.getAttribute("aria-label") !== label) toggle.setAttribute("aria-label", label);
    if (toggle.textContent !== text) toggle.textContent = text;
  }
  function open(enabled) {
    toggle.setAttribute("aria-expanded", enabled);
    panel.hidden = !enabled;
    if (enabled) {
      unread = 0;
      list.scrollTop = list.scrollHeight;
      input.focus();
    }
    status();
  }
  function reset() {
    last = undefined;
    unread = 0;
    sending = failed = false;
    input.value = preview.textContent = "";
    list.replaceChildren();
    box.hidden = true;
    open(false);
  }
  listen(toggle, "click", () => open(panel.hidden));
  listen(panel, "keydown", event => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    open(false);
    toggle.focus();
  });
  listen(input, "input", () => { failed = false; status(); });
  listen(byId("chat-form"), "submit", event => {
    event.preventDefault();
    if (writable() && input.value.trim()) port.sendChat(input.value.trim());
  });

  return {
    reset, status,
    sending(value) { sending = value; status(); },
    sent() { input.value = ""; failed = false; status(); },
    failed() { failed = true; status(); },
    render(model) {
      seat = model;
      if (model.waitingForResume || model.mode !== "pvp" || model.replay) return reset();
      box.hidden = false;
      const atEnd = list.scrollHeight - list.clientHeight - list.scrollTop < 4;
      const retained = new Set();
      const existing = new Map([...list.children].map(row => [Number(row.dataset.seq), row]));
      let seq = last ?? 0;
      for (const message of model.chat) {
        if (!Number.isSafeInteger(message.seq) || retained.has(message.seq)) continue;
        retained.add(message.seq);
        const text = tr(message.side === model.side ? "chatYou" : "chatOpponent") + " · " + message.text;
        if (message.seq > seq) {
          const row = node("li", text);
          row.dataset.seq = message.seq;
          list.append(row);
          if (last !== undefined && panel.hidden && message.side !== model.side) unread++;
          seq = message.seq;
        } else {
          const row = existing.get(message.seq);
          if (row && row.textContent !== text) row.textContent = text;
        }
      }
      for (const [id, row] of existing) if (!retained.has(id)) row.remove();
      last = seq;
      preview.textContent = list.lastElementChild?.textContent ?? tr("chatEmpty");
      if (atEnd) list.scrollTop = list.scrollHeight;
      status();
    }
  };
}
