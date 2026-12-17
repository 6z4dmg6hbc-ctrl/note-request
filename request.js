/**
 * Pure builder for the plain-text Note Taker request.
 * Blank optional text is omitted. Selects and toggles are always written,
 * because they are choices rather than empty fields.
 */

export const STORAGE_KEY = "note-taker-request:v1";

export const OPTIONS = {
  type: ["Auto-detect", "Audio", "Video", "Text", "PDF", "Pages", "Image", "Handwritten", "Email"],
  language: ["Auto-detect", "English", "Russian", "Mixed English and Russian"],
  transcript: ["Clean", "Verbatim", "None"],
  timestamps: ["None", "Every speaker turn", "Every 5 minutes"],
  summaryStyle: ["Bullets", "Narrative", "By topic", "Executive (3 to 5 lines)"],
  summaryLength: ["Short", "Medium", "Detailed"],
  translateTo: ["None", "English", "Russian"],
  format: ["Apple Note", "Word (.docx)", "PDF", "Markdown", "Plain text", "Google Doc"],
  deliverTo: ["This chat", "Google Drive", "Email to me"],
};

export const DEFAULTS = {
  source: "",
  type: "Auto-detect",
  dateRecorded: "",
  language: "Auto-detect",
  speakers: "",
  context: "",
  transcript: "Clean",
  speakerLabels: true,
  timestamps: "None",
  summaryStyle: "Bullets",
  summaryLength: "Short",
  extractActionItems: true,
  extractDecisions: true,
  extractOpenQuestions: true,
  extractKeyDates: true,
  extractPeople: true,
  priorityOnActionItems: false,
  translateTo: "None",
  tags: "",
  skipOrPrivate: "",
  format: "Apple Note",
  appleNotesFolder: "Note Taker",
  fileName: "",
  attachFullTranscript: false,
  deliverTo: "This chat",
  draftEmails: false,
  addDeadlines: false,
  saveToMemory: true,
};

/** Remembered across visits. Source, date, speakers, context, and the file are not. */
export const PERSISTED_KEYS = [
  "type",
  "language",
  "transcript",
  "speakerLabels",
  "timestamps",
  "summaryStyle",
  "summaryLength",
  "extractActionItems",
  "extractDecisions",
  "extractOpenQuestions",
  "extractKeyDates",
  "extractPeople",
  "priorityOnActionItems",
  "translateTo",
  "tags",
  "skipOrPrivate",
  "format",
  "appleNotesFolder",
  "fileName",
  "attachFullTranscript",
  "deliverTo",
  "draftEmails",
  "addDeadlines",
  "saveToMemory",
];

const EXTRACTS = [
  ["extractActionItems", "action items"],
  ["extractDecisions", "decisions"],
  ["extractOpenQuestions", "open questions"],
  ["extractKeyDates", "key dates"],
  ["extractPeople", "people mentioned"],
];

function filled(value) {
  return typeof value === "string" && value.trim().length > 0;
}

function formatValue(value) {
  const trimmed = String(value).trim();
  return trimmed.split(/\r?\n/).join("\n  ");
}

function line(label, value) {
  return `- ${label}: ${formatValue(value)}`;
}

function yesNo(value) {
  return value ? "Yes" : "No";
}

/**
 * @param {Partial<typeof DEFAULTS>} input
 * @returns {string}
 */
