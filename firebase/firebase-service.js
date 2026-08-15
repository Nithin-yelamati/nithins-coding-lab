import { firebaseConfig, FIREBASE_CONFIGURED } from "./firebase-config.js";

let auth = null;
let db = null;
let firebaseLoaded = false;

async function loadFirebase() {
  if (!FIREBASE_CONFIGURED) return false;
  if (firebaseLoaded) return true;

  const appModule = await import("https://www.gstatic.com/firebasejs/12.1.0/firebase-app.js");
  const authModule = await import("https://www.gstatic.com/firebasejs/12.1.0/firebase-auth.js");
  const firestoreModule = await import("https://www.gstatic.com/firebasejs/12.1.0/firebase-firestore.js");

  const app = appModule.initializeApp(firebaseConfig);
  auth = authModule.getAuth(app);
  db = firestoreModule.getFirestore(app);
  window.__firebaseModules = { authModule, firestoreModule };
  firebaseLoaded = true;
  return true;
}

export function isFirebaseReady() {
  return FIREBASE_CONFIGURED;
}

export async function startAnonymousSession(name) {
  if (!FIREBASE_CONFIGURED) {
    let session;
    try {
      session = JSON.parse(localStorage.getItem("pcl_demo_session") || "null");
    } catch {
      session = null;
    }

    if (!session?.uid) {
      session = {
        uid: (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`),
        name,
        startedAt: new Date().toISOString()
      };
    } else {
      session.name = name;
    }

    localStorage.setItem("pcl_demo_session", JSON.stringify(session));
    localStorage.setItem("pcl_name", name);
    return { uid: session.uid, name, demo: true };
  }

  await loadFirebase();
  const { signInAnonymously } = window.__firebaseModules.authModule;
  const { doc, setDoc, getDoc, updateDoc, serverTimestamp } = window.__firebaseModules.firestoreModule;

  const result = await signInAnonymously(auth);
  const uid = result.user.uid;
  const ref = doc(db, "participants", uid);
  const snap = await getDoc(ref);

  if (!snap.exists()) {
    await setDoc(ref, {
      name,
      uid,
      startedAt: serverTimestamp(),
      lastActive: serverTimestamp(),
      solved: 0,
      attempts: 0,
      completion: 0
    });
  } else {
    await updateDoc(ref, { name, lastActive: serverTimestamp() });
  }

  localStorage.setItem("pcl_name", name);
  return { uid, name, demo: false };
}

export function getSavedSession() {
  const name = localStorage.getItem("pcl_name");
  return name ? { name } : null;
}

export function clearSession() {
  localStorage.removeItem("pcl_name");
  localStorage.removeItem("pcl_demo_session");
  Object.keys(localStorage).filter(k => k.startsWith("pcl_")).forEach(k => {
    if (k !== "pcl_name" && k !== "pcl_demo_session") localStorage.removeItem(k);
  });
}

export async function recordParticipantEvent(uid, data) {
  if (!FIREBASE_CONFIGURED) {
    const key = `pcl_progress_${uid}`;
    const current = JSON.parse(localStorage.getItem(key) || "{}");
    localStorage.setItem(key, JSON.stringify({
      ...current, ...data, updatedAt: new Date().toISOString()
    }));
    return;
  }

  await loadFirebase();
  const { doc, setDoc, serverTimestamp } = window.__firebaseModules.firestoreModule;
  await setDoc(doc(db, "participants", uid), {
    lastActive: serverTimestamp(),
    ...data
  }, { merge: true });
}

export async function recordQuestion(uid, qid, data) {
  if (!FIREBASE_CONFIGURED) {
    const key = `pcl_questions_${uid}`;
    const current = JSON.parse(localStorage.getItem(key) || "{}");
    current[qid] = {
      ...(current[qid] || {}),
      ...data,
      lastAttempt: new Date().toISOString()
    };
    localStorage.setItem(key, JSON.stringify(current));
    return;
  }

  await loadFirebase();
  const { doc, setDoc, serverTimestamp } = window.__firebaseModules.firestoreModule;
  await setDoc(doc(db, "participants", uid, "questions", qid), {
    ...data,
    updatedAt: serverTimestamp()
  }, { merge: true });
  await setDoc(doc(db, "participants", uid), {
    lastActive: serverTimestamp()
  }, { merge: true });
}

export async function adminLogin(email, password) {
  if (!FIREBASE_CONFIGURED) throw new Error("Firebase is not configured.");
  await loadFirebase();
  return window.__firebaseModules.authModule.signInWithEmailAndPassword(auth, email, password);
}

export function watchAuth(callback) {
  if (!FIREBASE_CONFIGURED) {
    callback(null);
    return () => {};
  }
  loadFirebase().then(() => {
    callback.authUnsubscribe = window.__firebaseModules.authModule.onAuthStateChanged(auth, callback);
  });
  return () => {};
}

export async function adminLogout() {
  if (FIREBASE_CONFIGURED) {
    await loadFirebase();
    await window.__firebaseModules.authModule.signOut(auth);
  }
}

export async function getParticipants() {
  if (!FIREBASE_CONFIGURED) return [];

  await loadFirebase();
  const { collection, query, orderBy, getDocs } = window.__firebaseModules.firestoreModule;
  const snap = await getDocs(query(collection(db, "participants"), orderBy("lastActive", "desc")));
  return snap.docs.map(d => ({ id: d.id, ...d.data() }));
}

export async function getParticipantQuestions(uid) {
  if (!FIREBASE_CONFIGURED) {
    return Object.entries(JSON.parse(localStorage.getItem(`pcl_questions_${uid}`) || "{}"))
      .map(([id, data]) => ({ id, ...data }));
  }

  await loadFirebase();
  const { collection, getDocs } = window.__firebaseModules.firestoreModule;
  const snap = await getDocs(collection(db, "participants", uid, "questions"));
  return snap.docs.map(d => ({ id: d.id, ...d.data() }));
}

export async function getQuestions() {
  if (!FIREBASE_CONFIGURED) {
    return fetch(new URL("../data/questions.json", import.meta.url)).then(r => r.json());
  }
  await loadFirebase();
  const { collection, getDocs, query, orderBy } = window.__firebaseModules.firestoreModule;
  const snap = await getDocs(query(collection(db, "questions"), orderBy("createdAt", "asc")));
  return snap.docs.map(d => ({ qid: d.id, ...d.data() }));
}

export async function createQuestion(question) {
  if (!FIREBASE_CONFIGURED) throw new Error("Firebase is not configured.");
  await loadFirebase();
  const { doc, setDoc, serverTimestamp } = window.__firebaseModules.firestoreModule;
  const qid = question.qid.trim();
  await setDoc(doc(db, "questions", qid), {
    ...question,
    qid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp()
  });
  return qid;
}

export async function deleteQuestion(qid) {
  if (!FIREBASE_CONFIGURED) throw new Error("Firebase is not configured.");
  await loadFirebase();
  const { doc, deleteDoc } = window.__firebaseModules.firestoreModule;
  await deleteDoc(doc(db, "questions", qid));
}

export async function seedStarterQuestions() {
  if (!FIREBASE_CONFIGURED) throw new Error("Firebase is not configured.");
  const response = await fetch(new URL("../data/questions.json", import.meta.url));
  const starterQuestions = await response.json();
  await loadFirebase();
  const { doc, setDoc, serverTimestamp } = window.__firebaseModules.firestoreModule;
  for (const question of starterQuestions) {
    await setDoc(doc(db, "questions", question.qid), {
      ...question,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    }, { merge: false });
  }
  return starterQuestions.length;
}

export { auth, db };
