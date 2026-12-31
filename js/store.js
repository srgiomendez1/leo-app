// Data layer: Firebase (Auth + Firestore) when configured, otherwise a
// localStorage demo so the app can be previewed before Firebase exists.
import { firebaseConfig, DEMO } from "./config.js";

const V = "10.14.1";
const FAMILY = "leo";
let fb = null; // loaded Firebase modules + instances

export const isDemo = DEMO;

// ---------- auth ----------
export async function initAuth(onUser) {
  if (DEMO) {
    onUser({ email: "demo@example.com", displayName: "Demo" });
    return;
  }
  const appMod = await import(`https://www.gstatic.com/firebasejs/${V}/firebase-app.js`);
  const authMod = await import(`https://www.gstatic.com/firebasejs/${V}/firebase-auth.js`);
  const fsMod = await import(`https://www.gstatic.com/firebasejs/${V}/firebase-firestore.js`);
  const app = appMod.initializeApp(firebaseConfig);
  const auth = authMod.getAuth(app);
  const db = fsMod.initializeFirestore(app, {
    localCache: fsMod.persistentLocalCache({ tabManager: fsMod.persistentMultipleTabManager() }),
  });
  fb = { ...authMod, ...fsMod, auth, db };

  // Finish an email-link sign-in if we arrived from one.
  if (authMod.isSignInWithEmailLink(auth, location.href)) {
    let email = localStorage.getItem("leo.emailForSignIn");
    if (!email) email = prompt("Confirm your email to finish signing in");
    if (email) {
      try {
        await authMod.signInWithEmailLink(auth, email.trim(), location.href);
        localStorage.removeItem("leo.emailForSignIn");
      } catch (e) {
        alert("That sign-in link didn't work (it may be old or already used). Please request a new one.");
      }
      history.replaceState(null, "", location.pathname);
    }
  }
  authMod.onAuthStateChanged(auth, (u) => onUser(u ? { email: u.email, displayName: u.displayName } : null));
}

// Opened from an iPhone or iPad home screen icon. Those apps keep their own storage, separate from Safari,
// and a Google redirect leaves the app, so sign-in there goes through a popup or a pasted email link.
const isStandalone = () => navigator.standalone === true || !!window.matchMedia?.("(display-mode: standalone)").matches;
const isIOS = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
export const iosHomeScreen = () => isIOS() && isStandalone();

export async function signInGoogle() {
  const p = new fb.GoogleAuthProvider();
  p.setCustomParameters({ prompt: "select_account" });
  try {
    await fb.signInWithPopup(fb.auth, p);
  } catch (e) {
    if (e.code === "auth/popup-closed-by-user" || e.code === "auth/cancelled-popup-request") throw e;
    if (iosHomeScreen()) {
      const err = new Error("Google sign-in didn't finish in the home screen app. Use the email link below instead.");
      err.code = "leo/ios-home-screen";
      throw err;
    }
    // Popups are flaky on some phones; fall back to a full-page redirect.
    if (String(e.code).includes("popup")) await fb.signInWithRedirect(fb.auth, p);
    else throw e;
  }
}

export const savedEmail = () => localStorage.getItem("leo.emailForSignIn") || "";
// Finish an email-link sign-in from a link pasted into the app (the home screen app can't receive the tap).
// Accepts the bare link, a whole pasted email, or a link wrapped by a mail app's redirect.
export function findSignInLink(text) {
  const urls = String(text || "").match(/https?:\/\/[^\s<>"']+/g) || [];
  const tries = [];
  for (let u of urls) {
    u = u.replace(/&amp;/g, "&").replace(/[)\].,;]+$/, "");
    tries.push(u);
    try { const q = new URL(u).searchParams; for (const k of ["q", "url", "link", "u"]) if (q.get(k)) tries.push(q.get(k)); } catch {}
  }
  return tries.find((u) => /[?&]oobCode=/.test(u) && /[?&]mode=signIn/.test(u) && (!fb || fb.isSignInWithEmailLink(fb.auth, u))) || null;
}
export async function signInWithPastedLink(text, email) {
  const link = findSignInLink(text);
  if (!link) throw new Error("That doesn't look like the sign-in link from the email. Press and hold the link in the email, tap Copy, then paste it here.");
  if (DEMO) throw new Error("Demo mode: no sign-in needed.");
  await fb.signInWithEmailLink(fb.auth, email, link);
  localStorage.removeItem("leo.emailForSignIn");
}

