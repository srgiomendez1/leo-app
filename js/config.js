// Firebase web config. These values are public by design: what protects
// Leo's data is the allowlist in firestore.rules, not secrecy of this file.
// Until real values are pasted in, the app runs in demo mode (data stays in
// this browser only).
export const firebaseConfig = {
  apiKey: "PASTE_API_KEY",
  authDomain: "PASTE_PROJECT_ID.firebaseapp.com",
  projectId: "PASTE_PROJECT_ID",
  storageBucket: "PASTE_PROJECT_ID.appspot.com",
  messagingSenderId: "PASTE_SENDER_ID",
  appId: "PASTE_APP_ID",
};

export const DEMO = firebaseConfig.apiKey.startsWith("PASTE");
