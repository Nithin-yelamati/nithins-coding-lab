import {
  adminLogin, adminLogout, watchAuth, getParticipants,
  getParticipantQuestions, getQuestions, createQuestion, deleteQuestion,
  seedStarterQuestions, isFirebaseReady
} from "../firebase/firebase-service.js";

const login = document.querySelector("#adminLogin");
const app = document.querySelector("#adminApp");
const form = document.querySelector("#adminLoginForm");
const error = document.querySelector("#adminError");
const table = document.querySelector("#participantsTable");
const detailCard = document.querySelector("#detailCard");
const search = document.querySelector("#searchParticipants");
const questionsTable = document.querySelector("#questionsTable");
const questionForm = document.querySelector("#questionForm");
const questionFormError = document.querySelector("#questionFormError");

let participants = [];
let rawParticipants = [];
let questions = [];

function participantKey(name) {
  return String(name || "Unnamed").trim().toLowerCase().replace(/\s+/g, " ");
}

function toDate(value) {
  if (!value) return null;
  const d = value?.toDate ? value.toDate() : new Date(value);
  return isNaN(d) ? null : d;
}

function latestDate(a, b) {
  const da = toDate(a), db = toDate(b);
  if (!da) return b || null;
  if (!db) return a || null;
  return da > db ? a : b;
}

function aggregateParticipants(rows) {
  const grouped = new Map();

  for (const row of rows) {
    const key = participantKey(row.name);
    if (!grouped.has(key)) {
      grouped.set(key, {
        id: key,
        name: String(row.name || "Unnamed").trim() || "Unnamed",
        sourceIds: [],
        solvedSet: new Set(),
        attempts: 0,
        lastActive: row.lastActive || null,
        completion: 0
      });
    }

    const group = grouped.get(key);
    if (!group.sourceIds.includes(row.id || row.uid)) {
      group.sourceIds.push(row.id || row.uid);
    }

    // Session-level solved counts are not added directly because the same
    // question may have been solved in several sessions by the same person.
    group.attempts += Number(row.attempts || 0);
    group.lastActive = latestDate(group.lastActive, row.lastActive);
  }

  return Array.from(grouped.values()).map(group => {
    group.solved = group.solvedSet.size;
    group.completion = questions.length
      ? Math.round((group.solved / questions.length) * 100)
      : 0;
    return group;
  });
}

function formatDate(value) {
  if (!value) return "—";
  const date = value?.toDate ? value.toDate() : new Date(value);
  return isNaN(date) ? "—" : date.toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
}

function escapeHtml(text) {
  return String(text ?? "").replace(/[&<>"']/g, c => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#039;" }[c]));
}

function renderStats() {
  const active = participants.filter(p => {
    const v = toDate(p.lastActive);
    return v && Date.now() - v.getTime() < 86400000;
  }).length;
  const solved = participants.reduce((n, p) => n + Number(p.solved || 0), 0);
  const completion = participants.length
    ? Math.round(participants.reduce((n, p) => n + Number(p.completion || 0), 0) / participants.length)
    : 0;

  document.querySelector("#statParticipants").textContent = participants.length;
  document.querySelector("#statActive").textContent = active;
  document.querySelector("#statSolved").textContent = solved;
  document.querySelector("#statCompletion").textContent = `${completion}%`;
}

function renderTable() {
  const term = search.value.trim().toLowerCase();
  const rows = participants.filter(p => String(p.name || "").toLowerCase().includes(term));

  table.innerHTML = rows.length ? rows.map(p => `
    <tr data-participant="${escapeHtml(p.id)}">
      <td>
        <strong>${escapeHtml(p.name || "Unnamed")}</strong>
        <small>${p.sourceIds.length} session${p.sourceIds.length === 1 ? "" : "s"}</small>
      </td>
      <td><div class="mini-progress"><span style="width:${Number(p.completion || 0)}%"></span></div>${Number(p.completion || 0)}%</td>
      <td>${p.attempts || 0}</td>
      <td>${Number(p.completion || 0)}%</td>
      <td>${formatDate(p.lastActive)}</td>
    </tr>`).join("") : `<tr><td colspan="5" class="empty">No participants found.</td></tr>`;

  table.querySelectorAll("tr[data-participant]").forEach(row =>
    row.addEventListener("click", () => showDetail(row.dataset.participant))
  );
}
async function showDetail(participantId) {
  const participant = participants.find(p => p.id === participantId);
  if (!participant) return;

  detailCard.classList.remove("hidden");
  document.querySelector("#detailName").textContent = participant.name || "Unnamed";
  document.querySelector("#detailSummary").innerHTML = `
    <div><span>Progress</span><strong>${participant.completion || 0}%</strong></div>
    <div><span>Solved</span><strong>${participant.solved || 0}/${questions.length}</strong></div>
    <div><span>Attempts</span><strong>${participant.attempts || 0}</strong></div>
    <div><span>Sessions</span><strong>${participant.sourceIds.length}</strong></div>`;

  // Merge all question activity belonging to the same name.
  const activities = await Promise.all(
    participant.sourceIds.map(uid => getParticipantQuestions(uid))
  );

  const byId = {};
  for (const sessionActivity of activities) {
    for (const item of sessionActivity) {
      const existing = byId[item.id] || {};
      byId[item.id] = {
        ...existing,
        opened: Boolean(existing.opened || item.opened),
        attempts: Number(existing.attempts || 0) + Number(item.attempts || 0),
        solved: Boolean(existing.solved || item.solved),
        lastAttempt: latestDate(existing.lastAttempt, item.lastAttempt),
        updatedAt: latestDate(existing.updatedAt, item.updatedAt)
      };
    }
  }

  document.querySelector("#detailTable").innerHTML = questions.map(q => {
    const a = byId[q.qid] || {};
    const status = a.solved ? "Solved" : a.attempts ? "Attempted" : "Not started";
    return `<tr>
      <td><strong>${escapeHtml(q.title)}</strong><small>${escapeHtml(q.qid)}</small></td>
      <td>${a.opened ? "Yes" : "—"}</td>
      <td>${a.attempts || 0}</td>
      <td><span class="status ${status.toLowerCase().replace(" ", "-")}">${status}</span></td>
      <td>${formatDate(a.lastAttempt || a.updatedAt)}</td>
    </tr>`;
  }).join("");

  detailCard.scrollIntoView({ behavior: "smooth", block: "start" });
}
function renderQuestionTable() {
  if (!questions.length) {
    questionsTable.innerHTML = `<tr><td colspan="5" class="empty">No questions in Firestore. Import the starter questions or add your first question.</td></tr>`;
    return;
  }
  questionsTable.innerHTML = questions.map(q => `
    <tr>
      <td><code>${escapeHtml(q.qid)}</code></td>
      <td><strong>${escapeHtml(q.title)}</strong></td>
      <td>${escapeHtml(q.topic)}</td>
      <td><span class="difficulty ${String(q.difficulty || "").toLowerCase()}">${escapeHtml(q.difficulty)}</span></td>
      <td><button class="danger-btn delete-question" data-qid="${escapeHtml(q.qid)}">Delete</button></td>
    </tr>`).join("");
  questionsTable.querySelectorAll(".delete-question").forEach(btn => btn.addEventListener("click", () => removeQuestion(btn.dataset.qid)));
}