export async function sendEmailLink(email) {
  const settings = { url: location.origin + location.pathname, handleCodeInApp: true };
  await fb.sendSignInLinkToEmail(fb.auth, email, settings);
  localStorage.setItem("leo.emailForSignIn", email);
}

export async function signOut() {
  if (!DEMO) await fb.signOut(fb.auth);
}

// ---------- events (feeds + sleeps) ----------
// feed:  { kind:"feed", t, oz, food, note, by }
// sleep: { kind:"sleep", t (=fell asleep), downAt (=put down, optional), end|null, place, note, learning:{on,checks,minutesToSleep,outcome}, by, putDownBy, helpedBy (team effort, optional), split ("half"|"full"),
//           resettles: [{ t, min, how: ["pat"|"shush"|...], by, note }] (woke mid-sleep and was settled back without ending the sleep) }
// diaper: { kind:"diaper", t, diaper:"wet"|"soiled"|"both", note, by }
// feed:   { kind:"feed", t, food, oz, note, by (who logged it), fedBy (who fed him, optional) }
// med:    { kind:"med", t, med (name as typed), dose (text as typed), note, by, givenBy }
const LS_EV = "leo.demo.events";
const LS_PLAN = "leo.demo.plan";
const demoSubs = new Set();
const demoPlanSubs = new Set();

function demoEvents() {
  let raw = localStorage.getItem(LS_EV);
  if (!raw) {
    localStorage.setItem(LS_EV, JSON.stringify(sampleEvents()));
    raw = localStorage.getItem(LS_EV);
  }
  return JSON.parse(raw);
}
function demoSave(list) {
  localStorage.setItem(LS_EV, JSON.stringify(list));
  demoSubs.forEach((s) => s.cb(list.filter((e) => e.t >= s.since).sort((a, b) => a.t - b.t)));
}

export function subscribeEvents(since, cb, onError) {
  if (DEMO) {
    const s = { since, cb };
    demoSubs.add(s);
    cb(demoEvents().filter((e) => e.t >= since).sort((a, b) => a.t - b.t));
    return () => demoSubs.delete(s);
  }
  const q = fb.query(
    fb.collection(fb.db, "families", FAMILY, "events"),
    fb.where("t", ">=", since),
    fb.orderBy("t")
  );
  return fb.onSnapshot(
    q,
    (snap) => cb(snap.docs.map((d) => ({ id: d.id, ...d.data() }))),
    (err) => onError && onError(err)
  );
}

// One-time read of every entry, oldest first (for downloads).
export async function getAllEvents() {
  if (DEMO) return demoEvents().slice().sort((a, b) => a.t - b.t);
  const q = fb.query(fb.collection(fb.db, "families", FAMILY, "events"), fb.orderBy("t"));
  const snap = await fb.getDocs(q);
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
}

const clean = (o) => JSON.parse(JSON.stringify(o)); // Firestore rejects undefined

export async function addEvent(e) {
  e = clean({ ...e, createdAt: Date.now() });
  if (DEMO) {
    const list = demoEvents();
    list.push({ ...e, id: "d" + Math.random().toString(36).slice(2) });
    return demoSave(list);
  }
  const ref = await fb.addDoc(fb.collection(fb.db, "families", FAMILY, "events"), e);
  return ref.id;
}

export async function updateEvent(id, patch) {
  patch = clean({ ...patch, updatedAt: Date.now() });
  if (DEMO) return demoSave(demoEvents().map((e) => (e.id === id ? { ...e, ...patch } : e)));
  await fb.updateDoc(fb.doc(fb.db, "families", FAMILY, "events", id), patch);
}

