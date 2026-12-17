import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  APP_VERSION,
  MAX_PAYLOAD_BYTES,
  FALLBACK_AFTER_ATTEMPTS,
  FALLBACK_PROMPT,
  SEND_TIMEOUT_MS,
  buildNotePayload,
  buildPingPayload,
  bytesToBase64,
  classifyHttpResult,
  classifySendError,
  fileHasBytes,
  hasSendableContent,
  mimeForAttachment,
  pastedText,
  snapshotFile,
  RECENT_TTL_MS,
  createJob,
  createRecentSend,
  deliveryPlan,
  estimatedPayloadBytes,
  fallbackChoice,
  flushQueue,
  normalizeProcessingUrl,
  payloadByteLength,
  pruneRecent,
  queueCount,
  resolveJob,
  settingsComplete,
} from "../delivery.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

test("note payload carries the request, options, and file bytes only", () => {
  const payload = buildNotePayload({
    createdAt: "2026-12-16T15:00:00.000Z",
    requestText: "NOTE TAKER REQUEST\n",
    options: { format: "Apple Note", speakerLabels: true },
    files: [{ name: "standup.m4a", mime: "audio/mp4", size: 4, data_base64: "YQ==" }],
  });
  assert.equal(payload.type, "note_request");
  assert.equal(payload.app_version, APP_VERSION);
  assert.equal(payload.created_at, "2026-12-16T15:00:00.000Z");
  assert.equal(payload.request_text, "NOTE TAKER REQUEST\n");
  assert.equal(payload.text, "");
  assert.deepEqual(payload.options, { format: "Apple Note", speakerLabels: true });
  assert.deepEqual(payload.files, [
    { name: "standup.m4a", mime: "audio/mp4", size: 4, data_base64: "YQ==" },
  ]);
  assert.equal("url" in payload, false);
  assert.equal("key" in payload, false);
  assert.equal(JSON.stringify(payload).includes("Bearer"), false);
});

test("text-only, file, and empty payloads", async () => {
  const textOnly = buildNotePayload({
    createdAt: "2026-12-17T13:54:00.000Z",
    requestText: "NOTE TAKER REQUEST\n",
    text: "  Speaker 1: hello\r\nSpeaker 2: ok  ",
    options: { source: "" },
    files: [],
  });
  assert.equal(textOnly.text, "Speaker 1: hello\nSpeaker 2: ok");
  assert.deepEqual(textOnly.files, []);
  assert.equal(hasSendableContent({ text: textOnly.text, files: textOnly.files }), true);

  const file = await snapshotFile(new File([Uint8Array.from([104, 105])], "clip.m4a", { type: "audio/mp4" }));
  assert.equal(file.data_base64, "aGk=");
  assert.equal(file.size, 2);
  assert.equal(file.mime, "audio/mp4");
  const withFile = buildNotePayload({
    createdAt: "2026-12-17T13:54:00.000Z",
    requestText: "NOTE TAKER REQUEST\n",
    text: "",
    options: { source: "" },
    files: [file],
  });
  assert.equal(withFile.text, "");
  assert.deepEqual(withFile.files, [{ name: "clip.m4a", mime: "audio/mp4", size: 2, data_base64: "aGk=" }]);
  assert.equal(hasSendableContent({ text: "", files: withFile.files }), true);

  assert.equal(pastedText(" \n\t "), "");
  assert.equal(hasSendableContent({ text: "   ", files: [] }), false);
  assert.equal(hasSendableContent({ text: "", files: [{ name: "empty.txt", size: 0, data_base64: "" }] }), false);
  assert.equal(fileHasBytes({ data_base64: "" }), false);
  await assert.rejects(
    () => snapshotFile({ name: "clip.m4a", type: "audio/mp4", size: 120, arrayBuffer: async () => new ArrayBuffer(0) }),
    /Couldn't read clip\.m4a/,
  );

  const page = readFileSync(new URL("../index.html", import.meta.url), "utf8");
  const app = readFileSync(new URL("../app.js", import.meta.url), "utf8");
  assert.match(page, /id="process"[^>]*disabled>Submit</);
  assert.match(page, /Add a file or paste some text\./);
  assert.match(app, /hasSendableContent/);
  assert.match(app, /if \(!list\.length\) return/);
});

