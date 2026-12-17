import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";

const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const css = readFileSync(new URL("../styles.css", import.meta.url), "utf8");
const app = readFileSync(new URL("../app.js", import.meta.url), "utf8");
const request = readFileSync(new URL("../request.js", import.meta.url), "utf8");
const delivery = readFileSync(new URL("../delivery.js", import.meta.url), "utf8");
const sw = readFileSync(new URL("../sw.js", import.meta.url), "utf8");
const manifest = JSON.parse(readFileSync(new URL("../manifest.webmanifest", import.meta.url), "utf8"));

function assetList() {
  const start = sw.indexOf("const ASSETS");
  const end = sw.indexOf("];", start);
  return sw.slice(start, end);
}

test("manifest can be installed to a home screen", () => {
  assert.equal(manifest.name, "Note Taker Request");
  assert.equal(manifest.short_name, "Note Request");
  assert.equal(manifest.display, "standalone");
  assert.equal(manifest.start_url, "./");
  assert.equal(manifest.scope, "./");
  assert.ok(manifest.theme_color);
  assert.ok(manifest.background_color);
  const sizes = new Set(manifest.icons.map((icon) => `${icon.sizes}:${icon.purpose}`));
  assert.ok(sizes.has("192x192:any"));
  assert.ok(sizes.has("512x512:any"));
  assert.ok(sizes.has("512x512:maskable"));
  for (const icon of manifest.icons) {
    const path = new URL(`../${icon.src}`, import.meta.url);
    assert.equal(existsSync(path), true, icon.src);
  }
});

test("page has the Apple web app tags and safe-area layout", () => {
  assert.match(html, /name="viewport"[^>]*viewport-fit=cover/);
  assert.match(html, /name="apple-mobile-web-app-capable" content="yes"/);
  assert.match(html, /name="mobile-web-app-capable" content="yes"/);
  assert.match(html, /name="apple-mobile-web-app-status-bar-style" content="default"/);
  assert.match(html, /name="apple-mobile-web-app-title" content="Note Request"/);
  assert.match(html, /rel="manifest" href="\.\/manifest\.webmanifest"/);
  assert.match(html, /rel="apple-touch-icon"/);
  assert.match(html, /prefers-color-scheme: light/);
  assert.match(html, /prefers-color-scheme: dark/);
  assert.match(css, /env\(safe-area-inset-top\)/);
  assert.match(css, /env\(safe-area-inset-bottom\)/);
  assert.match(css, /env\(safe-area-inset-left\)/);
  assert.match(css, /env\(safe-area-inset-right\)/);
  assert.match(css, /prefers-color-scheme: dark/);
  assert.match(html, /Note Taker always asks before doing any of these/);
});

test("the app does not ship a processing endpoint", () => {
  const shell = [html, css, app, request, delivery].join("\n").replace(/url\("data:[^"]*"\)/g, "");
  assert.doesNotMatch(shell, /https?:\/\//);
  assert.doesNotMatch(request, /\bfetch\s*\(/);
  assert.doesNotMatch(delivery, /\bfetch\s*\(/);
  assert.match(app, /fetch\(\s*url/);
  assert.doesNotMatch(app, /fetch\(\s*["'`]/);
  assert.match(app, /navigator\.share/);
  assert.match(app, /navigator\.canShare/);
  assert.match(app, /localStorage/);
  assert.match(app, /indexedDB|listOutbox/);
});

test("service worker precaches the files the page needs", () => {
  const assets = assetList();
  const refs = [...html.matchAll(/\b(?:href|src)="([^"]+)"/g)].map((match) => match[1]);
  for (const ref of refs) {
    if (/^[a-z][a-z0-9+.-]*:/i.test(ref)) continue;
    assert.ok(assets.includes(ref), `missing from precache: ${ref}`);
  }
  for (const imported of app.matchAll(/from "(\.\/[^"]+)"/g)) {
    assert.ok(assets.includes(imported[1]), imported[1]);
  }
  for (const file of ["./request.js", "./delivery.js", "./", "./index.html", "./sw.js"]) {
    if (file === "./sw.js") {
      assert.doesNotMatch(assets, /sw\.js/);
    } else {
      assert.ok(assets.includes(file), file);
    }
  }
  assert.equal(manifest.id, "./");
  for (const icon of manifest.icons) {
    assert.equal(icon.src.startsWith("./"), true, icon.src);
    assert.equal(icon.src.startsWith("/"), false, icon.src);
  }
  assert.match(app, /register\("\.\/sw\.js", \{ scope: "\.\/"/);
  assert.doesNotMatch(html, /(?:href|src)="\//);
  const assetLines = assets
    .split("\n")
    .map((line) => line.trim().replace(/[",]/g, ""))
    .filter((line) => line.startsWith(".") || line.startsWith("/"));
  for (const line of assetLines) {
    assert.equal(line.startsWith("./"), true, line);
  }
  assert.match(sw, /CACHE_VERSION = "note-taker-request-v6"/);
  assert.match(sw, /if \(request\.method !== "GET"\) return;/);
  assert.doesNotMatch(sw, /cache\.put/);
  assert.equal(manifest.display, "standalone");
  const anchors = [...html.matchAll(/<a\b[^>]*>/g)].map((match) => match[0]);
  for (const tag of anchors) {
    assert.match(tag, /target="_blank"/);
    assert.doesNotMatch(tag, /target="_self"/);
  }
  assert.match(app, /grokbot:\/\/app\/v1\/agent/);
  assert.match(app, /link\.target = "_blank"/);
  assert.match(html, /Paste text/);
  assert.match(html, />Submit</);
  assert.doesNotMatch(html, /Show request/);
  assert.doesNotMatch(html, /id="preview"/);
  assert.doesNotMatch(html, /id="share"/);
  assert.doesNotMatch(html, /id="copy"/);
  assert.match(html, /For the app window: Share › Add to Home Screen/);
  assert.match(sw, /skipWaiting/);
  assert.match(sw, /caches\.delete/);
  assert.equal(existsSync(new URL("../icons/apple-touch-icon.png", import.meta.url)), true);
  assert.equal(existsSync(new URL("../icons/favicon-32.png", import.meta.url)), true);
});
