import {
  adminLogin, adminLogout, watchOwner, currentStudent, isFirebaseReady,
  getParticipants, getParticipantQuestions,
  getQuestions, saveQuestion, deleteQuestion, importStarterQuestions,
  getContests, createContest, deleteContest, getStandings
} from "../firebase/firebase-service.js";
import { escapeHtml, normaliseQuestion, sortQuestions, toDate, formatDate, pointsFor, TRACKS, contestState } from "./shared.js";

const $ = id => document.getElementById(id);
const show = (el, visible) => el.classList.toggle("hidden", !visible);

let accounts = [];
let participants = [];
let questions = [];
let contests = [];
let editing = null; // the question being edited, or null when adding

const notice = text => { $("adminNotice").textContent = text; };
const latest = (a, b) => (toDate(a) || 0) > (toDate(b) || 0) ? a : b;

/** Run a dashboard action and show a clear message if it fails. */
async function attempt(action, failed) {
  notice("");
  try { return await action(); }
  catch (error) {
    console.error(error);
    notice(`${failed} ${error.code === "permission-denied" ? "Firebase refused it. Publish the latest firestore.rules first." : error.message}`);
  }
}

// ---------- Participants ----------

/** Older accounts don't store which problems were solved, so look it up. */
async function withSolvedIds(row) {
  if (Array.isArray(row.solvedIds)) return row;
  if (!row.attempts && !row.solved) return { ...row, solvedIds: [] };
  const rows = await getParticipantQuestions(row.id);
  return { ...row, solvedIds: rows.filter(q => q.solved).map(q => q.id) };
}

function buildParticipants() {
  const groups = new Map();
  for (const row of accounts) {
    const name = String(row.name || "").trim() || "Unnamed";
    const key = $("groupNames").checked ? `name:${name.toLowerCase().replace(/\s+/g, " ")}` : row.id;
    const group = groups.get(key) || { id: key, name, sourceIds: [], solvedSet: new Set(), attempts: 0, lastActive: null };
    group.sourceIds.push(row.id);
    row.solvedIds.forEach(id => group.solvedSet.add(id));
    group.attempts += Number(row.attempts || 0);
    group.lastActive = latest(group.lastActive, row.lastActive);
    groups.set(key, group);
  }
  participants = [...groups.values()].map(group => {
    const solved = questions.filter(q => group.solvedSet.has(q.qid));
    return {
      ...group,
      solved: solved.length,
      points: solved.reduce((n, q) => n + pointsFor(q), 0),
      completion: questions.length ? Math.round(solved.length / questions.length * 100) : 0
    };
  });
  renderStats();
  renderParticipants();
}

function renderStats() {
  const count = participants.length;
  $("statParticipants").textContent = count;
  $("statActive").textContent = participants.filter(p => Date.now() - (toDate(p.lastActive)?.getTime() || 0) < 86400000).length;
  $("statSolved").textContent = participants.reduce((n, p) => n + p.solved, 0);
  $("statCompletion").textContent = `${count ? Math.round(participants.reduce((n, p) => n + p.completion, 0) / count) : 0}%`;
}

const subtitle = p => p.sourceIds.length > 1 ? `${p.sourceIds.length} sessions` : `ID ${p.sourceIds[0].slice(0, 6)}`;

function visibleParticipants() {
  const term = $("searchParticipants").value.trim().toLowerCase();
  return participants.filter(p => p.name.toLowerCase().includes(term));
}

function renderParticipants() {
  const rows = visibleParticipants();
  $("participantsTable").innerHTML = rows.length ? rows.map(p => `
    <tr data-participant="${escapeHtml(p.id)}" tabindex="0">
      <td><strong>${escapeHtml(p.name)}</strong><small>${escapeHtml(subtitle(p))}</small></td>
      <td><div class="mini-progress"><span style="width:${p.completion}%"></span></div>${p.completion}%</td>
      <td>${p.solved}/${questions.length}</td>
      <td>${p.points}</td>
      <td>${p.attempts}</td>
      <td>${formatDate(p.lastActive)}</td>
    </tr>`).join("") : `<tr><td colspan="6" class="empty">No students found.</td></tr>`;
}

