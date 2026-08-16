import {
  startAnonymousSession, getSavedSession, clearSession,
  recordParticipantEvent, recordQuestion, getQuestions, getParticipantQuestions
} from "../firebase/firebase-service.js";

const els = {
  name: document.querySelector("#studentName"),
  list: document.querySelector("#problemList"),
  filters: document.querySelector("#topicFilters"),
  search: document.querySelector("#problemSearch"),
  title: document.querySelector("#problemTitle"),
  difficulty: document.querySelector("#problemDifficulty"),
  topic: document.querySelector("#problemTopic"),
  description: document.querySelector("#problemDescription"),
  example: document.querySelector("#exampleBlock"),
  constraints: document.querySelector("#constraintsBlock"),
  editor: document.querySelector("#codeEditor"),
  customInput: document.querySelector("#customInput"),
  output: document.querySelector("#output"),
  status: document.querySelector("#executionStatus"),
  progressText: document.querySelector("#progressText"),
  progressBar: document.querySelector("#progressBar"),
  timer: document.querySelector("#problemTimer"),
  saveState: document.querySelector("#saveState"),
  toast: document.querySelector("#toast"),
  modal: document.querySelector("#progressModal"),
  progressSummary: document.querySelector("#progressSummary"),
  streakValue: document.querySelector("#streakValue"),
  streakHint: document.querySelector("#streakHint"),
  achievements: document.querySelector("#achievementList"),
  topicProgress: document.querySelector("#topicProgress")
};

let questions = [];
let current = null;
let session = null;
let attempts = {};
let filter = "All";
let searchTerm = "";
let pyodide = null;
let saveTimer = null;
let timerTick = null;
let activeTimer = { elapsed: 0, startedAt: null };
let timers = {};

const localKey = suffix => `ncl_${suffix}_${session?.uid || "guest"}`;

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

function loadLocalObject(key, fallback = {}) {
  try { return JSON.parse(localStorage.getItem(key) || JSON.stringify(fallback)); }
  catch { return fallback; }
}

function saveLocalObject(key, value) {
  localStorage.setItem(key, JSON.stringify(value));
}

