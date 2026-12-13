"use strict";

const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { isDeepStrictEqual } = require("node:util");
const { createCatalog } = require("../server/scenario-catalog.cjs");
const { localServer, midway } = require("./scenario-fixture.cjs");

const current = require.resolve("../server/server.cjs");
const digest = value => createHash("sha256").update(value).digest("hex");
const write = (file, value) => fs.writeFileSync(file, JSON.stringify(value), { mode: 0o600 });
const read = file => JSON.parse(fs.readFileSync(file));
const same = (actual, expected, message) => assert.ok(isDeepStrictEqual(actual, expected), message);

function input(name, relative = "") {
  assert.ok(process.env[name], "Set " + name + " as described in docs/v02-compatibility.md");
  const file = path.resolve(process.env[name], relative);
  assert.ok(fs.existsSync(file), "Missing V02 input for " + name);
  return file;
}

// Catch switched input paths before running any historical writer.
// Use only complete trusted offline exports, including their dependencies.
function writer(name, hash, relative) {
  const file = input(name, relative);
  assert.equal(digest(fs.readFileSync(file, "utf8").replaceAll("\r\n", "\n")), hash, "Unexpected " + name);
  return file;
}

const previous = writer("V02_PREVIOUS_CORE", "8ee2c8b1e549a473e60d56036813730463106804d64e048fbb555330957c21e5",
  "server/server.cjs");
const circuit = "t05a-circuit";
const air = "battle-of-britain-1940";
const roots = {
  current: input("LIBRARY_DIR"),
  m04: input("M04_LIBRARY_DIR"),
  circuit: path.join(__dirname, "fixtures/t05a"),
  previousCircuit: input("V02_PREVIOUS_CORE", "tests/fixtures/t05a")
};
const hashes = {
  original: "cb01841b472b6908579da6bb2a624e66c9fc088a57b21b8ca01beddbc7c0cc31",
  counters: "f803bcc05c2db6a54c3f75b8db08931e40d857d123da1225719dcc59143b43fd",
  chart: "b13c4b3ee5d8a04b2936358969e1522d3e66ef6edf18ccc82bfa1110e7dad4de",
  [circuit]: "04792bf78c5fccb67993491d06124af38b5ddd18f66b7d0eb39eefb76e700639",
  [air]: "e00ba146cc212075a2c6c1bf1fefa450202915d0298dc00a99495ee4b6676b75"
};
function pin(library, hash, singleId = midway) {
  const catalog = createCatalog({ library, singleId }, { enableHistoricalPilot: true, enableTestCircuit: true });
  assert.equal(catalog.main.current.format.metadata.definition.sha256, hash, "Unexpected " + singleId + " definition");
}

pin(roots.current, hashes.chart);
pin(roots.m04, hashes.chart);

const home = (libraryDir, ...previousLibraries) => ({ id: midway, launchBase: "./", libraryDir, previousLibraries });

