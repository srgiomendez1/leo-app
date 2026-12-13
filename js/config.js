// Firebase web config. These values are public by design: what protects
// Leo's data is the allowlist in firestore.rules, not secrecy of this file.
// If the values start with "PASTE", the app runs in demo mode instead.
export const firebaseConfig = {
  apiKey: "AIzaSyChYC9TwhXOO6nbghPIUrevPU-NG2Da9Gw",
  authDomain: "leo-tracker-c2ebb.firebaseapp.com",
  projectId: "leo-tracker-c2ebb",
  storageBucket: "leo-tracker-c2ebb.firebasestorage.app",
  messagingSenderId: "1077766830579",
  appId: "1:1077766830579:web:80433e7c1df9839a507a86",
};

export const DEMO = firebaseConfig.apiKey.startsWith("PASTE");
