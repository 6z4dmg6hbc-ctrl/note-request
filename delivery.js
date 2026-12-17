/** Pure send/queue decisions. The processing URL and key are never stored here. */

export const APP_VERSION = "4";
export const MAX_PAYLOAD_BYTES = 20 * 1024 * 1024;
export const SEND_TIMEOUT_MS = 30000;
export const RECENT_TTL_MS = 48 * 60 * 60 * 1000;
export const FALLBACK_AFTER_ATTEMPTS = 3;
export const FALLBACK_PROMPT = "Couldn't send in the background. Send it to Note Taker directly instead:";
export const SETTINGS_URL_KEY = "note-taker-request:processing-url";
export const SETTINGS_KEY_KEY = "note-taker-request:processing-key";

export function normalizeProcessingUrl(value) {
  const trimmed = String(value ?? "").trim();
  if (!trimmed) return null;
  try {
    const url = new URL(trimmed);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    return trimmed;
  } catch {
    return null;
  }
}

export function settingsComplete(url, key) {
  return Boolean(normalizeProcessingUrl(url) && String(key ?? "").trim());
}

/** Trim pasted notes. Whitespace alone is not content. */
export function pastedText(value) {
  return String(value ?? "").replace(/\r\n/g, "\n").trim();
}

/** A file counts only after its bytes are in the JSON body. */
export function fileHasBytes(file) {
  return Boolean(file && typeof file.data_base64 === "string" && file.data_base64.length > 0);
}

/** Submit is allowed for pasted text, a readable file, or both. */
export function hasSendableContent({ text, files } = {}) {
  if (pastedText(text)) return true;
  return (files || []).some(fileHasBytes);
}

export function buildNotePayload({
  appVersion = APP_VERSION,
  createdAt,
  requestText,
  text,
  options,
  files,
} = {}) {
  return {
    type: "note_request",
    app_version: appVersion,
    created_at: createdAt,
    request_text: requestText ?? "",
    text: pastedText(text),
    options: options ?? {},
    files: (files || []).filter(fileHasBytes).map((file) => ({
      name: file.name,
      mime: mimeForAttachment(file.name, file.mime || file.type),
      size: file.size,
      data_base64: file.data_base64,
    })),
  };
}

export function buildPingPayload() {
  return { type: "ping", note: "connection test from Note Request app" };
}

export function payloadByteLength(payload) {
  return new TextEncoder().encode(JSON.stringify(payload)).length;
}

/** Rough size before file bytes are encoded, so a huge attachment is refused first. */
export function estimatedPayloadBytes({ requestText, text, options, files } = {}) {
  let bytes = 256;
  bytes += new TextEncoder().encode(requestText || "").length;
  bytes += new TextEncoder().encode(pastedText(text)).length;
  bytes += new TextEncoder().encode(JSON.stringify(options || {})).length;
  for (const file of files || []) {
    bytes += Math.ceil((file.size || 0) / 3) * 4;
    bytes += (file.name || "").length + 48;
  }
  return bytes;
}

export function deliveryPlan({ online, payloadBytes, limit = MAX_PAYLOAD_BYTES }) {
  if (payloadBytes > limit) return "too_large";
  if (!online) return "queue";
  return "send";
}

export function classifyHttpResult(response) {
  if (!response) return { outcome: "unconfirmed" };
  if (response.type === "opaque" || response.type === "opaqueredirect") {
    return { outcome: "unconfirmed" };
  }
  const status = Number(response.status);
  if (!Number.isFinite(status) || status === 0) return { outcome: "unconfirmed" };
  if (status === 413) return { outcome: "too_large", status };
  if (status >= 200 && status < 300) return { outcome: "sent", status };
  return { outcome: "error", status };
}