export async function deleteEvent(id) {
  if (DEMO) return demoSave(demoEvents().filter((e) => e.id !== id));
  await fb.deleteDoc(fb.doc(fb.db, "families", FAMILY, "events", id));
}

// ---------- plan (one editable document + saved history) ----------
export function subscribePlan(cb, onError) {
  if (DEMO) {
    demoPlanSubs.add(cb);
    const raw = localStorage.getItem(LS_PLAN);
    cb(raw ? JSON.parse(raw) : null);
    return () => demoPlanSubs.delete(cb);
  }
  return fb.onSnapshot(
    fb.doc(fb.db, "families", FAMILY, "plan", "current"),
    (d) => cb(d.exists() ? d.data() : null),
    (err) => onError && onError(err)
  );
}

export async function savePlan(plan) {
  plan = clean({ ...plan, updatedAt: Date.now() });
  if (DEMO) {
    localStorage.setItem(LS_PLAN, JSON.stringify(plan));
    demoPlanSubs.forEach((cb) => cb(plan));
    return;
  }
  await fb.setDoc(fb.doc(fb.db, "families", FAMILY, "plan", "current"), plan);
  await fb.addDoc(fb.collection(fb.db, "families", FAMILY, "planHistory"), plan);
}

// ---------- Leo's photo (kept in the database, behind sign-in, never in the site code) ----------
const LS_PHOTO = "leo.demo.photo";
export function subscribePhoto(cb, onError) {
  if (DEMO) { cb(localStorage.getItem(LS_PHOTO)); return () => {}; }
  return fb.onSnapshot(
    fb.doc(fb.db, "families", FAMILY, "meta", "photo"),
    (d) => cb(d.exists() ? d.data().dataUrl : null),
    (err) => onError && onError(err)
  );
}
export async function savePhoto(dataUrl, by) {
  if (DEMO) { localStorage.setItem(LS_PHOTO, dataUrl); return; }
  await fb.setDoc(fb.doc(fb.db, "families", FAMILY, "meta", "photo"), { dataUrl, by, updatedAt: Date.now() });
}

// ---------- feedback ----------
const LS_FB = "leo.demo.feedback";
const fbSubs = new Set();
const demoFb = () => JSON.parse(localStorage.getItem(LS_FB) || "[]");
const demoFbSave = (l) => { localStorage.setItem(LS_FB, JSON.stringify(l)); fbSubs.forEach((cb) => cb([...l].sort((a, b) => b.at - a.at))); };
export function subscribeFeedback(cb, onError) {
  if (DEMO) { fbSubs.add(cb); cb(demoFb().sort((a, b) => b.at - a.at)); return () => fbSubs.delete(cb); }
  const q = fb.query(fb.collection(fb.db, "families", FAMILY, "feedback"), fb.orderBy("at", "desc"));
  return fb.onSnapshot(q, (snap) => cb(snap.docs.map((d) => ({ id: d.id, ...d.data() }))), (err) => onError && onError(err));
}
export async function addFeedback(item) {
  item = clean({ ...item, at: Date.now(), status: "open" });
  if (DEMO) return demoFbSave([...demoFb(), { ...item, id: "f" + Math.random().toString(36).slice(2) }]);
  await fb.addDoc(fb.collection(fb.db, "families", FAMILY, "feedback"), item);
}
export async function updateFeedback(id, patch) {
  patch = clean({ ...patch, updatedAt: Date.now() });
  if (DEMO) return demoFbSave(demoFb().map((f) => (f.id === id ? { ...f, ...patch } : f)));
  await fb.updateDoc(fb.doc(fb.db, "families", FAMILY, "feedback", id), patch);
}

