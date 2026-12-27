import { firebaseConfig, FIREBASE_CONFIGURED, OWNER_EMAIL } from "./firebase-config.js";

const SDK = "https://www.gstatic.com/firebasejs/12.1.0";
const NAME_KEY = "pcl_name";
const DEMO_KEY = "pcl_demo_session";

let auth = null;
let db = null;
let A = null; // auth module
let F = null; // firestore module
let loading = null;

export function loadFirebase() {
  if (!FIREBASE_CONFIGURED) return Promise.resolve(false);
  loading ??= (async () => {
    const [app, authModule, firestore] = await Promise.all([
      import(`${SDK}/firebase-app.js`),
      import(`${SDK}/firebase-auth.js`),
      import(`${SDK}/firebase-firestore.js`)
    ]);
    const instance = app.initializeApp(firebaseConfig);
    A = authModule;
    F = firestore;
    auth = A.getAuth(instance);
    db = F.getFirestore(instance);
    await auth.authStateReady();
    return true;
  })().catch(error => {
    loading = null;
    throw error;
  });
  return loading;
}

export const isFirebaseReady = () => FIREBASE_CONFIGURED;

const readJson = (key, fallback) => {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; }
  catch { return fallback; }
};
const writeJson = (key, value) => localStorage.setItem(key, JSON.stringify(value));

const usesGoogle = user => Boolean(user?.providerData?.some(p => p.providerId === "google.com"));
const isStudent = user => Boolean(user && (user.isAnonymous || usesGoogle(user)));
const cleanName = name => String(name || "").trim().replace(/\s+/g, " ").slice(0, 60);

// ---------- Student sessions ----------

export function getSavedSession() {
  const name = localStorage.getItem(NAME_KEY);
  return name ? { name } : null;
}

async function openProfile(user, name) {
  const ref = F.doc(db, "participants", user.uid);
  const snap = await F.getDoc(ref);
  const google = usesGoogle(user);
  // A Google student keeps the name already on their profile.
  const finalName = cleanName((google && snap.data()?.name) || name || user.displayName) || "Student";
  if (snap.exists()) {
    await F.updateDoc(ref, { name: finalName, lastActive: F.serverTimestamp() });
  } else {
    await F.setDoc(ref, {
      name: finalName, uid: user.uid,
      startedAt: F.serverTimestamp(), lastActive: F.serverTimestamp(),
      solved: 0, attempts: 0, completion: 0, points: 0, solvedIds: [], days: []
    });
  }
  localStorage.setItem(NAME_KEY, finalName);
  return { uid: user.uid, name: finalName, google, demo: false, days: snap.data()?.days || [] };
}

