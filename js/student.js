import {
  loadFirebase, startStudentSession, getSavedSession, endStudentSession, signInWithGoogle,
  recordParticipant, recordQuestion, getQuestions, getParticipantQuestions,
  getLeaderboard, isOnLeaderboard, saveLeaderboardScore, leaveLeaderboard,
  getContests, joinContest, saveContestEntry, getStandings
} from "../firebase/firebase-service.js";
import { runPython, stop, warmUp, isBusy, isReady } from "./runner.js";
import { explainError, askAI, aiEnabled } from "./hints.js";
import {
  escapeHtml, normaliseQuestion, sortQuestions, safeHtml, tidyOutput,
  TRACKS, pointsFor, formatDate, formatSeconds, contestState
} from "./shared.js";
import { drawMuggu } from "./muggu.js";
import { createEditor } from "../vendor/editor.js";

const $ = id => document.getElementById(id);
const show = (el, visible) => el.classList.toggle("hidden", !visible);
const MAX_CODE = 20000;
const MAX_INPUT = 5000;

let session = null;
let questions = [];
let current = null;
let attempts = {};
let contest = null; // the contest being played, with its entry
let onBoard = false;
let track = "beginner";
let filter = "All";
let searchTerm = "";
let hintsShown = 0;
let lastError = "";
let saveTimer = null;
let toastTimer = null;
let timers = {};
let clock = { elapsed: 0, startedAt: null };

const editor = createEditor({
  parent: $("codeEditor"),
  label: "Python code editor",
  onChange: scheduleSave,
  onSubmit: () => execute(true),
  onPasteBlocked: () => toast("Pasting code from outside is turned off. Type your own solution here.")
});

// ---------- Small helpers ----------

const localKey = name => `ncl_${name}_${session?.uid || "guest"}`;
// Contest code is kept apart, so everyone starts a contest from the starter code.
const codeKey = qid => contest ? `contest:${contest.id}:${qid}` : qid;

function readLocal(name, fallback) {
  try { return JSON.parse(localStorage.getItem(localKey(name))) ?? fallback; }
  catch { return fallback; }
}

function writeLocal(name, value) {
  try { localStorage.setItem(localKey(name), JSON.stringify(value)); return true; }
  catch { return false; }
}

function toast(message) {
  $("toast").textContent = message;
  $("toast").classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $("toast").classList.remove("show"), 3000);
}

// Online saving never blocks the page or replaces the student's output.
function inBackground(promise, message = "Could not save online. Your work is still saved on this device.") {
  promise.catch(error => {
    console.warn(error);
    if (message) toast(message);
  });
}

// ---------- Progress ----------

const activeQuestions = () => contest
  ? contest.qids.map(id => questions.find(q => q.qid === id)).filter(Boolean)
  : questions.filter(q => q.track === track);
const isSolved = qid => contest ? contest.entry.solvedIds.includes(qid) : Boolean(attempts[qid]?.solved);

function stats() {
  // Only questions that still exist count, so progress can't pass 100%.
  const solvedList = questions.filter(q => attempts[q.qid]?.solved);
  const rows = Object.values(attempts);
  return {
    solvedIds: solvedList.map(q => q.qid),
    solved: solvedList.length,
    points: solvedList.reduce((n, q) => n + pointsFor(q), 0),
    attempted: questions.filter(q => attempts[q.qid]?.attempts).length,
    attempts: rows.reduce((n, a) => n + (a.attempts || 0), 0),
    completion: questions.length ? Math.round(solvedList.length / questions.length * 100) : 0
  };
}

