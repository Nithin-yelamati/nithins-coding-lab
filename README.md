# Nithin's Coding Lab

A browser-based Python practice platform with:

- Name-only participant onboarding
- Firebase Anonymous Authentication
- Firestore progress/activity tracking
- Owner dashboard with participant analytics
- Pyodide browser-side Python execution
- Responsive dark UI
- Question/topic filters
- Attempts, solved state and last-active tracking
- Firebase security rules

## 1. Firebase setup

Create a Firebase project.

Enable:

1. Authentication → Sign-in method → Anonymous
2. Authentication → Sign-in method → Email/Password
3. Firestore Database

Create a Web App in Firebase Project Settings and copy its Web SDK config into:

`firebase/firebase-config.js`

Do not add a Firebase service-account private key anywhere in this frontend project.

## 2. Create the owner account

In Firebase Authentication → Users, add an Email/Password user for yourself.

Use that account only at:

`/admin/`

Participants never need to log in.

## 3. Firestore rules

Publish `firestore.rules` in Firebase Console → Firestore → Rules.

For a production deployment, review and tighten rules around your chosen owner email/domain.

## 4. Local testing

Because ES modules and Firebase work best over HTTP, run a small local server from this folder.

Examples:

```bash
python -m http.server 8000
```

Then open:

`http://localhost:8000/`

## 5. GitHub Pages

Commit the project to your repository and enable GitHub Pages from the branch/folder containing `index.html`.

Your student link will be:

`https://YOUR-USERNAME.github.io/python-platform/`

Owner dashboard:

`https://YOUR-USERNAME.github.io/python-platform/admin/`

## Important judging note

The current demo uses expected output stored in `data/questions.json`. This is suitable for a review/prototype, but it is NOT secure for a high-stakes assessment because participants can inspect the expected output in browser developer tools.

For a serious assessment mode, move hidden test cases and judging to a trusted server/execution service.

## Suggested next improvements

- Hidden test cases / server-side judging
- CodeMirror or Monaco editor
- Per-question score and points
- Timed assessments
- CSV export from owner dashboard
- Activity timeline
- Charts
- Contest mode
- Owner-configurable question sets


## Local demo mode
If Firebase is not configured, the participant side uses a browser-local demo session. No Firebase CDN modules are loaded in this mode, so the landing page can be tested without Firebase credentials.


## Project name
**Nithin's Coding Lab**

## Public website

Live site: https://nithin-yelamati.github.io/nithins-coding-lab/

The project includes `robots.txt` and `sitemap.xml` for search-engine discovery.