export function bytesToBase64(bytes) {
  const chunk = 0x8000;
  let binary = "";
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

/**
 * Copy a picked file into plain data before Submit.
 * iOS can drop the picker blob, or fire a later empty change, before a deferred read.
 */
const PAGES_MIME = "application/vnd.apple.pages";
const PAGES_LEGACY_MIME = "application/x-iwork-pages-sffpages";

/**
 * iOS often reports a Pages package as zip or an empty type.
 * Keep a real Pages type when the browser already has one.
 */
export function mimeForAttachment(name, mime) {
  const raw = String(mime || "").trim().toLowerCase();
  if (raw === PAGES_MIME || raw === PAGES_LEGACY_MIME) return raw;
  const isPages = String(name || "").toLowerCase().endsWith(".pages");
  if (isPages && (!raw || raw === "application/octet-stream" || raw === "application/zip" || raw === "application/x-zip-compressed")) {
    return PAGES_MIME;
  }
  return raw || "application/octet-stream";
}

export async function snapshotFile(file) {
  const name = (file && file.name) || "attachment";
  const mime = mimeForAttachment(name, file && (file.mime || file.type));
  if (file && typeof file.data_base64 === "string" && file.data_base64) {
    const decoded = base64ToBytes(file.data_base64);
    return { name, mime, size: decoded.length, data_base64: file.data_base64 };
  }
  const declared = file && Number(file.size);
  const bytes = await readBlobBytes(file);
  if (!bytes || ((Number.isFinite(declared) ? declared : bytes.length) > 0 && bytes.length === 0)) {
    const error = new Error(`Couldn't read ${name}. Choose it again.`);
    error.name = "ReadError";
    throw error;
  }
  if (bytes.length === 0) {
    const error = new Error(`${name} is empty.`);
    error.name = "ReadError";
    throw error;
  }
  return { name, mime, size: bytes.length, data_base64: bytesToBase64(bytes) };
}

async function readBlobBytes(file) {
  if (file && typeof file.arrayBuffer === "function") {
    return new Uint8Array(await file.arrayBuffer());
  }
  if (file && typeof FileReader !== "undefined") {
    const buffer = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(reader.error || new Error("Couldn't read that file."));
      reader.readAsArrayBuffer(file);
    });
    return new Uint8Array(buffer);
  }
  return null;
}

export function base64ToBytes(value) {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/**
 * A TypeError while online is Safari failing to read a response that was
 * delivered. An abort is a real timeout. Offline stays queued.
 */
export function classifySendError(error, { online = true } = {}) {
  if (error && (error.name === "TimeoutError" || error.name === "AbortError" || error.timedOut === true)) {
    return "timeout";
  }
  if (!online) return "offline";
  if (error && error.name === "TypeError") return "unconfirmed";
  return "network";
}

export function pruneRecent(entries, now = Date.now(), ttl = RECENT_TTL_MS) {
  const kept = [];
  const expired = [];
  for (const entry of entries || []) {
    const age = now - Number(entry.sentAt);
    if (!Number.isFinite(age) || age >= ttl) expired.push(entry);
    else kept.push(entry);
  }
  kept.sort((a, b) => Number(b.sentAt) - Number(a.sentAt));
  return { kept, expired };
}

export function createRecentSend(payload, sentAt = Date.now(), id) {
  return {
    id: id || `${sentAt}-${Math.random().toString(36).slice(2, 10)}`,
    sentAt,
    payload,
  };
}

/**
 * A failed job stays queued. The fallback sheet opens at once when the person
 * is waiting, and after three failed tries for a job the app sent on its own.
 * Sent and unreadable-but-probably-sent results are finished. Offline waits
 * without counting as a failure.
 */
export function resolveJob(job, { outcome, fromUser = false } = {}) {
  if (outcome === "sent" || outcome === "unconfirmed") {
    return { action: "done", sheet: false, job: null };
  }
  if (outcome === "offline") {
    return {
      action: "queue",
      sheet: false,
      job: { ...job, attempts: job.attempts || 0, hold: false, needsFallback: false },
    };
  }
  const attempts = (job.attempts || 0) + 1;
  const sheet = Boolean(fromUser) || attempts >= FALLBACK_AFTER_ATTEMPTS;
  return {
    action: sheet ? "fallback" : "retry-later",
    sheet,
    job: { ...job, attempts, hold: sheet, needsFallback: sheet },
  };
}

/** Sharing, copying, or deleting finishes the job. Retry sends it again. */
export function fallbackChoice(choice) {
  if (choice === "share" || choice === "copy" || choice === "delete") return "done";
  if (choice === "retry") return "retry";
  return "keep";
}

export function createJob(payload, id) {
  return {
    id: id || `${payload.created_at}-${Math.random().toString(36).slice(2, 10)}`,
    payload,
    attempts: 0,
    hold: false,
    needsFallback: false,
  };
}

export function sortJobs(jobs) {
  return jobs.slice().sort((a, b) => String(a.id).localeCompare(String(b.id)));
}

export function queueCount(jobs) {
  return jobs.length;
}

/**
 * Send each waiting job once. A job that needs the fallback sheet stops the
 * pass so the person can choose what to do. Each job is tried at most once
 * per pass.
 */
export async function flushQueue(jobs, { online, hasSettings, send, fromUser = false }) {
  const current = sortJobs(jobs).map((job) => ({ ...job, payload: job.payload }));
  const results = [];
  let sheetJob = null;
  if (!online || !hasSettings) return { jobs: current, results, sheetJob };

  const attempted = new Set();
  while (!sheetJob) {
    const index = current.findIndex((job) => !job.hold && !job.needsFallback && !attempted.has(job.id));
    if (index < 0) break;
    const job = current[index];
    attempted.add(job.id);
    let outcome = "network";
    let response = null;
    try {
      response = await send(job);
      outcome = classifyHttpResult(response).outcome;
    } catch (error) {
      outcome = classifySendError(error);
    }
    if (outcome === "sent" || outcome === "unconfirmed") {
      current.splice(index, 1);
      results.push({ id: job.id, outcome, response, sheet: false, payload: job.payload });
      continue;
    }
    const decided = resolveJob(job, { outcome, fromUser });
    current[index] = decided.job;
    results.push({ id: job.id, outcome, response, sheet: decided.sheet });
    if (decided.sheet) sheetJob = decided.job;
  }
  return { jobs: current, results, sheetJob };
}

const DB_NAME = "note-taker-request";
const DB_STORE = "outbox";
const RECENT_STORE = "recent";
const DRAFT_STORE = "draft";
const DRAFT_KEY = "current";

function openOutbox() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 3);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(DB_STORE)) db.createObjectStore(DB_STORE, { keyPath: "id" });
      if (!db.objectStoreNames.contains(RECENT_STORE)) db.createObjectStore(RECENT_STORE, { keyPath: "id" });
      if (!db.objectStoreNames.contains(DRAFT_STORE)) db.createObjectStore(DRAFT_STORE, { keyPath: "id" });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function requestResult(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function transactionDone(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error("The queue could not be saved."));
  });
}

