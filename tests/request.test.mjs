import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULTS,
  OPTIONS,
  PERSISTED_KEYS,
  buildRequest,
  buildSharePayload,
  mergeState,
  resolveShareCall,
  showRequestPreference,
} from "../request.js";

const DEFAULT_TEXT = `NOTE TAKER REQUEST

INPUT
- Source: the file attached to this message
- Type: Auto-detect
- Language: Auto-detect

PROCESSING
- Transcript: Clean
- Speaker labels: Yes
- Timestamps: None
- Summary style: Bullets
- Summary length: Short
- Extract: action items, decisions, open questions, key dates, people mentioned
- Priority on action items: No
- Translate to: None

OUTPUT
- Format: Apple Note
- Apple Notes folder: Note Taker
- Attach full transcript: No
- Deliver to: This chat

FOLLOW-UP (ask me first)
- Draft emails to attendees: No
- Add deadlines to calendar or reminders: No
- Save to memory for later search: Yes
`;

test("Pages is an input type and is written into the request", () => {
  assert.ok(OPTIONS.type.includes("Pages"));
  const text = buildRequest({ type: "Pages", source: "Notes.pages" });
  assert.match(text, /^- Type: Pages$/m);
  assert.match(text, /^- Source: Notes\.pages$/m);
  assert.equal(mergeState({ type: "Pages" }).type, "Pages");
});

test("defaults match the request template", () => {
  assert.equal(buildRequest(DEFAULTS), DEFAULT_TEXT);
});

test("a typed source replaces the attached-file phrase", () => {
  const text = buildRequest({ source: "  https://example.com/standup.m4a  " });
  assert.match(text, /^- Source: https:\/\/example.com\/standup\.m4a$/m);
  assert.doesNotMatch(text, /the file attached to this message/);
});

test("blank source and whitespace-only source use the attached-file phrase", () => {
  for (const source of ["", "   ", "\n"]) {
    assert.match(buildRequest({ source }), /^- Source: the file attached to this message$/m);
  }
});

test("optional text is omitted until it is filled", () => {
  const empty = buildRequest({});
  assert.doesNotMatch(empty, /Date recorded|Speakers:|Context:|Tags:|Skip or keep private|File name:/);

  const filled = buildRequest({
    dateRecorded: "2026-12-15",
    speakers: "Alex, Jordan",
    context: "Weekly planning\nBudget only",
    tags: "planning, q4",
    skipOrPrivate: "salary numbers",
    fileName: "2026-12-15 - Planning",
  });
  assert.match(filled, /^- Date recorded: 2026-12-15$/m);
  assert.match(filled, /^- Speakers: Alex, Jordan$/m);
  assert.match(filled, /^- Context: Weekly planning\n {2}Budget only$/m);
  assert.match(filled, /^- Tags: planning, q4$/m);
  assert.match(filled, /^- Skip or keep private: salary numbers$/m);
  assert.match(filled, /^- File name: 2026-12-15 - Planning$/m);
});

test("Apple Notes folder is included only for Apple Note", () => {
  assert.match(buildRequest({ format: "Apple Note", appleNotesFolder: "Meetings" }), /^- Apple Notes folder: Meetings$/m);
  assert.match(buildRequest({ format: "Apple Note", appleNotesFolder: "  " }), /^- Apple Notes folder: Note Taker$/m);
  const word = buildRequest({ format: "Word (.docx)", appleNotesFolder: "Meetings" });
  assert.match(word, /^- Format: Word \(\.docx\)$/m);
  assert.doesNotMatch(word, /Apple Notes folder/);
});

test("extract list follows the toggles", () => {
  const text = buildRequest({
    extractActionItems: true,
    extractDecisions: false,
    extractOpenQuestions: false,
    extractKeyDates: true,
    extractPeople: false,
    priorityOnActionItems: true,
  });
  assert.match(text, /^- Extract: action items, key dates$/m);
  assert.match(text, /^- Priority on action items: Yes$/m);

  const none = buildRequest({
    extractActionItems: false,
    extractDecisions: false,
    extractOpenQuestions: false,
    extractKeyDates: false,
    extractPeople: false,
  });
  assert.match(none, /^- Extract: none$/m);
});