// ---------- useful info (one shared page + comments) ----------
// info/current: { text (simple markdown), updatedAt, by }; older versions go to infoHistory.
const LS_INFO = "leo.demo.info", LS_IC = "leo.demo.infoComments";
const infoSubs = new Set(), icSubs = new Set();
const demoIc = () => JSON.parse(localStorage.getItem(LS_IC) || "[]");
const demoIcSave = (l) => { localStorage.setItem(LS_IC, JSON.stringify(l)); icSubs.forEach((cb) => cb([...l].sort((a, b) => a.at - b.at))); };
export function subscribeInfo(cb, onError) {
  if (DEMO) { infoSubs.add(cb); const r = localStorage.getItem(LS_INFO); cb(r ? JSON.parse(r) : null); return () => infoSubs.delete(cb); }
  return fb.onSnapshot(fb.doc(fb.db, "families", FAMILY, "info", "current"),
    (d) => cb(d.exists() ? d.data() : null), (err) => onError && onError(err));
}
export async function saveInfo(text, by) {
  const doc = clean({ text, by, updatedAt: Date.now() });
  if (DEMO) { localStorage.setItem(LS_INFO, JSON.stringify(doc)); infoSubs.forEach((cb) => cb(doc)); return; }
  await fb.setDoc(fb.doc(fb.db, "families", FAMILY, "info", "current"), doc);
  await fb.addDoc(fb.collection(fb.db, "families", FAMILY, "infoHistory"), doc);
}
export function subscribeInfoComments(cb, onError) {
  if (DEMO) { icSubs.add(cb); cb(demoIc().sort((a, b) => a.at - b.at)); return () => icSubs.delete(cb); }
  const q = fb.query(fb.collection(fb.db, "families", FAMILY, "infoComments"), fb.orderBy("at"));
  return fb.onSnapshot(q, (snap) => cb(snap.docs.map((d) => ({ id: d.id, ...d.data() }))), (err) => onError && onError(err));
}
export async function addInfoComment(text, by) {
  const c = clean({ text, by, at: Date.now() });
  if (DEMO) return demoIcSave([...demoIc(), { ...c, id: "c" + Math.random().toString(36).slice(2) }]);
  await fb.addDoc(fb.collection(fb.db, "families", FAMILY, "infoComments"), c);
}
export async function deleteInfoComment(id) {
  if (DEMO) return demoIcSave(demoIc().filter((c) => c.id !== id));
  await fb.deleteDoc(fb.doc(fb.db, "families", FAMILY, "infoComments", id));
}


// ---------- profiles (name + avatar per person, behind sign-in) ----------
// profiles/{email}: { email, name, emoji, photo (small data URL) | null, updatedAt }
const LS_PROF = "leo.demo.profiles";
const profSubs = new Set();
const demoProf = () => { const r = localStorage.getItem(LS_PROF); return r ? JSON.parse(r) : sampleProfiles(); };
export function subscribeProfiles(cb, onError) {
  if (DEMO) { profSubs.add(cb); cb(demoProf()); return () => profSubs.delete(cb); }
  return fb.onSnapshot(fb.collection(fb.db, "families", FAMILY, "profiles"), (snap) => {
    const m = {}; snap.docs.forEach((d) => (m[d.id] = d.data())); cb(m);
  }, (err) => onError && onError(err));
}
export async function saveProfile(email, data) {
  const key = email.toLowerCase();
  const doc = clean({ ...data, email: key, updatedAt: Date.now() });
  if (DEMO) { const m = { ...demoProf(), [key]: doc }; localStorage.setItem(LS_PROF, JSON.stringify(m)); profSubs.forEach((cb) => cb(m)); return; }
  await fb.setDoc(fb.doc(fb.db, "families", FAMILY, "profiles", key), doc);
}
function sampleProfiles() {
  return {
    "mom@example.com": { email: "mom@example.com", name: "Mom", emoji: "🦉" },
    "grandma@example.com": { email: "grandma@example.com", name: "Grandma", emoji: "🐻" },
  };
}