test("a Pages document is an attachment with its bytes and Pages mime", async () => {
  assert.equal(mimeForAttachment("Notes.pages", ""), "application/vnd.apple.pages");
  assert.equal(mimeForAttachment("Notes.pages", "application/zip"), "application/vnd.apple.pages");
  assert.equal(mimeForAttachment("Notes.pages", "application/octet-stream"), "application/vnd.apple.pages");
  assert.equal(
    mimeForAttachment("Notes.pages", "application/x-iwork-pages-sffpages"),
    "application/x-iwork-pages-sffpages",
  );
  assert.equal(mimeForAttachment("clip.m4a", "audio/mp4"), "audio/mp4");

  const file = await snapshotFile(new File([Uint8Array.from([80, 75, 3, 4])], "Meeting.pages", { type: "" }));
  assert.equal(file.name, "Meeting.pages");
  assert.equal(file.mime, "application/vnd.apple.pages");
  assert.equal(file.size, 4);
  assert.equal(file.data_base64, "UEsDBA==");

  const legacy = await snapshotFile({
    name: "Old.pages",
    type: "application/x-iwork-pages-sffpages",
    size: 2,
    arrayBuffer: async () => Uint8Array.from([1, 2]).buffer,
  });
  assert.equal(legacy.mime, "application/x-iwork-pages-sffpages");
  assert.equal(legacy.data_base64, "AQI=");

  const payload = buildNotePayload({
    createdAt: "2026-12-17T17:00:00.000Z",
    requestText: "NOTE TAKER REQUEST\n",
    text: "",
    options: { type: "Pages", source: "" },
    files: [file],
  });
  assert.equal(payload.options.type, "Pages");
  assert.deepEqual(payload.files, [
    { name: "Meeting.pages", mime: "application/vnd.apple.pages", size: 4, data_base64: "UEsDBA==" },
  ]);

  const page = readFileSync(new URL("../index.html", import.meta.url), "utf8");
  assert.match(page, /<option>Pages<\/option>/);
  const accept = page.match(/id="file"[^>]*accept="([^"]*)"/);
  assert.ok(accept, "file input has an accept attribute");
  for (const token of [".pages", "application/vnd.apple.pages", "application/x-iwork-pages-sffpages", "application/octet-stream", "audio/*"]) {
    assert.ok(accept[1].split(",").includes(token), token);
  }
  assert.match(page, /Pages \(\.pages\)/);
});

test("a queued item keeps file bytes and pasted text after it is stored", async () => {
  const payload = buildNotePayload({
    createdAt: "2026-12-17T13:54:00.000Z",
    requestText: "NOTE TAKER REQUEST\n",
    text: "the transcript",
    options: { source: "" },
    files: [{ name: "clip.m4a", mime: "audio/mp4", size: 2, data_base64: "aGk=" }],
  });
  const job = JSON.parse(JSON.stringify(createJob(payload, "2026-12-17T13:54:00.000Z-a")));
  assert.equal(job.payload.files[0].data_base64, "aGk=");
  assert.equal(job.payload.text, "the transcript");
  let sent = null;
  const flushed = await flushQueue([job], {
    online: true,
    hasSettings: true,
    send: async (item) => {
      sent = item.payload;
      return { ok: true, status: 200, type: "cors" };
    },
  });
  assert.equal(flushed.jobs.length, 0);
  assert.equal(sent.files[0].data_base64, "aGk=");
  assert.equal(sent.files[0].name, "clip.m4a");
  assert.equal(sent.text, "the transcript");
  assert.equal(JSON.stringify(sent).includes("aGk="), true);
});

test("connection test body is a ping", () => {
  assert.deepEqual(buildPingPayload(), {
    type: "ping",
    note: "connection test from Note Request app",
  });
});

test("oversized and offline deliveries are planned before the request is sent", () => {
  assert.equal(deliveryPlan({ online: true, payloadBytes: MAX_PAYLOAD_BYTES }), "send");
  assert.equal(deliveryPlan({ online: true, payloadBytes: MAX_PAYLOAD_BYTES + 1 }), "too_large");
  assert.equal(deliveryPlan({ online: false, payloadBytes: 32 }), "queue");
  assert.equal(deliveryPlan({ online: false, payloadBytes: MAX_PAYLOAD_BYTES + 1 }), "too_large");
  const estimate = estimatedPayloadBytes({
    requestText: "hello",
    options: { format: "Apple Note" },
    files: [{ name: "big.m4a", size: 16 * 1024 * 1024 }],
  });
  assert.ok(estimate > MAX_PAYLOAD_BYTES);
});