function dayKey(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function practiceDays() {
  return [...new Set([...(readLocal("streak", {}).days || []), ...(session.days || [])])].sort().slice(-120);
}

function markPracticeDay() {
  writeLocal("streak", { days: [...new Set([...practiceDays(), dayKey()])].sort().slice(-120) });
}

function streak() {
  const days = new Set(practiceDays());
  const cursor = new Date();
  const today = days.has(dayKey(cursor));
  // A streak stays alive until the end of today, so yesterday still counts.
  if (!today) cursor.setDate(cursor.getDate() - 1);
  let length = 0;
  while (days.has(dayKey(cursor))) {
    length++;
    cursor.setDate(cursor.getDate() - 1);
  }
  return { length, today };
}

async function syncProgress() {
  const { solved, points, solvedIds, attempts: runs, completion } = stats();
  await recordParticipant(session.uid, { name: session.name, solved, points, solvedIds, attempts: runs, completion, days: practiceDays() });
  if (onBoard) await saveLeaderboardScore(session.uid, { name: session.name, points, solved });
}

// ---------- Timer and drafts ----------

function pauseTimer() {
  if (!current || !session || !clock.startedAt) return;
  clock.elapsed += (Date.now() - clock.startedAt) / 1000;
  clock.startedAt = null;
  timers[codeKey(current.qid)] = Math.floor(clock.elapsed);
  writeLocal("timers", timers);
}

function startTimer() {
  if (!current || clock.startedAt || document.hidden) return;
  clock = { elapsed: Number(timers[codeKey(current.qid)] || 0), startedAt: Date.now() };
  $("problemTimer").textContent = formatSeconds(clock.elapsed);
}

setInterval(() => {
  if (clock.startedAt) $("problemTimer").textContent = formatSeconds(clock.elapsed + (Date.now() - clock.startedAt) / 1000);
  if (contest) tickContest();
}, 1000);

function saveDraft() {
  clearTimeout(saveTimer);
  saveTimer = null;
  if (!current || !session) return;
  const drafts = readLocal("code", {});
  drafts[codeKey(current.qid)] = { code: editor.value, input: $("customInput").value, qv: current.v, savedAt: new Date().toISOString() };
  $("saveState").textContent = writeLocal("code", drafts) ? "Saved on this device" : "Could not save on this device";
}

function scheduleSave() {
  $("saveState").textContent = "Saving…";
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveDraft, 450);
}

// ---------- Problem list ----------

function renderFilters() {
  const topics = ["All", ...new Set(activeQuestions().map(q => q.topic))];
  if (!topics.includes(filter)) filter = "All";
  $("topicFilter").innerHTML = topics.map(t => `<option value="${escapeHtml(t)}">${t === "All" ? "All topics" : escapeHtml(t)}</option>`).join("");
  $("topicFilter").value = filter;
}

function setTrack(next) {
  track = next;
  writeLocal("track", track);
  filter = "All";
  $("problemSearch").value = searchTerm = "";
  renderFilters();
}

function renderList() {
  document.querySelectorAll("[data-track]").forEach(b => {
    const inTrack = questions.filter(q => q.track === b.dataset.track);
    b.setAttribute("aria-pressed", b.dataset.track === track);
    b.querySelector("span").textContent = `${inTrack.filter(q => attempts[q.qid]?.solved).length}/${inTrack.length}`;
  });
  show($("progressText"), Boolean(contest));
  const term = searchTerm.trim().toLowerCase();
  const visible = activeQuestions().filter(q =>
    (filter === "All" || q.topic === filter) &&
    (!term || `${q.qid} ${q.title} ${q.topic} ${q.difficulty}`.toLowerCase().includes(term)));
  const topics = [...new Set(visible.map(q => q.topic))];
  $("problemList").innerHTML = topics.map(topic => `
    <h3 class="topic-name">${escapeHtml(topic)}</h3>
    ${visible.filter(q => q.topic === topic).map(q => `
    <button class="problem-item ${current?.qid === q.qid ? "active" : ""}" data-qid="${escapeHtml(q.qid)}">
      <span class="dot ${isSolved(q.qid) ? "solved" : ""}"${isSolved(q.qid) ? ' role="img" aria-label="Solved"' : ""}></span>
      <span class="title">${escapeHtml(q.title)}</span>
      ${q.difficulty === "Easy" ? "" : `<span class="difficulty ${q.difficulty.toLowerCase()}">${q.difficulty}</span>`}
    </button>`).join("")}`).join("") || `<p class="empty-problems">${activeQuestions().length ? "Nothing matches. Try a different word or topic." : "No problems here yet."}</p>`;

  const all = activeQuestions();
  $("progressText").textContent = `${all.filter(q => isSolved(q.qid)).length}/${all.length}`;
}