/** Continue as the student already signed in here, or start a new guest. */
export async function startStudentSession(name) {
  if (!FIREBASE_CONFIGURED) {
    const session = readJson(DEMO_KEY, null) || {
      uid: crypto.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`,
      startedAt: new Date().toISOString()
    };
    session.name = cleanName(name);
    writeJson(DEMO_KEY, session);
    localStorage.setItem(NAME_KEY, session.name);
    return { uid: session.uid, name: session.name, google: false, demo: true, days: [] };
  }
  await loadFirebase();
  const user = isStudent(auth.currentUser) ? auth.currentUser : (await A.signInAnonymously(auth)).user;
  return openProfile(user, name);
}

/** Who is signed in on this browser: null, or { uid, google }. Call after loadFirebase(). */
export function currentStudent() {
  const user = auth?.currentUser;
  return isStudent(user) ? { uid: user.uid, google: usesGoogle(user) } : null;
}

/**
 * Sign in with Google. With keepGuest, the guest's progress moves to the Google account.
 * loadFirebase() must have finished before the click, or browsers block the popup.
 */
export async function signInWithGoogle({ name = "", keepGuest = false } = {}) {
  const provider = new A.GoogleAuthProvider();
  const guest = auth.currentUser;
  if (!guest?.isAnonymous || !keepGuest) {
    return openProfile((await A.signInWithPopup(auth, provider)).user, name);
  }
  try {
    const { user } = await A.linkWithPopup(guest, provider);
    await user.getIdToken(true);
    return openProfile(user, name);
  } catch (error) {
    if (error.code !== "auth/credential-already-in-use") throw error;
    // This Google account already has a profile, so copy the guest's work into it.
    const credential = A.GoogleAuthProvider.credentialFromError(error);
    const rows = await getParticipantQuestions(guest.uid);
    const guestRef = F.doc(db, "participants", guest.uid);
    await F.setDoc(guestRef, { merged: true }, { merge: true });
    let user;
    try {
      ({ user } = await A.signInWithCredential(auth, credential));
    } catch (failure) {
      await F.setDoc(guestRef, { merged: false }, { merge: true });
      throw failure;
    }
    const session = await openProfile(user, name);
    const mine = new Map((await getParticipantQuestions(user.uid)).map(r => [r.id, r]));
    for (const { id, updatedAt, ...row } of rows) {
      const own = mine.get(id);
      if (own?.solved || !row.attempts) continue;
      await recordQuestion(user.uid, id, { ...row, attempts: (own?.attempts || 0) + row.attempts });
    }
    const from = `ncl_code_${guest.uid}`;
    const to = `ncl_code_${user.uid}`;
    writeJson(to, { ...readJson(from, {}), ...readJson(to, {}) });
    return session;
  }
}

/** Really end the session, so the next student on this computer starts clean. */
export async function endStudentSession() {
  if (FIREBASE_CONFIGURED) {
    await loadFirebase();
    const user = auth.currentUser;
    if (user?.isAnonymous) clearLocal(user.uid);
    await A.signOut(auth);
  } else {
    clearLocal(readJson(DEMO_KEY, {})?.uid);
  }
  Object.keys(localStorage).filter(k => k.startsWith("pcl_")).forEach(k => localStorage.removeItem(k));
}

function clearLocal(uid) {
  if (!uid) return;
  Object.keys(localStorage).filter(k => k.startsWith("ncl_") && k.endsWith(`_${uid}`)).forEach(k => localStorage.removeItem(k));
}

export async function getIdToken() {
  await loadFirebase();
  return auth?.currentUser?.getIdToken() ?? "";
}

// ---------- Progress ----------

export async function recordParticipant(uid, data) {
  if (!FIREBASE_CONFIGURED) {
    const key = `pcl_progress_${uid}`;
    return writeJson(key, { ...readJson(key, {}), ...data, updatedAt: new Date().toISOString() });
  }
  await loadFirebase();
  await F.setDoc(F.doc(db, "participants", uid), { ...data, lastActive: F.serverTimestamp() }, { merge: true });
}

export async function recordQuestion(uid, qid, data) {
  if (!FIREBASE_CONFIGURED) {
    const key = `pcl_questions_${uid}`;
    const all = readJson(key, {});
    all[qid] = { ...all[qid], ...data };
    return writeJson(key, all);
  }
  await loadFirebase();
  await F.setDoc(F.doc(db, "participants", uid, "questions", qid), { ...data, updatedAt: F.serverTimestamp() }, { merge: true });
}

export async function getParticipantQuestions(uid) {
  if (!FIREBASE_CONFIGURED) {
    return Object.entries(readJson(`pcl_questions_${uid}`, {})).map(([id, data]) => ({ ...data, id }));
  }
  await loadFirebase();
  const snap = await F.getDocs(F.collection(db, "participants", uid, "questions"));
  return snap.docs.map(d => ({ ...d.data(), id: d.id }));
}

// ---------- Leaderboard ----------

export async function getLeaderboard(max = 50) {
  if (!FIREBASE_CONFIGURED) return [];
  await loadFirebase();
  const snap = await F.getDocs(F.query(F.collection(db, "leaderboard"), F.orderBy("points", "desc"), F.limit(max)));
  return snap.docs.map(d => ({ ...d.data(), id: d.id }));
}

export async function isOnLeaderboard(uid) {
  if (!FIREBASE_CONFIGURED) return false;
  await loadFirebase();
  return (await F.getDoc(F.doc(db, "leaderboard", uid))).exists();
}

export async function saveLeaderboardScore(uid, { name, points, solved }) {
  await loadFirebase();
  await F.setDoc(F.doc(db, "leaderboard", uid), { name, points, solved, updatedAt: F.serverTimestamp() });
}

export async function leaveLeaderboard(uid) {
  await loadFirebase();
  await F.deleteDoc(F.doc(db, "leaderboard", uid));
}

// ---------- Contests ----------

export async function getContests() {
  if (!FIREBASE_CONFIGURED) return [];
  await loadFirebase();
  const snap = await F.getDocs(F.query(F.collection(db, "contests"), F.orderBy("startAt", "desc")));
  return snap.docs.map(d => {
    const data = d.data();
    return { ...data, id: d.id, startAt: data.startAt.toMillis(), endAt: data.endAt.toMillis() };
  });
}

export async function createContest({ title, startAt, endAt, qids }) {
  await loadFirebase();
  await F.addDoc(F.collection(db, "contests"), {
    title, qids,
    startAt: F.Timestamp.fromMillis(startAt),
    endAt: F.Timestamp.fromMillis(endAt),
    createdAt: F.serverTimestamp()
  });
}

export async function deleteContest(id) {
  await loadFirebase();
  const entries = await F.getDocs(F.collection(db, "contests", id, "entries"));
  await Promise.all(entries.docs.map(d => F.deleteDoc(d.ref)));
  await F.deleteDoc(F.doc(db, "contests", id));
}

/** Read this student's entry, creating an empty one the first time. */
export async function joinContest(id, uid, name) {
  await loadFirebase();
  const ref = F.doc(db, "contests", id, "entries", uid);
  const snap = await F.getDoc(ref);
  if (snap.exists()) return snap.data();
  const entry = { name, points: 0, solvedIds: [] };
  await F.setDoc(ref, { ...entry, updatedAt: F.serverTimestamp() });
  return entry;
}

export async function saveContestEntry(id, uid, { name, points, solvedIds }) {
  await loadFirebase();
  await F.setDoc(F.doc(db, "contests", id, "entries", uid), { name, points, solvedIds, updatedAt: F.serverTimestamp() });
}

/** Highest points first; ties go to whoever got there earlier. */
export async function getStandings(id) {
  await loadFirebase();
  const snap = await F.getDocs(F.collection(db, "contests", id, "entries"));
  const time = row => row.updatedAt?.toMillis?.() ?? 0;
  return snap.docs.map(d => ({ ...d.data(), id: d.id })).sort((a, b) => b.points - a.points || time(a) - time(b));
}

// ---------- Owner ----------

const isOwner = user => usesGoogle(user) && user.emailVerified && user.email === OWNER_EMAIL;

/** Opens the Google popup. loadFirebase() must have finished before the click. */
export async function adminLogin() {
  const provider = new A.GoogleAuthProvider();
  provider.setCustomParameters({ prompt: "select_account" });
  const { user } = await A.signInWithPopup(auth, provider);
  if (!isOwner(user)) {
    await A.signOut(auth);
    throw new Error(`${user.email} is not the owner of this lab.`);
  }
}

export async function watchOwner(callback) {
  if (!FIREBASE_CONFIGURED) return callback(null);
  await loadFirebase();
  A.onAuthStateChanged(auth, user => callback(isOwner(user) ? user : null));
}

export async function adminLogout() {
  await loadFirebase();
  await A.signOut(auth);
}

export async function getParticipants() {
  if (!FIREBASE_CONFIGURED) return [];
  await loadFirebase();
  const snap = await F.getDocs(F.query(F.collection(db, "participants"), F.orderBy("lastActive", "desc")));
  return snap.docs.map(d => ({ ...d.data(), id: d.id })).filter(p => !p.merged);
}

// ---------- Question bank ----------

// "no-cache" checks for a newer file first, so an import never uses an old saved copy.
async function starterQuestions() {
  const response = await fetch(new URL("../data/questions.json", import.meta.url), { cache: "no-cache" });
  if (!response.ok) throw new Error("Could not load the starter questions.");
  return response.json();
}

/** Questions from Firestore, or the starter set when the question bank is empty. */
export async function getQuestions({ fallback = true } = {}) {
  let rows = [];
  if (FIREBASE_CONFIGURED) {
    await loadFirebase();
    const snap = await F.getDocs(F.collection(db, "questions"));
    rows = snap.docs.map(d => ({ ...d.data(), qid: d.id }));
  }
  return rows.length || !fallback ? rows : starterQuestions();
}

export async function saveQuestion(question, { isNew }) {
  await loadFirebase();
  const { qid, ...data } = question;
  const ref = F.doc(db, "questions", qid);
  if (isNew) {
    await F.setDoc(ref, { ...data, qid, createdAt: F.serverTimestamp(), updatedAt: F.serverTimestamp() });
  } else {
    await F.updateDoc(ref, { ...data, expectedOutput: F.deleteField(), updatedAt: F.serverTimestamp() });
  }
}

export async function deleteQuestion(qid) {
  await loadFirebase();
  await F.deleteDoc(F.doc(db, "questions", qid));
}

/** Add the starter questions. Existing ones are replaced only when asked. */
export async function importStarterQuestions({ existing, replace }) {
  const list = (await starterQuestions()).filter(q => replace || !existing.has(q.qid));
  await loadFirebase();
  const batch = F.writeBatch(db);
  for (const q of list) {
    batch.set(F.doc(db, "questions", q.qid), { ...q, createdAt: F.serverTimestamp(), updatedAt: F.serverTimestamp() });
  }
  await batch.commit();
  return list.length;
}