test("2xx is sent, 413 is too large, and an opaque response is unconfirmed", () => {
  assert.equal(classifyHttpResult({ ok: true, status: 204, type: "cors" }).outcome, "sent");
  assert.equal(classifyHttpResult({ ok: true, status: 200, type: "basic" }).outcome, "sent");
  assert.equal(classifyHttpResult({ ok: false, status: 0, type: "opaque" }).outcome, "unconfirmed");
  assert.equal(classifyHttpResult(null).outcome, "unconfirmed");
  assert.equal(classifyHttpResult({ ok: false, status: 413, type: "cors" }).outcome, "too_large");
  assert.equal(classifyHttpResult({ ok: false, status: 401, type: "cors" }).outcome, "error");
  assert.equal(classifyHttpResult({ ok: false, status: 500, type: "cors" }).status, 500);
  assert.ok(payloadByteLength(buildPingPayload()) > 0);
  assert.equal(bytesToBase64(new Uint8Array([104, 105])), "aGk=");
});

test("settings are empty until both a usable URL and a key are present", () => {
  assert.equal(normalizeProcessingUrl(""), null);
  assert.equal(normalizeProcessingUrl("not a url"), null);
  assert.equal(normalizeProcessingUrl("javascript:alert(1)"), null);
  assert.equal(settingsComplete("", ""), false);
  assert.equal(settingsComplete("https://example.com/hook", "  "), false);
  assert.equal(settingsComplete("https://example.com/hook", "local-key"), true);
});

test("the queue keeps file bytes and sends the oldest job first", async () => {
  const file = { name: "notes.txt", mime: "text/plain", size: 1, data_base64: "YQ==" };
  const first = createJob(
    buildNotePayload({
      createdAt: "2026-01-01T00:00:00.000Z",
      requestText: "one",
      options: { format: "Apple Note" },
      files: [file],
    }),
    "2026-01-01T00:00:00.000Z-a",
  );
  const second = createJob(
    buildNotePayload({
      createdAt: "2026-01-02T00:00:00.000Z",
      requestText: "two",
      options: {},
      files: [],
    }),
    "2026-01-02T00:00:00.000Z-b",
  );
  const jobs = [second, first];
  assert.equal(queueCount(jobs), 2);
  const sent = [];
  const flushed = await flushQueue(jobs, {
    online: true,
    hasSettings: true,
    send: async (job) => {
      sent.push(job.payload.request_text);
      assert.equal(JSON.stringify(job).includes("Bearer"), false);
      return { ok: true, status: 200, type: "cors" };
    },
  });
  assert.deepEqual(sent, ["one", "two"]);
  assert.equal(queueCount(flushed.jobs), 0);
  assert.deepEqual(first.payload.files, [file]);
});

test("the queue waits offline, skips a missing key, and holds a 413", async () => {
  const job = createJob(
    buildNotePayload({ createdAt: "2026-02-01T00:00:00.000Z", requestText: "keep", options: {}, files: [] }),
    "2026-02-01T00:00:00.000Z-a",
  );
  const later = createJob(
    buildNotePayload({ createdAt: "2026-02-02T00:00:00.000Z", requestText: "later", options: {}, files: [] }),
    "2026-02-02T00:00:00.000Z-b",
  );
  let calls = 0;
  const offline = await flushQueue([job], {
    online: false,
    hasSettings: true,
    send: async () => {
      calls += 1;
      return { ok: true, status: 200, type: "cors" };
    },
  });
  assert.equal(calls, 0);
  assert.equal(queueCount(offline.jobs), 1);

  const missing = await flushQueue([job], {
    online: true,
    hasSettings: false,
    send: async () => {
      calls += 1;
      return { ok: true, status: 200, type: "cors" };
    },
  });
  assert.equal(calls, 0);
  assert.equal(queueCount(missing.jobs), 1);

  const rejected = await flushQueue([job, later], {
    online: true,
    hasSettings: true,
    send: async () => ({ ok: false, status: 413, type: "cors" }),
  });
  assert.equal(queueCount(rejected.jobs), 2);
  assert.equal(rejected.jobs[0].attempts, 1);
  assert.equal(rejected.jobs[1].attempts, 1);
  assert.equal(rejected.sheetJob, null);
  assert.equal(rejected.results.length, 2);
  assert.equal(rejected.results[0].outcome, "too_large");

  const failed = await flushQueue([job], {
    online: true,
    hasSettings: true,
    send: async () => {
      throw new Error("Failed to fetch");
    },
  });
  assert.equal(queueCount(failed.jobs), 1);
  assert.equal(failed.results[0].outcome, "network");
  assert.equal(failed.jobs[0].attempts, 1);
  assert.equal(failed.sheetJob, null);
});