function todayKey(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function markPracticeDay() {
  const key = localKey("streak");
  const data = loadLocalObject(key, { days: [] });
  const today = todayKey();
  if (!data.days.includes(today)) data.days.push(today);
  data.days = data.days.sort().slice(-120);
  saveLocalObject(key, data);
}

function calculateStreak() {
  const data = loadLocalObject(localKey("streak"), { days: [] });
  const days = new Set(data.days || []);
  let cursor = new Date();
  let streak = 0;
  while (days.has(todayKey(cursor))) {
    streak++;
    cursor.setDate(cursor.getDate() - 1);
  }
  return streak;
}

function loadTimers() {
  timers = loadLocalObject(localKey("timers"), {});
}

function saveTimers() {
  saveLocalObject(localKey("timers"), timers);
}

function formatSeconds(seconds) {
  const total = Math.max(0, Math.floor(seconds));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return h ? `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}` : `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

function pauseTimer() {
  if (!current || !activeTimer.startedAt) return;
  activeTimer.elapsed += (Date.now() - activeTimer.startedAt) / 1000;
  activeTimer.startedAt = null;
  timers[current.qid] = Math.floor(activeTimer.elapsed);
  saveTimers();
}

function startTimer() {
  if (!current) return;
  activeTimer = { elapsed: Number(timers[current.qid] || 0), startedAt: Date.now() };
  els.timer.textContent = formatSeconds(activeTimer.elapsed);
  if (timerTick) clearInterval(timerTick);
  timerTick = setInterval(() => {
    if (!activeTimer.startedAt) return;
    const now = activeTimer.elapsed + (Date.now() - activeTimer.startedAt) / 1000;
    els.timer.textContent = formatSeconds(now);
  }, 1000);
}

function persistCurrentTimer() {
  pauseTimer();
}

function saveCodeLocally() {
  if (!current || !session) return;
  const codeStore = loadLocalObject(localKey("code"), {});
  codeStore[current.qid] = { code: els.editor.value, input: els.customInput.value, savedAt: new Date().toISOString() };
  saveLocalObject(localKey("code"), codeStore);
  els.saveState.textContent = "Saved locally";
}

function restoreCodeLocally(qid) {
  const codeStore = loadLocalObject(localKey("code"), {});
  const saved = codeStore[qid];
  return saved || null;
}

function scheduleLocalSave() {
  els.saveState.textContent = "Saving…";
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveCodeLocally, 450);
}

async function loadQuestions() {
  questions = await getQuestions();
  if (!questions.length) questions = await fetch("../data/questions.json").then(r => r.json());
  renderFilters();
  renderList();
}

function renderFilters() {
  const topics = ["All", ...new Set(questions.map(q => q.topic).filter(Boolean))];
  els.filters.innerHTML = topics.map(t => `<button class="filter-btn ${t === filter ? "active" : ""}" data-topic="${t}">${t}</button>`).join("");
  els.filters.querySelectorAll("button").forEach(btn => btn.addEventListener("click", () => {
    filter = btn.dataset.topic;
    renderFilters();
    renderList();
  }));
}

function visibleQuestions() {
  const term = searchTerm.trim().toLowerCase();
  return questions.filter(q => {
    const topicMatch = filter === "All" || q.topic === filter;
    const text = `${q.qid} ${q.title} ${q.topic} ${q.difficulty}`.toLowerCase();
    return topicMatch && (!term || text.includes(term));
  });
}

function renderList() {
  const visible = visibleQuestions();
  els.list.innerHTML = visible.length ? visible.map((q, i) => {
    const done = attempts[q.qid]?.solved;
    return `<button class="problem-item ${current?.qid === q.qid ? "active" : ""}" data-qid="${q.qid}">
      <span class="problem-number">${String(i + 1).padStart(2, "0")}</span>
      <span class="problem-item-main"><strong>${q.title}</strong><small>${q.difficulty} · ${q.topic}</small></span>
      <span class="status-icon">${done ? "✓" : ""}</span>
    </button>`;
  }).join("") : `<div class="empty-problems">No problems match your search.</div>`;

  els.list.querySelectorAll(".problem-item").forEach(btn => btn.addEventListener("click", () => selectQuestion(btn.dataset.qid)));
  updateProgress();
}

async function selectQuestion(qid) {
  if (!qid) return;
  if (current?.qid !== qid) persistCurrentTimer();
  current = questions.find(q => q.qid === qid);
  if (!current) return;

  const saved = restoreCodeLocally(qid);
  const previous = attempts[qid] || {};
  els.title.textContent = current.title;
  els.difficulty.textContent = current.difficulty;
  els.difficulty.className = `difficulty ${String(current.difficulty || "").toLowerCase()}`;
  els.topic.textContent = current.topic;
  els.description.innerHTML = displayText(current.description);
  els.example.textContent = displayText(current.example, "No example provided.");
  els.constraints.innerHTML = (current.constraints || []).map(c => `<li>${c}</li>`).join("");
  els.editor.value = saved?.code ?? previous.code ?? starter(current);
  els.customInput.value = saved?.input ?? previous.input ?? "";
  els.output.textContent = "";
  els.status.textContent = "Ready";
  els.saveState.textContent = saved ? `Saved ${new Date(saved.savedAt).toLocaleTimeString([], {hour: "2-digit", minute: "2-digit"})}` : "Saved locally";
  startTimer();
  renderList();

  try {
    await recordQuestion(session.uid, qid, { opened: true, ...(attempts[qid] || {}) });
  } catch (error) {
    console.warn("Could not record question open:", error);
  }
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
  pauseTimer();
  saveCodeLocally();
  markPracticeDay();
  const code = els.editor.value;
  const customInput = els.customInput.value;
  els.status.textContent = "Running…";
  els.output.textContent = "";

  try {
    const engine = await ensurePyodide();
    const codeLines = code.trim() ? code.split("\n").map(line => "        " + line).join("\n") : "        pass";
    const wrapped = `
import sys, io, contextlib, traceback
_output = io.StringIO()
_input = io.StringIO(${JSON.stringify(customInput)})
sys.stdin = _input
try:
    with contextlib.redirect_stdout(_output), contextlib.redirect_stderr(_output):
${codeLines}
except Exception:
    traceback.print_exc(file=_output)
_output.getvalue()
`;
    const result = await engine.runPythonAsync(wrapped);
    els.output.textContent = String(result ?? "").trim() || "(No output)";
    const error = /Traceback|Error:/.test(els.output.textContent);
    els.status.textContent = error ? "Execution error" : "Executed";

    attempts[current.qid] = {
      ...(attempts[current.qid] || {}),
      code,
      input: customInput,
      attempts: (attempts[current.qid]?.attempts || 0) + 1,
      lastAttempt: new Date().toISOString()
    };

    if (submissionMode) {
      const expected = current.expectedOutput?.trim();
      const actual = els.output.textContent.trim();
      const solved = Boolean(expected) && actual === expected;
      attempts[current.qid].solved = solved;
      attempts[current.qid].lastResult = solved ? "accepted" : "wrong";
      await recordQuestion(session.uid, current.qid, attempts[current.qid]);
      await syncParticipant();
      renderList();
      updateDashboardIfOpen();
      toast(solved ? "Accepted — problem solved." : "Submission recorded. Try again.");
    } else {
      await recordQuestion(session.uid, current.qid, attempts[current.qid]);
      await syncParticipant();
      updateDashboardIfOpen();
    }
    startTimer();
  } catch (error) {
    console.error(error);
    els.output.textContent = error.message || String(error);
    els.status.textContent = "Could not run";
    startTimer();
  }
}

async function syncParticipant() {
  const solved = Object.values(attempts).filter(x => x.solved).length;
  const totalAttempts = Object.values(attempts).reduce((sum, x) => sum + (x.attempts || 0), 0);
  await recordParticipantEvent(session.uid, {
    name: session.name,
    solved,
    attempts: totalAttempts,
    completion: questions.length ? Math.round((solved / questions.length) * 100) : 0
  });
}

function getAchievements() {
  const solved = Object.values(attempts).filter(x => x.solved).length;
  const attempted = Object.values(attempts).filter(x => (x.attempts || 0) > 0).length;
  const allSolved = questions.length > 0 && solved >= questions.length;
  return [
    ["first", "First Solve", "Solve your first problem", solved >= 1],
    ["five", "Problem Solver", "Solve 5 problems", solved >= 5],
    ["ten", "Getting Serious", "Solve 10 problems", solved >= 10],
    ["half", "Halfway There", "Complete 50% of the lab", questions.length > 0 && solved / questions.length >= 0.5],
    ["practice", "Persistent", "Attempt 10 problems", attempted >= 10],
    ["master", "Python Master", "Solve every available problem", allSolved]
  ];
}

function renderDashboard() {
  const solved = Object.values(attempts).filter(x => x.solved).length;
  const attempted = Object.values(attempts).filter(x => (x.attempts || 0) > 0).length;
  const totalAttempts = Object.values(attempts).reduce((sum, x) => sum + (x.attempts || 0), 0);
  const completion = questions.length ? Math.round((solved / questions.length) * 100) : 0;
  const streak = calculateStreak();

  els.progressSummary.innerHTML = `
    <div><span>Solved</span><strong>${solved}/${questions.length}</strong></div>
    <div><span>Completion</span><strong>${completion}%</strong></div>
    <div><span>Attempted</span><strong>${attempted}</strong></div>
    <div><span>Total runs</span><strong>${totalAttempts}</strong></div>`;

  els.streakValue.textContent = `${streak} day${streak === 1 ? "" : "s"}`;
  els.streakHint.textContent = streak ? "Keep practicing today to protect your streak." : "Run or submit a problem today to start your streak.";

  els.achievements.innerHTML = getAchievements().map(([, title, text, earned]) => `
    <div class="achievement ${earned ? "earned" : "locked"}">
      <span class="achievement-icon">${earned ? "✓" : "○"}</span>
      <div><strong>${title}</strong><small>${text}</small></div>
    </div>`).join("");

  const topics = [...new Set(questions.map(q => q.topic).filter(Boolean))];
  els.topicProgress.innerHTML = topics.length ? topics.map(topic => {
    const topicQuestions = questions.filter(q => q.topic === topic);
    const topicSolved = topicQuestions.filter(q => attempts[q.qid]?.solved).length;
    const pct = topicQuestions.length ? Math.round(topicSolved / topicQuestions.length * 100) : 0;
    return `<div class="topic-row"><div><span>${topic}</span><strong>${topicSolved}/${topicQuestions.length}</strong></div><div class="topic-track"><span style="width:${pct}%"></span></div></div>`;
  }).join("") : `<p class="muted">No topic data yet.</p>`;
}

function openDashboard() {
  renderDashboard();
  els.modal.classList.remove("hidden");
  els.modal.setAttribute("aria-hidden", "false");
}

function closeDashboard() {
  els.modal.classList.add("hidden");
  els.modal.setAttribute("aria-hidden", "true");
}

function updateDashboardIfOpen() {
  if (!els.modal.classList.contains("hidden")) renderDashboard();
}

async function loadSavedAttempts() {
  try {
    const rows = await getParticipantQuestions(session.uid);
    attempts = {};
    rows.forEach(row => {
      attempts[row.id] = { ...row };
    });
  } catch (error) {
    console.warn("Could not load previous progress:", error);
    attempts = {};
  }
}

els.editor.addEventListener("input", scheduleLocalSave);
els.customInput.addEventListener("input", scheduleLocalSave);
els.search.addEventListener("input", () => {
  searchTerm = els.search.value;
  renderList();
});

document.querySelector("#runCode").addEventListener("click", () => runPython(false));
document.querySelector("#submitCode").addEventListener("click", () => runPython(true));
document.querySelector("#resetCode").addEventListener("click", () => {
  if (current) {
    els.editor.value = starter(current);
    scheduleLocalSave();
  }
});
document.querySelector("#clearInput").addEventListener("click", () => {
  els.customInput.value = "";
  scheduleLocalSave();
});
document.querySelector("#progressDashboard").addEventListener("click", openDashboard);
document.querySelector("#closeProgress").addEventListener("click", closeDashboard);
els.modal.addEventListener("click", e => { if (e.target === els.modal) closeDashboard(); });
document.addEventListener("keydown", e => {
  if (e.key === "Escape") closeDashboard();
  if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
    e.preventDefault();
    runPython(true);
  }
});
document.querySelector("#resetSession").addEventListener("click", () => {
  if (confirm("Start a new participant session on this browser? Your saved local code for this session will remain available.")) {
    persistCurrentTimer();
    clearSession();
    location.href = "../";
  }
});

window.addEventListener("beforeunload", () => {
  pauseTimer();
  saveCodeLocally();
});
document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    pauseTimer();
    saveCodeLocally();
  } else {
    startTimer();
  }
});

session = getSavedSession();
if (!session) {
  window.location.href = "../";
} else {
  session = await startAnonymousSession(session.name);
  els.name.textContent = session.name;
  loadTimers();
  await loadQuestions();
  await loadSavedAttempts();
  renderList();
  await selectQuestion(questions[0]?.qid);
  await syncParticipant();
}
