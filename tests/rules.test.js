import { before, after, beforeEach, test } from "node:test";
import { readFileSync } from "node:fs";
import { initializeTestEnvironment, assertSucceeds as ok, assertFails as no } from "@firebase/rules-unit-testing";
import { doc, setDoc, getDoc, updateDoc, deleteDoc, getDocs, collection, serverTimestamp, Timestamp } from "firebase/firestore";

const OWNER = "nithinyelamati621@gmail.com";
let env;

before(async () => {
  env = await initializeTestEnvironment({
    projectId: "demo-coding-lab",
    firestore: { rules: readFileSync(new URL("../firestore.rules", import.meta.url), "utf8"), host: "127.0.0.1", port: 8080 }
  });
});
after(() => env.cleanup());
beforeEach(() => env.clearFirestore());

const as = (uid, provider) => env.authenticatedContext(uid, { firebase: { sign_in_provider: provider } }).firestore();
const guest = uid => as(uid, "anonymous");
const signedIn = (uid, email, provider, verified) => env.authenticatedContext(uid, {
  email, email_verified: verified, firebase: { sign_in_provider: provider }
}).firestore();
const owner = () => signedIn("owner", OWNER, "google.com", true);
const seed = work => env.withSecurityRulesDisabled(ctx => work(ctx.firestore()));
const profile = (uid, extra) => ({
  name: "Asha", uid, startedAt: serverTimestamp(), lastActive: serverTimestamp(),
  solved: 0, attempts: 0, completion: 0, points: 0, solvedIds: [], days: [], ...extra
});

test("students manage only their own profile", async () => {
  await ok(setDoc(doc(guest("a"), "participants/a"), profile("a")));
  await ok(setDoc(doc(as("g", "google.com"), "participants/g"), profile("g")));
  await ok(updateDoc(doc(guest("a"), "participants/a"), { solved: 2, points: 30, solvedIds: ["PY001", "PY002"], days: ["2026-12-27"] }));
  await ok(getDoc(doc(guest("a"), "participants/a")));
  await no(getDoc(doc(guest("b"), "participants/a")));
  await no(updateDoc(doc(guest("b"), "participants/a"), { name: "Hacked" }));
  await no(getDocs(collection(guest("a"), "participants")));
  await no(deleteDoc(doc(guest("a"), "participants/a")));
  await ok(getDocs(collection(owner(), "participants")));
});

test("bad profile values are refused", async () => {
  const ref = doc(guest("a"), "participants/a");
  await no(setDoc(ref, profile("a", { name: "x".repeat(61) })));
  await no(setDoc(ref, profile("a", { name: "" })));
  await no(setDoc(ref, profile("a", { points: "lots" })));
  await no(setDoc(ref, profile("a", { solved: -1 })));
  await no(setDoc(ref, profile("a", { isAdmin: true })));
  await no(setDoc(ref, profile("b")));
});

test("profiles saved by the older version still work", async () => {
  await seed(db => setDoc(doc(db, "participants/a"), {
    name: "Old", uid: "a", startedAt: new Date(), lastActive: new Date(), solved: 7, attempts: 9, completion: 117
  }));
  await ok(updateDoc(doc(guest("a"), "participants/a"), { name: "Old", lastActive: serverTimestamp() }));
});

test("a solved problem cannot become unsolved", async () => {
  const ref = doc(guest("a"), "participants/a/questions/PY001");
  await ok(setDoc(ref, { opened: true, updatedAt: serverTimestamp() }, { merge: true }));
  await ok(setDoc(ref, { attempts: 1, solved: true, code: "print(1)", passed: 3, total: 3, qv: 2 }, { merge: true }));
  await ok(setDoc(ref, { attempts: 2 }, { merge: true }));
  await no(setDoc(ref, { attempts: 3, solved: false }, { merge: true }));
  await no(setDoc(ref, { code: "x".repeat(20001) }, { merge: true }));
  await ok(getDocs(collection(owner(), "participants/a/questions")));
  await no(getDocs(collection(guest("b"), "participants/a/questions")));
});

test("only the owner edits questions", async () => {
  await ok(setDoc(doc(owner(), "questions/PY001"), { title: "Hi" }));
  await ok(getDocs(collection(guest("a"), "questions")));
  await no(setDoc(doc(guest("a"), "questions/PY001"), { title: "No" }));
  await no(setDoc(doc(as("x", "password"), "questions/PY001"), { title: "No" }));
  await no(setDoc(doc(signedIn("x", OWNER, "google.com", false), "questions/PY001"), { title: "No" }));
  await no(setDoc(doc(signedIn("x", OWNER, "password", true), "questions/PY001"), { title: "No" }));
  await no(setDoc(doc(signedIn("x", "someone@gmail.com", "google.com", true), "questions/PY001"), { title: "No" }));
  await no(getDocs(collection(env.unauthenticatedContext().firestore(), "questions")));
});

test("leaderboard: join, update and leave your own row", async () => {
  const row = { name: "Asha", points: 30, solved: 2, updatedAt: serverTimestamp() };
  await ok(setDoc(doc(guest("a"), "leaderboard/a"), row));
  await ok(getDocs(collection(guest("b"), "leaderboard")));
  await no(setDoc(doc(guest("b"), "leaderboard/a"), row));
  await no(setDoc(doc(guest("b"), "leaderboard/b"), { ...row, points: 999999 }));
  await no(deleteDoc(doc(guest("b"), "leaderboard/a")));
  await ok(deleteDoc(doc(guest("a"), "leaderboard/a")));
});

test("contests: entries count only while the contest is live", async () => {
  const at = minutes => Timestamp.fromMillis(Date.now() + minutes * 60000);
  await seed(async db => {
    await setDoc(doc(db, "contests/live"), { title: "Live", startAt: at(-5), endAt: at(30), qids: ["PY001"] });
    await setDoc(doc(db, "contests/later"), { title: "Later", startAt: at(5), endAt: at(30), qids: ["PY001"] });
    await setDoc(doc(db, "contests/over"), { title: "Over", startAt: at(-30), endAt: at(-5), qids: ["PY001"] });
    await setDoc(doc(db, "contests/over/entries/a"), { name: "Asha", points: 0, solvedIds: [], updatedAt: at(-20) });
  });
  const entry = (points, solvedIds) => ({ name: "Asha", points, solvedIds, updatedAt: serverTimestamp() });
  const db = guest("a");
  await no(setDoc(doc(db, "contests/live/entries/a"), entry(10, ["PY001"])));
  await ok(setDoc(doc(db, "contests/live/entries/a"), entry(0, [])));
  await ok(setDoc(doc(db, "contests/live/entries/a"), entry(10, ["PY001"])));
  await no(setDoc(doc(db, "contests/live/entries/a"), entry(10, [])));
  await no(setDoc(doc(db, "contests/live/entries/b"), entry(0, [])));
  await no(setDoc(doc(db, "contests/later/entries/a"), entry(0, [])));
  await no(setDoc(doc(db, "contests/over/entries/a"), entry(10, ["PY001"])));
  await ok(getDocs(collection(guest("b"), "contests/live/entries")));
  await no(setDoc(doc(db, "contests/mine"), { title: "x", startAt: at(0), endAt: at(9), qids: [] }));
  await ok(setDoc(doc(owner(), "contests/mine"), { title: "x", startAt: at(0), endAt: at(9), qids: [] }));
  await ok(deleteDoc(doc(owner(), "contests/live/entries/a")));
});