async function showDetail(id) {
  const participant = participants.find(p => p.id === id);
  if (!participant) return;
  const activity = await attempt(() => Promise.all(participant.sourceIds.map(getParticipantQuestions)), "Could not load this participant.");
  if (!activity) return;

  const byId = {};
  for (const item of activity.flat()) {
    const seen = byId[item.id] || {};
    byId[item.id] = {
      opened: Boolean(seen.opened || item.opened),
      attempts: (seen.attempts || 0) + Number(item.attempts || 0),
      solved: Boolean(seen.solved || item.solved),
      last: latest(seen.last, item.lastAttempt)
    };
  }

  $("detailName").textContent = participant.name;
  $("detailSummary").innerHTML = [["Progress", `${participant.completion}%`], ["Solved", `${participant.solved}/${questions.length}`], ["Points", participant.points], ["Runs", participant.attempts]]
    .map(([label, value]) => `<div><span>${label}</span><strong>${value}</strong></div>`).join("");
  $("detailTable").innerHTML = questions.map(q => {
    const a = byId[q.qid] || {};
    const status = a.solved ? "Solved" : a.attempts ? "Attempted" : "Not started";
    return `<tr>
      <td><strong>${escapeHtml(q.title)}</strong><small>${escapeHtml(q.qid)}</small></td>
      <td>${a.opened ? "Yes" : "—"}</td>
      <td>${a.attempts || 0}</td>
      <td><span class="status ${status.toLowerCase().replace(" ", "-")}">${status}</span></td>
      <td>${formatDate(a.last)}</td>
    </tr>`;
  }).join("");
  show($("detailCard"), true);
  $("detailCard").scrollIntoView({ behavior: "smooth", block: "start" });
}