async function loadQuestions() {
  questions = await getQuestions();
  renderQuestionTable();
}

async function removeQuestion(qid) {
  const q = questions.find(item => item.qid === qid);
  if (!q) return;
  if (!confirm(`Delete "${q.title}"? This removes it from the student question list.`)) return;
  try {
    await deleteQuestion(qid);
    questions = questions.filter(item => item.qid !== qid);
    renderQuestionTable();
    renderTable();
  } catch (e) {
    alert(`Could not delete question: ${e.message}`);
  }
}

function clearQuestionForm() {
  ["qId","qTitle","qTopic","qDescription","qExample","qExpected","qConstraints","qStarter"].forEach(id => document.querySelector(`#${id}`).value = "");
  document.querySelector("#qDifficulty").value = "Easy";
  questionFormError.textContent = "";
}

async function saveQuestion() {
  questionFormError.textContent = "";
  const qid = document.querySelector("#qId").value.trim().toUpperCase();
  const title = document.querySelector("#qTitle").value.trim();
  const topic = document.querySelector("#qTopic").value.trim();
  const difficulty = document.querySelector("#qDifficulty").value;
  const description = document.querySelector("#qDescription").value.trim();
  const example = document.querySelector("#qExample").value.trim();
  const expectedOutput = document.querySelector("#qExpected").value.trim();
  const constraints = document.querySelector("#qConstraints").value.split("\n").map(x => x.trim()).filter(Boolean);
  const starterCode = document.querySelector("#qStarter").value;

  if (!qid || !/^[A-Z0-9_-]+$/.test(qid)) return void (questionFormError.textContent = "Question ID is required and can use letters, numbers, _ or -.");
  if (!title || !topic || !description) return void (questionFormError.textContent = "Title, topic and description are required.");
  if (questions.some(q => q.qid === qid)) return void (questionFormError.textContent = "That Question ID already exists.");

  try {
    await createQuestion({ qid, title, topic, difficulty, description, example, expectedOutput, constraints, starterCode });
    await loadQuestions();
    clearQuestionForm();
    questionForm.classList.add("hidden");
    alert("Question added successfully.");
  } catch (e) {
    questionFormError.textContent = e.message;
  }
}

async function refresh() {
  rawParticipants = await getParticipants();
  await loadQuestions();
  participants = aggregateParticipants(rawParticipants);
  renderStats();
  renderTable();
}

form.addEventListener("submit", async e => {
  e.preventDefault(); error.textContent = "";
  try { await adminLogin(document.querySelector("#adminEmail").value, document.querySelector("#adminPassword").value); }
  catch (e) { error.textContent = e.message.replace("Firebase: ", ""); }
});

search.addEventListener("input", renderTable);
document.querySelector("#refreshData").addEventListener("click", refresh);
document.querySelector("#closeDetail").addEventListener("click", () => detailCard.classList.add("hidden"));
document.querySelector("#signOut").addEventListener("click", adminLogout);
document.querySelector("#openQuestionForm").addEventListener("click", () => { clearQuestionForm(); questionForm.classList.remove("hidden"); document.querySelector("#qId").focus(); });
document.querySelector("#cancelQuestion").addEventListener("click", () => questionForm.classList.add("hidden"));
document.querySelector("#saveQuestion").addEventListener("click", saveQuestion);
document.querySelector("#seedQuestions").addEventListener("click", async () => {
  if (!confirm("Import the 6 starter questions into Firestore? Existing questions with the same IDs will be replaced.")) return;
  try {
    const count = await seedStarterQuestions();
    await loadQuestions();
    alert(`${count} starter questions imported.`);
  } catch (e) { alert(`Could not import starter questions: ${e.message}`); }
});

if (!isFirebaseReady()) error.textContent = "Firebase is not configured. Add your web config before using the owner dashboard.";
watchAuth(async user => {
  if (user && !user.isAnonymous) {
    login.classList.add("hidden"); app.classList.remove("hidden");
    document.querySelector("#adminEmailLabel").textContent = user.email || "Owner";
    await loadQuestions(); await refresh();
  } else { login.classList.remove("hidden"); app.classList.add("hidden"); }
});