test("fallback opens for a failed send and keeps the job until it is finished", async () => {
  assert.equal(SEND_TIMEOUT_MS, 30000);
  assert.equal(FALLBACK_AFTER_ATTEMPTS, 3);
  assert.equal(FALLBACK_PROMPT, "Couldn't send in the background. Send it to Note Taker directly instead:");
  const page = readFileSync(new URL("../index.html", import.meta.url), "utf8");
  assert.match(page, /Couldn't send in the background\. Send it to Note Taker directly instead:/);
  assert.match(page, /Share to Note Taker/);
  assert.match(page, /Copy request &amp; open Note Taker/);
  assert.match(page, /id="fallback-retry">Retry</);
  assert.equal(classifySendError({ name: "TimeoutError" }), "timeout");
  assert.equal(classifySendError({ name: "AbortError" }), "timeout");
  assert.equal(classifySendError({ name: "TypeError", message: "Load failed" }, { online: true }), "unconfirmed");
  assert.equal(classifySendError({ name: "TypeError", message: "Failed to fetch" }, { online: true }), "unconfirmed");
  assert.equal(classifySendError({ name: "TypeError", message: "Load failed" }, { online: false }), "offline");
  assert.equal(classifySendError(new TypeError("Load failed")), "unconfirmed");
  assert.equal(resolveJob(createJob(buildPingPayload()), { outcome: "unconfirmed", fromUser: true }).sheet, false);

  const payload = buildNotePayload({
    createdAt: "2026-03-01T00:00:00.000Z",
    requestText: "keep me",
    options: { format: "Apple Note" },
    files: [{ name: "clip.m4a", mime: "audio/mp4", size: 1, data_base64: "YQ==" }],
  });
  const job = createJob(payload, "2026-03-01T00:00:00.000Z-a");
  const file = job.payload.files[0];

  for (const outcome of ["network", "timeout", "error", "too_large"]) {
    const decided = resolveJob(job, { outcome, fromUser: true });
    assert.equal(decided.sheet, true, outcome);
    assert.equal(decided.action, "fallback");
    assert.equal(decided.job.attempts, 1);
    assert.equal(decided.job.needsFallback, true);
    assert.deepEqual(decided.job.payload.files, [file]);
    assert.notEqual(decided.job, null);
  }

  assert.equal(resolveJob(job, { outcome: "sent" }).job, null);
  assert.equal(resolveJob(job, { outcome: "unconfirmed" }).action, "done");
  const waiting = resolveJob(job, { outcome: "offline" });
  assert.equal(waiting.sheet, false);
  assert.equal(waiting.job.attempts, 0);

  const once = resolveJob(job, { outcome: "network", fromUser: false });
  const twice = resolveJob(once.job, { outcome: "error", fromUser: false });
  assert.equal(once.sheet, false);
  assert.equal(twice.sheet, false);
  assert.equal(twice.job.attempts, 2);
  const third = resolveJob(twice.job, { outcome: "timeout", fromUser: false });
  assert.equal(third.sheet, true);
  assert.equal(third.job.attempts, 3);
  assert.equal(third.job.hold, true);

  assert.equal(fallbackChoice("share"), "done");
  assert.equal(fallbackChoice("copy"), "done");
  assert.equal(fallbackChoice("delete"), "done");
  assert.equal(fallbackChoice("retry"), "retry");
  assert.equal(fallbackChoice("dismiss"), "keep");

  let jobs = [job];
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    const pass = await flushQueue(jobs, {
      online: true,
      hasSettings: true,
      send: async () => {
        throw Object.assign(new Error("Timed out"), { name: "TimeoutError" });
      },
    });
    assert.equal(pass.sheetJob, null);
    assert.equal(pass.jobs[0].attempts, attempt);
    assert.deepEqual(pass.jobs[0].payload.files, [file]);
    jobs = pass.jobs;
  }
  const gaveUp = await flushQueue(jobs, {
    online: true,
    hasSettings: true,
    send: async () => ({ ok: false, status: 500, type: "cors" }),
  });
  assert.equal(gaveUp.jobs.length, 1);
  assert.equal(gaveUp.sheetJob.attempts, 3);
  assert.equal(gaveUp.jobs[0].needsFallback, true);

  const immediate = await flushQueue([createJob(payload, "2026-03-01T00:00:00.000Z-b")], {
    online: true,
    hasSettings: true,
    fromUser: true,
    send: async () => ({ ok: false, status: 413, type: "cors" }),
  });
  assert.equal(immediate.sheetJob.attempts, 1);
  assert.equal(immediate.jobs.length, 1);

  const sent = await flushQueue(gaveUp.jobs, {
    online: true,
    hasSettings: true,
    fromUser: true,
    send: async () => ({ ok: true, status: 204, type: "cors" }),
  });
  assert.equal(sent.jobs.length, 1, "a held job is not sent again until retry clears the hold");
});