function selectQuestion(qid) {
  const next = questions.find(q => q.qid === qid);
  if (!next) return;
  if (isBusy()) return toast("Wait for the current run to finish, or press Stop.");
  if (saveTimer) saveDraft();
  pauseTimer();
  clock.startedAt = null;
  current = next;

  // A draft written for an older version of the question no longer fits its tests.
  const fits = draft => draft && (draft.qv || 1) === current.v ? draft : null;
  const draft = fits(readLocal("code", {})[codeKey(qid)]);
  const online = contest ? null : fits(attempts[qid]);

  $("problemTitle").textContent = current.title;
  $("problemDifficulty").textContent = current.difficulty;
  $("problemDifficulty").className = `difficulty ${current.difficulty.toLowerCase()}`;
  $("problemPoints").textContent = `${pointsFor(current)} points`;
  $("problemDescription").innerHTML = safeHtml(current.description);
  $("exampleBlock").textContent = current.example || "No example provided.";
  for (const part of ["input", "output"]) {
    $(`${part}Format`).innerHTML = safeHtml(current[`${part}Format`]);
    show($(`${part}Wrap`), Boolean(current[`${part}Format`]));
  }
  $("explanation").textContent = current.explanation;
  show($("explanation"), Boolean(current.explanation));
  $("constraintsTitle").textContent = current.track === "challenge" ? "Limits" : "Keep in mind";
  $("constraintsBlock").innerHTML = current.constraints.map(c => `<li>${safeHtml(c)}</li>`).join("");
  show($("constraintsWrap"), current.constraints.length > 0);

  editor.load(draft?.code ?? online?.code ?? (current.starterCode || "# Write your solution here\n"));
  $("customInput").value = draft?.input ?? online?.input ?? current.tests.find(t => !t.hidden)?.input ?? "";
  $("saveState").textContent = draft ? "Saved on this device" : "";
  clearConsole();
  setStatus("");
  resetHints();
  startTimer();
  renderList();

  if (!attempts[qid]?.opened) {
    attempts[qid] = { ...attempts[qid], opened: true };
    inBackground(recordQuestion(session.uid, qid, { opened: true }), "");
  }
}

// ---------- Hints ----------

function resetHints() {
  hintsShown = 0;
  $("hintList").innerHTML = "";
  show($("aiHint"), false);
  show($("hintBox"), !contest && (current.hints.length > 0 || aiEnabled()));
  show($("showHint"), current.hints.length > 0);
  $("showHint").disabled = false;
  $("showHint").textContent = "Show a hint";
  show($("askAI"), aiEnabled());
}

function showNextHint() {
  const hint = current.hints[hintsShown];
  if (!hint) return;
  hintsShown++;
  $("hintList").insertAdjacentHTML("beforeend", `<li>${safeHtml(hint)}</li>`);
  const left = current.hints.length - hintsShown;
  $("showHint").disabled = !left;
  $("showHint").textContent = left ? `Another hint (${left} left)` : "No more hints";
}

async function requestAI(mode, button, target) {
  const asked = current.qid;
  const label = button.textContent;
  button.disabled = true;
  button.textContent = "Thinking…";
  let text;
  try { text = await askAI({ mode, question: current, code: editor.value, error: lastError }); }
  catch (error) { text = error.name === "TimeoutError" ? "The AI helper took too long. Try again." : error.message; }
  button.disabled = false;
  button.textContent = label;
  if (current.qid !== asked) return;
  target.textContent = text;
  show(target, true);
}

// ---------- Running code ----------

function setStatus(text, tone = "") {
  $("executionStatus").textContent = text || "Output";
  $("executionStatus").className = tone;
}

