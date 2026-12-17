import {
  APP_VERSION,
  MAX_PAYLOAD_BYTES,
  SETTINGS_KEY_KEY,
  SETTINGS_URL_KEY,
  SEND_TIMEOUT_MS,
  base64ToBytes,
  FALLBACK_PROMPT,
  buildNotePayload,
  buildPingPayload,
  classifyHttpResult,
  classifySendError,
  clearFileDraft,
  createJob,
  createRecentSend,
  fallbackChoice,
  deleteOutboxJob,
  deleteRecent,
  deliveryPlan,
  estimatedPayloadBytes,
  fileHasBytes,
  flushQueue,
  hasSendableContent,
  listOutbox,
  listRecent,
  pastedText,
  payloadByteLength,
  putFileDraft,
  putOutboxJob,
  putRecent,
  queueCount,
  readFileDraft,
  resolveJob,
  settingsComplete,
  snapshotFile,
} from "./delivery.js";
import {
  DEFAULTS,
  STORAGE_KEY,
  buildRequest,
  buildSharePayload,
  mergeState,
  persistedSlice,
  resolveShareCall,
} from "./request.js";

const form = document.querySelector("#form");
const pasteInput = document.querySelector("#paste-text");
const emptyNote = document.querySelector("#empty-note");
const statusEl = document.querySelector("#status");
const fileInput = document.querySelector("#file");
const fileName = document.querySelector("#file-name");
const clearFileButton = document.querySelector("#clear-file");
const folderField = document.querySelector("#apple-folder-field");
const processButton = document.querySelector("#process");
const offlineNote = document.querySelector("#offline-note");
const installHint = document.querySelector("#install-hint");
const dismissHintButton = document.querySelector("#dismiss-hint");
const workspace = document.querySelector("#workspace");
const settings = document.querySelector("#settings");
const settingsNote = document.querySelector("#settings-note");
const settingsStatus = document.querySelector("#settings-status");
const processingUrl = document.querySelector("#processing-url");
const processingKey = document.querySelector("#processing-key");
const openSettingsButton = document.querySelector("#open-settings");
const closeSettingsButton = document.querySelector("#close-settings");
const testConnectionButton = document.querySelector("#test-connection");
const forgetSettingsButton = document.querySelector("#forget-settings");
const queueBadge = document.querySelector("#queue-badge");
const recentHint = document.querySelector("#recent-hint");
const recentScreen = document.querySelector("#recent");
const recentList = document.querySelector("#recent-list");
const recentEmpty = document.querySelector("#recent-empty");
const closeRecentButton = document.querySelector("#close-recent");
const openRecentSettingsButton = document.querySelector("#open-recent-settings");
const openQueueButton = document.querySelector("#open-queue");
const fallbackSheet = document.querySelector("#fallback");
const fallbackTitle = document.querySelector("#fallback-title");
const fallbackStatus = document.querySelector("#fallback-status");
const fallbackShareButton = document.querySelector("#fallback-share");
const fallbackCopyButton = document.querySelector("#fallback-copy");
const fallbackRetryButton = document.querySelector("#fallback-retry");
const fallbackDeleteButton = document.querySelector("#fallback-delete");
const fallbackCloseButton = document.querySelector("#fallback-close");

const FILE_EMPTY = "No file selected. Pages (.pages), audio, PDF, and text all work.";
const PASTE_KEY = "note-taker-request:paste";
const EMPTY_SEND = "Add a file or paste some text.";
const HINT_KEY = "note-taker-request:install-hint";
const SHARE_TITLE = "Note Taker Request";
const SENT = "Sent. Results will appear in your Note Taker chat.";
const TEST_SENT = "Sent. Check your Note Taker chat for the test confirmation.";
const QUEUED = "Queued, will send when you're online.";
const NEED_SETTINGS = "Add a processing URL and key to send from the app.";
const TOO_BIG = "This is over 20 MB, so it can’t be sent from the app. Use Share instead.";
const REJECTED_SIZE = "The processing service rejected this for size. Use Share instead.";

