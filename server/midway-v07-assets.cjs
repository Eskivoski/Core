"use strict";

const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");

const assetDirectory = "scenarios/midway-1942/v07/assets/";
const assetRoute = "/midway-v07-assets/";
const mime = new Map([["jpg", "image/jpeg"], ["svg", "image/svg+xml"], ["wav", "audio/wav"]]);
const sha256 = bytes => createHash("sha256").update(bytes).digest("hex");

// The package selector and the HTTP route read the same closed set of files.
// The caller supplies the reader so the exporter can verify raw Git digests.
function loadReferenceAssets(read) {
  const manifest = read("manifest.json");
  const { schemaVersion, files } = JSON.parse(manifest);
  assert.ok(schemaVersion === 1 && files && Object.keys(files).length, "Invalid Midway v.07 asset manifest");
  const entries = new Map([["manifest.json", {
    body: manifest, type: "application/json; charset=utf-8", hash: sha256(manifest), cache: "no-cache"
  }]]);
  const seen = new Set();
  for (const [file, { href, type, sha256: hash, bytes }] of Object.entries(files)) {
    const match = /^[a-z0-9-]+\.(jpg|svg|wav)$/.exec(file);
    assert.ok(match && type === mime.get(match[1]) && /^[a-f0-9]{64}$/.test(hash) &&
      href === hash + "/" + file && !seen.has(hash), "Invalid Midway v.07 asset entry: " + file);
    const body = read(file);
    assert.ok(body.length === bytes && sha256(body) === hash, "Invalid Midway v.07 asset bytes: " + file);
    seen.add(hash);
    entries.set(href, { body, type, hash, cache: "public, max-age=31536000, immutable" });
  }
  return entries;
}

function serveReferenceAsset(req, res, entries, pathname) {
  if (!entries || !pathname.startsWith(assetRoute) || !["GET", "HEAD"].includes(req.method)) return false;
  const entry = entries.get(pathname.slice(assetRoute.length));
  if (!entry) return false;
  const { body, type, hash, cache } = entry;
  const tag = '"' + hash + '"';
  res.setHeader("Content-Security-Policy", "default-src 'none'; base-uri 'none'; frame-ancestors 'none'");
  res.setHeader("Cache-Control", cache);
  res.setHeader("ETag", tag);
  const tags = req.headers["if-none-match"]?.split(",").map(value => value.trim());
  if (tags?.some(value => value === "*" || value === tag || value === "W/" + tag)) {
    res.writeHead(304).end();
    return true;
  }
  res.writeHead(200, { "Content-Type": type, "Content-Length": body.length });
  res.end(req.method === "HEAD" ? undefined : body);
  return true;
}

module.exports = { assetDirectory, loadReferenceAssets, serveReferenceAsset };