export function buildRequest(input) {
  const state = { ...DEFAULTS, ...input };

  const inputLines = [
    line("Source", filled(state.source) ? state.source : "the file attached to this message"),
    line("Type", state.type),
  ];
  if (filled(state.dateRecorded)) inputLines.push(line("Date recorded", state.dateRecorded));
  inputLines.push(line("Language", state.language));
  if (filled(state.speakers)) inputLines.push(line("Speakers", state.speakers));
  if (filled(state.context)) inputLines.push(line("Context", state.context));

  const extracted = EXTRACTS.filter(([key]) => state[key]).map(([, label]) => label);
  const processingLines = [
    line("Transcript", state.transcript),
    line("Speaker labels", yesNo(state.speakerLabels)),
    line("Timestamps", state.timestamps),
    line("Summary style", state.summaryStyle),
    line("Summary length", state.summaryLength),
    line("Extract", extracted.length ? extracted.join(", ") : "none"),
    line("Priority on action items", yesNo(state.priorityOnActionItems)),
    line("Translate to", state.translateTo),
  ];
  if (filled(state.tags)) processingLines.push(line("Tags", state.tags));
  if (filled(state.skipOrPrivate)) {
    processingLines.push(line("Skip or keep private", state.skipOrPrivate));
  }

  const outputLines = [line("Format", state.format)];
  if (state.format === "Apple Note") {
    outputLines.push(
      line("Apple Notes folder", filled(state.appleNotesFolder) ? state.appleNotesFolder : "Note Taker"),
    );
  }
  if (filled(state.fileName)) outputLines.push(line("File name", state.fileName));
  outputLines.push(line("Attach full transcript", yesNo(state.attachFullTranscript)));
  outputLines.push(line("Deliver to", state.deliverTo));

  const followLines = [
    line("Draft emails to attendees", yesNo(state.draftEmails)),
    line("Add deadlines to calendar or reminders", yesNo(state.addDeadlines)),
    line("Save to memory for later search", yesNo(state.saveToMemory)),
  ];

  return [
    "NOTE TAKER REQUEST",
    "",
    "INPUT",
    ...inputLines,
    "",
    "PROCESSING",
    ...processingLines,
    "",
    "OUTPUT",
    ...outputLines,
    "",
    "FOLLOW-UP (ask me first)",
    ...followLines,
    "",
  ].join("\n");
}

/**
 * Merge saved preferences over defaults. Ephemeral fields always start empty.
 * Unknown select values and non-boolean toggle values are ignored.
 * @param {unknown} saved
 */
export function mergeState(saved) {
  const state = {
    ...DEFAULTS,
    source: "",
    dateRecorded: "",
    speakers: "",
    context: "",
  };
  if (!saved || typeof saved !== "object") return state;

  for (const key of PERSISTED_KEYS) {
    const value = saved[key];
    if (typeof DEFAULTS[key] === "boolean") {
      if (typeof value === "boolean") state[key] = value;
      continue;
    }
    if (typeof value !== "string") continue;
    const allowed = OPTIONS[key];
    state[key] = allowed && !allowed.includes(value) ? DEFAULTS[key] : value;
  }
  return state;
}

/** @param {typeof DEFAULTS} state */
export function persistedSlice(state) {
  const slice = {};
  for (const key of PERSISTED_KEYS) slice[key] = state[key];
  return slice;
}

/** Separate from the form preferences so Reset does not forget this. */
export const SHOW_REQUEST_KEY = "note-taker-request:show-request";

/**
 * The request panel is hidden until the user has chosen to show it.
 * @param {unknown} stored
 */
export function showRequestPreference(stored) {
  return stored === true || stored === "1" || stored === "true";
}

/**
 * @param {{ title?: string, text?: string, files?: ArrayLike<unknown> }} input
 */
export function buildSharePayload(input = {}) {
  const payload = {
    title: input.title || "Note Taker Request",
    text: input.text ?? "",
  };
  const files = Array.isArray(input.files) ? input.files.filter(Boolean) : [];
  if (files.length) payload.files = files;
  return payload;
}

/**
 * Keep files only when canShare accepts `{ files }`. Otherwise share the text.
 * @param {{ title: string, text: string, files?: unknown[] }} payload
 * @param {(data: { files: unknown[] }) => boolean} [canShare]
 */
export function resolveShareCall(payload, canShare) {
  const textOnly = { title: payload.title, text: payload.text };
  if (!payload.files || payload.files.length === 0) return textOnly;
  if (typeof canShare === "function" && canShare({ files: payload.files })) {
    return { title: payload.title, text: payload.text, files: payload.files };
  }
  return textOnly;
}