function csvCell(value) {
  let text = String(value ?? "");
  // A name such as "=1+1" would run as a formula in Excel, so neutralise it.
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

function exportCsv() {
  const rows = [["Name", "ID", "Sessions", "Solved", "Total questions", "Completion %", "Points", "Runs", "Last active", "Solved question IDs"]];
  for (const p of visibleParticipants()) {
    rows.push([p.name, p.sourceIds.join(" "), p.sourceIds.length, p.solved, questions.length, p.completion, p.points, p.attempts,
      toDate(p.lastActive)?.toISOString() ?? "", questions.filter(q => p.solvedSet.has(q.qid)).map(q => q.qid).join(" ")]);
  }
  const blob = new Blob(["\ufeff", rows.map(r => r.map(csvCell).join(",")).join("\r\n")], { type: "text/csv;charset=utf-8" });
  const link = Object.assign(document.createElement("a"), { href: URL.createObjectURL(blob), download: `coding-lab-${new Date().toISOString().slice(0, 10)}.csv` });
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

// ---------- Questions ----------

async function loadQuestions() {
  questions = sortQuestions((await getQuestions({ fallback: false })).map(normaliseQuestion));
  $("questionsTable").innerHTML = questions.length ? questions.map(q => `
    <tr>
      <td><code>${escapeHtml(q.qid)}</code></td>
      <td><strong>${escapeHtml(q.title)}</strong></td>
      <td>${TRACKS[q.track]}</td>
      <td>${escapeHtml(q.topic)}</td>
      <td><span class="difficulty ${q.difficulty.toLowerCase()}">${escapeHtml(q.difficulty)}</span></td>
      <td>${q.tests.length}</td>
      <td><div class="row-actions"><button class="secondary-btn" data-edit="${escapeHtml(q.qid)}">Edit</button><button class="danger-btn" data-delete="${escapeHtml(q.qid)}">Delete</button></div></td>
    </tr>`).join("") : `<tr><td colspan="7" class="empty">Your question bank is empty, so students see the built-in starter questions. Import them to edit them here.</td></tr>`;
}

function addTestRow(test = { input: "", expected: "", hidden: false }) {
  const row = document.createElement("div");
  row.className = "test-row";
  row.innerHTML = `
    <label>Input<textarea rows="3" data-field="input" placeholder="One line per input() call"></textarea></label>
    <label>Expected output<textarea rows="3" data-field="expected"></textarea></label>
    <div class="test-side"><label class="check"><input type="checkbox" data-field="hidden"> Hidden</label><button type="button" class="danger-btn">Remove</button></div>`;
  row.querySelector("[data-field=input]").value = test.input;
  row.querySelector("[data-field=expected]").value = test.expected;
  row.querySelector("[data-field=hidden]").checked = test.hidden;
  row.querySelector("button").addEventListener("click", () => row.remove());
  $("testRows").append(row);
}

function openQuestionForm(question = null) {
  editing = question;
  $("questionFormTitle").textContent = question ? `Edit ${question.qid}` : "Add question";
  $("qId").value = question?.qid || "";
  $("qId").disabled = Boolean(question);
  $("qTitle").value = question?.title || "";
  $("qTopic").value = question?.topic || "";
  $("qTrack").value = question?.track || "beginner";
  $("qInput").value = question?.inputFormat || "";
  $("qOutput").value = question?.outputFormat || "";
  $("qExplain").value = question?.explanation || "";
  $("qDifficulty").value = question?.difficulty || "Easy";
  $("qDescription").value = question?.description || "";
  $("qExample").value = question?.example || "";
  $("qHints").value = (question?.hints || []).join("\n");
  $("qConstraints").value = (question?.constraints || []).join("\n");
  $("qStarter").value = question?.starterCode || "";
  $("testRows").innerHTML = "";
  (question?.tests.length ? question.tests : [undefined]).forEach(t => addTestRow(t));
  $("questionFormError").textContent = "";
  show($("questionForm"), true);
  $("questionForm").scrollIntoView({ behavior: "smooth", block: "start" });
  $(question ? "qTitle" : "qId").focus({ preventScroll: true });
}

async function submitQuestion() {
  const fail = text => { $("questionFormError").textContent = text; };
  const lines = id => $(id).value.split("\n").map(x => x.trim()).filter(Boolean);
  fail("");
  const qid = editing?.qid || $("qId").value.trim().toUpperCase();
  const tests = [...$("testRows").children].map(row => ({
    input: row.querySelector("[data-field=input]").value.replace(/\r\n/g, "\n"),
    expected: row.querySelector("[data-field=expected]").value.replace(/\r\n/g, "\n"),
    hidden: row.querySelector("[data-field=hidden]").checked
  })).filter(t => t.expected.trim());
  const question = {
    qid, v: 2, tests,
    title: $("qTitle").value.trim(),
    topic: $("qTopic").value.trim(),
    track: $("qTrack").value,
    inputFormat: $("qInput").value.trim(),
    outputFormat: $("qOutput").value.trim(),
    explanation: $("qExplain").value.trim(),
    difficulty: $("qDifficulty").value,
    description: $("qDescription").value.trim(),
    example: $("qExample").value.trim(),
    hints: lines("qHints"),
    constraints: lines("qConstraints"),
    starterCode: $("qStarter").value.replace(/\r\n/g, "\n")
  };

  if (!/^[A-Z0-9_-]+$/.test(qid)) return fail("Question ID is required and can use letters, numbers, _ or -.");
  if (!question.title || !question.topic || !question.description) return fail("Title, topic and description are required.");
  if (!editing && questions.some(q => q.qid === qid)) return fail("That Question ID already exists.");
  if (!tests.length) return fail("Add at least one test case with an expected output.");

  $("saveQuestion").disabled = true;
  try {
    await saveQuestion(question, { isNew: !editing });
    show($("questionForm"), false);
    await loadQuestions();
    buildParticipants();
  } catch (error) {
    fail(`Could not save: ${error.message}`);
  }
  $("saveQuestion").disabled = false;
}

async function removeQuestion(qid) {
  const question = questions.find(q => q.qid === qid);
  if (!question || !confirm(`Delete "${question.title}"? Students will no longer see it. This cannot be undone.`)) return;
  await attempt(async () => {
    await deleteQuestion(qid);
    await loadQuestions();
    buildParticipants();
  }, "Could not delete the question.");
}

async function importStarters() {
  const existing = new Set(questions.map(q => q.qid));
  if (!confirm("Import the starter questions into your question bank?")) return;
  const replace = existing.size > 0 && confirm("Some IDs may already exist.\n\nOK: replace those with the new version. Your edits to them will be lost.\nCancel: keep yours and add only the missing ones.");
  await attempt(async () => {
    const count = await importStarterQuestions({ existing, replace });
    await loadQuestions();
    buildParticipants();
    alert(`${count} question${count === 1 ? "" : "s"} imported.`);
  }, "Could not import the starter questions.");
}

// ---------- Contests ----------

async function loadContests() {
  contests = await getContests();
  $("contestsTable").innerHTML = contests.length ? contests.map(c => `
    <tr>
      <td><strong>${escapeHtml(c.title)}</strong></td>
      <td>${formatDate(c.startAt)}</td>
      <td>${Math.round((c.endAt - c.startAt) / 60000)} min</td>
      <td>${c.qids.length}</td>
      <td>${{ upcoming: "Upcoming", live: "Live now", ended: "Finished" }[contestState(c)]}</td>
      <td><div class="row-actions"><button class="secondary-btn" data-standings="${escapeHtml(c.id)}">Standings</button><button class="danger-btn" data-delete="${escapeHtml(c.id)}">Delete</button></div></td>
    </tr>`).join("") : `<tr><td colspan="6" class="empty">No contests yet.</td></tr>`;
}

function openContestForm() {
  const soon = new Date(Date.now() + 10 * 60000);
  soon.setMinutes(soon.getMinutes() - soon.getTimezoneOffset());
  $("contestForm").reset();
  $("cStart").value = soon.toISOString().slice(0, 16);
  $("cQuestions").innerHTML = questions.map(q =>
    `<label class="check"><input type="checkbox" value="${escapeHtml(q.qid)}"> ${escapeHtml(q.title)} (${escapeHtml(q.difficulty)})</label>`).join("")
    || `<p class="muted">Import or add questions first.</p>`;
  $("contestError").textContent = "";
  show($("contestForm"), true);
  $("cTitle").focus();
}

async function submitContest(event) {
  event.preventDefault();
  const fail = text => { $("contestError").textContent = text; };
  const startAt = new Date($("cStart").value).getTime();
  const endAt = startAt + Number($("cMinutes").value) * 60000;
  const qids = [...$("cQuestions").querySelectorAll("input:checked")].map(i => i.value);
  if (!qids.length) return fail("Choose at least one question.");
  if (endAt <= Date.now()) return fail("That contest would already be over. Choose a later start.");
  const button = event.submitter;
  if (button) button.disabled = true;
  try {
    await createContest({ title: $("cTitle").value.trim(), startAt, endAt, qids });
    show($("contestForm"), false);
    await loadContests();
  } catch (error) {
    fail(error.code === "permission-denied" ? "Firebase refused it. Publish the latest firestore.rules first." : `Could not create the contest: ${error.message}`);
  }
  if (button) button.disabled = false;
}

async function showStandings(id) {
  const contest = contests.find(c => c.id === id);
  const rows = await attempt(() => getStandings(id), "Could not load the standings.");
  if (!rows) return;
  $("standings").innerHTML = `<h3>${escapeHtml(contest.title)}: standings</h3>` + (rows.length
    ? `<table><thead><tr><th>#</th><th>Name</th><th>Solved</th><th>Points</th></tr></thead><tbody>${rows.map((r, i) =>
        `<tr><td>${i + 1}</td><td>${escapeHtml(r.name)}</td><td>${(r.solvedIds || []).length}</td><td>${Number(r.points) || 0}</td></tr>`).join("")}</tbody></table>`
    : `<p class="muted">Nobody has entered yet.</p>`);
  show($("standings"), true);
}

async function removeContest(id) {
  const contest = contests.find(c => c.id === id);
  if (!contest || !confirm(`Delete "${contest.title}" and its standings? This cannot be undone.`)) return;
  await attempt(async () => {
    await deleteContest(id);
    show($("standings"), false);
    await loadContests();
  }, "Could not delete the contest.");
}

// ---------- Page ----------

async function refresh() {
  $("refreshData").disabled = true;
  await attempt(async () => {
    const [rows] = await Promise.all([getParticipants(), loadQuestions()]);
    accounts = await Promise.all(rows.map(withSolvedIds));
    buildParticipants();
    await loadContests();
  }, "Could not load everything.");
  $("refreshData").disabled = false;
}

$("adminGoogle").addEventListener("click", async () => {
  $("adminError").textContent = "";
  if (currentStudent()?.google === false
    && !confirm("A guest student is using this browser. Signing in here ends their session, and their progress can't be opened again. Continue?")) return;
  try { await adminLogin(); }
  catch (error) {
    if (!/popup-closed|cancelled-popup/.test(error.code)) $("adminError").textContent = error.message.replace("Firebase: ", "");
  }
});
$("signOut").addEventListener("click", adminLogout);
$("refreshData").addEventListener("click", refresh);
$("exportCsv").addEventListener("click", exportCsv);
$("searchParticipants").addEventListener("input", renderParticipants);
$("groupNames").addEventListener("change", () => { show($("detailCard"), false); buildParticipants(); });
$("closeDetail").addEventListener("click", () => show($("detailCard"), false));
$("participantsTable").addEventListener("click", e => showDetail(e.target.closest("tr")?.dataset.participant));
$("participantsTable").addEventListener("keydown", e => { if (e.key === "Enter") showDetail(e.target.dataset.participant); });

$("openQuestionForm").addEventListener("click", () => openQuestionForm());
$("cancelQuestion").addEventListener("click", () => show($("questionForm"), false));
$("saveQuestion").addEventListener("click", submitQuestion);
$("addTest").addEventListener("click", () => addTestRow());
$("seedQuestions").addEventListener("click", importStarters);
$("questionsTable").addEventListener("click", e => {
  const { edit, delete: remove } = e.target.dataset;
  if (edit) openQuestionForm(questions.find(q => q.qid === edit));
  if (remove) removeQuestion(remove);
});

$("openContestForm").addEventListener("click", openContestForm);
$("cancelContest").addEventListener("click", () => show($("contestForm"), false));
$("contestForm").addEventListener("submit", submitContest);
$("contestsTable").addEventListener("click", e => {
  const { standings, delete: remove } = e.target.dataset;
  if (standings) showStandings(standings);
  if (remove) removeContest(remove);
});

if (!isFirebaseReady()) $("adminError").textContent = "Firebase is not configured. Add your web config before using the owner dashboard.";
watchOwner(async owner => {
  $("adminGoogle").disabled = false;
  show($("adminLogin"), !owner);
  show($("adminApp"), Boolean(owner));
  if (!owner) return;
  $("adminEmailLabel").textContent = owner.email || "Owner";
  await refresh();
}).catch(error => {
  console.error(error);
  $("adminError").textContent = "Could not reach Firebase. Check your connection and reload.";
});