/** @type {{ name: string, mime: string, size: number, data_base64: string }[]} */
let selectedFiles = [];
let fileGeneration = 0;
let fileRead = Promise.resolve();
let readingFiles = false;
let fileReadError = "";
let busy = false;
/** @type {{ id: string, live?: boolean, payload: { request_text: string, files?: object[] } } | null} */
let activeFallback = null;
let recentReturn = "main";

function readState() {
  const state = { ...DEFAULTS };
  for (const element of form.elements) {
    if (!element.name || !(element.name in DEFAULTS)) continue;
    if (element.type === "checkbox") state[element.name] = element.checked;
    else state[element.name] = element.value;
  }
  return state;
}

function writeState(state) {
  for (const element of form.elements) {
    if (!element.name || !(element.name in state)) continue;
    if (element.type === "checkbox") element.checked = Boolean(state[element.name]);
    else element.value = state[element.name] ?? "";
  }
}

function updateFolder() {
  const show = form.elements.format.value === "Apple Note";
  folderField.hidden = !show;
}

function formatSize(size) {
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${Math.max(1, Math.round(size / 1024))} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

function updateFileLabel() {
  if (selectedFiles.length) {
    fileName.textContent = selectedFiles.map((file) => `${file.name} (${formatSize(file.size)})`).join(", ");
    clearFileButton.hidden = false;
  } else if (fileReadError) {
    fileName.textContent = fileReadError;
    clearFileButton.hidden = false;
  } else {
    fileName.textContent = FILE_EMPTY;
    clearFileButton.hidden = true;
  }
}

function updateSubmitEnabled() {
  const ready = !busy && !readingFiles && !fileReadError && hasSendableContent({ text: pasteInput.value, files: selectedFiles });
  processButton.disabled = !ready;
  emptyNote.hidden = busy || readingFiles || ready;
}

function growPaste() {
  pasteInput.style.height = "auto";
  const next = Math.min(pasteInput.scrollHeight, Math.round(window.innerHeight * 0.4));
  pasteInput.style.height = `${Math.max(next, 88)}px`;
}

function loadPaste() {
  try {
    return localStorage.getItem(PASTE_KEY) || "";
  } catch {
    return "";
  }
}

function persistPaste() {
  try {
    localStorage.setItem(PASTE_KEY, pasteInput.value);
  } catch {
    // The text stays in the field for this visit.
  }
}

function updateOfflineNote() {
  offlineNote.hidden = navigator.onLine;
}

function isIos() {
  const ua = navigator.userAgent || "";
  if (/iPad|iPhone|iPod/.test(ua)) return true;
  return navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1;
}

function isStandalone() {
  if (navigator.standalone === true) return true;
  return window.matchMedia("(display-mode: standalone)").matches;
}

function loadHintDismissed() {
  try {
    return localStorage.getItem(HINT_KEY) === "1";
  } catch {
    return false;
  }
}

function setStatus(message) {
  statusEl.textContent = message;
}

function remember() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(persistedSlice(readState())));
  } catch {
    // Storage can be unavailable in private mode. The form still works.
  }
}

function loadSaved() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.top = "0";
    area.style.left = "-9999px";
    document.body.appendChild(area);
    area.select();
    let ok = false;
    try {
      ok = document.execCommand("copy");
    } catch {
      ok = false;
    }
    area.remove();
    return ok;
  }
}

function shareStatus(call, hadFiles) {
  if (call.files && call.files.length) {
    const names = call.files.map((file) => file.name).join(", ");
    return `Shared with ${names}.`;
  }
  if (hadFiles) {
    return "Shared the request text. This browser couldn’t attach the file, so send it separately.";
  }
  return "Shared.";
}

async function shareRequest({ text = "", files = [], copyOnFailure = true } = {}) {
  const payload = buildSharePayload({ title: SHARE_TITLE, text, files });
  if (typeof navigator.share !== "function") {
    return {
      ok: false,
      copied: copyOnFailure ? await copyText(text) : false,
      cancelled: false,
      reason: "unavailable",
    };
  }
  const call = resolveShareCall(
    payload,
    typeof navigator.canShare === "function" ? (data) => navigator.canShare(data) : undefined,
  );
  try {
    await navigator.share(call);
    return { ok: true, call, hadFiles: files.length > 0, cancelled: false, copied: false };
  } catch (error) {
    if (error && error.name === "AbortError") {
      return { ok: false, cancelled: true, copied: false };
    }
    return {
      ok: false,
      cancelled: false,
      copied: copyOnFailure ? await copyText(text) : false,
      reason: "failed",
    };
  }
}