function clearConsole() {
  lastError = "";
  $("output").textContent = "";
  $("testResults").innerHTML = "";
  show($("errorHelp"), false);
}

function showError(error, helpful = true) {
  lastError = error;
  $("errorText").textContent = helpful ? explainError(error) : "";
  show($("errorHelp"), helpful);
  show($("aiExplain"), aiEnabled() && !contest);
}

function setRunning(running) {
  $("runCode").disabled = $("submitCode").disabled = running;
  show($("stopCode"), running);
}

function renderTests(tests, results) {
  $("testResults").innerHTML = tests.map((t, i) => {
    const r = results[i];
    const head = `<summary><span class="${r.pass ? "pass" : "fail"}">Test ${i + 1} ${r.pass ? "passed" : "failed"}</span>${t.hidden ? " (hidden)" : ""}</summary>`;
    if (t.hidden) return `<details>${head}<p>${r.pass ? "Your answer is right for this input." : "Your code gave a wrong answer for an input you can't see. Think about unusual cases."}</p></details>`;
    return `<details ${r.pass ? "" : "open"}>${head}<dl>
      ${t.input ? `<dt>Input</dt><dd><pre>${escapeHtml(t.input)}</pre></dd>` : ""}
      <dt>Expected</dt><dd><pre>${escapeHtml(t.expected)}</pre></dd>
      <dt>Your output</dt><dd><pre>${escapeHtml(r.out || "(nothing)")}</pre></dd></dl></details>`;
  }).join("");
}

async function execute(submitting) {
  if (!current || !session || isBusy()) return;
  const question = current;
  const code = editor.value;
  const input = $("customInput").value;
  const inContest = contest;
  if (submitting && !question.tests.length) return toast("This question has no test cases yet, so it can't be judged.");

  saveDraft();
  $("toast").classList.remove("show");
  clearConsole();
  setRunning(true);
  setStatus(isReady() ? "Running…" : "Loading Python… (first time only)");

  const inputs = submitting ? question.tests.map(t => t.input) : [input];
  const results = await runPython(code, inputs, () => setStatus(submitting ? "Checking…" : "Running…"));
  setRunning(false);

  const stopped = results.find(r => r.stopped)?.error;
  if (stopped === "Stopped." || stopped?.startsWith("Could not load")) {
    $("output").textContent = stopped;
    setStatus("Not run");
    return;
  }

  markPracticeDay();
  const record = {
    ...attempts[question.qid],
    attempts: (attempts[question.qid]?.attempts || 0) + 1,
    lastAttempt: new Date().toISOString(),
    qv: question.v
  };
  if (code.length <= MAX_CODE) record.code = code;
  if (input.length <= MAX_INPUT) record.input = input;

  if (submitting) {
    results.forEach((r, i) => { r.pass = !r.error && tidyOutput(r.out) === tidyOutput(question.tests[i].expected); });
    const passed = results.filter(r => r.pass).length;
    const accepted = passed === results.length;
    // Errors from hidden tests stay general, so they don't reveal the input.
    const failure = results.find((r, i) => r.error && !question.tests[i].hidden) || results.find(r => r.error);
    if (failure) {
      const hidden = question.tests[results.indexOf(failure)].hidden;
      $("output").textContent = failure.error;
      showError(failure.error);
      if (hidden) $("output").textContent = `On a hidden test:\n${failure.error}`;
    }
    renderTests(question.tests, results);
    setStatus(accepted ? `Accepted, ${passed}/${results.length} tests passed` : `${passed}/${results.length} tests passed`, accepted ? "good" : "bad");
    const wasSolved = Boolean(attempts[question.qid]?.solved);
    Object.assign(record, { passed, total: results.length, lastResult: accepted ? "accepted" : "wrong", solved: wasSolved || accepted });
    if (accepted && !wasSolved) record.solvedAt = record.lastAttempt;
    if (accepted && !wasSolved) toast(`Solved. ${pointsFor(question)} points added.`);
    if (accepted && inContest) scoreContest(inContest, question);
  } else {
    const [r] = results;
    $("output").textContent = [r.shown.trimEnd(), r.error].filter(Boolean).join("\n") || "(No output)";
    if (r.error) showError(r.error);
    setStatus(r.error ? "Error" : "Finished", r.error ? "bad" : "");
  }

  attempts[question.qid] = record;
  renderList();
  if (!$("progressModal").classList.contains("hidden")) renderProgress();
  const { id, updatedAt, ...clean } = record;
  inBackground(recordQuestion(session.uid, question.qid, clean).then(syncProgress));
}

