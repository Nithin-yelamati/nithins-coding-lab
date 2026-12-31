# Nithin's Coding Lab

Learn Python by solving problems in the browser.

**Live:** https://nithin-yelamati.github.io/nithins-coding-lab/

## Screenshots

![Home page with a muggu drawn by code](docs/images/home.png)

**Solve a problem and see every test**

![An accepted answer with 4 of 4 tests passed](docs/images/accepted.png)

| A hidden test catches a small mistake | An endless loop is stopped and explained |
|---|---|
| ![3 of 4 tests passed, one hidden test failed](docs/images/hidden-test-failed.png) | ![Output stopped with a plain-English explanation](docs/images/endless-loop.png) |

**Your muggu fills in as you solve problems**

![Progress by topic, with points and a streak](docs/images/progress.png)

<sub>Taken from a local copy with a test student, so sign-in with Google isn't shown.</sub>

## Features

**Students**
- Start with just a name, or sign in with Google to keep progress on every device
- Two sets: 45 Beginner problems, and 45 Challenges in the style of coding rounds (arrays, stacks, binary search, dynamic programming, graphs and more)
- Every answer is checked against several visible and hidden tests
- Code editor with highlighting, line numbers and auto-indent
- Python runs in a Web Worker with a 6-second limit and a Stop button, so an endless loop can't freeze the page
- Questions can't be copied, and code from outside can't be pasted into the editor, so students write their own answers
- Step-by-step hints, plain-English error explanations and optional AI help
- Streak, points, achievements, topic progress, an opt-in leaderboard and timed contests

**Owner** (`/admin/`)
- Participant progress, filters and CSV export
- Add, edit, delete and import questions with test cases
- Create contests and see standings

## Setup

### 1. Firebase

Create a project and enable:

1. Authentication → Sign-in method: **Anonymous** and **Google**
2. Authentication → Settings → Authorized domains: add `nithin-yelamati.github.io`
3. Firestore Database

Copy the web app config into `firebase/firebase-config.js`. These values are public by design. Never add a service-account key to this project.

### 2. Owner account

The owner signs in to `/admin/` with Google. Put your Gmail address in two places: `OWNER_EMAIL` in `firebase/firebase-config.js` and `isAdmin()` in `firestore.rules`.

### 3. Security rules

Paste `firestore.rules` into Firebase Console → Firestore → Rules and publish. Do this again whenever the file changes.

### 4. Questions

Open `/admin/` and choose **Import starter questions**. Until your question bank has something in it, students see the starter set from `data/questions.json`.

### 5. AI help (optional)

See `ai-worker/README.md`.

## Run locally

```bash
python -m http.server 8000
```

Open http://localhost:8000/. To try the student side without Firebase, set `FIREBASE_CONFIGURED` to `false`.

## Development

There is no build step for the site itself.

- `vendor/editor.js` is CodeMirror, bundled from `tools/editor` with `npm install && npm run build`.
- `tests/` checks the security rules in the Firestore emulator (needs Java): `cd tests && npm install && npm test`. GitHub Actions runs it when the rules change.

## Design

The pattern on the home page is a muggu, drawn by `js/muggu.js`. Colours come from muggu powders. Type is Tiro Telugu, Anek Latin and Red Hat Mono, stored in `fonts/` under the SIL Open Font License.

## Limits

Blocking copy and paste makes cheating slower, not impossible. A student can still photograph a question, use developer tools, or type out code from another screen.

Code is judged in the student's own browser. A student with developer tools can read the hidden tests or send a false score. That is fine for practice and friendly contests, but not for graded exams, which need judging on a server.