function outboundText(payload) {
  const request = (payload && payload.request_text) || "";
  const text = (payload && payload.text) || "";
  if (request && text) return `${request}\n${text}\n`;
  return request || text;
}

function fallbackFiles() {
  if (!activeFallback) return [];
  if (activeFallback.live) return filesFromPayload({ files: selectedFiles });
  return filesFromPayload(activeFallback.payload);
}

function fallbackText() {
  if (!activeFallback) return "";
  if (activeFallback.live) {
    return outboundText({ request_text: buildRequest(readState()), text: pastedText(pasteInput.value) });
  }
  return outboundText(activeFallback.payload);
}

async function finishFallback(choice) {
  const decision = fallbackChoice(choice);
  const job = activeFallback;
  if (!job || decision === "keep") {
    hideFallback();
    return;
  }
  if (decision === "retry") return;
  if (!job.live) await deleteOutboxJob(job.id);
  if (job.live) clearAttachments();
  hideFallback();
  await refreshBadge();
}

async function onFallbackShare() {
  const result = await shareRequest({ text: fallbackText(), files: fallbackFiles(), copyOnFailure: false });
  if (result.cancelled) return;
  if (!result.ok) {
    fallbackStatus.textContent = "Couldn't open the share sheet. You can copy the request instead.";
    return;
  }
  const shared = shareStatus(result.call, result.hadFiles);
  await finishFallback("share");
  setStatus(shared);
}

async function onFallbackCopy() {
  const ok = await copyText(fallbackText());
  if (!ok) {
    fallbackStatus.textContent = "Couldn't copy the request.";
    return;
  }
  openNoteTaker();
  await finishFallback("copy");
  setStatus("Copied the request. Opening Note Taker may not work on every device.");
}

async function onFallbackRetry() {
  const job = activeFallback;
  if (!job || job.live) {
    hideFallback();
    onProcess();
    return;
  }
  if (busy) return;
  const settings = currentSettings();
  if (!settingsComplete(settings.url, settings.key)) {
    showSettings(NEED_SETTINGS);
    return;
  }
  if (!navigator.onLine) {
    fallbackStatus.textContent = QUEUED;
    return;
  }
  setBusy(true);
  fallbackRetryButton.disabled = true;
  fallbackStatus.textContent = "Sending…";
  try {
    const response = await postJson(settings.url, settings.key, job.payload);
    const classified = classifyHttpResult(response);
    if (classified.outcome === "sent" || classified.outcome === "unconfirmed") {
      await deleteOutboxJob(job.id);
      hideFallback();
      if (classified.outcome === "unconfirmed") await noteUnconfirmed(job.payload);
      else setStatus(SENT);
      return;
    }
    const decided = resolveJob({ ...job, hold: false, needsFallback: false }, { outcome: classified.outcome, fromUser: true });
    await putOutboxJob(decided.job);
    activeFallback = decided.job;
    fallbackStatus.textContent = "Still couldn't send.";
  } catch (error) {
    const outcome = classifySendError(error, { online: navigator.onLine });
    if (outcome === "offline") {
      fallbackStatus.textContent = QUEUED;
      return;
    }
    if (outcome === "unconfirmed") {
      await deleteOutboxJob(job.id);
      hideFallback();
      await noteUnconfirmed(job.payload);
      return;
    }
    const decided = resolveJob({ ...job, hold: false, needsFallback: false }, { outcome, fromUser: true });
    await putOutboxJob(decided.job);
    activeFallback = decided.job;
    fallbackStatus.textContent = reachError(error);
  } finally {
    fallbackRetryButton.disabled = false;
    setBusy(false);
    await refreshBadge();
  }
}

async function onFallbackDelete() {
  await finishFallback("delete");
  setStatus("Deleted the queued request.");
}