test("processing and follow-up choices are always written", () => {
  const text = buildRequest({
    transcript: "Verbatim",
    speakerLabels: false,
    timestamps: "Every 5 minutes",
    summaryStyle: "Executive (3 to 5 lines)",
    summaryLength: "Detailed",
    translateTo: "Russian",
    attachFullTranscript: true,
    deliverTo: "Email to me",
    draftEmails: true,
    addDeadlines: true,
    saveToMemory: false,
  });
  assert.match(text, /^- Transcript: Verbatim$/m);
  assert.match(text, /^- Speaker labels: No$/m);
  assert.match(text, /^- Timestamps: Every 5 minutes$/m);
  assert.match(text, /^- Summary style: Executive \(3 to 5 lines\)$/m);
  assert.match(text, /^- Summary length: Detailed$/m);
  assert.match(text, /^- Translate to: Russian$/m);
  assert.match(text, /^- Attach full transcript: Yes$/m);
  assert.match(text, /^- Deliver to: Email to me$/m);
  assert.match(text, /^- Draft emails to attendees: Yes$/m);
  assert.match(text, /^- Add deadlines to calendar or reminders: Yes$/m);
  assert.match(text, /^- Save to memory for later search: No$/m);
});

test("saved preferences do not restore ephemeral fields", () => {
  const state = mergeState({
    source: "secret-link",
    dateRecorded: "2026-01-01",
    speakers: "Pat",
    context: "keep this out",
    type: "PDF",
    format: "Markdown",
    saveToMemory: false,
    fileName: "2026-12-15 - Topic",
  });
  assert.equal(state.source, "");
  assert.equal(state.dateRecorded, "");
  assert.equal(state.speakers, "");
  assert.equal(state.context, "");
  assert.equal(state.type, "PDF");
  assert.equal(state.format, "Markdown");
  assert.equal(state.saveToMemory, false);
  assert.equal(state.fileName, "2026-12-15 - Topic");
  assert.equal(state.speakerLabels, true);
});

test("corrupt saved values fall back to defaults", () => {
  const state = mergeState({
    type: "Carrier pigeon",
    transcript: 12,
    speakerLabels: "false",
    format: "Markdown",
  });
  assert.equal(state.type, DEFAULTS.type);
  assert.equal(state.transcript, DEFAULTS.transcript);
  assert.equal(state.speakerLabels, DEFAULTS.speakerLabels);
  assert.equal(state.format, "Markdown");
});

test("ephemeral fields are not in the persisted key list", () => {
  for (const key of ["source", "dateRecorded", "speakers", "context"]) {
    assert.equal(PERSISTED_KEYS.includes(key), false);
  }
});

test("the request panel stays hidden until the saved choice says to show it", () => {
  assert.equal(showRequestPreference(null), false);
  assert.equal(showRequestPreference(undefined), false);
  assert.equal(showRequestPreference(""), false);
  assert.equal(showRequestPreference("0"), false);
  assert.equal(showRequestPreference("false"), false);
  assert.equal(showRequestPreference(false), false);
  assert.equal(showRequestPreference("1"), true);
  assert.equal(showRequestPreference("true"), true);
  assert.equal(showRequestPreference(true), true);
});

test("share payload keeps files only when canShare accepts them", () => {
  const audio = { name: "standup.m4a" };
  const notes = { name: "notes.txt" };
  const text = buildRequest({ source: "standup.m4a" });
  const payload = buildSharePayload({ text, files: [audio, null, notes] });
  assert.equal(payload.title, "Note Taker Request");
  assert.match(payload.text, /NOTE TAKER REQUEST/);
  assert.deepEqual(payload.files, [audio, notes]);

  const accepted = [];
  const withFiles = resolveShareCall(payload, (data) => {
    accepted.push(data);
    return Array.isArray(data.files) && data.files.length === 2;
  });
  assert.deepEqual(accepted, [{ files: [audio, notes] }]);
  assert.deepEqual(withFiles.files, [audio, notes]);
  assert.equal(withFiles.text, text);

  const textOnly = resolveShareCall(payload, () => false);
  assert.equal(textOnly.files, undefined);
  assert.equal(textOnly.text, text);

  const noFiles = resolveShareCall(buildSharePayload({ text, files: [] }), () => true);
  assert.equal(noFiles.files, undefined);
  assert.equal(resolveShareCall(payload).files, undefined);
});
