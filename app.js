import {
  DEFAULTS,
  STORAGE_KEY,
  buildRequest,
  mergeState,
  persistedSlice,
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

const FILE_EMPTY = "No file selected. Included only when you Share.";

/** @type {File | null} */
let selectedFile = null;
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
  if (selectedFile) {
    fileName.textContent = selectedFile.name;
    clearFileButton.hidden = false;
  } else {
    fileName.textContent = FILE_EMPTY;
    clearFileButton.hidden = true;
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

async function onShare() {
  const text = preview.textContent;
  const title = "Note Taker Request";
  if (typeof navigator.share !== "function") {
    const ok = await copyText(text);
    if (ok) showCopied("Sharing isn’t available in this browser. Copied the request instead.");
    else setStatus("Sharing isn’t available in this browser.");
    return;
  }

  try {
    if (selectedFile && typeof navigator.canShare === "function") {
      const withFile = { title, text, files: [selectedFile] };
      if (navigator.canShare(withFile)) {
        await navigator.share(withFile);
        setStatus(`Shared with ${selectedFile.name}.`);
        return;
      }
    }
    await navigator.share({ title, text });
    setStatus(
      selectedFile
        ? "Shared the request text. This browser couldn’t attach the file, so send it separately."
        : "Shared.",
    );
  } catch (error) {
    if (error && error.name === "AbortError") return;
    const ok = await copyText(text);
    if (ok) showCopied("Couldn’t open the share sheet. Copied the request instead.");
    else setStatus("Couldn’t share the request.");
  }
}

function onReset() {
  clearSaved();
  selectedFile = null;
  fileInput.value = "";
  writeState(DEFAULTS);
  updateFileLabel();
  updateFolder();
  render();
  copyButton.textContent = "Copy";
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
  selectedFile = fileInput.files && fileInput.files[0] ? fileInput.files[0] : null;
  updateFileLabel();
});

clearFileButton.addEventListener("click", () => {
  selectedFile = null;
  fileInput.value = "";
  updateFileLabel();
});

shareButton.addEventListener("click", () => {
  onShare();
});
copyButton.addEventListener("click", () => {
  onCopy();
});
resetButton.addEventListener("click", onReset);

writeState(mergeState(loadSaved()));
updateFolder();
updateFileLabel();
render();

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