async function openQueuedFallback() {
  try {
    const jobs = await listOutbox();
    const job = jobs.find((item) => item.needsFallback) || jobs[0];
    if (job) showFallback(job);
  } catch {
    setStatus("Couldn't open the queued request.");
  }
}

function currentSettings() {
  return {
    url: processingUrl.value.trim(),
    key: processingKey.value.trim(),
  };
}

function loadSettings() {
  try {
    processingUrl.value = localStorage.getItem(SETTINGS_URL_KEY) || "";
    processingKey.value = localStorage.getItem(SETTINGS_KEY_KEY) || "";
  } catch {
    processingUrl.value = "";
    processingKey.value = "";
  }
}

function persistSettings() {
  try {
    localStorage.setItem(SETTINGS_URL_KEY, processingUrl.value.trim());
    localStorage.setItem(SETTINGS_KEY_KEY, processingKey.value.trim());
  } catch {
    // The fields still work for this visit.
  }
}

function forgetSettings() {
  processingUrl.value = "";
  processingKey.value = "";
  try {
    localStorage.removeItem(SETTINGS_URL_KEY);
    localStorage.removeItem(SETTINGS_KEY_KEY);
  } catch {
    // The fields are already cleared.
  }
  settingsNote.hidden = true;
  settingsStatus.textContent = "Processing URL and key removed from this device.";
}

function showSettings(message) {
  recentScreen.hidden = true;
  if (message) {
    settingsNote.hidden = false;
    settingsNote.textContent = message;
  } else {
    settingsNote.hidden = true;
    settingsNote.textContent = "";
  }
  workspace.hidden = true;
  installHint.hidden = true;
  settings.hidden = false;
  processingUrl.focus();
}

function closeSettings() {
  settings.hidden = true;
  workspace.hidden = false;
  installHint.hidden = !(isIos() && !isStandalone() && !loadHintDismissed());
}

function clearAttachments() {
  selectedFiles = [];
  fileReadError = "";
  fileGeneration += 1;
  fileInput.value = "";
  pasteInput.value = "";
  growPaste();
  try {
    localStorage.removeItem(PASTE_KEY);
  } catch {
    // The field is already cleared.
  }
  clearFileDraft().catch(() => {
    // The in-memory copy is already gone.
  });
  updateFileLabel();
  updateSubmitEnabled();
}

function setBusy(active) {
  busy = active;
  processButton.textContent = active ? "Sending…" : "Submit";
  processButton.setAttribute("aria-busy", active ? "true" : "false");
  updateSubmitEnabled();
}

function renderBadge(count) {
  queueBadge.textContent = count ? String(count) : "";
  openQueueButton.hidden = count === 0;
  openQueueButton.setAttribute("aria-label", count ? `${count} queued` : "Queued requests");
}

async function refreshBadge() {
  try {
    renderBadge(queueCount(await listOutbox()));
  } catch {
    renderBadge(0);
  }
}

async function onFilesChosen() {
  const list = fileInput.files ? [...fileInput.files] : [];
  // A later empty change is how iOS drops a file that was already chosen. Ignore it.
  if (!list.length) return;
  const generation = ++fileGeneration;
  readingFiles = true;
  fileReadError = "";
  setStatus("Reading the file…");
  updateSubmitEnabled();
  const pending = (async () => {
    try {
      const snapshots = [];
      for (const file of list) snapshots.push(await snapshotFile(file));
      if (generation !== fileGeneration) return;
      selectedFiles = snapshots.filter(fileHasBytes);
      fileReadError = selectedFiles.length === snapshots.length ? "" : "Couldn't read that file. Choose it again.";
      if (fileReadError) setStatus(fileReadError);
      else if (statusEl.textContent === "Reading the file…") setStatus("");
      updateFileLabel();
      try {
        await putFileDraft(selectedFiles);
      } catch {
        // The bytes are still in memory for this visit.
      }
    } catch (error) {
      if (generation !== fileGeneration) return;
      selectedFiles = [];
      fileReadError = (error && error.message) || "Couldn't read that file. Choose it again.";
      setStatus(fileReadError);
      updateFileLabel();
    } finally {
      if (generation === fileGeneration) {
        readingFiles = false;
        updateSubmitEnabled();
        try {
          fileInput.value = "";
        } catch {
          // Some browsers keep the picker value. The snapshot no longer depends on it.
        }
      }
    }
  })();
  fileRead = pending;
  await pending;
}

