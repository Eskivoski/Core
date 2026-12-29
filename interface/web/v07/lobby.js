const $ = id => document.getElementById(id);
const { tr, setLanguage, getLanguage } = MidwayText;
const modeKey = mode => ({ demo: "modeDemo", ai: "modeAi", pvp: "modePvp" })[mode];

export function edition(scenario) {
  const { version, rulesVersion } = scenario;
  return version === 4 && rulesVersion === 3 ? tr("editionOne") : "v" + version + "/" + rulesVersion;
}

export function describe(game) {
  const phase = game.phase === "setup" ? "deployment" : game.phase === "end" ? "accountGameFinished" : "resumeGame";
  return [edition(game.scenario), tr(modeKey(game.mode)), tr(game.side), tr(phase),
    new Date(game.updatedAt).toLocaleString(getLanguage()), game.id.slice(0, 8)].join(" · ");
}

export function localize(language) {
  setLanguage(language);
  document.documentElement.lang = getLanguage();
  for (const item of document.querySelectorAll("[data-session]")) item.textContent = tr(item.dataset.session);
}

// Login and saved-room discovery stay outside the board's lifecycle.
export function lobby({ transport, roomId, connect, navigate, roomPath, games, demo }) {
  const { request, leavePrivateView } = transport;
  const mode = $("game-mode");
  const code = $("account-code");
  const email = $("account-email");
  const submit = $("account-submit");
  let access, verifying = false, message = "onlineConnecting", list;
  const status = key => {
    message = key;
    $("lobby-status").textContent = key ? tr(key) : "";
  };

  function render() {
    $("lobby-heading").textContent = document.title = tr("headingTitle") + " · " + edition(MidwayIdentity.scenario);
    $("lobby-language").setAttribute("aria-label", tr("language"));
    $("lobby-side").setAttribute("aria-label", tr("side"));
    $("mode-hint").hidden = $("new-room").hidden || mode.value !== "demo";
    const limit = mode.value === "demo" ? Midway.DEMO_LIMIT : Midway.LIMIT;
    for (const option of $("lobby-speed").options) {
      const minutes = limit / (Midway.SCALE * Number(option.value));
      option.textContent = (Number(option.value) === .5 ? "½" : option.value) + "× · " +
        (minutes % 60 ? tr("minutes", minutes) : tr("hours", minutes / 60));
    }
    email.readOnly = verifying;
    code.disabled = code.hidden = $("account-code-label").hidden = $("account-reset").hidden = !verifying;
    code.required = verifying;
    submit.textContent = tr(verifying ? "accountSignIn" : "accountSend");
    status(message);
    if ($("my-games").hidden) return;
    $("my-games-status").textContent = !list ? tr("accountGamesFailed") : list.length ? "" : tr("accountGamesEmpty");
    const links = $("my-games-list");
    const focused = links.contains(document.activeElement) && document.activeElement.href;
    links.replaceChildren(...(list ?? []).map(game => {
      const row = document.createElement("li");
      const link = document.createElement("a");
      link.href = roomPath(game.id, game.scenario.id);
      link.textContent = describe(game);
      link.onclick = event => {
        if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
        event.preventDefault();
        navigate(roomPath(game.id, game.scenario.id));
      };
      row.append(link);
      return row;
    }));
    if (focused) ([...links.querySelectorAll("a")].find(a => a.href === focused) || $("my-games-title")).focus();
  }

  $("lobby-language").value = getLanguage();
  $("lobby-language").onchange = event => {
    localize(event.target.value);
    render();
  };
  mode.onchange = render;
  $("account-reset").onclick = () => {
    verifying = false;
    code.value = "";
    status("");
    render();
    email.focus();
  };
  $("account-login").onsubmit = async event => {
    event.preventDefault();
    submit.disabled = $("account-reset").disabled = true;
    try {
      const input = { email: email.value.trim() };
      if (verifying) input.token = code.value.trim();
      const result = await request(MidwayBasePath + "/api/access/email/" + (verifying ? "verify" : "send"), input);
      if (!result.ok) throw new Error();
      if (verifying) {
        verifying = false;
        $("account-login").reset();
        await connect();
      } else {
        verifying = true;
        status("accountSent");
        render();
        code.focus();
      }
    } catch { status(verifying ? "accountCodeFailed" : "accountSendFailed"); }
    finally { submit.disabled = $("account-reset").disabled = false; }
  };
  $("account-logout").onclick = async () => {
    const result = await request(MidwayBasePath + "/api/access/email/logout", {}).catch(() => null);
    if (result?.ok) leavePrivateView("logout");
    else status("accountLogoutFailed");
  };
  $("pilot-login").onsubmit = async event => {
    event.preventDefault();
    const reference = $("pilot-reference");
    const result = await request(MidwayBasePath + "/api/access/session", { reference: reference.value.trim() })
      .catch(() => null);
    if (!result?.ok) return status("pilotReferenceFailed");
    reference.value = "";
    await connect();
  };
  $("new-room").onsubmit = async event => {
    event.preventDefault();
    const button = $("new-room").querySelector("button");
    if (button.disabled || !access?.modes.includes(mode.value)) return;
    button.disabled = true;
    const result = await request(MidwayBasePath + "/api/partidas", {
      scenarioId: MidwayIdentity.scenario.id, mode: mode.value, side: $("lobby-side").value,
      speed: Number($("lobby-speed").value)
    }).catch(() => null);
    if (result?.status === 403) return leavePrivateView();
    if (result?.ok && result.data.scenario?.id === MidwayIdentity.scenario.id && /^[a-f0-9]{24}$/.test(result.data.id)) {
      return navigate(roomPath(result.data.id));
    }
    button.disabled = false;
    status("onlineUnavailable");
  };

  const allowedModes = current => current.modes.filter(value => !demo || value === "demo");
  async function refresh() {
    if (roomId || transport.leaving || document.hidden || !access?.accountSession || !access.signedIn) return;
    const result = await request(MidwayBasePath + "/api/access").catch(() => null);
    if (!result?.ok || transport.leaving) return;
    if (!result.data.signedIn || allowedModes(result.data).join() !== allowedModes(access).join()) {
      return leavePrivateView();
    }
    list = await games();
    if (!transport.leaving) render();
  }
  async function check() {
    if (roomId || transport.leaving || !transport.hasViewTag) return;
    if (!document.hidden) await request(MidwayBasePath + "/api/access/view").catch(() => {});
    if (!transport.leaving) setTimeout(check, 2000);
  }
  document.addEventListener("visibilitychange", refresh);
  async function show(current, key) {
    access = current;
    $("account-login").hidden = !access.supabaseLogin || access.signedIn;
    $("pilot-login").hidden = !access.pilotLogin || access.supabaseLogin || access.signedIn;
    const modes = allowedModes(access);
    for (const option of mode.options) option.disabled = !modes.includes(option.value);
    mode.value = modes[0] ?? "";
    $("my-games").hidden = Boolean(roomId) || !access.accountSession || !access.signedIn;
    $("home-link").hidden = !roomId || !access.signedIn;
    if (!$("my-games").hidden) {
      list = await games();
      setTimeout(check, 2000);
    }
    $("new-room").hidden = Boolean(roomId) || !modes.length;
    status(key);
    render();
  }
  document.body.hidden = false;
  render();
  return { show, status };
}
