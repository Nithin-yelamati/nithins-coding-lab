import {
  startAnonymousSession, getSavedSession, clearSession,
  recordParticipantEvent, recordQuestion, getQuestions, isFirebaseReady
} from "../firebase/firebase-service.js";

const els = {
  name: document.querySelector("#studentName"),
  list: document.querySelector("#problemList"),
  filters: document.querySelector("#topicFilters"),
  title: document.querySelector("#problemTitle"),
  difficulty: document.querySelector("#problemDifficulty"),
  topic: document.querySelector("#problemTopic"),
  description: document.querySelector("#problemDescription"),
  example: document.querySelector("#exampleBlock"),
  constraints: document.querySelector("#constraintsBlock"),
  editor: document.querySelector("#codeEditor"),
  output: document.querySelector("#output"),
  status: document.querySelector("#executionStatus"),
  progressText: document.querySelector("#progressText"),
  progressBar: document.querySelector("#progressBar"),
  toast: document.querySelector("#toast")
};

let questions = [];
let current = null;
let session = null;
let attempts = {};
let filter = "All";
let pyodide = null;


function displayText(value, fallback = "") {
  if (value == null || value === "") return fallback;
  return String(value)
    .replace(/\r\n/g, "\n")
    .replace(/\\r\\n/g, "\n")
    .replace(/\\n/g, "\n")
    .replace(/\\t/g, "\t");
}

const starter = q => displayText(q.starterCode, "# Write your solution here\n");

function toast(message) {
  els.toast.textContent = message;
  els.toast.classList.add("show");
  setTimeout(() => els.toast.classList.remove("show"), 2200);
}

async function loadQuestions() {
  questions = await getQuestions();
  if (!questions.length) {
    questions = await fetch("../data/questions.json").then(r => r.json());
  }
  renderFilters();
  renderList();
  selectQuestion(questions[0]?.qid);
}

function renderFilters() {
  const topics = ["All", ...new Set(questions.map(q => q.topic))];
  els.filters.innerHTML = topics.map(t =>
    `<button class="filter-btn ${t === filter ? "active" : ""}" data-topic="${t}">${t}</button>`
  ).join("");
  els.filters.querySelectorAll("button").forEach(btn => btn.addEventListener("click", () => {
    filter = btn.dataset.topic; renderFilters(); renderList();
  }));
}

function renderList() {
  const visible = filter === "All" ? questions : questions.filter(q => q.topic === filter);
  els.list.innerHTML = visible.map((q, i) => {
    const done = attempts[q.qid]?.solved;
    return `<button class="problem-item ${current?.qid === q.qid ? "active" : ""}" data-qid="${q.qid}">
      <span class="problem-number">${String(i + 1).padStart(2, "0")}</span>
      <span class="problem-item-main"><strong>${q.title}</strong><small>${q.difficulty} · ${q.topic}</small></span>
      <span class="status-icon">${done ? "✓" : ""}</span>
    </button>`;
  }).join("");
  els.list.querySelectorAll(".problem-item").forEach(btn =>
    btn.addEventListener("click", () => selectQuestion(btn.dataset.qid))
  );
  updateProgress();
}

async function selectQuestion(qid) {
  current = questions.find(q => q.qid === qid);
  if (!current) return;
  els.title.textContent = current.title;
  els.difficulty.textContent = current.difficulty;
  els.difficulty.className = `difficulty ${current.difficulty.toLowerCase()}`;
  els.topic.textContent = current.topic;
  els.description.innerHTML = displayText(current.description);
  els.example.textContent = displayText(current.example, "No example provided.");
  els.constraints.innerHTML = (current.constraints || []).map(c => `<li>${c}</li>`).join("");
  els.editor.value = attempts[qid]?.code || starter(current);
  els.output.textContent = "";
  els.status.textContent = "Ready";
  renderList();
  await recordQuestion(session.uid, qid, { opened: true, ...(attempts[qid] || {}) });
}

function updateProgress() {
  const solved = Object.values(attempts).filter(x => x.solved).length;
  const total = questions.length;
  els.progressText.textContent = `${solved}/${total}`;
  els.progressBar.style.width = total ? `${(solved / total) * 100}%` : "0%";
}

async function ensurePyodide() {
  if (pyodide) return pyodide;
  els.status.textContent = "Loading Python…";
  const script = document.createElement("script");
  script.src = "https://cdn.jsdelivr.net/pyodide/v0.28.2/full/pyodide.js";
  document.head.appendChild(script);
  await new Promise((resolve, reject) => { script.onload = resolve; script.onerror = reject; });
  pyodide = await window.loadPyodide();
  return pyodide;
}

async function runPython(submissionMode = false) {
  if (!current) return;
  const code = els.editor.value;
  els.status.textContent = "Running…";
  els.output.textContent = "";
  try {
    const engine = await ensurePyodide();
    await engine.runPythonAsync(`
import sys, io, contextlib
_output = io.StringIO()
`);
    const wrapped = `
import sys, io, contextlib, traceback
_output = io.StringIO()
try:
    with contextlib.redirect_stdout(_output):
${code.split("\n").map(line => "        " + line).join("\n")}
except Exception:
    traceback.print_exc(file=_output)
_output.getvalue()
`;
    const result = await engine.runPythonAsync(wrapped);
    els.output.textContent = String(result ?? "").trim() || "(No output)";
    const error = /Traceback|Error:/.test(els.output.textContent);
    els.status.textContent = error ? "Execution error" : "Executed";
    attempts[current.qid] = { ...(attempts[current.qid] || {}), code, attempts: (attempts[current.qid]?.attempts || 0) + 1, lastAttempt: new Date().toISOString() };
    if (submissionMode) {
      // Client-side demo judging: compare normalized stdout when an expected output is supplied.
      const expected = current.expectedOutput?.trim();
      const actual = els.output.textContent.trim();
      const solved = Boolean(expected) && actual === expected;
      attempts[current.qid].solved = solved;
      attempts[current.qid].lastResult = solved ? "accepted" : "wrong";
      await recordQuestion(session.uid, current.qid, attempts[current.qid]);
      await syncParticipant();
      renderList();
      toast(solved ? "Accepted — problem solved." : "Submission recorded. Try again.");
    } else {
      await recordQuestion(session.uid, current.qid, attempts[current.qid]);
      await syncParticipant();
    }
  } catch (error) {
    console.error(error);
    els.output.textContent = error.message || String(error);
    els.status.textContent = "Could not run";
  }
}

async function syncParticipant() {
  const solved = Object.values(attempts).filter(x => x.solved).length;
  const totalAttempts = Object.values(attempts).reduce((sum, x) => sum + (x.attempts || 0), 0);
  await recordParticipantEvent(session.uid, {
    name: session.name, solved, attempts: totalAttempts,
    completion: questions.length ? Math.round((solved / questions.length) * 100) : 0
  });
}

document.querySelector("#runCode").addEventListener("click", () => runPython(false));
document.querySelector("#submitCode").addEventListener("click", () => runPython(true));
document.querySelector("#resetCode").addEventListener("click", () => {
  if (current) els.editor.value = starter(current);
});
document.querySelector("#resetSession").addEventListener("click", () => {
  if (confirm("Start a new participant session on this browser?")) {
    clearSession(); location.href = "../";
  }
});

session = getSavedSession();
if (!session) {
  window.location.href = "../";
} else {
  session = await startAnonymousSession(session.name);
  els.name.textContent = session.name;
  await loadQuestions();
  await syncParticipant();
}
