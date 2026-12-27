// Helpers used by both the student lab and the owner dashboard.
export const POINTS = { Easy: 10, Medium: 20, Hard: 30 };
// Challenge problems are worth double.
export const pointsFor = q => (POINTS[q?.difficulty] || 10) * (q?.track === "challenge" ? 2 : 1);
export const TRACKS = { beginner: "Beginner", challenge: "Challenges" };

export function escapeHtml(text) {
  return String(text ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;" }[c]));
}

// Questions made before version 2 stored line breaks as the two characters "\n".
// Newer questions keep real line breaks, so a "\n" inside student code is left alone.
function decodeOld(value) {
  const text = String(value ?? "").replace(/\r\n/g, "\n");
  return text.includes("\n") ? text : text.replace(/\\r\\n|\\n/g, "\n").replace(/\\t/g, "\t");
}

export function normaliseQuestion(q) {
  const read = q.v >= 2 ? value => String(value ?? "").replace(/\r\n/g, "\n") : decodeOld;
  const tests = Array.isArray(q.tests) && q.tests.length
    ? q.tests.map(t => ({ input: String(t.input ?? ""), expected: String(t.expected ?? ""), hidden: Boolean(t.hidden) }))
    : q.expectedOutput ? [{ input: "", expected: read(q.expectedOutput), hidden: false }] : [];
  return {
    ...q,
    v: q.v || 1,
    title: String(q.title ?? q.qid),
    topic: String(q.topic ?? "Other"),
    difficulty: POINTS[q.difficulty] ? q.difficulty : "Easy",
    track: TRACKS[q.track] ? q.track : "beginner",
    description: read(q.description),
    inputFormat: String(q.inputFormat ?? ""),
    outputFormat: String(q.outputFormat ?? ""),
    explanation: String(q.explanation ?? ""),
    example: read(q.example),
    starterCode: read(q.starterCode),
    constraints: Array.isArray(q.constraints) ? q.constraints : [],
    hints: Array.isArray(q.hints) ? q.hints : [],
    tests
  };
}

export function sortQuestions(list) {
  const made = q => q.createdAt?.toMillis?.() ?? 0;
  return [...list].sort((a, b) => (a.order ?? 1e6) - (b.order ?? 1e6) || made(a) - made(b) || a.qid.localeCompare(b.qid));
}

const ALLOWED = new Set(["P", "CODE", "PRE", "B", "STRONG", "I", "EM", "UL", "OL", "LI", "BR", "SUP", "SUB"]);

/** Question text may use basic HTML. Everything else is shown as plain text. */
export function safeHtml(html) {
  const source = new DOMParser().parseFromString(String(html ?? ""), "text/html").body;
  const out = document.createElement("div");
  (function copy(from, to) {
    for (const node of from.childNodes) {
      if (node.nodeType === Node.TEXT_NODE) to.append(node.textContent);
      else if (node.nodeType === Node.ELEMENT_NODE && !["SCRIPT", "STYLE"].includes(node.tagName)) {
        const target = ALLOWED.has(node.tagName) ? to.appendChild(document.createElement(node.tagName)) : to;
        copy(node, target);
      }
    }
  })(source, out);
  return out.innerHTML;
}

/** Spaces at line ends and blank lines at the end don't matter when judging. */
export const tidyOutput = text => String(text ?? "").replace(/\r\n/g, "\n").split("\n").map(l => l.trimEnd()).join("\n").trimEnd();

export function toDate(value) {
  if (!value) return null;
  const date = value?.toDate ? value.toDate() : new Date(value);
  return isNaN(date) ? null : date;
}

export function formatDate(value) {
  const date = toDate(value);
  return date ? date.toLocaleString([], { dateStyle: "medium", timeStyle: "short" }) : "—";
}

export function formatSeconds(seconds) {
  const total = Math.max(0, Math.floor(seconds));
  const pad = n => String(n).padStart(2, "0");
  const h = Math.floor(total / 3600);
  return `${h ? `${pad(h)}:` : ""}${pad(Math.floor((total % 3600) / 60))}:${pad(total % 60)}`;
}

export function contestState(contest, now = Date.now()) {
  if (now < contest.startAt) return "upcoming";
  return now < contest.endAt ? "live" : "ended";
}
