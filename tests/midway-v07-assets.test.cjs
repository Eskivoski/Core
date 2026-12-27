"use strict";

const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const { localServer, variant, catalog, bases, midway, synthetic, library } = require("./scenario-fixture.cjs");
const { assetDirectory, loadReferenceAssets } = require("../server/midway-v07-assets.cjs");

const runtime = process.env.M07_ASSET_RUNTIME;
const prefix = bases[midway] + "/midway-v07-assets/";
const sha256 = bytes => createHash("sha256").update(bytes).digest("hex");
const read = file => fs.readFileSync(path.join(library, assetDirectory, file));

test("the v.07 manifest maps all aircraft, ships and Midway without duplicate media",
  { skip: !process.env.M07_CHECK_ASSETS }, () => {
    const manifest = JSON.parse(read("manifest.json"));
    const { symbols, geometry, files, flags, alarm, missingImage, atoll, palette } = manifest;
    const { flightProfiles } = JSON.parse(fs.readFileSync(path.join(library,
      "scenarios/midway-1942/deployment/balance-v07-profiles.json")));
    assert.equal(Object.keys(symbols).length, 26);
    assert.equal(Object.keys(files).length, 17);
    assert.equal(Object.keys(geometry).length, 26);
    assert.doesNotMatch(JSON.stringify(manifest), /data:|texture|historical-inset/i);
    const portraits = new Set();
    for (const [id, { scout }] of Object.entries(flightProfiles)) {
      const { shape, portrait, scout: mark = false } = symbols[id];
      assert.equal(mark, scout, id);
      assert.ok(geometry[shape].path, id);
      assert.equal(files[portrait].type, "image/jpeg", id);
      portraits.add(portrait);
    }
    assert.equal(portraits.size, 14);
    for (const type of ["kate", "sbd"]) {
      const regular = symbols["ww2-pacific." + type];
      assert.deepEqual(symbols["ww2-pacific." + type + "-scout"], { ...regular, scout: true });
    }
    for (const ship of ["akagi", "chikuma", "enterprise", "hiryu", "hornet", "kaga", "soryu", "tone", "yorktown"]) {
      assert.ok(geometry[symbols["ww2-pacific." + ship].shape].path);
    }
    assert.equal(symbols["ww2-pacific.midway"].shape, atoll.outline);
    assert.ok(atoll.lagoon && atoll.islands && atoll.runways);
    assert.ok(geometry.carrier.detail && geometry.cruiser.detail);
    assert.equal(missingImage.knownSymbol, "silhouette");
    assert.equal(missingImage.unknown.ringRadius, 7);
    assert.deepEqual(Object.keys(flags).sort(), ["jp", "us"]);
    assert.equal(files[alarm].type, "audio/wav");
    assert.deepEqual(Object.values(palette.counters).map(({ face, ink, border }) => [face, ink, border]), [
      ["#102e48", "#f0f5f2", "#44657c"], ["#123d38", "#f0f5f2", "#44776b"],
      ["#f2ecdc", "#193446", "#cfc8b3"], ["#2c414e", "#d0dce0", "#587581"]
    ]);
    assert.equal(palette.ui.ocean, "#c9e0ed");
    assert.equal(loadReferenceAssets(read).size, 18);
    assert.throws(() => loadReferenceAssets(file => file === alarm ? Buffer.alloc(files[file].bytes) : read(file)),
      /Invalid Midway v\.07 asset bytes/);
    assert.throws(() => loadReferenceAssets(file => {
      if (file !== "manifest.json") return read(file);
      const [key] = Object.keys(files);
      return Buffer.from(JSON.stringify({ ...manifest, files: { ...files, [key]: { ...files[key], href: "//example.test/x" } } }));
    }), /Invalid Midway v\.07 asset entry/);
  });