// ---------- Progress dashboard ----------

function renderProgress() {
  const s = stats();
  const total = questions.length;
  drawMuggu($("progressMuggu"), { size: 3, pattern: 10, filled: total ? s.solved / total : 0 });
  $("progressSummary").textContent = `${s.solved} of ${total} problems solved, ${s.points} points, ${s.attempts} run${s.attempts === 1 ? "" : "s"}.`;

  const { length, today } = streak();
  $("streakLine").textContent = !length ? "Run some code today to start a streak."
    : `${length} day${length === 1 ? "" : "s"} in a row. ${today ? "You've practised today." : "Practise today to keep it going."}`;

  $("achievementList").innerHTML = [
    ["First problem solved", s.solved >= 1],
    ["5 problems solved", s.solved >= 5],
    ["10 problems solved", s.solved >= 10],
    ["10 problems tried", s.attempted >= 10],
    ["Half the lab solved", total > 0 && s.solved / total >= 0.5],
    ["Every problem solved", total > 0 && s.solved === total]
  ].map(([title, earned]) => `<li class="${earned ? "earned" : ""}"><span class="dot ${earned ? "solved" : ""}"${earned ? ' role="img" aria-label="Done"' : ""}></span>${title}</li>`).join("");

  $("topicProgress").innerHTML = Object.entries(TRACKS).map(([key, name]) => {
    const inTrack = questions.filter(q => q.track === key);
    if (!inTrack.length) return "";
    return `<h4>${name}</h4>` + [...new Set(inTrack.map(q => q.topic))].map(topic => {
      const inTopic = inTrack.filter(q => q.topic === topic);
      const done = inTopic.filter(q => attempts[q.qid]?.solved).length;
      return `<div class="topic-row"><span>${escapeHtml(topic)}</span><div class="topic-track"><span style="width:${done / inTopic.length * 100}%"></span></div><span>${done}/${inTopic.length}</span></div>`;
    }).join("");
  }).join("") || `<p class="muted">No topics yet.</p>`;
}

// ---------- Leaderboard and contests ----------

let opener = null;

function openModal(id) {
  if (!opener) opener = document.activeElement;
  document.querySelectorAll(".modal-backdrop").forEach(m => show(m, m.id === id));
  $(id).querySelector("[data-close]").focus();
}

function closeModals() {
  document.querySelectorAll(".modal-backdrop").forEach(m => show(m, false));
  opener?.focus?.();
  opener = null;
}

let boardRequest = 0;

/** Open the shared list window and fill it when the data arrives. */
async function openBoard(title, load) {
  const request = ++boardRequest;
  $("boardTitle").textContent = title;
  $("boardBody").innerHTML = `<p class="muted">Loading…</p>`;
  openModal("boardModal");
  let html;
  try { html = await load(); }
  catch (error) {
    console.warn(error);
    html = `<p class="muted">${error.code === "permission-denied" ? "This isn't switched on yet. The lab owner needs to publish the latest Firestore rules." : "Could not load this. Check your connection and try again."}</p>`;
  }
  if (request === boardRequest) $("boardBody").innerHTML = html;
}

function rankTable(rows, solvedOf) {
  if (!rows.length) return `<p class="muted">Nobody is here yet. Be the first.</p>`;
  return `<table class="rank-table"><thead><tr><th>#</th><th>Name</th><th>Solved</th><th>Points</th></tr></thead><tbody>${rows.map((r, i) => `
    <tr class="${r.id === session.uid ? "me" : ""}"><td>${i + 1}</td><td>${escapeHtml(r.name)}${r.id === session.uid ? " (you)" : ""}</td><td>${solvedOf(r)}</td><td>${Number(r.points) || 0}</td></tr>`).join("")}</tbody></table>`;
}

