import {
  DEFAULTS,
  SHOW_REQUEST_KEY,
  STORAGE_KEY,
  buildRequest,
  buildSharePayload,
  mergeState,
  persistedSlice,
  resolveShareCall,
  showRequestPreference,
} from "./request.js";

const form = document.querySelector("#form");
const preview = document.querySelector("#preview");
const statusEl = document.querySelector("#status");
const fileInput = document.querySelector("#file");
const fileName = document.querySelector("#file-name");
const clearFileButton = document.querySelector("#clear-file");
const folderField = document.querySelector("#apple-folder-field");
const shareButton = document.querySelector("#share");
const copyButton = document.querySelector("#copy");
const resetButton = document.querySelector("#reset");
const processButton = document.querySelector("#process");
const toggleRequestButton = document.querySelector("#toggle-request");
const offlineNote = document.querySelector("#offline-note");
const openNoteWrap = document.querySelector("#open-note-wrap");
const installHint = document.querySelector("#install-hint");
const dismissHintButton = document.querySelector("#dismiss-hint");

const FILE_EMPTY = "No file selected. Included when you Process or Share.";
const HINT_KEY = "note-taker-request:install-hint";
const SHARE_TITLE = "Note Taker Request";

/** @type {File[]} */
let selectedFiles = [];
let copyTimer = 0;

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

function updateFileLabel() {
  if (selectedFiles.length) {
    fileName.textContent = selectedFiles.map((file) => file.name).join(", ");
    clearFileButton.hidden = false;
  } else {
    fileName.textContent = FILE_EMPTY;
    clearFileButton.hidden = true;
  }
}

function currentPayload() {
  return buildSharePayload({
    title: SHARE_TITLE,
    text: preview.textContent,
    files: selectedFiles,
  });
}

function applyShowRequest(show) {
  preview.hidden = !show;
  toggleRequestButton.textContent = show ? "Hide request" : "Show request";
  toggleRequestButton.setAttribute("aria-expanded", show ? "true" : "false");
}

function loadShowRequest() {
  try {
    return localStorage.getItem(SHOW_REQUEST_KEY);
  } catch {
    return null;
  }
}

function persistShowRequest(show) {
  try {
    localStorage.setItem(SHOW_REQUEST_KEY, show ? "1" : "0");
  } catch {
    // The panel still toggles for this visit.
  }
}

function updateOfflineNote() {
  offlineNote.hidden = navigator.onLine;
}

function showOpenNote(show) {
  openNoteWrap.hidden = !show;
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

function render() {
  const next = buildRequest(readState());
  if (preview.textContent === next) return;
  const scroll = preview.scrollTop;
  preview.textContent = next;
  preview.scrollTop = scroll;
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

function clearSaved() {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Ignore storage failures and still reset the form.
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

function showCopied(message = "Copied to clipboard.") {
  copyButton.textContent = "Copied";
  setStatus(message);
  window.clearTimeout(copyTimer);
  copyTimer = window.setTimeout(() => {
    copyButton.textContent = "Copy";
  }, 2000);
}

async function onCopy() {
  const ok = await copyText(preview.textContent);
  if (ok) showCopied();
  else setStatus("Couldn’t copy. Select the request and copy it manually.");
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

async function shareRequest() {
  const text = preview.textContent;
  const payload = currentPayload();
  if (typeof navigator.share !== "function") {
    return { ok: false, copied: await copyText(text), cancelled: false, reason: "unavailable" };
  }
  const call = resolveShareCall(
    payload,
    typeof navigator.canShare === "function" ? (data) => navigator.canShare(data) : undefined,
  );
  try {
    await navigator.share(call);
    return { ok: true, call, hadFiles: selectedFiles.length > 0, cancelled: false, copied: false };
  } catch (error) {
    if (error && error.name === "AbortError") {
      return { ok: false, cancelled: true, copied: false };
    }
    return { ok: false, cancelled: false, copied: await copyText(text), reason: "failed" };
  }
}

async function onShare() {
  const result = await shareRequest();
  if (result.cancelled) return;
  if (result.ok) {
    setStatus(shareStatus(result.call, result.hadFiles));
    return;
  }
  if (result.reason === "failed") {
    if (result.copied) showCopied("Couldn’t open the share sheet. Copied the request instead.");
    else setStatus("Couldn’t share the request.");
    return;
  }
  if (result.copied) showCopied("Sharing isn’t available in this browser. Copied the request instead.");
  else setStatus("Sharing isn’t available in this browser.");
}

async function onProcess() {
  const result = await shareRequest();
  if (result.cancelled) return;
  if (result.ok) {
    showOpenNote(false);
    const shared = shareStatus(result.call, result.hadFiles);
    setStatus(`${shared} Choose Note Taker in the share sheet.`);
    return;
  }
  showOpenNote(true);
  if (result.copied) setStatus("Copied the request. If that didn’t open Note Taker, try the link below.");
  else setStatus("Couldn’t share the request. You can try Open Note Taker.");
}

function onReset() {
  clearSaved();
  selectedFiles = [];
  fileInput.value = "";
  writeState(DEFAULTS);
  updateFileLabel();
  updateFolder();
  render();
  copyButton.textContent = "Copy";
  showOpenNote(false);
  setStatus("Reset to defaults.");
}

form.addEventListener("submit", (event) => event.preventDefault());

form.addEventListener("input", () => {
  updateFolder();
  render();
  remember();
  if (statusEl.textContent) setStatus("");
});

form.addEventListener("change", () => {
  updateFolder();
  render();
  remember();
});

fileInput.addEventListener("change", () => {
  selectedFiles = fileInput.files ? [...fileInput.files] : [];
  updateFileLabel();
});

clearFileButton.addEventListener("click", () => {
  selectedFiles = [];
  fileInput.value = "";
  updateFileLabel();
});

toggleRequestButton.addEventListener("click", () => {
  const show = preview.hidden;
  applyShowRequest(show);
  persistShowRequest(show);
});

shareButton.addEventListener("click", () => {
  onShare();
});
copyButton.addEventListener("click", () => {
  onCopy();
});
processButton.addEventListener("click", () => {
  onProcess();
});
resetButton.addEventListener("click", onReset);
dismissHintButton.addEventListener("click", () => {
  installHint.hidden = true;
  try {
    localStorage.setItem(HINT_KEY, "1");
  } catch {
    // The hint stays closed until the next visit.
  }
});
window.addEventListener("online", updateOfflineNote);
window.addEventListener("offline", updateOfflineNote);

writeState(mergeState(loadSaved()));
updateFolder();
updateFileLabel();
render();
applyShowRequest(showRequestPreference(loadShowRequest()));
updateOfflineNote();
installHint.hidden = !(isIos() && !isStandalone() && !loadHintDismissed());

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
