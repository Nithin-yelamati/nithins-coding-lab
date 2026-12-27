// Firebase configuration for Nithin's Coding Lab.
// Keep the Firebase project identifiers unchanged; the visible product name
// is independent from the Firebase project name.
// These values are public by design. Access is controlled by firestore.rules.

export const firebaseConfig = {
  apiKey: "AIzaSyAMrYLwuEZE8j8YOKSwzT7iedJ3HT4jOeU",
  authDomain: "python-coding-lab.firebaseapp.com",
  projectId: "python-coding-lab",
  storageBucket: "python-coding-lab.firebasestorage.app",
  messagingSenderId: "59913640914",
  appId: "1:59913640914:web:71c2ccb2a3d00c354cc60b"
};

export const FIREBASE_CONFIGURED = true;

// The owner account. Must match isAdmin() in firestore.rules.
export const ADMIN_UID = "eQsh8DBOfcUkwYDK2dwGLhqRfr33";

// Address of your deployed ai-worker, for example
// "https://coding-lab-ai.YOUR-NAME.workers.dev". Leave empty to use written hints only.
export const AI_HINT_URL = "";