test("the packaged route serves only opted-in same-origin reference files with strong validators",
  { skip: !runtime }, async t => {
    const server = await localServer(t, {
      serverFile: path.join(runtime, "Core/server/server.cjs"),
      prepare({ root }) {
        const packaged = path.join(runtime, "Library");
        const other = variant(root, "other", 2, 2);
        return { catalogFile: catalog(root, other, [], library, packaged),
          settings: { MIDWAY_V07_REFERENCE_ASSETS: "0" } };
      }
    });
    const get = (url, options) => fetch(server.origin + url, options);
    assert.equal((await get(prefix + "manifest.json")).status, 404);
    server.overrides.MIDWAY_V07_REFERENCE_ASSETS = "1";
    await server.start();
    assert.equal((await get(bases[synthetic] + "/midway-v07-assets/manifest.json")).status, 404);
    const response = await get(prefix + "manifest.json");
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("content-type"), "application/json; charset=utf-8");
    assert.equal(response.headers.get("cache-control"), "no-cache");
    assert.equal(response.headers.get("x-content-type-options"), "nosniff");
    assert.match(response.headers.get("content-security-policy"), /^default-src 'none'/);
    const raw = Buffer.from(await response.arrayBuffer());
    const etag = response.headers.get("etag");
    assert.equal(etag, '"' + sha256(raw) + '"');
    const cached = await get(prefix + "manifest.json", { headers: { "If-None-Match": '"stale", W/' + etag } });
    assert.equal(cached.status, 304);
    assert.equal((await cached.arrayBuffer()).byteLength, 0);
    assert.equal((await get(prefix + "manifest.json", { headers: { "If-None-Match": '"stale"' } })).status, 200);

    const { files, alarm, flags, geometry, symbols, missingImage } = JSON.parse(raw);
    for (const { href, type, sha256: digest, bytes } of Object.values(files)) {
      const resource = await get(prefix + href);
      assert.equal(resource.status, 200, href);
      assert.equal(resource.headers.get("content-type"), type);
      assert.equal(resource.headers.get("cache-control"), "public, max-age=31536000, immutable");
      assert.equal(resource.headers.get("etag"), '"' + digest + '"');
      const body = Buffer.from(await resource.arrayBuffer());
      assert.equal(body.length, bytes);
      assert.equal(sha256(body), digest);
      if (type === "audio/wav") assert.deepEqual(body.subarray(44, 44 + (bytes - 44) / 2),
        body.subarray(44 + (bytes - 44) / 2));
    }
    const wav = await get(prefix + files[alarm].href, { method: "HEAD" });
    assert.equal(wav.status, 200);
    assert.equal(Number(wav.headers.get("content-length")), files[alarm].bytes);
    assert.equal((await wav.arrayBuffer()).byteLength, 0);
    assert.equal((await get(prefix + files[alarm].href, { headers: { "If-None-Match": wav.headers.get("etag") } })).status, 304);
    for (const file of [alarm, "../v07/scenario.json", files[alarm].href.replace(/^[a-f0-9]{64}/, "0".repeat(64))]) {
      const missing = await get(prefix + file);
      assert.equal(missing.status, 404);
      assert.equal(missing.headers.get("cache-control"), "no-store");
    }

    await t.test("Chrome decodes the reference assets under the existing board policy without activating them",
      { skip: !process.env.CHROME_BIN }, async () => {
        const browser = await require("playwright").chromium.launch({ executablePath: process.env.CHROME_BIN });
        try {
          const page = await browser.newPage();
          const requests = [];
          page.on("request", req => requests.push(req.url()));
          const board = await page.goto(server.origin + bases[midway] + "/", { waitUntil: "networkidle" });
          assert.equal(board.status(), 200);
          assert.equal(requests.filter(url => url.includes(prefix)).length, 0);
          assert.match(board.headers()["content-security-policy"], /default-src 'self'/);
          const decoded = await page.evaluate(async ({ prefix, files, alarm, flags, geometry, symbols, missingImage }) => {
            const images = {};
            for (const name of [...new Set(Object.values(symbols).map(symbol => symbol.portrait).filter(Boolean)),
              ...Object.values(flags)]) {
              const image = new Image();
              image.src = prefix + files[name].href;
              await image.decode();
              images[name] = [image.naturalWidth, image.naturalHeight];
            }
            const audio = new Audio(prefix + files[alarm].href);
            await new Promise((resolve, reject) => {
              audio.onloadedmetadata = resolve;
              audio.onerror = reject;
            });
            const missing = new Image();
            missing.src = prefix + "unavailable.jpg";
            const failed = await missing.decode().then(() => false, () => true);
            function drawFallback(symbol) {
              const canvas = document.createElement("canvas");
              canvas.width = canvas.height = 36;
              const context = canvas.getContext("2d");
              context.translate(18, 18);
              if (symbol) context.fill(new Path2D(geometry[symbol.shape].path));
              else {
                const { ringRadius, dotRadius, strokeWidth } = missingImage.unknown;
                context.arc(0, 0, ringRadius, 0, 2 * Math.PI);
                context.lineWidth = strokeWidth;
                context.stroke();
                context.beginPath();
                context.arc(0, 0, dotRadius, 0, 2 * Math.PI);
                context.fill();
              }
              return context.getImageData(0, 0, 36, 36).data.some(Boolean);
            }
            const offOrigin = new URL(prefix + files[alarm].href, location.href);
            offOrigin.hostname = "localhost";
            const denied = new Promise(resolve => {
              document.addEventListener("securitypolicyviolation", event => {
                if (event.effectiveDirective === "media-src") resolve(true);
              });
              setTimeout(() => resolve(false), 2000);
            });
            new Audio(offOrigin.href).load();
            return { images, duration: audio.duration,
              fallbacks: failed && drawFallback(symbols["ww2-pacific.sbd-scout"]) && drawFallback(null),
              denied: await denied };
          }, { prefix, files, alarm, flags, geometry, symbols, missingImage });
          assert.equal(Object.keys(decoded.images).length, 16);
          for (const [file, [width, height]] of Object.entries(decoded.images)) {
            assert.ok(width > 0 && height > 0);
            if (files[file].width) assert.deepEqual([width, height], [files[file].width, files[file].height], file);
          }
          assert.ok(Math.abs(decoded.duration - files[alarm].frames / files[alarm].sampleRate) < 0.001);
          assert.ok(decoded.fallbacks);
          assert.ok(decoded.denied);
        } finally {
          await browser.close();
        }
      });
  });