export async function listOutbox() {
  const db = await openOutbox();
  const jobs = await requestResult(db.transaction(DB_STORE, "readonly").objectStore(DB_STORE).getAll());
  return sortJobs(jobs || []);
}

export async function putOutboxJob(job) {
  const db = await openOutbox();
  const tx = db.transaction(DB_STORE, "readwrite");
  tx.objectStore(DB_STORE).put(job);
  await transactionDone(tx);
}

export async function deleteOutboxJob(id) {
  const db = await openOutbox();
  const tx = db.transaction(DB_STORE, "readwrite");
  tx.objectStore(DB_STORE).delete(id);
  await transactionDone(tx);
}

export async function listRecent(now = Date.now()) {
  const db = await openOutbox();
  const all = await requestResult(db.transaction(RECENT_STORE, "readonly").objectStore(RECENT_STORE).getAll());
  const { kept, expired } = pruneRecent(all || [], now);
  for (const entry of expired) await deleteRecent(entry.id);
  return kept;
}

export async function putRecent(entry) {
  const db = await openOutbox();
  const tx = db.transaction(RECENT_STORE, "readwrite");
  tx.objectStore(RECENT_STORE).put(entry);
  await transactionDone(tx);
}

export async function deleteRecent(id) {
  const db = await openOutbox();
  const tx = db.transaction(RECENT_STORE, "readwrite");
  tx.objectStore(RECENT_STORE).delete(id);
  await transactionDone(tx);
}

/** File bytes for the open draft. Paste text stays in localStorage; this survives a reload. */
export async function putFileDraft(files) {
  const db = await openOutbox();
  const tx = db.transaction(DRAFT_STORE, "readwrite");
  tx.objectStore(DRAFT_STORE).put({
    id: DRAFT_KEY,
    files: (files || []).filter(fileHasBytes),
    savedAt: Date.now(),
  });
  await transactionDone(tx);
}

export async function readFileDraft() {
  const db = await openOutbox();
  const row = await requestResult(db.transaction(DRAFT_STORE, "readonly").objectStore(DRAFT_STORE).get(DRAFT_KEY));
  return row && Array.isArray(row.files) ? row.files.filter(fileHasBytes) : [];
}

export async function clearFileDraft() {
  const db = await openOutbox();
  const tx = db.transaction(DRAFT_STORE, "readwrite");
  tx.objectStore(DRAFT_STORE).delete(DRAFT_KEY);
  await transactionDone(tx);
}
