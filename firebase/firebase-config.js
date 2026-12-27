// Firebase configuration for Nithin's Coding Lab.
// These values are public by design. Access is controlled by firestore.rules.

export const firebaseConfig = {
  apiKey: "AIzaSyAxOkUectejDTRKsPrfiRwRplTNdadEObI",
  authDomain: "nithins-coding-lab.firebaseapp.com",
  projectId: "nithins-coding-lab",
  storageBucket: "nithins-coding-lab.firebasestorage.app",
  messagingSenderId: "374248962519",
  appId: "1:374248962519:web:889d354f1134d04dbff392"
};

export const FIREBASE_CONFIGURED = true;

// The Google account that opens /admin/. Must match isAdmin() in firestore.rules.
export const OWNER_EMAIL = "nithinyelamati621@gmail.com";

// Address of your deployed ai-worker, for example
// "https://coding-lab-ai.YOUR-NAME.workers.dev". Leave empty to use written hints only.
export const AI_HINT_URL = "";