// ---------- photos by day (behind sign-in) ----------
// photos/{id}: { day "YYYY-MM-DD", t, caption, by, thumb (small JPEG data URL) }
// photoFull/{id}: { data (larger JPEG data URL) }, loaded only when a photo is opened.
const LS_PH = "leo.demo.photos", LS_PHF = "leo.demo.photoFull";
const phSubs = new Set();
const demoPh = () => JSON.parse(localStorage.getItem(LS_PH) || "[]");
const demoPhF = () => JSON.parse(localStorage.getItem(LS_PHF) || "{}");
const byT = (l) => [...l].sort((a, b) => a.t - b.t);
const demoPhSave = (l) => { localStorage.setItem(LS_PH, JSON.stringify(l)); phSubs.forEach(({ day, cb }) => cb(byT(l.filter((p) => p.day === day)))); };
export function subscribePhotosForDay(day, cb, onError) {
  if (DEMO) { const s = { day, cb }; phSubs.add(s); cb(byT(demoPh().filter((p) => p.day === day))); return () => phSubs.delete(s); }
  const q = fb.query(fb.collection(fb.db, "families", FAMILY, "photos"), fb.where("day", "==", day));
  return fb.onSnapshot(q, (snap) => cb(byT(snap.docs.map((d) => ({ id: d.id, ...d.data() })))), (err) => onError && onError(err));
}
export async function getPhotosRange(fromDay, toDay) {
  if (DEMO) return byT(demoPh().filter((p) => p.day >= fromDay && p.day <= toDay));
  const q = fb.query(fb.collection(fb.db, "families", FAMILY, "photos"), fb.where("day", ">=", fromDay), fb.where("day", "<=", toDay));
  const snap = await fb.getDocs(q);
  return byT(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
}
export async function getAllPhotos() {
  if (DEMO) return byT(demoPh()).reverse();
  const snap = await fb.getDocs(fb.query(fb.collection(fb.db, "families", FAMILY, "photos"), fb.orderBy("t", "desc")));
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
}
export async function addPhoto(meta, data) {
  meta = clean({ ...meta, at: Date.now() });
  if (DEMO) {
    const id = "p" + Math.random().toString(36).slice(2);
    const f = demoPhF(); f[id] = data; localStorage.setItem(LS_PHF, JSON.stringify(f));
    return demoPhSave([...demoPh(), { ...meta, id }]);
  }
  const ref = fb.doc(fb.collection(fb.db, "families", FAMILY, "photos"));
  await fb.setDoc(fb.doc(fb.db, "families", FAMILY, "photoFull", ref.id), { data, by: meta.by });
  await fb.setDoc(ref, meta);
}
export async function getPhotoFull(id) {
  if (DEMO) return demoPhF()[id] || null;
  const d = await fb.getDoc(fb.doc(fb.db, "families", FAMILY, "photoFull", id));
  return d.exists() ? d.data().data : null;
}
export async function updatePhoto(id, patch) {
  patch = clean(patch);
  if (DEMO) return demoPhSave(demoPh().map((p) => (p.id === id ? { ...p, ...patch } : p)));
  await fb.updateDoc(fb.doc(fb.db, "families", FAMILY, "photos", id), patch);
}
export async function deletePhoto(id) {
  if (DEMO) { const f = demoPhF(); delete f[id]; localStorage.setItem(LS_PHF, JSON.stringify(f)); return demoPhSave(demoPh().filter((p) => p.id !== id)); }
  await fb.deleteDoc(fb.doc(fb.db, "families", FAMILY, "photos", id));
  await fb.deleteDoc(fb.doc(fb.db, "families", FAMILY, "photoFull", id));
}

export function resetDemo() {
  localStorage.removeItem(LS_EV);
  localStorage.removeItem(LS_PLAN);
  localStorage.removeItem(LS_PHOTO);
  localStorage.removeItem(LS_FB);
  localStorage.removeItem(LS_PH);
  localStorage.removeItem(LS_PHF);
  localStorage.removeItem(LS_INFO);
  localStorage.removeItem(LS_IC);
  localStorage.removeItem(LS_PROF);
  location.reload();
}

// ---------- demo sample data (two weeks, loosely realistic) ----------
function sampleEvents() {
  const out = [];
  const day0 = new Date();
  day0.setHours(0, 0, 0, 0);
  const H = 3600e3, M = 60e3;
  let n = 0;
  const id = () => "s" + n++;
  const rnd = (a, b) => a + Math.random() * (b - a);
  const WHO = ["demo@example.com", "mom@example.com", "grandma@example.com"];
  for (let d = 13; d >= 0; d--) {
    const base = day0.getTime() - d * 24 * H;
    const progress = (13 - d) / 13; // independent sleep slowly improves
    for (const h of [7, 10, 13, 16, 19, 23]) {
      const t = base + h * H + rnd(-20, 20) * M;
      if (t > Date.now()) continue;
      out.push({ id: id(), kind: "feed", t, oz: [5, 5.5, 6, 6.5][Math.floor(rnd(0, 4))], food: "formula", by: "demo" });
      if (t + 15 * M < Date.now()) out.push({ id: id(), kind: "diaper", t: t + 15 * M, diaper: h === 10 || h === 16 ? (Math.random() < 0.5 ? "both" : "soiled") : "wet", by: WHO[Math.floor(rnd(0, 3))] });
    }
    if (base + 9 * H < Date.now()) out.push({ id: id(), kind: "med", t: base + 9 * H, med: "Sample drops", dose: "as on the label", by: "demo", givenBy: WHO[Math.floor(rnd(0, 3))] });
    if (base + 13 * H < Date.now())
      out.push({ id: id(), kind: "feed", t: base + 12.5 * H, oz: 2, food: "solids", note: "Cerebelly", by: "demo" });
    const naps = [
      [8.75, rnd(40, 70), Math.random() < 0.5 + progress * 0.3 ? "nursery_crib" : "nursery_on"],
      [12, rnd(50, 90), d % 5 === 2 ? "pack_n_play" : Math.random() < 0.4 + progress * 0.3 ? "parents_bassinet" : "parents_on"],
      [15.5, rnd(30, 50), d % 4 === 1 ? "car_seat" : "nursery_on"],
    ];
    for (const [h, mins, place] of naps) {
      const t = base + h * H;
      if (t + mins * M > Date.now()) continue;
      out.push({ id: id(), kind: "sleep", t, end: t + mins * M, place, by: "demo", putDownBy: WHO[Math.floor(rnd(0, 3))] });
    }
    // night: independent stretch, then on a parent
    const nt = base + 19.5 * H;
    const indep = rnd(50, 75) + progress * 40;
    if (nt + indep * M < Date.now()) {
      out.push({
        id: id(), kind: "sleep", t: nt, end: nt + indep * M, place: "nursery_crib", by: "demo", putDownBy: WHO[Math.floor(rnd(0, 3))],
        downAt: nt - Math.round(rnd(3, 15)) * M,
        ...(d % 2 ? { putDownBy: WHO[0], helpedBy: WHO[1], split: "half" } : {}),
        learning: d < 5 ? { on: true, checks: Math.round(rnd(0, 3)), minutesToSleep: Math.round(rnd(10, 30)), outcome: "own" } : undefined,
      });
      const t2 = nt + indep * M + 10 * M;
      out.push({ id: id(), kind: "sleep", t: t2, end: t2 + rnd(5, 7) * H, place: "parents_on", by: "demo" });
    }
  }
  return out;
}

// ---------- standard medicines (names live behind sign-in, never in this public code) ----------
// settings/meds: { names: [..], updatedAt, by }
const LS_MEDS = "leo.demo.meds";
const medSubs = new Set();
export function subscribeStdMeds(cb, onError) {
  if (DEMO) { medSubs.add(cb); const r = localStorage.getItem(LS_MEDS); cb(r ? JSON.parse(r).names || [] : []); return () => medSubs.delete(cb); }
  return fb.onSnapshot(fb.doc(fb.db, "families", FAMILY, "settings", "meds"),
    (d) => cb(d.exists() ? d.data().names || [] : []), (err) => onError && onError(err));
}
export async function saveStdMeds(names, by) {
  const doc = clean({ names, by, updatedAt: Date.now() });
  if (DEMO) { localStorage.setItem(LS_MEDS, JSON.stringify(doc)); medSubs.forEach((cb) => cb(names)); return; }
  await fb.setDoc(fb.doc(fb.db, "families", FAMILY, "settings", "meds"), doc);
}