test("an online TypeError is unconfirmed and recent sends expire after 48 hours", async () => {
  const payload = buildNotePayload({
    createdAt: "2026-04-01T00:00:00.000Z",
    requestText: "delivered",
    options: {},
    files: [{ name: "clip.m4a", mime: "audio/mp4", size: 1, data_base64: "YQ==" }],
  });
  const job = createJob(payload, "2026-04-01T00:00:00.000Z-a");
  const flushed = await flushQueue([job], {
    online: true,
    hasSettings: true,
    fromUser: true,
    send: async () => {
      throw new TypeError("Load failed");
    },
  });
  assert.equal(flushed.sheetJob, null);
  assert.equal(flushed.jobs.length, 0);
  assert.equal(flushed.results[0].outcome, "unconfirmed");
  assert.deepEqual(flushed.results[0].payload.files, payload.files);

  const timedOut = await flushQueue([createJob(payload, "2026-04-01T00:00:00.000Z-b")], {
    online: true,
    hasSettings: true,
    fromUser: true,
    send: async () => {
      throw Object.assign(new Error("Timed out"), { name: "AbortError" });
    },
  });
  assert.equal(timedOut.sheetJob.attempts, 1);
  assert.equal(timedOut.results[0].outcome, "timeout");

  const now = Date.parse("2026-04-03T00:00:00.000Z");
  const fresh = createRecentSend(payload, now - 60 * 60 * 1000, "fresh");
  const old = createRecentSend(payload, now - RECENT_TTL_MS, "old");
  const { kept, expired } = pruneRecent([old, fresh], now);
  assert.deepEqual(kept.map((entry) => entry.id), ["fresh"]);
  assert.deepEqual(expired.map((entry) => entry.id), ["old"]);
  assert.deepEqual(kept[0].payload.files, payload.files);
  assert.equal(RECENT_TTL_MS, 48 * 60 * 60 * 1000);

  const page = readFileSync(new URL("../index.html", import.meta.url), "utf8");
  assert.match(page, /No result in a few minutes\? Open Recent sends\./);
  const app = readFileSync(new URL("../app.js", import.meta.url), "utf8");
  assert.match(app, /Sent\. Check your Note Taker chat for the test confirmation\./);
  assert.match(app, /textContent = "Resend"/);
});

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (name === ".git" || name === "node_modules") continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path, out);
    else out.push(path);
  }
  return out;
}

test("the repo does not contain a processing endpoint or key", () => {
  const files = walk(root).filter((path) =>
    /\.(html|css|js|mjs|json|md|py|webmanifest|txt)$/.test(path) || path.endsWith("_headers"),
  );
  const combined = files.map((path) => readFileSync(path, "utf8")).join("\n");
  assert.doesNotMatch(combined, /api2\.cursor\.sh/);
  assert.doesNotMatch(combined, /automations\/webhook\/[0-9a-f-]{16,}/i);
  assert.doesNotMatch(combined, /Bearer\s+[A-Za-z0-9._~+/-]{12,}/);
  assert.doesNotMatch(combined, /fetch\(\s*["'`]https?:/);
  assert.match(readFileSync(join(root, "app.js"), "utf8"), /fetch\(\s*url/);
  assert.equal(settingsComplete("", ""), false);
});