async function buildCurrentNotePayload() {
  await draftLoad;
  let pending = fileRead;
  await pending;
  while (pending !== fileRead) {
    pending = fileRead;
    await pending;
  }
  const options = readState();
  const text = pastedText(pasteInput.value);
  const files = selectedFiles.filter(fileHasBytes);
  if (fileReadError || !hasSendableContent({ text, files })) {
    return { empty: true };
  }
  const requestText = buildRequest(options);
  const payload = buildNotePayload({
    appVersion: APP_VERSION,
    createdAt: new Date().toISOString(),
    requestText,
    text,
    options,
    files,
  });
  if (
    estimatedPayloadBytes({ requestText, text, options, files }) > MAX_PAYLOAD_BYTES ||
    payloadByteLength(payload) > MAX_PAYLOAD_BYTES
  ) {
    return { tooLarge: true, payload };
  }
  return { payload };
}

async function postJson(url, key, body) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), SEND_TIMEOUT_MS);
  try {
    return await fetch(url, {
      method: "POST",
      credentials: "omit",
      cache: "no-store",
      signal: controller.signal,
      headers: {
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    });
  } catch (error) {
    if (error && error.name === "AbortError") {
      const timeout = new Error("Timed out");
      timeout.name = "TimeoutError";
      throw timeout;
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

function filesFromPayload(payload) {
  return (payload.files || []).map(
    (file) => new File([base64ToBytes(file.data_base64)], file.name || "attachment", { type: file.mime || "application/octet-stream" }),
  );
}

function showFallback(job) {
  activeFallback = job;
  fallbackTitle.textContent = job.attempts
    ? FALLBACK_PROMPT
    : "This request is still queued. Send it to Note Taker directly instead:";
  fallbackStatus.textContent = "";
  fallbackSheet.hidden = false;
}

function hideFallback() {
  activeFallback = null;
  fallbackSheet.hidden = true;
  fallbackStatus.textContent = "";
}

function openNoteTaker() {
  const link = document.createElement("a");
  link.href = "grokbot://app/v1/agent?id=6f28739d-0089-440b-ba52-aba8bb0b2785";
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  document.body.appendChild(link);
  link.click();
  link.remove();
}

async function rememberFailure(payload, outcome) {
  const decided = resolveJob(createJob(payload), { outcome, fromUser: true });
  await putOutboxJob(decided.job);
  clearAttachments();
  showFallback(decided.job);
}

async function noteUnconfirmed(payload) {
  await putRecent(createRecentSend(payload));
  recentHint.hidden = false;
  setStatus(SENT);
}

async function refreshRecentHint() {
  try {
    const entries = await listRecent();
    recentHint.hidden = entries.length === 0;
    return entries;
  } catch {
    recentHint.hidden = true;
    return [];
  }
}

function showRecent(from) {
  recentReturn = from || "main";
  settings.hidden = true;
  workspace.hidden = true;
  installHint.hidden = true;
  recentScreen.hidden = false;
  renderRecent();
}

function closeRecent() {
  recentScreen.hidden = true;
  if (recentReturn === "settings") {
    settings.hidden = false;
    return;
  }
  workspace.hidden = false;
  installHint.hidden = !(isIos() && !isStandalone() && !loadHintDismissed());
}

async function renderRecent() {
  const entries = await refreshRecentHint();
  recentList.replaceChildren();
  recentEmpty.hidden = entries.length > 0;
  for (const entry of entries) {
    const card = document.createElement("article");
    card.className = "card recent-card";
    const name = document.createElement("p");
    const files = entry.payload && entry.payload.files ? entry.payload.files : [];
    const pasted = entry.payload && entry.payload.text ? entry.payload.text.trim() : "";
    name.textContent = files.length ? files.map((file) => file.name).join(", ") : pasted.slice(0, 80) || "Request";
    const when = document.createElement("p");
    when.className = "hint";
    when.textContent = new Date(entry.sentAt).toLocaleString();
    const resend = document.createElement("button");
    resend.type = "button";
    resend.className = "secondary";
    resend.textContent = "Resend";
    resend.addEventListener("click", () => {
      onResend(entry);
    });
    const share = document.createElement("button");
    share.type = "button";
    share.className = "secondary";
    share.textContent = "Share to Note Taker";
    share.addEventListener("click", () => {
      onRecentShare(entry);
    });
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "quiet";
    remove.textContent = "Delete";
    remove.addEventListener("click", () => {
      onRecentDelete(entry);
    });
    card.append(name, when, resend, share, remove);
    recentList.append(card);
  }
}

async function onResend(entry) {
  const settings = currentSettings();
  if (!settingsComplete(settings.url, settings.key)) {
    showSettings(NEED_SETTINGS);
    return;
  }
  if (!navigator.onLine) {
    setStatus(QUEUED);
    return;
  }
  if (busy) return;
  setBusy(true);
  try {
    const response = await postJson(settings.url, settings.key, entry.payload);
    const classified = classifyHttpResult(response);
    if (classified.outcome === "sent") {
      await deleteRecent(entry.id);
      setStatus(SENT);
      await renderRecent();
      return;
    }
    if (classified.outcome === "unconfirmed") {
      await putRecent({ ...entry, sentAt: Date.now() });
      recentHint.hidden = false;
      setStatus(SENT);
      await renderRecent();
      return;
    }
    closeRecent();
    showFallback({ id: `recent-${entry.id}`, attempts: 1, payload: entry.payload });
  } catch (error) {
    const outcome = classifySendError(error, { online: navigator.onLine });
    if (outcome === "unconfirmed") {
      await putRecent({ ...entry, sentAt: Date.now() });
      recentHint.hidden = false;
      setStatus(SENT);
      await renderRecent();
      return;
    }
    if (outcome === "offline") {
      setStatus(QUEUED);
      return;
    }
    closeRecent();
    showFallback({ id: `recent-${entry.id}`, attempts: 1, payload: entry.payload });
  } finally {
    setBusy(false);
  }
}

async function onRecentShare(entry) {
  const result = await shareRequest({
    text: (entry.payload && entry.payload.request_text) || "",
    files: filesFromPayload(entry.payload || {}),
    copyOnFailure: false,
  });
  if (result.cancelled) return;
  if (!result.ok) {
    setStatus("Couldn't open the share sheet.");
    return;
  }
  setStatus(shareStatus(result.call, result.hadFiles));
}

async function onRecentDelete(entry) {
  await deleteRecent(entry.id);
  await renderRecent();
}

async function errorDetail(response, key) {
  try {
    const text = (await response.clone().text()).trim().replace(/\s+/g, " ");
    if (!text || text.length > 120 || (key && text.includes(key))) return "";
    return text;
  } catch {
    return "";
  }
}

function messageFor(classified, detail) {
  if (classified.outcome === "sent" || classified.outcome === "unconfirmed") return SENT;
  if (classified.outcome === "too_large") return REJECTED_SIZE;
  if (detail) return `Couldn’t send (${classified.status}): ${detail}.`;
  return `Couldn’t send (${classified.status}).`;
}

function reachError(error) {
  if (!error || !error.message || error.message === "Failed to fetch") return "Couldn’t reach the processing URL.";
  return error.message;
}

async function syncOutbox(before, after) {
  const kept = new Set(after.map((job) => job.id));
  for (const job of before) {
    if (!kept.has(job.id)) await deleteOutboxJob(job.id);
  }
  for (const job of after) {
    const previous = before.find((item) => item.id === job.id);
    if (!previous || previous.hold !== job.hold || previous.attempts !== job.attempts || previous.needsFallback !== job.needsFallback) {
      await putOutboxJob(job);
    }
  }
}

async function flushOutbox() {
  if (busy) return;
  const settings = currentSettings();
  if (!navigator.onLine || !settingsComplete(settings.url, settings.key)) {
    await refreshBadge();
    return;
  }
  let jobs;
  try {
    jobs = await listOutbox();
  } catch {
    return;
  }
  if (!jobs.length) {
    await refreshBadge();
    return;
  }
  setBusy(true);
  setStatus("Sending…");
  try {
    const flushed = await flushQueue(jobs, {
      online: true,
      hasSettings: true,
      send: (job) => postJson(settings.url, settings.key, job.payload),
    });
    await syncOutbox(jobs, flushed.jobs);
    for (const item of flushed.results) {
      if (item.outcome === "unconfirmed" && item.payload) await noteUnconfirmed(item.payload);
    }
    if (flushed.sheetJob) {
      showFallback(flushed.sheetJob);
      return;
    }
    const failed = flushed.results.some((item) => item.outcome !== "sent" && item.outcome !== "unconfirmed");
    const sent = flushed.results.some((item) => item.outcome === "sent" || item.outcome === "unconfirmed");
    if (failed) {
      setStatus("Couldn't send. It will try again.");
      return;
    }
    if (sent) setStatus(SENT);
  } catch (error) {
    setStatus(reachError(error));
  } finally {
    setBusy(false);
    await refreshBadge();
  }
}

async function onProcess() {
  if (busy) return;
  const settings = currentSettings();
  if (!settingsComplete(settings.url, settings.key)) {
    showSettings(NEED_SETTINGS);
    return;
  }
  setBusy(true);
  setStatus("Sending…");
  try {
    const built = await buildCurrentNotePayload();
    if (built.empty) {
      setStatus(fileReadError || EMPTY_SEND);
      return;
    }
    if (built.tooLarge) {
      setStatus(TOO_BIG);
      showFallback({
        id: "live",
        live: true,
        attempts: 1,
        payload: built.payload,
      });
      return;
    }
    const plan = deliveryPlan({
      online: navigator.onLine,
      payloadBytes: payloadByteLength(built.payload),
    });
    if (plan === "too_large") {
      const decided = resolveJob(createJob(built.payload), { outcome: "too_large", fromUser: true });
      await putOutboxJob(decided.job);
      clearAttachments();
      showFallback(decided.job);
      return;
    }
    if (plan === "queue") {
      await putOutboxJob(createJob(built.payload));
      clearAttachments();
      setStatus(QUEUED);
      return;
    }
    let response;
    try {
      response = await postJson(settings.url, settings.key, built.payload);
    } catch (error) {
      const outcome = classifySendError(error, { online: navigator.onLine });
      if (outcome === "offline") {
        await putOutboxJob(createJob(built.payload));
        clearAttachments();
        setStatus(QUEUED);
        return;
      }
      if (outcome === "unconfirmed") {
        clearAttachments();
        await noteUnconfirmed(built.payload);
        return;
      }
      await rememberFailure(built.payload, outcome);
      return;
    }
    const classified = classifyHttpResult(response);
    if (classified.outcome === "sent" || classified.outcome === "unconfirmed") {
      clearAttachments();
      if (classified.outcome === "unconfirmed") await noteUnconfirmed(built.payload);
      else setStatus(SENT);
      return;
    }
    await rememberFailure(built.payload, classified.outcome);
  } catch (error) {
    setStatus(reachError(error));
  } finally {
    setBusy(false);
    await refreshBadge();
  }
}

async function onTestConnection() {
  const settings = currentSettings();
  if (!settingsComplete(settings.url, settings.key)) {
    settingsStatus.textContent = NEED_SETTINGS;
    return;
  }
  if (!navigator.onLine) {
    settingsStatus.textContent = "You’re offline, so the connection can’t be tested.";
    return;
  }
  testConnectionButton.disabled = true;
  settingsStatus.textContent = "Testing…";
  try {
    const response = await postJson(settings.url, settings.key, buildPingPayload());
    const classified = classifyHttpResult(response);
    if (classified.outcome === "sent") settingsStatus.textContent = "Connection works.";
    else if (classified.outcome === "unconfirmed") settingsStatus.textContent = TEST_SENT;
    else if (classified.outcome === "too_large") settingsStatus.textContent = "The server rejected the test (413).";
    else {
      const detail = await errorDetail(response, settings.key);
      settingsStatus.textContent = detail
        ? `The server returned ${classified.status}: ${detail}.`
        : `The server returned ${classified.status}.`;
    }
  } catch (error) {
    const outcome = classifySendError(error, { online: navigator.onLine });
    if (outcome === "unconfirmed") settingsStatus.textContent = TEST_SENT;
    else if (outcome === "timeout") settingsStatus.textContent = "The test timed out.";
    else if (outcome === "offline") settingsStatus.textContent = "You’re offline, so the connection can’t be tested.";
    else settingsStatus.textContent = reachError(error);
  } finally {
    testConnectionButton.disabled = false;
  }
}

form.addEventListener("submit", (event) => event.preventDefault());

form.addEventListener("input", () => {
  updateFolder();
  remember();
  if (statusEl.textContent && statusEl.textContent !== "Reading the file…") setStatus("");
  updateSubmitEnabled();
});

form.addEventListener("change", () => {
  updateFolder();
  remember();
});

pasteInput.addEventListener("input", () => {
  persistPaste();
  growPaste();
  updateSubmitEnabled();
});

fileInput.addEventListener("change", () => {
  onFilesChosen();
});

clearFileButton.addEventListener("click", () => {
  const previousError = fileReadError;
  selectedFiles = [];
  fileReadError = "";
  fileGeneration += 1;
  fileInput.value = "";
  putFileDraft([]).catch(() => {
    // The field is already clear.
  });
  updateFileLabel();
  updateSubmitEnabled();
  if (statusEl.textContent === "Reading the file…" || statusEl.textContent === previousError) setStatus("");
});

processButton.addEventListener("click", () => {
  onProcess();
});
openSettingsButton.addEventListener("click", () => {
  showSettings("");
});
recentHint.addEventListener("click", () => {
  showRecent("main");
});
openRecentSettingsButton.addEventListener("click", () => {
  showRecent("settings");
});
closeRecentButton.addEventListener("click", closeRecent);
openQueueButton.addEventListener("click", () => {
  openQueuedFallback();
});
fallbackShareButton.addEventListener("click", () => {
  onFallbackShare();
});
fallbackCopyButton.addEventListener("click", () => {
  onFallbackCopy();
});
fallbackRetryButton.addEventListener("click", () => {
  onFallbackRetry();
});
fallbackDeleteButton.addEventListener("click", () => {
  onFallbackDelete();
});
fallbackCloseButton.addEventListener("click", () => {
  hideFallback();
});
closeSettingsButton.addEventListener("click", closeSettings);
testConnectionButton.addEventListener("click", () => {
  onTestConnection();
});
forgetSettingsButton.addEventListener("click", forgetSettings);
processingUrl.addEventListener("input", persistSettings);
processingKey.addEventListener("input", persistSettings);
processingUrl.addEventListener("change", persistSettings);
processingKey.addEventListener("change", persistSettings);
dismissHintButton.addEventListener("click", () => {
  installHint.hidden = true;
  try {
    localStorage.setItem(HINT_KEY, "1");
  } catch {
    // The hint stays closed until the next visit.
  }
});
window.addEventListener("online", () => {
  updateOfflineNote();
  flushOutbox();
});
window.addEventListener("offline", updateOfflineNote);

pasteInput.value = loadPaste();
growPaste();
writeState(mergeState(loadSaved()));
updateFolder();
updateFileLabel();
updateSubmitEnabled();
updateOfflineNote();
const draftLoad = readFileDraft()
  .then((files) => {
    if (selectedFiles.length || readingFiles || !files.length) return;
    selectedFiles = files;
    updateFileLabel();
    updateSubmitEnabled();
  })
  .catch(() => {
    // A failed draft read still leaves paste text and a new file pick working.
  });
loadSettings();
installHint.hidden = !(isIos() && !isStandalone() && !loadHintDismissed());
refreshBadge().then(() => flushOutbox());
refreshRecentHint();

if ("serviceWorker" in navigator) {
  const hadController = Boolean(navigator.serviceWorker.controller);
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (hadController) window.location.reload();
  });
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js", { scope: "./", updateViaCache: "none" }).catch(() => {
      // The page still works online if registration fails. Offline needs a successful install.
    });
  });
}