function openLeaderboard() {
  openBoard("Leaderboard", async () => {
    if (session.demo) return `<p class="muted">The leaderboard needs Firebase to be set up.</p>`;
    const rows = await getLeaderboard();
    const button = onBoard
      ? `<p class="muted">Other students can see your name and points.</p><button class="ghost-btn" data-board="leave">Leave the leaderboard</button>`
      : `<p class="muted">You're not listed. If you join, other students will see the name “${escapeHtml(session.name)}”, your points and your solved count.</p><button class="primary-btn" data-board="join">Join the leaderboard</button>`;
    return `${rankTable(rows, r => Number(r.solved) || 0)}<div class="board-foot">${button}</div>`;
  });
}

async function changeBoard(action, button) {
  button.disabled = true;
  try {
    if (action === "join") {
      const { points, solved } = stats();
      await saveLeaderboardScore(session.uid, { name: session.name, points, solved });
    } else {
      await leaveLeaderboard(session.uid);
    }
    onBoard = action === "join";
    openLeaderboard();
  } catch (error) {
    console.warn(error);
    button.disabled = false;
    toast("Could not update the leaderboard. Try again.");
  }
}

let contests = [];

function openContests() {
  openBoard("Contests", async () => {
    contests = await getContests();
    if (!contests.length) return `<p class="muted">No contests have been scheduled yet.</p>`;
    return contests.map(c => {
      const state = contestState(c);
      const minutes = Math.round((c.endAt - c.startAt) / 60000);
      const action = state === "live"
        ? `<button class="primary-btn" data-contest="play" data-id="${escapeHtml(c.id)}">Enter</button>`
        : state === "ended" ? `<button class="secondary-btn" data-contest="standings" data-id="${escapeHtml(c.id)}">Standings</button>` : "";
      return `<div class="contest-row"><div><strong>${escapeHtml(c.title)}</strong><small>${formatDate(c.startAt)}, ${minutes} minutes, ${c.qids.length} problem${c.qids.length === 1 ? "" : "s"}</small></div><span class="tag ${state}">${{ live: "Live now", upcoming: "Upcoming", ended: "Finished" }[state]}</span>${action}</div>`;
    }).join("") + `<p class="muted">When you enter a contest, other students can see your name and score. Hints are off during contests.</p>`;
  });
}

function openStandings(c) {
  openBoard(`${c.title} standings`, async () => rankTable(await getStandings(c.id), r => (r.solvedIds || []).length));
}

async function enterContest(c, button) {
  if (isBusy()) return toast("Wait for the current run to finish, or press Stop.");
  button.disabled = true;
  try {
    const entry = await joinContest(c.id, session.uid, session.name);
    const first = c.qids.find(id => questions.some(q => q.qid === id));
    if (!first) throw new Error("This contest has no available questions.");
    if (saveTimer) saveDraft();
    pauseTimer();
    contest = { ...c, entry };
    closeModals();
    showContest();
    selectQuestion(first);
  } catch (error) {
    console.warn(error);
    button.disabled = false;
    toast(error.code ? "Could not enter the contest. It may have just ended." : error.message);
  }
}

function showContest() {
  show($("contestBar"), Boolean(contest));
  show($("trackTabs"), !contest);
  $("listTitle").textContent = contest ? "Contest problems" : "Problems";
  if (contest) {
    $("contestTitle").textContent = contest.title;
    tickContest();
  }
  filter = "All";
  $("problemSearch").value = searchTerm = "";
  renderFilters();
}

function tickContest() {
  const left = (contest.endAt - Date.now()) / 1000;
  $("contestClock").textContent = formatSeconds(left);
  $("contestScore").textContent = `${contest.entry.points} points`;
  if (left <= 0 && !isBusy()) {
    const finished = contest;
    leaveContest();
    toast("Time's up. The contest has ended.");
    openStandings(finished);
  }
}