// All boots share only the disposable local credentials and configuration.
// Each read trial starts from a fresh copy. Even a server that persists all
// rooms on SIGTERM cannot upgrade the originals or seed the next comparison.
async function fixture(t, entries, { serverFile = current, legacy = false, organized = false } = {}) {
  let catalogFile;
  const p = await localServer(t, { serverFile, legacy, prepare({ root, users, host, store }) {
    catalogFile = path.join(root, "catalog.json");
    write(catalogFile, entries);
    const settings = { MIDWAY_PILOT_ORGANIZATION: organized ? "1" : "0" };
    const grant = host.subscriptions[midway];
    const account = name => "supabase:" + users[name + "@example.test"];
    for (const name of ["one", "other"]) {
      store.accounts[account(name)] = { enabled: true, subscriptions: { [midway]: grant } };
    }
    for (const { id } of entries.filter(entry => entry.id !== midway)) {
      for (const record of Object.values(store.accounts)) record.subscriptions[id] = grant;
      const file = path.join(root, id + ".json");
      settings[id === air ? "HISTORICAL_PILOT_PLAYERS_FILE" : "CIRCUIT_PILOT_PLAYERS_FILE"] = file;
      write(file, id === air ? { lw: account("one"), raf: account("host") } :
        { luna: account("host"), sol: account("one") });
    }
    return { catalogFile, settings };
  } });

  let sequence = 0;
  function preserve(file) {
    const source = path.join(p.root, "original-" + sequence++ + ".bin");
    fs.copyFileSync(file, source, fs.constants.COPYFILE_EXCL);
    const bytes = fs.readFileSync(file);
    const check = () => assert.ok(fs.readFileSync(source).equals(bytes), "Original save changed");
    check();
    return { source, check };
  }

  async function boot(saved, relative, catalog, { original = false, organization = false } = {}) {
    await p.stop();
    saved.check();
    const directory = fs.mkdtempSync(path.join(p.root, "trial-"));
    const target = path.join(directory, relative);
    fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
    fs.copyFileSync(saved.source, target, fs.constants.COPYFILE_EXCL);
    write(catalogFile, catalog);
    p.overrides.DATA_DIR = directory;
    p.overrides.MIDWAY_PILOT_ORGANIZATION = (original ? organized : organization) ? "1" : "0";
    await p.start({ legacy: original && legacy, coreServer: original ? serverFile : current });
    return () => {
      saved.check();
      assert.ok(fs.readFileSync(target).equals(fs.readFileSync(saved.source)), "Reading changed the trial save");
      assert.deepEqual(fs.readdirSync(path.dirname(target)), [path.basename(target)]);
    };
  }
  return Object.assign(p, { preserve, boot });
}

// Inspect a real client in a fresh browser context with the fixture's email session.
async function zoom(p, cookie, url, scenario, replay = false) {
  const { chromium } = require("playwright");
  const browser = await chromium.launch({ executablePath: input("CHROME_BIN") });
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: "block" });
    context.setDefaultTimeout(10000);
    const [name, value] = cookie.split("=");
    await context.addCookies([{ name, value, url: p.origin }]);
    const issues = [];
    context.on("weberror", () => issues.push("page error"));
    await context.route("**/*", route => new URL(route.request().url()).origin === p.origin ?
      route.continue() : route.abort());
    const page = await context.newPage();
    page.on("request", req => {
      if (req.method() !== "GET" && /\/api\/partida\/[^/]+\/(?!entrar)/.test(req.url())) issues.push("write");
    });
    await page.goto(p.origin + url);
    if (scenario === midway) {
      if (replay) {
        await page.click("#replay-toggle");
        const track = page.locator("#replay-position");
        await track.waitFor();
        await track.press("ArrowRight");
        assert.equal(await track.inputValue(), "1");
        await page.locator("#replay-view").selectOption("jp");
      }
      await page.click("#zoom-reset");
      await page.click("#zoom-in");
      await page.waitForSelector("#map.zoomed");
      await page.click("#zoom-reset");
      await page.waitForSelector("#map:not(.zoomed)");
      if (replay) {
        assert.equal(await page.inputValue("#replay-view"), "jp");
        assert.equal(await page.inputValue("#replay-position"), "1");
      }
    } else if (scenario === air) {
      await page.click('[data-focus="in"]');
      await page.click('[data-focus="in"]');
      await page.waitForSelector('.surface[data-zoom="3"]');
      await page.click('[data-focus="out"]');
      await page.waitForSelector('.surface[data-zoom="2"]');
    } else {
      const button = page.locator('[data-focus="zoom"]');
      for (const expected of ["true", "false"]) {
        await button.click();
        assert.equal(await button.getAttribute("aria-pressed"), expected);
      }
    }
    await page.close();
    assert.deepEqual(issues, []);
  } finally {
    await browser.close();
  }
}

module.exports = { fixture, input, writer, current, previous, midway, air, circuit, hashes, roots, pin,
  home, read, write, digest, same, zoom };