function leaveContest() {
  if (isBusy()) return toast("Wait for the current run to finish, or press Stop.");
  if (saveTimer) saveDraft();
  pauseTimer();
  const qid = current?.qid;
  contest = null;
  const left = questions.find(q => q.qid === qid);
  if (left) track = left.track;
  showContest();
  selectQuestion(qid || questions[0]?.qid);
}

function scoreContest(played, question) {
  if (played.entry.solvedIds.includes(question.qid)) return;
  if (contestState(played) !== "live") return toast("The contest has ended, so this one doesn't count.");
  const solvedIds = [...played.entry.solvedIds, question.qid];
  const points = solvedIds.reduce((n, id) => n + pointsFor(questions.find(q => q.qid === id)), 0);
  played.entry = { ...played.entry, points, solvedIds };
  if (contest === played) tickContest();
  inBackground(
    saveContestEntry(played.id, session.uid, { name: session.name, points, solvedIds }).catch(error => {
      played.entry = { ...played.entry, solvedIds: played.entry.solvedIds.filter(id => id !== question.qid) };
      played.entry.points = played.entry.solvedIds.reduce((n, id) => n + pointsFor(questions.find(q => q.qid === id)), 0);
      renderList();
      throw error;
    }),
    "Your contest score was not saved. Submit again."
  );
}

// ---------- No copying questions ----------

// This slows down copying a question into an AI chat. It can't stop a photo or developer tools.
const questionPanel = document.querySelector(".problem-panel");

function blockQuestionCopy(event) {
  event.preventDefault();
  toast("Copying questions is turned off. Try it yourself first, or use a hint.");
}

document.addEventListener("copy", event => {
  const selection = document.getSelection();
  const inQuestion = questionPanel.contains(event.target)
    || (selection.rangeCount > 0 && !selection.isCollapsed && selection.getRangeAt(0).intersectsNode(questionPanel));
  // Copying inside the editor or a text box is fine.
  if (inQuestion && !event.target.closest?.("#codeEditor, input, textarea")) blockQuestionCopy(event);
});
questionPanel.addEventListener("contextmenu", blockQuestionCopy);
questionPanel.addEventListener("dragstart", event => event.preventDefault());

// ---------- Events ----------

$("topicFilter").addEventListener("change", e => { filter = e.target.value; renderList(); });
$("trackTabs").addEventListener("click", e => {
  const chosen = e.target.closest("[data-track]")?.dataset.track;
  if (!chosen || chosen === track) return;
  if (isBusy()) return toast("Wait for the current run to finish, or press Stop.");
  setTrack(chosen);
  selectQuestion((activeQuestions().find(q => !isSolved(q.qid)) || activeQuestions()[0])?.qid);
  renderList();
});
$("problemList").addEventListener("click", e => {
  const button = e.target.closest("[data-qid]");
  if (button) selectQuestion(button.dataset.qid);
});
$("problemSearch").addEventListener("input", e => { searchTerm = e.target.value; renderList(); });
$("customInput").addEventListener("input", scheduleSave);
$("codeEditor").addEventListener("focusin", warmUp, { once: true });
$("runCode").addEventListener("click", () => execute(false));
$("submitCode").addEventListener("click", () => execute(true));
$("stopCode").addEventListener("click", stop);
$("resetCode").addEventListener("click", () => {
  if (!current) return;
  editor.replace(current.starterCode || "# Write your solution here\n");
  editor.focus();
  toast("Starter code restored. Press Ctrl+Z to undo.");
});
$("clearInput").addEventListener("click", () => { $("customInput").value = ""; scheduleSave(); });
$("showHint").addEventListener("click", showNextHint);
$("askAI").addEventListener("click", () => requestAI("hint", $("askAI"), $("aiHint")));
$("aiExplain").addEventListener("click", () => requestAI("error", $("aiExplain"), $("errorText")));
$("progressDashboard").addEventListener("click", () => { if (session) { renderProgress(); openModal("progressModal"); } });
$("openLeaderboard").addEventListener("click", () => session && openLeaderboard());
$("openContests").addEventListener("click", () => session && openContests());
$("contestStandings").addEventListener("click", () => openStandings(contest));
$("leaveContest").addEventListener("click", leaveContest);
$("boardBody").addEventListener("click", e => {
  const button = e.target.closest("button");
  if (!button) return;
  if (button.dataset.board) return changeBoard(button.dataset.board, button);
  const chosen = contests.find(c => c.id === button.dataset.id);
  if (chosen) button.dataset.contest === "play" ? enterContest(chosen, button) : openStandings(chosen);
});
document.querySelectorAll(".modal-backdrop").forEach(m => m.addEventListener("click", e => {
  if (e.target === m || e.target.closest("[data-close]")) closeModals();
}));
document.addEventListener("keydown", e => {
  if (e.key === "Escape" && document.querySelector(".modal-backdrop:not(.hidden)")) closeModals();
  if ((e.ctrlKey || e.metaKey) && e.key === "Enter" && !e.defaultPrevented) {
    e.preventDefault();
    execute(true);
  }
});
$("googleSignIn").addEventListener("click", async () => {
  try {
    await signInWithGoogle({ name: session.name, keepGuest: true });
    location.reload();
  } catch (error) {
    console.warn(error);
    if (!/popup-closed|cancelled-popup/.test(error.code)) {
      toast(/operation-not-allowed|unauthorized-domain/.test(error.code) ? "Google sign-in isn't switched on for this lab yet." : "Google sign-in didn't work. Try again.");
    }
  }
});
$("resetSession").addEventListener("click", async () => {
  if (!session) return;
  const message = session.google
    ? "Sign out? Your progress is saved to your Google account."
    : "Start a new session? You are a guest, so you can't get this progress back afterwards. To keep it, cancel and choose “Save with Google”.";
  if (!confirm(message)) return;
  try {
    session = null; // stop the page saving drafts for the old student
    await endStudentSession();
    location.href = "../";
  } catch (error) {
    console.warn(error);
    alert("Could not end the session. Check your connection and reload the page.");
  }
});
window.addEventListener("pagehide", () => { pauseTimer(); if (saveTimer) saveDraft(); });
document.addEventListener("visibilitychange", () => {
  if (document.hidden) { pauseTimer(); if (saveTimer) saveDraft(); } else startTimer();
});

// ---------- Start ----------

async function start() {
  const saved = getSavedSession();
  if (!saved) return location.replace("../");
  await loadFirebase();
  session = await startStudentSession(saved.name);
  $("studentName").textContent = session.name;
  $("resetSession").textContent = session.google ? "Sign out" : "New session";
  show($("googleSignIn"), !session.google && !session.demo);
  timers = readLocal("timers", {});

  const [bank, rows] = await Promise.all([
    getQuestions(),
    getParticipantQuestions(session.uid).catch(error => {
      console.warn(error);
      return null;
    })
  ]);
  questions = sortQuestions(bank.map(normaliseQuestion));
  attempts = Object.fromEntries((rows || []).map(({ id, ...row }) => [id, row]));
  track = TRACKS[readLocal("track", "")] ? readLocal("track", "") : "beginner";
  if (!activeQuestions().length) track = questions[0]?.track || "beginner";
  renderFilters();
  selectQuestion((activeQuestions().find(q => !isSolved(q.qid)) || activeQuestions()[0])?.qid);
  renderList();

  onBoard = await isOnLeaderboard(session.uid).catch(() => false);
  // Never overwrite saved totals when the earlier progress could not be read.
  if (rows) inBackground(syncProgress(), "");
  else toast("Could not load your earlier progress. Reload the page to try again.");
}

start().catch(error => {
  console.error(error);
  $("problemTitle").textContent = "Could not open the lab";
  $("problemDescription").textContent = "Check your internet connection and reload the page.";
});
