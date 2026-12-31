import * as S from "./store.js";
import {
  PLACES, PLACE_ORDER, placeKey, FOODS, FOOD_ORDER, MIN, startOfDay, addDays, dayKey,
  fmtDur, fmtTime, fmtDay, fmtOz, sleepEnd, independentStretches, dailySummary, avg,
} from "./stats.js";
import { DEFAULT_PLAN, isOldStarter } from "./plan-default.js";
import { parseEntry } from "./voice.js";

const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

const st = {
  user: null, events: [], plan: null, view: "today", since: 0, unsub: null, unsubPlan: null,
  histDay: startOfDay(Date.now()), range: 7, editingPlan: false, charts: [], profiles: {},
};

// ---------------- boot / auth ----------------
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
if (S.isDemo) {
  $("#demo-banner").hidden = false;
  $("#demo-reset").onclick = () => confirm("Reset the demo data?") && S.resetDemo();
}

// Started at the end of this file, once every helper below is defined.
const boot = () => S.initAuth((u) => {
  st.user = u;
  $("#signin").hidden = !!u;
  $("#denied").hidden = true;
  $("#app").hidden = !u;
  if (!u) { stopSubs(); return; }
  paintWho();
  startSubs(startOfDay(addDays(Date.now(), -34)));
});

const iosHome = !S.isDemo && S.iosHomeScreen();
const showPaste = () => { $("#paste-box").hidden = false; $("#btn-havelink").hidden = true; };
if (iosHome) { $("#ios-note").hidden = false; showPaste(); }
$("#btn-havelink").onclick = () => { showPaste(); $("#paste-in").focus(); };
$("#btn-paste").onclick = async () => {
  const text = $("#paste-in").value.trim();
  if (!text) { $("#signin-msg").textContent = "Paste the link from the sign-in email first."; return; }
  let email = S.savedEmail() || $("#email-in").value.trim().toLowerCase();
  if (!email) email = (prompt("Which email did the link go to?") || "").trim().toLowerCase();
  if (!email) return;
  $("#signin-msg").textContent = "Signing in…";
  try { await S.signInWithPastedLink(text, email); $("#signin-msg").textContent = ""; $("#paste-in").value = ""; }
  catch (e) {
    $("#signin-msg").textContent = /expired|invalid-action-code/.test(e.code || "") ? "That link is old or already used. Send a new one above." : (e.message || String(e));
  }
};
$("#btn-google").onclick = async () => {
  try { await S.signInGoogle(); } catch (e) {
    if (e.code === "leo/ios-home-screen") { showPaste(); $("#signin-msg").textContent = e.message; }
    else $("#signin-msg").textContent = "Google sign-in didn't finish: " + (e.message || e);
  }
};
$("#email-form").onsubmit = async (ev) => {
  ev.preventDefault();
  const email = $("#email-in").value.trim().toLowerCase();
  if (S.isDemo) { $("#signin-msg").textContent = "Demo mode: no email is sent."; return; }
  try {
    await S.sendEmailLink(email);
    $("#signin-msg").textContent = iosHome
      ? `Link sent to ${email}. Open the email, press and hold the link, tap Copy, then paste it above. Check spam if it doesn't arrive in a minute.`
      : `Link sent to ${email}. Open it on this same phone or computer, or copy it and paste it below. Check spam if it doesn't arrive in a minute.`;
    if (!iosHome) $("#btn-havelink").hidden = false;
  } catch (e) { $("#signin-msg").textContent = "Couldn't send the link: " + (e.message || e); }
};
$("#btn-signout").onclick = () => S.signOut();
$("#btn-denied-out").onclick = () => S.signOut();

const lc = (e) => String(e || "").toLowerCase();
const profOf = (email) => st.profiles[lc(email)];
function nameOf(email, displayName) {
  if (!email) return "";
  const p = profOf(email);
  if (p?.name) return p.name;
  if (displayName) return displayName.split(" ")[0];
  // No emails are kept in the site's code: derive a first name from the address.
  const n = email.split("@")[0].split(/[._-]/)[0].replace(/\d+/g, "");
  return n ? n[0].toUpperCase() + n.slice(1) : email;
}

function onDataError(err) {
  if (String(err.code).includes("permission-denied")) {
    $("#app").hidden = true;
    $("#denied").hidden = false;
    $("#denied-email").textContent = st.user?.email || "";
  } else console.error(err);
}

function stopSubs() {
  for (const k of ["unsub", "unsubPlan", "unsubPhoto", "unsubFb", "unsubInfo", "unsubIc", "unsubPh", "unsubProf", "unsubMeds"]) { st[k] && st[k](); st[k] = null; }
  st.photoDay = null;
}
function startSubs(since) {
  st.unsub && st.unsub();
  st.since = since;
  st.unsub = S.subscribeEvents(since, (list) => { st.events = list; render(); }, onDataError);
  if (!st.unsubPlan) {
    st.unsubPlan = S.subscribePlan((p) => { st.plan = !p || isOldStarter(p) ? DEFAULT_PLAN : p; render(); }, onDataError);
    st.unsubPhoto = S.subscribePhoto(showPhoto, onDataError);
    st.unsubFb = S.subscribeFeedback((l) => { st.feedback = l; if (st.view === "feedback") render(); }, onDataError);
    const planIdle = () => st.view === "plan" && !st.editingInfo && !st.editingPlan && !(document.activeElement?.closest?.("#ic-form"));
    st.unsubInfo = S.subscribeInfo((d) => { st.info = d; if (planIdle()) render(); }, onDataError);
    st.unsubIc = S.subscribeInfoComments((l) => { st.infoComments = l; if (planIdle()) render(); }, onDataError);
    st.unsubMeds = S.subscribeStdMeds((l) => { st.stdMeds = l; }, onDataError);
    st.unsubProf = S.subscribeProfiles((m) => {
      st.profiles = m || {};
      paintWho();
      if (!st.askedProfile && !profOf(st.user?.email)) { st.askedProfile = true; setTimeout(() => !dlg.open && profileSheet(true), 600); }
      render();
    }, onDataError);
    importInfoFromLink();
    addMedsFromLink();
  }
}

// ---------------- navigation ----------------
document.querySelectorAll(".tabs button").forEach((b) => {
  b.onclick = () => {
    st.view = b.dataset.view;
    st.gallery = false;
    document.querySelectorAll(".tabs button").forEach((x) => x.classList.toggle("on", x === b));
    ["today", "plan", "trends", "history", "feedback"].forEach((v) => ($("#view-" + v).hidden = v !== st.view));
    scrollTo(0, 0);
    render();
  };
});
setInterval(() => st.view === "today" && !$("#sheet").open && render(), 60e3);

function render() {
  if (!st.user || !st.plan) return;
  ({ today: renderToday, plan: renderPlan, trends: renderTrends, history: renderHistory, feedback: renderFeedback })[st.view]();
}

// ---------------- shared bits ----------------
const openSleep = () => [...st.events].reverse().find((e) => e.kind === "sleep" && e.end == null);
const lastOf = (kind) => [...st.events].reverse().find((e) => e.kind === kind && (kind !== "sleep" || e.end != null));
const toInput = (t) => {
  const d = new Date(t - new Date(t).getTimezoneOffset() * MIN);
  return d.toISOString().slice(0, 16);
};
const fromInput = (s) => (s ? new Date(s).getTime() : null);

function evIcon(e) {
  if (e.kind === "feed") return { formula: "🍼", breast: "🤱", solids: "🥣", other: "🍽️" }[e.food] || "🍼";
  if (e.kind === "diaper") return e.diaper === "wet" ? "💧" : "💩";
  if (e.kind === "med") return "💊";
  return PLACES[e.place]?.icon || (PLACES[e.place]?.indep ? "🛏️" : "🤗");
}
const resettleText = (e) => {
  const r = e.resettles || [];
  if (!r.length) return "";
  const m = r.reduce((x, y) => x + (+y.min || 0), 0);
  return `resettled ${r.length}×${m ? ` (${fmtDur(m)})` : ""}`;
};
function evLine(e) {
  if (e.kind === "feed") {
    const what = FOODS[e.food]?.label || "Feed";
    return { main: `${e.oz ? fmtOz(e.oz) + " oz " : ""}${what}`, sub: e.note || "" };
  }
  if (e.kind === "diaper") return { main: `Diaper: ${DIAPER_LABEL[e.diaper] || "changed"}`, sub: e.note || "" };
  if (e.kind === "med") return { main: `${e.med || "Medicine"}${e.dose ? " · " + e.dose : ""}`, sub: e.note || "" };
  const dur = fmtDur((sleepEnd(e) - e.t) / MIN);
  const l = e.learning?.on
    ? ` · sleep learning: ${e.learning.checks ?? 0} check-ins, ${e.learning.minutesToSleep ?? "?"} min to sleep`
    : "";
  const s = settleOf(e);
  const down = s == null ? "" : `put down ${fmtTime(e.downAt)}, asleep ${s ? `after ${s} min` : "right away"}`;
  return {
    main: `${e.end == null ? "Sleeping" : "Slept"} ${dur} · ${PLACES[e.place]?.short || e.place}`,
    sub: [e.note, down, resettleText(e)].filter(Boolean).join(" · ") + l,
  };
}
function listHTML(evs) {
  if (!evs.length) return `<p class="muted">Nothing logged yet.</p>`;
  return `<ul class="list">${evs.map((e) => {
    const l = evLine(e);
    const t = e.kind === "sleep" ? `${fmtTime(e.t)}–${e.end ? fmtTime(e.end) : "now"}` : fmtTime(e.t);
    return `<li data-id="${e.id}"><div class="ic">${evIcon(e)}</div><div class="main"><div>${esc(l.main)}</div>
      <div class="sub">${esc(l.sub)}${creditOf(e) ? ` · ${avatarHTML(creditOf(e), "xs")}${helperOf(e) ? avatarHTML(helperOf(e), "xs") : ""} ${esc(creditNames(e))}` : ""}${loggedFor(e) ? ` <span class="muted">(logged by ${esc(nameOf(e.by))})</span>` : ""}</div></div><div class="t">${t}</div></li>`;
  }).join("")}</ul>`;
}
function wireList(root) {
  root.querySelectorAll(".list li[data-id]").forEach((li) => {
    li.onclick = () => {
      const e = st.events.find((x) => x.id === li.dataset.id);
      if (e) e.kind === "feed" ? feedSheet(e) : e.kind === "diaper" ? diaperSheet(e) : e.kind === "med" ? medSheet(e) : sleepSheet({ event: e });
    };
  });
}

// A horizontal bar for [a, b): sleep blocks colored by place, feed ticks.
function stripHTML(a, b, withAxis = true) {
  const span = b - a, now = Date.now();
  const pct = (t) => ((Math.min(Math.max(t, a), b) - a) / span) * 100;
  let html = `<div class="strip">`;
  for (const e of st.events) {
    if (e.kind === "sleep" && sleepEnd(e) > a && e.t < b) {
      const l = pct(e.t), w = pct(sleepEnd(e)) - l;
      html += `<div class="blk" style="left:${l}%;width:${Math.max(w, 0.4)}%;background:${PLACES[e.place]?.color || "#999"}"></div>`;
    }
  }
  for (const e of st.events) if (e.kind === "feed" && e.t >= a && e.t < b) html += `<div class="feed" style="left:${pct(e.t)}%"></div>`;
  if (now > a && now < b) html += `<div class="now" style="left:${pct(now)}%"></div>`;
  html += `</div>`;
  if (withAxis) {
    const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => fmtTime(a + f * span).replace(":00", ""));
    html += `<div class="strip-axis">${ticks.map((t) => `<span>${t}</span>`).join("")}</div>`;
  }
  return html;
}
const legendHTML = () => `<div class="legend">${PLACE_ORDER.map((p) => `<span><i style="background:${PLACES[p].color}"></i>${PLACES[p].short}</span>`).join("")}
  <span><i style="background:#24313a;width:3px"></i>Feed</span></div>`;

// ---------------- TODAY ----------------
// ---------------- big numbers, awake gauge ----------------
const bigDur = (min) => {
  min = Math.max(0, Math.round(min));
  const h = Math.floor(min / 60), m = min % 60;
  return h ? `<b>${h}</b><small>hr</small> <b>${m}</b><small>min</small>` : `<b>${m}</b><small>min</small>`;
};
const bigNum = (n, unit) => `<b>${n}</b><small>${unit}</small>`;
const WAKE = () => ({ min: 120, max: 150, ...(st.plan?.wakeWindow || {}) });
function gaugeHTML(mins, fromT) {
  const ww = WAKE(), max = 180, cx = 120, cy = 112, r = 92;
  const ang = (v) => ((150 + (240 * Math.min(Math.max(v, 0), max)) / max) * Math.PI) / 180;
  const pt = (v, rr) => [cx + rr * Math.cos(ang(v)), cy + rr * Math.sin(ang(v))].map((x) => x.toFixed(1));
  const arc = (a, b, rr) => { const [x1, y1] = pt(a, rr), [x2, y2] = pt(b, rr); return `M${x1} ${y1}A${rr} ${rr} 0 ${(240 * (b - a)) / max > 180 ? 1 : 0} 1 ${x2} ${y2}`; };
  let ticks = "";
  for (let v = 0; v <= max; v += 10) {
    const major = v % 60 === 0, mid = v % 30 === 0;
    const [x1, y1] = pt(v, r), [x2, y2] = pt(v, r - (major ? 13 : mid ? 9 : 5));
    ticks += `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" class="${major ? "tk-major" : "tk"}"/>`;
    if (major) { const [lx, ly] = pt(v, r - 26); ticks += `<text x="${lx}" y="${ly}" class="tk-lbl">${v ? v / 60 + "h" : "0"}</text>`; }
  }
  const [nx, ny] = pt(mins, r - 20);
  const winA = fromT + ww.min * MIN, winB = fromT + ww.max * MIN;
  const cap = mins < ww.min ? `Nap window ${fmtTime(winA)} to ${fmtTime(winB)}`
    : mins <= ww.max ? `In his nap window now, until ${fmtTime(winB)}`
    : `Past his usual window by ${fmtDur(mins - ww.max)}`;
  return `<div class="gauge"><svg viewBox="0 0 240 190" role="img" aria-label="Awake ${fmtDur(mins)}">
      <path d="${arc(0, max, r + 6)}" class="g-rim"/>
      <path d="${arc(ww.min, ww.max, r - 4)}" class="g-win"/>
      ${ticks}
      <line x1="${cx}" y1="${cy}" x2="${nx}" y2="${ny}" class="g-needle"/>
      <circle cx="${cx}" cy="${cy}" r="6" class="g-hub"/>
      <text x="${cx}" y="${cy + 44}" class="g-big">${mins >= 60 ? fmtDur(mins) : fmtDur(mins).replace(/m$/, " min")}</text>
      <text x="${cx}" y="${cy + 64}" class="g-sub">awake</text>
    </svg><div class="g-cap">${esc(cap)}</div></div>`;
}

function renderToday() {
  const root = $("#view-today"), now = Date.now();
  const open = openSleep();
  const lastFeed = lastOf("feed");
  let status;
  if (open) {
    const mins = (now - open.t) / MIN;
    status = `<div class="card"><div class="status"><div class="big-emoji">${PLACES[open.place]?.icon || (PLACES[open.place]?.indep ? "😴" : "🤗")}</div><div>
      <div class="what">Sleeping</div><div class="bignum">${bigDur(mins)}</div>
      <div class="muted">Since ${fmtTime(open.t)}${open.downAt ? ` (put down ${fmtTime(open.downAt)})` : ""} · ${esc(PLACES[open.place]?.label)}${open.learning?.on ? " · sleep learning" : ""}</div></div></div>
      <div class="status-actions"><button class="btn teal big" id="b-wake">Woke up</button><button class="btn big" id="b-move">Moved him</button>
        <button class="btn wide" id="b-resettle">🤚 Woke and resettled${open.resettles?.length ? ` (${open.resettles.length} so far)` : ""}</button></div></div>`;
  } else {
    const lastSleep = lastOf("sleep");
    const feedLine = lastFeed ? `Last feed ${fmtDur((now - lastFeed.t) / MIN)} ago (${fmtTime(lastFeed.t)}${lastFeed.oz ? ", " + fmtOz(lastFeed.oz) + " oz" : ""})` : "No feeds logged yet";
    status = lastSleep
      ? `<div class="card">${gaugeHTML((now - lastSleep.end) / MIN, lastSleep.end)}<div class="muted center">${feedLine}</div></div>`
      : `<div class="card"><div class="status"><div class="big-emoji">👶</div><div>
      <div class="what">Awake</div><div class="muted">${feedLine}</div></div></div></div>`;
  }
  const [r] = dailySummary(st.events, startOfDay(now), 1);
  const next = nextPlanItem();
  const todays = st.events.filter((e) => e.t >= startOfDay(now) || (e.kind === "sleep" && sleepEnd(e) > startOfDay(now))).reverse();

  const hr = new Date(now).getHours();
  const hello = hr < 12 ? "Good morning" : hr < 17 ? "Good afternoon" : "Good evening";
  const sundayFootball = new Date(now).getDay() === 0 && [8, 9, 10, 11, 0, 1].includes(new Date(now).getMonth());
  wantPhotos(dayKey(now));
  root.innerHTML = `
    <div class="dayhead"><div><div class="date">${esc(fmtLongDay(now))}</div>
      <div class="muted">${hello}, ${esc(nameOf(st.user.email, st.user.displayName))}${sundayFootball ? " · 🏈 Sunday: go Lions!" : ""}</div></div>
      <img src="icons/lion-sm.png" alt="" class="dayhead-lion"></div>
    ${status}
    <div class="actions">
      <button class="btn primary" id="b-feed">🍼 Log feed</button>
      ${open ? `<button class="btn" id="b-past">➕ Past sleep</button>` : `<button class="btn teal" id="b-sleep">😴 Start sleep</button>`}
      <button class="btn" id="b-diaper">🧷 Diaper</button>
      <button class="btn" id="b-med">💊 Medicine</button>
      ${open ? "" : `<button class="btn wide" id="b-past">➕ Add a past sleep</button>`}
      <button class="btn wide" id="b-voice">🎙️ Say or type an entry</button>
    </div>
    <div class="tiles">
      <div class="tile"><div class="num">${bigNum(fmtOz(r.oz), "oz")}</div><div class="lbl">today · ${r.feeds} feeds</div></div>
      <div class="tile"><div class="num">${bigDur(r.sleepMin)}</div><div class="lbl">sleep today</div></div>
      <div class="tile"><div class="num">${r.longestIndep ? bigDur(r.longestIndep) : "–"}</div><div class="lbl">longest on his own</div></div>
    </div>
    ${diaperLineHTML(r, lastOf("diaper"))}
    ${medLineHTML(r, lastOf("med"))}
    ${leaderboardHTML(now)}
    ${next ? `<div class="card next"><h3>Next on the plan · ${next.when}</h3><div class="what" style="font-weight:700">${esc(next.item.what)}</div>
      ${next.item.details ? `<div class="muted">${esc(next.item.details)}</div>` : ""}
      ${reminderHTML()}</div>` : ""}
    <div class="card"><h3>Last 24 hours</h3>${stripHTML(now - 864e5, now)}${legendHTML()}</div>
    <div class="card"><h3>Today</h3>${listHTML(todays)}</div>
    ${photosHTML(dayKey(now))}`;

  $("#b-feed").onclick = () => feedSheet();
  $("#b-diaper").onclick = () => diaperSheet();
  $("#b-med").onclick = () => medSheet();
  $("#b-voice").onclick = () => voiceSheet();
  $("#b-sleep") && ($("#b-sleep").onclick = () => sleepSheet({ mode: "start" }));
  root.querySelectorAll("#b-past").forEach((b) => (b.onclick = () => sleepSheet({ mode: "past" })));
  $("#b-wake") && ($("#b-wake").onclick = () => sleepSheet({ event: open, mode: "wake" }));
  $("#b-move") && ($("#b-move").onclick = () => moveSheet(open));
  $("#b-resettle") && ($("#b-resettle").onclick = () => resettleSheet(open));
  wireList(root);
  wirePhotos(root);
  root.querySelectorAll("[data-me]").forEach((b) => (b.onclick = (ev) => { ev.stopPropagation(); profileSheet(false); }));
  root.querySelectorAll("[data-lb]").forEach((li) => (li.onclick = () => champSheet(li.dataset.lb)));
}

function reminderHTML() {
  const p = st.plan;
  if (!p?.dos?.length && !p?.donts?.length) return "";
  return `<details style="margin-top:.6rem"><summary class="muted">Do and don't</summary><div class="dodont" style="margin-top:.5rem">
    <div class="do"><h3>Do</h3><ul>${(p.dos || []).map((d) => `<li>${esc(d)}</li>`).join("")}</ul></div>
    <div class="dont"><h3>Don't</h3><ul>${(p.donts || []).map((d) => `<li>${esc(d)}</li>`).join("")}</ul></div></div></details>`;
}

// ---------------- PLAN ----------------
const hhmm = () => { const d = new Date(); return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`; };
const fmtHHMM = (s) => { if (!s) return ""; const [h, m] = s.split(":").map(Number); const d = new Date(); d.setHours(h, m, 0, 0); return fmtTime(d); };
const sortedItems = () => [...(st.plan.items || [])].sort((a, b) => (a.time || "").localeCompare(b.time || ""));

function nextPlanItem() {
  const items = sortedItems().filter((i) => i.time);
  if (!items.length) return null;
  const now = hhmm();
  const n = items.find((i) => i.time > now);
  return n ? { item: n, when: fmtHHMM(n.time) } : { item: items[0], when: "tomorrow " + fmtHHMM(items[0].time) };
}

function renderPlan() {
  const root = $("#view-plan");
  if (st.editingPlan) return renderPlanEdit(root);
  if (st.editingInfo) return renderInfoEdit(root);
  const p = st.plan, items = sortedItems(), now = hhmm();
  let currentIdx = -1;
  items.forEach((it, i) => { if (it.time && it.time <= now) currentIdx = i; });
  const kindLbl = { feed: "feed", nap: "nap", bed: "bedtime", night: "night", other: "" };
  root.innerHTML = `
    <div class="card"><div class="plan-head"><div><h2>${esc(p.title || "Leo's day")}</h2>
      <div class="muted">${p.effective ? "Starting " + esc(p.effective) + " · " : ""}${p.updatedAt ? "updated " + fmtDay(p.updatedAt) + (p.updatedBy ? " by " + esc(nameOf(p.updatedBy)) : "") : "from the sleep plan guide below"}</div></div>
      <div class="no-print" style="display:flex;gap:.4rem"><button class="btn small" id="p-edit">Edit</button><button class="btn small primary" id="p-print">Print</button></div></div>
      <table class="plan-table">${items.map((it, i) => `<tr class="${i < currentIdx ? "past" : i === currentIdx ? "current" : ""}">
        <td class="time">${esc(fmtHHMM(it.time))}</td>
        <td><span class="what">${esc(it.what)}</span>${kindLbl[it.kind] ? `<span class="kind">${kindLbl[it.kind]}</span>` : ""}
        ${it.details ? `<div class="muted">${esc(it.details)}</div>` : ""}</td></tr>`).join("")}</table></div>
    <div class="card dodont"><div class="do"><h3>Do</h3><ul>${(p.dos || []).map((d) => `<li>${esc(d)}</li>`).join("")}</ul></div>
      <div class="dont"><h3>Don't</h3><ul>${(p.donts || []).map((d) => `<li>${esc(d)}</li>`).join("")}</ul></div></div>
    ${p.notes ? `<div class="card"><h3>Notes</h3><div style="white-space:pre-wrap">${esc(p.notes)}</div></div>` : ""}
    ${guideHTML()}
    <div class="hand-log"><h2>Leo's log · date: ____________</h2>
      <table><tr><th style="width:14%">Time</th><th style="width:22%">Feed (oz, type)</th><th style="width:22%">Sleep (start–end)</th><th style="width:18%">Where</th><th>Notes</th></tr>
      ${"<tr><td></td><td></td><td></td><td></td><td></td></tr>".repeat(18)}</table>
      <p style="font-size:9pt">Where: crib · bassinet (parents' room) · nursery crib · on a parent (parents' room) · on a parent (nursery)</p></div>`;
  $("#p-edit").onclick = () => { st.editingPlan = true; render(); };
  $("#p-print").onclick = () => window.print();
  wireGuide(root);
}

function renderPlanEdit(root) {
  const p = st.plan;
  const kinds = [["feed", "Feed"], ["nap", "Nap"], ["bed", "Bedtime"], ["night", "Night"], ["other", "Other"]];
  const rowHTML = (it = {}) => `<div class="edit-row">
      <div class="stack"><input type="time" name="time" value="${esc(it.time || "")}">
        <select name="kind">${kinds.map(([k, l]) => `<option value="${k}" ${it.kind === k ? "selected" : ""}>${l}</option>`).join("")}</select></div>
      <div class="stack"><input name="what" placeholder="What" value="${esc(it.what || "")}"><input name="details" placeholder="Details (optional)" value="${esc(it.details || "")}"></div>
      <button type="button" class="btn small del" title="Remove">✕</button></div>`;
  root.innerHTML = `<form id="plan-form">
    <div class="card"><h2>Edit plan</h2>
      <div class="row2"><div class="field"><label>Title</label><input name="title" value="${esc(p.title || "")}"></div>
      <div class="field"><label>Starting on</label><input name="effective" value="${esc(p.effective || "")}" placeholder="e.g. Dec 23"></div></div></div>
    <div class="card"><h3>Schedule</h3><div id="rows">${sortedItems().map(rowHTML).join("")}</div>
      <button type="button" class="btn small" id="add-row">+ Add a step</button></div>
    <div class="card"><div class="field"><label>Do (one per line)</label><textarea name="dos" rows="5">${esc((p.dos || []).join("\n"))}</textarea></div>
      <div class="field"><label>Don't (one per line)</label><textarea name="donts" rows="5">${esc((p.donts || []).join("\n"))}</textarea></div>
      <div class="field"><label>Notes</label><textarea name="notes" rows="4">${esc(p.notes || "")}</textarea></div></div>
    <div class="sheet-actions"><button type="button" class="btn" id="cancel">Cancel</button><button class="btn primary">Save plan</button></div></form>`;
  const rows = $("#rows", root);
  const wireDel = () => rows.querySelectorAll(".del").forEach((b) => (b.onclick = () => b.closest(".edit-row").remove()));
  wireDel();
  $("#add-row", root).onclick = () => { rows.insertAdjacentHTML("beforeend", rowHTML()); wireDel(); };
  $("#cancel", root).onclick = () => { st.editingPlan = false; render(); };
  $("#plan-form", root).onsubmit = async (ev) => {
    ev.preventDefault();
    const f = ev.target.elements;
    const items = [...rows.querySelectorAll(".edit-row")].map((r) => ({
      time: $("[name=time]", r).value, kind: $("[name=kind]", r).value,
      what: $("[name=what]", r).value.trim(), details: $("[name=details]", r).value.trim(),
    })).filter((i) => i.what);
    const lines = (s) => s.split("\n").map((x) => x.trim()).filter(Boolean);
    await S.savePlan({
      title: f.title.value.trim(), effective: f.effective.value.trim(), items,
      dos: lines(f.dos.value), donts: lines(f.donts.value), notes: f.notes.value.trim(), updatedBy: st.user.email,
    });
    st.editingPlan = false;
    render();
  };
}

// ---------------- TRENDS ----------------
function renderTrends() {
  const root = $("#view-trends"), n = st.range, today = startOfDay(Date.now());
  const from = addDays(today, -(n - 1));
  const rows = dailySummary(st.events, from, n);
  const done = rows.slice(0, -1).filter((r) => r.feeds || r.sleepMin); // full days with data
  const best = rows.reduce((b, r) => (r.longestIndep > (b?.longestIndep || 0) ? r : b), null);
  const attempts = rows.flatMap((r) => r.attempts);
  root.innerHTML = `
    <div class="range">${[7, 14, 30].map((d) => `<button class="chip ${d === n ? "on" : ""}" data-r="${d}">${d} days</button>`).join("")}</div>
    <div class="tiles four">
      <div class="tile"><div class="num">${bigNum(fmtOz(avg(done.map((r) => r.oz))), "oz")}</div><div class="lbl">avg oz a day</div></div>
      <div class="tile"><div class="num">${bigDur(avg(done.map((r) => r.sleepMin)))}</div><div class="lbl">avg sleep a day</div></div>
      <div class="tile"><div class="num">${bigDur(avg(done.map((r) => r.longestIndep)))}</div><div class="lbl">avg longest on his own</div></div>
      <div class="tile"><div class="num">${best ? bigDur(best.longestIndep) : "–"}</div><div class="lbl">best on his own${best ? " (" + fmtDay(best.day) + ")" : ""}</div></div>
    </div>
    <div class="card"><h3>Longest stretch on his own (minutes)</h3><div class="chart-box"><canvas id="c-indep"></canvas></div>
      <p class="muted">Crib, pack n play or bassinet, back to back moves counted as one stretch.</p></div>
    <div class="card"><h3>Sleep by place (hours a day)</h3><div class="chart-box"><canvas id="c-sleep"></canvas></div></div>
    <div class="card"><h3>Ounces a day by type</h3><div class="chart-box"><canvas id="c-oz"></canvas></div></div>
    <div class="card"><h3>Diapers a day</h3><div class="chart-box"><canvas id="c-diaper"></canvas></div>
      <p class="muted">A change that was both wet and soiled counts in both bars.</p></div>
    <div class="card"><h3>Woke and resettled</h3>${rows.some((r) => r.resettles)
      ? `<div class="chart-box"><canvas id="c-resettle"></canvas></div><p class="muted">Times he woke mid-sleep and was settled back without ending the sleep. ${(() => { const n = rows.reduce((x, r) => x + r.resettles, 0), m = rows.reduce((x, r) => x + r.resettleMin, 0); return `${n} in these days${m ? `, about ${fmtDur(m)} of settling in all` : ""}.`; })()}</p>`
      : `<p class="muted">None logged in these days. While he's asleep, use 🤚 Woke and resettled on Today.</p>`}</div>
    <div class="card"><h3>Medicine doses a day</h3>${rows.some((r) => r.meds)
      ? `<div class="chart-box"><canvas id="c-med"></canvas></div>`
      : `<p class="muted">None logged in these days. Use 💊 Medicine on Today.</p>`}</div>
    <div class="card"><h3>Sleep learning attempts</h3>${attempts.length
      ? `<div class="chart-box"><canvas id="c-learn"></canvas></div>`
      : `<p class="muted">None logged yet. Turn on "Sleep learning attempt" when you put him down.</p>`}</div>
    <div class="card"><h3>Sleep map</h3><div class="heat">${[...rows].reverse().map((r) =>
      `<div>${fmtDay(r.day).replace(/,.*$/, "")}<br><span class="muted">${new Date(r.day).getMonth() + 1}/${new Date(r.day).getDate()}</span></div>${stripHTML(r.day, addDays(r.day, 1), false)}`).join("")}</div>
      <div class="strip-axis" style="margin-left:4.6rem"><span>12a</span><span>6a</span><span>12p</span><span>6p</span><span>12a</span></div>${legendHTML()}</div>`;
  root.querySelectorAll("[data-r]").forEach((b) => (b.onclick = () => { st.range = +b.dataset.r; render(); }));
  drawCharts(rows, attempts);
}

function drawCharts(rows, attempts) {
  if (!window.Chart) { setTimeout(() => st.view === "trends" && render(), 300); return; }
  st.charts.forEach((c) => c.destroy());
  st.charts = [];
  const labels = rows.map((r) => `${new Date(r.day).getMonth() + 1}/${new Date(r.day).getDate()}`);
  const base = { responsive: true, maintainAspectRatio: false, plugins: { legend: { labels: { boxWidth: 12, font: { size: 11 } } } } };
  const stacked = { ...base, scales: { x: { stacked: true, grid: { display: false } }, y: { stacked: true, beginAtZero: true } } };
  st.charts.push(new Chart($("#c-indep"), {
    type: "line",
    data: { labels, datasets: [{ label: "minutes", data: rows.map((r) => Math.round(r.longestIndep)), borderColor: "#0076b6", backgroundColor: "rgba(0,118,182,.14)", fill: true, tension: .3 }] },
    options: { ...base, plugins: { legend: { display: false } }, scales: { y: { beginAtZero: true } } },
  }));
  st.charts.push(new Chart($("#c-sleep"), {
    type: "bar",
    data: { labels, datasets: PLACE_ORDER.map((p) => ({ label: PLACES[p].short, data: rows.map((r) => +(r.sleepBy[p] / 60).toFixed(2)), backgroundColor: PLACES[p].color })) },
    options: stacked,
  }));
  st.charts.push(new Chart($("#c-oz"), {
    type: "bar",
    data: { labels, datasets: FOOD_ORDER.map((f) => ({ label: FOODS[f].label, data: rows.map((r) => +r.ozBy[f].toFixed(1)), backgroundColor: FOODS[f].color })) },
    options: stacked,
  }));
  st.charts.push(new Chart($("#c-diaper"), {
    type: "bar",
    data: { labels, datasets: [
      { label: "Wet", data: rows.map((r) => r.wet), backgroundColor: "#8fb3cf" },
      { label: "Soiled", data: rows.map((r) => r.soiled), backgroundColor: "#b08a5a" },
    ] },
    options: { ...base, scales: { x: { grid: { display: false } }, y: { beginAtZero: true, ticks: { precision: 0 } } } },
  }));
  if ($("#c-resettle")) st.charts.push(new Chart($("#c-resettle"), {
    type: "bar",
    data: { labels, datasets: [{ label: "Times", data: rows.map((r) => r.resettles), backgroundColor: "#0076b6" },
      { label: "Minutes", data: rows.map((r) => Math.round(r.resettleMin)), backgroundColor: "#d9a066" }] },
    options: { ...base, scales: { x: { grid: { display: false } }, y: { beginAtZero: true, ticks: { precision: 0 } } } },
  }));
  if ($("#c-med")) {
    const names = [...new Set(rows.flatMap((r) => Object.keys(r.medBy)))];
    const pal = ["#0076b6", "#d9a066", "#8fb3cf", "#6b8e5a", "#b08a5a", "#555"];
    st.charts.push(new Chart($("#c-med"), {
      type: "bar",
      data: { labels, datasets: names.map((n, i) => ({ label: n, data: rows.map((r) => r.medBy[n] || 0), backgroundColor: pal[i % pal.length] })) },
      options: { ...stacked, scales: { ...stacked.scales, y: { ...stacked.scales.y, ticks: { precision: 0 } } } },
    }));
  }
  if (attempts.length) {
    st.charts.push(new Chart($("#c-learn"), {
      type: "bar",
      data: {
        labels: attempts.map((e) => `${new Date(e.t).getMonth() + 1}/${new Date(e.t).getDate()} ${fmtTime(e.t)}`),
        datasets: [
          { label: "Minutes to fall asleep", data: attempts.map((e) => e.learning.minutesToSleep ?? settleOf(e)), backgroundColor: "#8fb3cf" },
          { label: "Check-ins", data: attempts.map((e) => e.learning.checks ?? null), backgroundColor: "#d9a066" },
          { label: "Then slept (min)", data: attempts.map((e) => e.end ? Math.round((e.end - e.t) / MIN) : null), backgroundColor: "#0076b6" },
        ],
      },
      options: { ...base, scales: { x: { grid: { display: false } }, y: { beginAtZero: true } } },
    }));
  }
}

// ---------------- HISTORY ----------------
// ---------------- month calendar (History) ----------------
const monthStart = (t) => { const d = new Date(t); d.setDate(1); d.setHours(0, 0, 0, 0); return d.getTime(); };
const addMonths = (t, n) => { const d = new Date(t); d.setMonth(d.getMonth() + n, 1); return startOfDay(d.getTime()); };
function wantCalPhotos(m0, nd) {
  const mk = dayKey(m0);
  st.calPhotos = st.calPhotos || {};
  if (mk in st.calPhotos) return;
  st.calPhotos[mk] = null;
  S.getPhotosRange(mk, dayKey(addDays(m0, nd - 1))).then((list) => {
    const by = {};
    for (const p of list) (by[p.day] = by[p.day] || []).push(p);
    st.calPhotos[mk] = by;
    if (st.view === "history" && !st.gallery) render();
  }).catch((e) => { delete st.calPhotos[mk]; onDataError(e); });
}
function calendarHTML() {
  const m0 = st.calMonth ?? monthStart(st.histDay), d0 = new Date(m0);
  const nd = new Date(d0.getFullYear(), d0.getMonth() + 1, 0).getDate();
  const rows = dailySummary(st.events, m0, nd);
  const mode = st.calMode || "sleep", today = startOfDay(Date.now());
  if (mode === "photos") wantCalPhotos(m0, nd);
  const ph = (st.calPhotos || {})[dayKey(m0)];
  const sel = new Date(st.histDay);
  let cells = "";
  for (let i = 0; i < d0.getDay(); i++) cells += `<div></div>`;
  rows.forEach((r, i) => {
    const t = r.day, future = t > today, key = dayKey(t), pics = ph?.[key] || [];
    let style = "", inner = "";
    if (mode === "photos") {
      if (pics.length) style = `background-image:url('${pics[0].thumb}')`;
      if (pics.length > 1) inner = `<span class="cal-count">${pics.length}</span>`;
    } else if (!future && r.sleepMin > 0) {
      const p = Math.min(100, Math.round((r.sleepMin / 960) * 100));
      style = `background:linear-gradient(to top, var(--wall) ${p}%, transparent ${p}%)`;
      inner = `${Math.round(r.sleepMin / 60)}h`;
    }
    cells += `<button type="button" class="cal-day${t === today ? " today" : ""}${t === st.histDay ? " sel" : ""}${future ? " future" : ""}" data-calday="${t}" ${future ? "disabled" : ""}>
      <span class="cal-n">${i + 1}</span><span class="cal-dot" style="${style}">${inner}</span></button>`;
  });
  const loading = mode === "photos" && !ph;
  return `<div class="card cal">
    <div class="cal-head"><div class="cal-big">${sel.getDate()}</div>
      <div class="cal-wd">${sel.toLocaleDateString([], { weekday: "long" })}</div>
      <div class="cal-month"><button class="link" id="cal-prev" aria-label="Previous month">‹</button>
        <span>${d0.toLocaleDateString([], { month: "long", year: "numeric" })}</span>
        <button class="link" id="cal-next" aria-label="Next month" ${addMonths(m0, 1) > today ? "disabled" : ""}>›</button></div></div>
    <div class="cal-mode"><button class="chip ${mode === "sleep" ? "on" : ""}" data-calmode="sleep">😴 Sleep</button><button class="chip ${mode === "photos" ? "on" : ""}" data-calmode="photos">📷 Photos</button></div>
    <div class="cal-grid">${["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"].map((d) => `<div class="cal-dow">${d}</div>`).join("")}${cells}</div>
    <p class="muted small">${mode === "photos" ? (loading ? "Loading photos…" : "Each circle shows the day's first photo. Tap a day to open it.") : "Each circle fills with the day's total sleep (full at 16 hours). Tap a day to open it."}</p></div>`;
}
function wireCalendar(root) {
  const m0 = st.calMonth ?? monthStart(st.histDay);
  root.querySelectorAll("[data-calday]").forEach((b) => (b.onclick = () => { st.histDay = +b.dataset.calday; render(); }));
  root.querySelectorAll("[data-calmode]").forEach((b) => (b.onclick = () => { st.calMode = b.dataset.calmode; render(); }));
  $("#cal-prev").onclick = () => { st.calMonth = addMonths(m0, -1); render(); };
  $("#cal-next").onclick = () => { st.calMonth = addMonths(m0, 1); render(); };
}

function renderHistory() {
  const root = $("#view-history"), a = st.histDay, b = addDays(a, 1);
  if (st.gallery) return renderGallery(root);
  wantPhotos(dayKey(a));
  if (st.calMonth == null) st.calMonth = monthStart(a);
  const needFrom = Math.min(a, st.calMonth);
  if (needFrom < st.since) startSubs(addDays(needFrom, -7));
  const [r] = dailySummary(st.events, a, 1);
  const evs = st.events.filter((e) => (e.t >= a && e.t < b) || (e.kind === "sleep" && e.t < a && sleepEnd(e) > a)).reverse();
  root.innerHTML = `
    ${calendarHTML()}
    <div class="daynav"><button class="btn small" id="h-prev">‹ Prev</button>
      <input type="date" id="h-date" value="${dayKey(a)}" style="width:auto">
      <button class="btn small" id="h-next" ${b > Date.now() ? "disabled" : ""}>Next ›</button></div>
    <div class="tiles">
      <div class="tile"><div class="num">${bigNum(fmtOz(r.oz), "oz")}</div><div class="lbl">${r.feeds} feeds</div></div>
      <div class="tile"><div class="num">${bigDur(r.sleepMin)}</div><div class="lbl">sleep</div></div>
      <div class="tile"><div class="num">${r.longestIndep ? bigDur(r.longestIndep) : "–"}</div><div class="lbl">longest on his own</div></div>
    </div>
    ${diaperLineHTML(r)}
    ${medLineHTML(r)}
    <div class="card"><h3>${fmtDay(a)}</h3>${stripHTML(a, b)}${legendHTML()}</div>
    <div class="card">${listHTML(evs)}</div>
    <div class="actions"><button class="btn" id="h-feed">➕ Add feed</button><button class="btn" id="h-sleep">➕ Add sleep</button><button class="btn" id="h-diaper">➕ Add diaper</button><button class="btn" id="h-med">➕ Add medicine</button></div>
    ${photosHTML(dayKey(a))}
    <button class="btn big" id="h-gallery" style="margin-bottom:.9rem">🖼️ All photos, newest first</button>
    <div class="card"><h3>Download entries</h3>
      <p class="muted">Every feed, sleep, diaper and medicine logged so far, as a file you can open in Excel or Google Sheets.</p>
      <div class="actions"><button class="btn" id="h-csv">⬇️ Spreadsheet (CSV)</button><button class="btn" id="h-json">⬇️ Full backup (JSON)</button></div></div>`;
  $("#h-prev").onclick = () => { st.histDay = addDays(a, -1); st.calMonth = null; render(); };
  $("#h-next").onclick = () => { st.histDay = addDays(a, 1); st.calMonth = null; render(); };
  $("#h-date").onchange = (e) => { if (e.target.value) { st.histDay = startOfDay(new Date(e.target.value + "T12:00").getTime()); st.calMonth = null; render(); } };
  const defaultT = Math.min(Date.now(), a + 12 * 3600e3);
  $("#h-feed").onclick = () => feedSheet(null, defaultT);
  $("#h-sleep").onclick = () => sleepSheet({ mode: "past", at: defaultT });
  $("#h-diaper").onclick = () => diaperSheet(null, defaultT);
  $("#h-med").onclick = () => medSheet(null, defaultT);
  $("#h-csv").onclick = (ev) => downloadEntries("csv", ev.currentTarget);
  $("#h-json").onclick = (ev) => downloadEntries("json", ev.currentTarget);
  $("#h-gallery").onclick = () => { st.gallery = true; st.galleryList = null; scrollTo(0, 0); render(); };
  wireCalendar(root);
  wireList(root);
  wirePhotos(root);
}

// ---------------- DOWNLOAD ----------------
const xPad = (n) => String(n).padStart(2, "0");
const xDate = (t) => { const d = new Date(t); return `${d.getFullYear()}-${xPad(d.getMonth() + 1)}-${xPad(d.getDate())}`; };
const xTime = (t) => { const d = new Date(t); return `${xPad(d.getHours())}:${xPad(d.getMinutes())}`; };
const csvCell = (v) => {
  if (v == null) return "";
  const s = String(v);
  return /[",\n\r]/.test(s) || /^[=+\-@]/.test(s) ? `"${(/^[=+\-@]/.test(s) ? "'" : "") + s.replace(/"/g, '""')}"` : s;
};
export function entriesToCSV(events) {
  const head = ["Type", "Date", "Start", "End", "Minutes", "Ounces", "Food", "Diaper", "Place", "On his own", "Put down",
    "Minutes to fall asleep", "Sleep learning", "Check-ins", "Outcome", "Note", "Logged by", "Put down by", "Medicine", "Dose", "Given or fed by", "Resettles"];
  const rows = events.map((e) => {
    const by = nameOf(e.by);
    if (e.kind === "feed") return ["Feed", xDate(e.t), xTime(e.t), "", "", e.oz ?? "", FOODS[e.food]?.label || e.food || "",
      "", "", "", "", "", "", "", "", e.note || "", by, "", "", "", nameOf(creditOf(e)), ""];
    if (e.kind === "med") return ["Medicine", xDate(e.t), xTime(e.t), "", "", "", "", "", "", "", "", "", "", "", "",
      e.note || "", by, "", e.med || "", e.dose || "", nameOf(creditOf(e)), ""];
    if (e.kind === "diaper") return ["Diaper", xDate(e.t), xTime(e.t), "", "", "", "", DIAPER_LABEL[e.diaper] || e.diaper || "",
      "", "", "", "", "", "", "", e.note || "", by, "", "", "", "", ""];
    const L = e.learning || {};
    const end = e.end == null ? null : e.end;
    const settle = L.on && L.minutesToSleep != null ? L.minutesToSleep : settleOf(e);
    return ["Sleep", xDate(e.t), xTime(e.t), end == null ? "still asleep" : xTime(end),
      end == null ? "" : Math.round((end - e.t) / MIN), "", "", "", PLACES[e.place]?.label || e.place || "",
      PLACES[e.place]?.indep ? "yes" : "no", e.downAt ? xTime(e.downAt) : "", settle ?? "",
      L.on ? "yes" : "", L.on ? (L.checks ?? "") : "", L.on ? (Object.fromEntries(OUTCOMES)[L.outcome] || L.outcome || "") : "",
      e.note || "", by, e.putDownBy ? nameOf(e.putDownBy) + (helperOf(e) ? ` with ${nameOf(helperOf(e))} (${e.split === "full" ? "full time each" : "50/50"})` : "") : "", "", "", "",
      (e.resettles || []).map((r) => `${xTime(r.t)} ${r.min ? r.min + " min" : ""} ${(r.how || []).map((h) => HOW_LABEL[h] || h).join("/")}`.replace(/\s+/g, " ").trim()).join("; ")];
  });
  return [head, ...rows].map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";
}
async function downloadEntries(kind, btn) {
  const label = btn.textContent;
  btn.disabled = true; btn.textContent = "Preparing…";
  try {
    const events = await S.getAllEvents();
    const stamp = xDate(Date.now());
    let blob, name;
    if (kind === "csv") {
      blob = new Blob(["\ufeff" + entriesToCSV(events)], { type: "text/csv;charset=utf-8" });
      name = `leo-entries-${stamp}.csv`;
    } else {
      const clean = events.map(({ by, ...e }) => ({ ...e, by: nameOf(by) }));
      blob = new Blob([JSON.stringify({ exported: new Date().toISOString(), entries: clean, plan: st.plan }, null, 2)], { type: "application/json" });
      name = `leo-backup-${stamp}.json`;
    }
    const file = new File([blob], name, { type: blob.type });
    if (navigator.canShare && /iPhone|iPad|Android/i.test(navigator.userAgent) && navigator.canShare({ files: [file] })) {
      try { await navigator.share({ files: [file], title: name }); return; } catch (e) { if (e.name === "AbortError") return; }
    }
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  } catch (e) {
    alert("Couldn't download the entries: " + (e.message || e));
  } finally {
    btn.disabled = false; btn.textContent = label;
  }
}


// ---------------- PROFILES + CRIB LEADERBOARD ----------------
// Who gets credit for a sleep: whoever put him down (falls back to whoever logged it).
const creditOf = (e) => (e.kind === "sleep" ? e.putDownBy || e.by : e.kind === "med" ? e.givenBy || e.by : e.kind === "feed" ? e.fedBy || e.by : e.by);
// Who gets crib credit for a sleep, and what share of its time each gets. A team effort (one person got him
// to sleep, another moved him to the crib) splits the time 50/50 by default, or gives each the full time.
const helperOf = (e) => (e.kind === "sleep" && e.helpedBy && lc(e.helpedBy) !== lc(creditOf(e)) ? lc(e.helpedBy) : null);
const SPLITS = [["half", "Split the time 50/50"], ["full", "Full time to each"]];
function creditsOf(e) {
  const a = lc(creditOf(e)), h = helperOf(e);
  if (!h) return [[a, 1]];
  const share = e.split === "full" ? 1 : 0.5;
  return [[a, share], [h, share]];
}
// Logged by someone other than the person credited (feeds and medicine entered on someone's behalf).
const loggedFor = (e) => (e.kind === "feed" || e.kind === "med") && e.by && String(e.by).includes("@") && lc(e.by) !== lc(creditOf(e));
const creditNames = (e) => helperOf(e) ? `${nameOf(creditOf(e))} & ${nameOf(helperOf(e))}` : nameOf(creditOf(e));
const AVATARS = ["🦁", "🐻", "🦉", "🐯", "🐘", "🦊", "🐼", "🐨", "🐢", "🦒", "🐳", "🐝", "🌙", "⭐", "🏈", "☕"];
function avatarHTML(email, size = "") {
  const p = profOf(email);
  if (p?.photo) return `<img class="av ${size}" src="${esc(p.photo)}" alt="">`;
  const ch = p?.emoji || (nameOf(email) || "?")[0];
  return `<span class="av ${size} ${p?.emoji ? "emo" : "ini"}">${esc(ch)}</span>`;
}
function paintWho() {
  if (!st.user) return;
  $("#who").innerHTML = `${avatarHTML(st.user.email, "xs")} ${esc(nameOf(st.user.email, st.user.displayName))}`;
}
$("#who").onclick = () => profileSheet(false);
function peopleOptions() {
  const set = new Set([lc(st.user.email), ...Object.keys(st.profiles)]);
  for (const e of st.events) { for (const c of [lc(creditOf(e)), helperOf(e)]) if (c && c.includes("@")) set.add(c); }
  return [...set].map((em) => [em, `${profOf(em)?.emoji || ""} ${nameOf(em)}`.trim()]);
}
function profileSheet(first) {
  const p = profOf(st.user.email) || {};
  let photo = p.photo || null;
  const cur = p.emoji || (photo ? "" : "🦁");
  openSheet(`
    <h2>${first ? "Welcome! Make your profile" : "Your profile"}</h2>
    ${first ? `<p class="muted">Pick a name and an avatar. They show next to what you log and on the weekly crib leaderboard.</p>` : ""}
    <div class="field"><label>Name</label><input name="name" maxlength="24" required value="${esc(p.name || nameOf(st.user.email, st.user.displayName))}" placeholder="e.g. Grandma Anne"></div>
    <div class="field"><span class="lab">Avatar</span>
      <div class="av-pick">${photo ? `<img class="av lg" id="pf-prev" src="${esc(photo)}" alt="">` : `<span class="av lg emo" id="pf-prev">${esc(cur)}</span>`}
        <button type="button" class="btn small" id="pf-photo">📷 Use a photo</button>
        <button type="button" class="btn small" id="pf-nophoto" ${photo ? "" : "hidden"}>Use an emoji</button></div>
      ${chipsHTML("emoji", AVATARS.map((a) => [a, a]), cur)}</div>`,
    async (f) => {
      const name = f.name.value.trim();
      if (!name) { alert("Pick a name."); return false; }
      await S.saveProfile(st.user.email, { name, emoji: f.emoji.value || "🦁", photo });
    });
  form.querySelector('.chips[data-name="emoji"]').classList.add("av-chips");
  const prev = () => $("#pf-prev");
  if (st.onChip) form.removeEventListener("chip", st.onChip);
  form.addEventListener("chip", (st.onChip = (ev) => {
    if (ev.detail.name !== "emoji" || !$("#pf-prev")) return;
    photo = null; $("#pf-nophoto").hidden = true;
    prev().outerHTML = `<span class="av lg emo" id="pf-prev">${esc(ev.detail.val)}</span>`;
  }));
  $("#pf-nophoto").onclick = () => { photo = null; $("#pf-nophoto").hidden = true; prev().outerHTML = `<span class="av lg emo" id="pf-prev">${esc(form.elements.emoji.value || "🦁")}</span>`; };
  $("#pf-photo").onclick = () => {
    const inp = document.createElement("input");
    inp.type = "file"; inp.accept = "image/*";
    inp.onchange = async () => {
      if (!inp.files[0]) return;
      try {
        const img = await loadImg(inp.files[0]);
        // square crop from the middle, 160 px
        const c = document.createElement("canvas"), n = 160, sz = Math.min(img.naturalWidth, img.naturalHeight);
        c.width = c.height = n;
        c.getContext("2d").drawImage(img, (img.naturalWidth - sz) / 2, (img.naturalHeight - sz) / 2, sz, sz, 0, 0, n, n);
        photo = c.toDataURL("image/jpeg", 0.8);
        prev().outerHTML = `<img class="av lg" id="pf-prev" src="${photo}" alt="">`;
        $("#pf-nophoto").hidden = false;
      } catch (e) { alert("Couldn't use that photo: " + (e.message || e)); }
    };
    inp.click();
  };
}

const weekStartOf = (t) => addDays(startOfDay(t), -new Date(t).getDay()); // Sunday
function cribWeek(from, to) {
  const mins = {}, downAwake = {}, items = {};
  let best = null;
  for (const e of st.events) {
    if (e.kind !== "sleep" || !PLACES[e.place]?.indep) continue;
    const a = Math.max(e.t, from), b = Math.min(sleepEnd(e), to);
    if (b <= a) continue;
    const cr = creditsOf(e);
    const len = (sleepEnd(e) - e.t) / MIN;
    if (e.t >= from && (!best || len > best.len)) best = { who: cr[0][0], whos: cr.map((c) => c[0]), len, id: e.id };
    const L = e.learning;
    const da = e.t >= from && L?.on && L.checks === 0 && L.outcome !== "helped" && L.outcome !== "stopped";
    for (const [who, share] of cr) {
      mins[who] = (mins[who] || 0) + ((b - a) / MIN) * share;
      if (da) downAwake[who] = (downAwake[who] || 0) + 1;
      const partner = cr.find((c) => c[0] !== who)?.[0] || null;
      (items[who] ||= []).push({ e, counted: ((b - a) / MIN) * share, clipped: e.t < from, downAwake: da, share, partner });
    }
  }
  return { mins, downAwake, best, items };
}
// Nights in a row where the evening sleep started in a crib or bassinet by 7 PM.
function bedtimeStreak(now) {
  let n = 0;
  let d = startOfDay(now);
  if (now < d + 19 * 3600e3) d = addDays(d, -1); // tonight isn't decided yet
  for (let i = 0; i < 40; i++, d = addDays(d, -1)) {
    const first = st.events.filter((e) => e.kind === "sleep" && e.t >= d + 17 * 3600e3 && e.t < d + 23 * 3600e3).sort((a, b) => a.t - b.t)[0];
    if (first && PLACES[first.place]?.indep && first.t <= d + 19 * 3600e3) n++;
    else break;
  }
  return n;
}
function leaderboardHTML(now) {
  const ws = weekStartOf(now);
  const wk = cribWeek(ws, now), last = cribWeek(addDays(ws, -7), ws);
  const people = new Set([lc(st.user.email), ...Object.keys(st.profiles), ...Object.keys(wk.mins).filter((k) => k.includes("@"))]);
  const rows = [...people].map((em) => ({ em, m: wk.mins[em] || 0 })).sort((a, b) => b.m - a.m);
  const top = rows[0]?.m || 0;
  const lastTop = Object.entries(last.mins).filter(([k]) => k.includes("@")).sort((a, b) => b[1] - a[1])[0];
  const streak = bedtimeStreak(now);
  const me = lc(st.user.email);
  return `<div class="card lb"><div class="plan-head"><h3 style="margin:0">👑 Crib champs this week</h3>
      <span class="muted small">since ${fmtDay(ws)}</span></div>
    <ol class="lb-list">${rows.map((r, i) => {
      const badges = [];
      if (wk.downAwake[r.em]) badges.push(`<span class="badge" title="Fell asleep in the crib with no check-ins">🌙 Down awake ×${wk.downAwake[r.em]}</span>`);
      if (wk.best && wk.best.whos.includes(r.em)) badges.push(`<span class="badge" title="Longest single crib sleep this week">🏆 Longest stretch ${fmtDur(wk.best.len)}</span>`);
      return `<li class="${r.em === me ? "me" : ""}" data-lb="${esc(r.em)}" role="button" title="See what counted"><span class="lb-rank">${i === 0 && r.m > 0 ? "👑" : i + 1}</span>
        ${avatarHTML(r.em)}<div class="lb-main"><div class="lb-name">${esc(nameOf(r.em))}${r.em === me ? ` <button class="link small" data-me>edit</button>` : ""}</div>
        <div class="lb-bar"><i style="width:${top ? Math.max(2, (r.m / top) * 100) : 0}%"></i></div>
        ${badges.length ? `<div class="badges">${badges.join("")}</div>` : ""}</div>
        <div class="lb-num">${r.m ? bigDur(r.m) : `<span class="muted">–</span>`}</div></li>`;
    }).join("")}</ol>
    <div class="lb-foot">${streak ? `<span class="badge hot">🔥 Bedtime streak: ${streak} night${streak > 1 ? "s" : ""}</span>` : ""}
      ${lastTop ? `<span class="muted small">Last week: ${esc(nameOf(lastTop[0]))} with ${fmtDur(lastTop[1])}</span>` : ""}</div>
    <p class="muted small" style="margin:.4rem 0 0">Counts crib, pack n play and bassinet sleep, credited to whoever put him down, or split for a team effort. Tap a name to see what counted. The streak counts nights he was asleep in one of those by 7 PM.</p></div>`;
}
// Tap a person on the leaderboard: every crib or bassinet sleep that counted for them this week, newest first.
function champSheet(em, now = Date.now()) {
  const ws = weekStartOf(now), wk = cribWeek(ws, now);
  const its = (wk.items[em] || []).sort((a, b) => b.e.t - a.e.t);
  const total = wk.mins[em] || 0;
  const rows = its.map(({ e, counted, clipped, downAwake, share, partner }) => {
    const tags = [];
    if (partner) tags.push(`🤝 with ${nameOf(partner)}${share < 1 ? ", half the time" : ", full time each"}`);
    if (downAwake) tags.push("🌙 Down awake");
    if (wk.best?.id === e.id) tags.push("🏆 Longest stretch");
    if (e.end == null) tags.push("still asleep");
    if (clipped) tags.push(`counted from ${fmtDay(ws)}`);
    const s = settleOf(e);
    if (s != null) tags.push(`asleep ${s ? `after ${s} min` : "right away"}`);
    return `<li data-sid="${esc(e.id)}"><div class="ic">🛏️</div><div class="main"><div>${esc(fmtDay(e.t))} · ${fmtTime(e.t)}–${e.end ? fmtTime(e.end) : "now"}</div>
      <div class="sub">${esc(PLACES[e.place]?.short || e.place)}${tags.length ? " · " + esc(tags.join(" · ")) : ""}</div></div>
      <div class="t"><b>+${esc(fmtDur(counted))}</b></div></li>`;
  }).join("");
  openSheet(`
    <h2 class="champ-head">${avatarHTML(em)} ${esc(nameOf(em))}</h2>
    <div class="muted">${total ? `<b>${esc(fmtDur(total))}</b> of crib and bassinet sleep since ${esc(fmtDay(ws))}, from ${its.length} sleep${its.length === 1 ? "" : "s"}.` : `Nothing counted yet this week. Crib and bassinet sleep counts when this person is picked under "Put down by".`}</div>
    ${rows ? `<ul class="list champ-list">${rows}</ul><p class="muted small">Tap a sleep to see or fix it.</p>` : ""}`,
    async () => true);
  const save = $("#s-save"); save.textContent = "Close";
  $("#s-cancel").hidden = true;
  form.querySelectorAll("[data-sid]").forEach((li) => (li.onclick = () => {
    const e = st.events.find((x) => x.id === li.dataset.sid);
    if (e) { dlg.close(); sleepSheet({ event: e }); }
  }));
}

// ---------------- PHOTO ----------------
function showPhoto(dataUrl) {
  $("#photo").hidden = !dataUrl;
  $("#photo-ph").hidden = !!dataUrl;
  if (dataUrl) $("#photo").src = dataUrl;
}
$("#photo-btn").onclick = () => $("#photo-in").click();
$("#photo-in").onchange = async (ev) => {
  const file = ev.target.files[0];
  ev.target.value = "";
  if (!file) return;
  try {
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = URL.createObjectURL(file); });
    const k = Math.min(1, 480 / Math.max(img.width, img.height));
    const c = document.createElement("canvas");
    c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
    c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
    const url = c.toDataURL("image/jpeg", 0.82);
    showPhoto(url);
    await S.savePhoto(url, st.user.email);
  } catch (e) { alert("Couldn't use that photo: " + (e.message || e)); }
};

// ---------------- DAY PHOTOS ----------------
// Kept in the database behind sign-in: a small thumbnail per photo, and a larger copy
// loaded only when someone opens it.
const fmtLongDay = (t) => new Date(t).toLocaleDateString([], { weekday: "long", month: "long", day: "numeric", year: "numeric" });
function wantPhotos(day) {
  if (st.photoDay === day) return;
  st.unsubPh && st.unsubPh();
  st.photoDay = day; st.dayPhotos = [];
  st.unsubPh = S.subscribePhotosForDay(day, (l) => {
    st.dayPhotos = l;
    if (st.view === "today" || (st.view === "history" && !st.gallery)) render();
  }, onDataError);
}
const thumbBtn = (p) => `<button type="button" class="pthumb" data-pid="${esc(p.id)}" title="${esc(p.caption || "")}"><img src="${esc(p.thumb)}" alt="${esc(p.caption || "photo")}" loading="lazy"></button>`;
function photosHTML(day) {
  const l = st.photoDay === day ? st.dayPhotos || [] : [];
  return `<div class="card photos"><div class="plan-head"><h3 style="margin:0">📷 Photos (${l.length})</h3>
      <button class="btn small primary" data-addphoto="${day}">+ Add photo</button></div>
    ${l.length ? `<div class="pgrid">${l.map(thumbBtn).join("")}</div>` : `<p class="muted" style="margin:.5rem 0 0">No photos for this day yet.</p>`}</div>`;
}
function wirePhotos(root) {
  root.querySelectorAll("[data-addphoto]").forEach((b) => (b.onclick = () => pickPhotos(b.dataset.addphoto)));
  root.querySelectorAll("[data-pid]").forEach((b) => (b.onclick = () => {
    const p = [...(st.dayPhotos || []), ...(st.galleryList || [])].find((x) => x.id === b.dataset.pid);
    if (p) photoViewer(p);
  }));
}
function pickPhotos(day) {
  const inp = document.createElement("input");
  inp.type = "file"; inp.accept = "image/*"; inp.multiple = true;
  inp.onchange = () => inp.files.length && photoSheet([...inp.files], day);
  inp.click();
}
const loadImg = (file) => new Promise((res, rej) => {
  const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error("that file isn't a photo this phone can open")); i.src = URL.createObjectURL(file);
});
// Scale down and re-encode until the photo fits (Firestore keeps up to about 1 MB a record).
function shrink(img, max, maxChars) {
  let k = Math.min(1, max / Math.max(img.naturalWidth || img.width, img.naturalHeight || img.height));
  for (let tries = 0; tries < 6; tries++) {
    const c = document.createElement("canvas");
    c.width = Math.max(1, Math.round((img.naturalWidth || img.width) * k));
    c.height = Math.max(1, Math.round((img.naturalHeight || img.height) * k));
    c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
    for (const q of [0.82, 0.72, 0.62]) { const u = c.toDataURL("image/jpeg", q); if (u.length <= maxChars) return u; }
    k *= 0.8;
  }
  throw new Error("the photo is too large");
}
// When the photo was taken, from its EXIF data (JPEG only); null if it can't be read.
async function exifDate(file) {
  const v = new DataView(await file.slice(0, 256 * 1024).arrayBuffer());
  if (v.byteLength < 4 || v.getUint16(0) !== 0xffd8) return null;
  let o = 2;
  while (o + 10 < v.byteLength) {
    const m = v.getUint16(o), len = v.getUint16(o + 2);
    if ((m & 0xff00) !== 0xff00) return null;
    if (m === 0xffe1 && v.getUint32(o + 4) === 0x45786966) {
      const tiff = o + 10, le = v.getUint16(tiff) === 0x4949;
      const u16 = (p) => v.getUint16(p, le), u32 = (p) => v.getUint32(p, le);
      const str = (p, n) => { let s = ""; for (let i = 0; i < n - 1; i++) s += String.fromCharCode(v.getUint8(p + i)); return s; };
      const scan = (ifd, want) => {
        const out = {}, n = u16(ifd);
        for (let i = 0; i < n; i++) { const e = ifd + 2 + i * 12, tag = u16(e); if (want.includes(tag)) out[tag] = { count: u32(e + 4), val: u32(e + 8) }; }
        return out;
      };
      const a = scan(tiff + u32(tiff + 4), [0x8769, 0x0132]);
      let s = null;
      if (a[0x8769]) { const b = scan(tiff + a[0x8769].val, [0x9003]); if (b[0x9003]) s = str(tiff + b[0x9003].val, b[0x9003].count); }
      if (!s && a[0x0132]) s = str(tiff + a[0x0132].val, a[0x0132].count);
      const d = s && s.match(/^(\d{4}):(\d\d):(\d\d) (\d\d):(\d\d):(\d\d)/);
      if (!d) return null;
      const t = new Date(+d[1], d[2] - 1, +d[3], +d[4], +d[5], +d[6]).getTime();
      return t > 0 && t <= Date.now() + 864e5 ? t : null;
    }
    o += 2 + len;
  }
  return null;
}
async function photoSheet(files, defaultDay) {
  files = files.slice(0, 10);
  const taken = await Promise.all(files.map((f) => exifDate(f).catch(() => null)));
  const day = taken[0] ? dayKey(taken[0]) : defaultDay;
  const previews = files.map((f) => URL.createObjectURL(f));
  openSheet(`
    <h2>Add ${files.length > 1 ? files.length + " photos" : "a photo"}</h2>
    <div class="pgrid">${previews.map((u) => `<div class="pthumb"><img src="${u}" alt=""></div>`).join("")}</div>
    <div class="field"><label>Date</label><input type="date" name="day" value="${day}" max="${dayKey(Date.now())}" required>
      <div class="muted">${taken[0] ? `The photo says it was taken ${esc(fmtDay(taken[0]))} at ${esc(fmtTime(taken[0]))}.` : "Change it if the photo is from another day."}</div></div>
    <div class="field"><label>Caption (optional)</label><input name="caption" maxlength="200" placeholder="e.g. First time rolling over"></div>
    <div class="muted" id="ph-prog"></div>`,
    async (f) => {
      const d = f.day.value, caption = f.caption.value.trim();
      for (let i = 0; i < files.length; i++) {
        $("#ph-prog").textContent = `Saving ${i + 1} of ${files.length}…`;
        const img = await loadImg(files[i]);
        const t = taken[i] && dayKey(taken[i]) === d ? taken[i] : new Date(d + "T12:00").getTime() + i;
        const data = shrink(img, 1600, 900000), thumb = shrink(img, 360, 45000);
        await S.addPhoto({ day: d, t, caption, by: st.user.email, thumb }, data);
        st.calPhotos = {};
      }
      previews.forEach((u) => URL.revokeObjectURL(u));
      st.galleryList = null;
      if (st.view === "history" && !st.gallery && d !== dayKey(st.histDay)) { st.histDay = startOfDay(new Date(d + "T12:00").getTime()); st.calMonth = null; render(); }
      else if (st.gallery) render();
    });
}
async function photoViewer(p) {
  const mine = p.by === st.user.email;
  form.innerHTML = `
    <div class="pview"><img id="pv-img" src="${esc(p.thumb)}" alt="${esc(p.caption || "photo")}"></div>
    <div><b>${esc(fmtLongDay(p.t))}</b>${p.caption && !mine ? ` · ${esc(p.caption)}` : ""}</div>
    <div class="muted">Added by ${esc(nameOf(p.by))}</div>
    ${mine ? `<div class="field"><label>Caption</label><input name="caption" maxlength="200" value="${esc(p.caption || "")}"></div>` : ""}
    <div class="sheet-actions">${mine ? `<button type="button" class="btn warn" id="pv-del">Delete</button>` : ""}
      <button type="button" class="btn" id="pv-dl">⬇️ Save</button><span class="spacer"></span>
      ${mine ? `<button type="button" class="btn" id="pv-cap">Save caption</button>` : ""}
      <button type="button" class="btn primary" id="pv-close">Close</button></div>`;
  form.onsubmit = (ev) => ev.preventDefault();
  dlg.showModal();
  let full = null;
  $("#pv-close").onclick = () => dlg.close();
  $("#pv-dl").onclick = async () => {
    const blob = await (await fetch(full || p.thumb)).blob();
    const file = new File([blob], `leo-${p.day}.jpg`, { type: "image/jpeg" });
    if (navigator.canShare && navigator.canShare({ files: [file] })) { try { await navigator.share({ files: [file] }); } catch (e) {} return; }
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = file.name; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  };
  if (mine) {
    $("#pv-del").onclick = async () => { if (confirm("Delete this photo for everyone?")) { await S.deletePhoto(p.id); st.galleryList = null; st.calPhotos = {}; dlg.close(); if (st.gallery) render(); } };
    $("#pv-cap").onclick = async () => { await S.updatePhoto(p.id, { caption: form.elements.caption.value.trim() }); st.galleryList = null; dlg.close(); if (st.gallery) render(); };
  }
  full = await S.getPhotoFull(p.id).catch(() => null);
  if (full && dlg.open && $("#pv-img")) $("#pv-img").src = full;
}
async function renderGallery(root) {
  root.innerHTML = `<div class="daynav"><button class="btn small" id="g-back">‹ Back to the day</button><h2 style="margin:0">🖼️ All photos</h2><span></span></div>
    <div id="g-list">${st.galleryList ? "" : `<p class="muted">Loading…</p>`}</div>`;
  $("#g-back").onclick = () => { st.gallery = false; render(); };
  if (!st.galleryList) {
    try { st.galleryList = await S.getAllPhotos(); } catch (e) { onDataError(e); return; }
    if (!st.gallery || st.view !== "history") return;
  }
  const groups = [];
  for (const p of st.galleryList) { const g = groups[groups.length - 1]; g && g.day === p.day ? g.items.push(p) : groups.push({ day: p.day, items: [p] }); }
  $("#g-list").innerHTML = groups.length ? groups.map((g) => `<div class="card"><div class="plan-head"><h3 style="margin:0">${esc(fmtLongDay(new Date(g.day + "T12:00").getTime()))}</h3>
      <button class="btn small" data-goday="${g.day}">Open day</button></div><div class="pgrid">${g.items.map(thumbBtn).join("")}</div></div>`).join("")
    : `<div class="card"><p class="muted">No photos yet. Add one from Today or from any day here in History.</p></div>`;
  root.querySelectorAll("[data-goday]").forEach((b) => (b.onclick = () => { st.histDay = startOfDay(new Date(b.dataset.goday + "T12:00").getTime()); st.gallery = false; st.calMonth = null; scrollTo(0, 0); render(); }));
  wirePhotos(root);
}

// ---------------- USEFUL INFO ----------------
// The page's text lives in Firestore (behind sign-in), never in this public code.
// Format: "## Heading", "### Subheading", "- bullet", "1. numbered", "| a | b |" tables,
// "> note" for a highlighted box, "---" for a line, **bold**, blank line between paragraphs.
const inline = (s) => esc(s).replace(/\*\*(.+?)\*\*/g, "<b>$1</b>");
const slug = (s) => "i-" + s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
function mdToHTML(text) {
  const lines = String(text || "").replace(/\r/g, "").split("\n");
  let html = "", i = 0;
  const toc = [];
  while (i < lines.length) {
    const L = lines[i];
    if (!L.trim()) { i++; continue; }
    let m;
    if ((m = L.match(/^(#{2,3})\s+(.*)$/))) {
      const tag = m[1].length === 2 ? "h2" : "h3";
      if (tag === "h2") toc.push(m[2]);
      html += `<${tag} id="${slug(m[2])}">${inline(m[2])}</${tag}>`; i++; continue;
    }
    if (/^---+\s*$/.test(L)) { html += "<hr>"; i++; continue; }
    if (/^\s*\|/.test(L)) {
      const rows = [];
      while (i < lines.length && /^\s*\|/.test(lines[i])) {
        const cells = lines[i].trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
        if (!cells.every((c) => /^:?-{2,}:?$/.test(c))) rows.push(cells);
        i++;
      }
      const [head, ...body] = rows;
      html += `<div class="tbl"><table><tr>${head.map((c) => `<th>${inline(c)}</th>`).join("")}</tr>${body.map((r) => `<tr>${r.map((c) => `<td>${inline(c)}</td>`).join("")}</tr>`).join("")}</table></div>`;
      continue;
    }
    if (/^\s*[-*]\s+/.test(L) || /^\s*\d+[.)]\s+/.test(L)) {
      const ordered = /^\s*\d/.test(L), re = ordered ? /^\s*\d+[.)]\s+/ : /^\s*[-*]\s+/;
      const items = [];
      while (i < lines.length && re.test(lines[i])) { items.push(lines[i].replace(re, "")); i++; }
      html += `<${ordered ? "ol" : "ul"}>${items.map((t) => `<li>${inline(t)}</li>`).join("")}</${ordered ? "ol" : "ul"}>`;
      continue;
    }
    if (/^>\s?/.test(L)) {
      const buf = [];
      while (i < lines.length && /^>\s?/.test(lines[i])) { buf.push(lines[i].replace(/^>\s?/, "")); i++; }
      html += `<p class="warn">${inline(buf.join(" "))}</p>`; continue;
    }
    const buf = [];
    while (i < lines.length && lines[i].trim() && !/^(#{2,3}\s|---|\s*\||\s*[-*]\s|\s*\d+[.)]\s|>)/.test(lines[i])) { buf.push(lines[i]); i++; }
    if (!buf.length) { buf.push(lines[i]); i++; }
    html += `<p>${inline(buf.join(" "))}</p>`;
  }
  return { html, toc };
}

// The guide sits under the plan as fold-out sections, one per "## " heading.
function splitSections(text) {
  const out = [], pre = [];
  let cur = null;
  for (const line of String(text || "").replace(/\r/g, "").split("\n")) {
    const m = line.match(/^##\s+(.*)$/);
    if (m) { cur = { title: m[1].trim(), lines: [] }; out.push(cur); }
    else (cur ? cur.lines : pre).push(line);
  }
  return { pre: pre.join("\n").trim(), sections: out.map((x) => ({ title: x.title, body: x.lines.join("\n") })) };
}
function guideHTML() {
  const d = st.info, comments = st.infoComments || [];
  st.openFolds = st.openFolds || new Set();
  const { pre, sections } = splitSections(d?.text);
  return `
    <div class="card md guide">
      <div class="plan-head"><h2 style="margin:0">📘 Sleep plan guide</h2>
        <div class="no-print guide-btns"><button class="btn small" id="g-all">${sections.length && sections.every((s, i) => st.openFolds.has(i)) ? "Close all" : "Open all"}</button>
        <button class="btn small" id="g-edit">Edit</button><button class="btn small" id="g-print">Print</button></div></div>
      ${d?.text ? `${pre ? mdToHTML(pre).html : ""}
        ${sections.map((sec, i) => `<details class="fold" data-fold="${i}" ${st.openFolds.has(i) ? "open" : ""}>
          <summary>${inline(sec.title)}</summary><div class="fold-body">${mdToHTML(sec.body).html}</div></details>`).join("")}
        <p class="muted" style="margin-top:.8rem">Updated ${fmtDay(d.updatedAt)} ${fmtTime(d.updatedAt)} by ${esc(nameOf(d.by))}</p>`
      : `<p class="muted">Nothing here yet. Tap Edit to add notes everyone should read.</p>`}
    </div>
    <div class="card no-print" id="comments"><h3>💬 Comments (${comments.length})</h3>
      ${comments.map((c) => `<div class="fb-item"><div class="fb-text">${esc(c.text)}</div>
        <div class="fb-meta"><span>${esc(nameOf(c.by))} · ${fmtDay(c.at)} ${fmtTime(c.at)}</span>
        ${c.by === st.user.email ? `<button class="btn small" data-ic="${c.id}">Delete</button>` : ""}</div></div>`).join("") || `<p class="muted">No comments yet.</p>`}
      <form id="ic-form" style="display:grid;gap:.6rem;margin-top:.6rem">
        <textarea name="text" rows="3" required placeholder="A question, an update, or what worked last night"></textarea>
        <button class="btn primary">Post comment</button>
      </form>
    </div>`;
}
function wireGuide(root) {
  const folds = [...root.querySelectorAll("details.fold")];
  folds.forEach((f) => f.addEventListener("toggle", () => {
    const i = +f.dataset.fold;
    f.open ? st.openFolds.add(i) : st.openFolds.delete(i);
    $("#g-all").textContent = folds.every((x) => x.open) ? "Close all" : "Open all";
  }));
  $("#g-all").onclick = () => { const open = !folds.every((x) => x.open); folds.forEach((f) => (f.open = open)); };
  $("#g-edit").onclick = () => { st.editingInfo = true; scrollTo(0, 0); render(); };
  $("#g-print").onclick = () => {
    const was = folds.map((f) => f.open);
    folds.forEach((f) => (f.open = true));
    document.body.classList.add("print-info");
    window.print();
    setTimeout(() => { document.body.classList.remove("print-info"); folds.forEach((f, i) => (f.open = was[i])); }, 500);
  };
  $("#ic-form").onsubmit = async (ev) => {
    ev.preventDefault();
    const text = ev.target.elements.text.value.trim();
    if (!text) return;
    ev.target.elements.text.value = "";
    await S.addInfoComment(text, st.user.email);
  };
  root.querySelectorAll("[data-ic]").forEach((b) => (b.onclick = () => confirm("Delete your comment?") && S.deleteInfoComment(b.dataset.ic)));
}
function renderInfoEdit(root) {
  const d = st.info;
  root.innerHTML = `
    <form class="card" id="info-form" style="display:grid;gap:.7rem">
      <h2>Edit the sleep plan guide</h2>
      <div class="muted">Each "## " line starts a fold-out section. "- " makes a bullet, "1. " a numbered step, **bold** for bold, and "> " a highlighted note. Everyone sees your changes right away, and older versions are kept.</div>
      <textarea name="text" rows="22" style="font-size:.9rem">${esc(d?.text || "")}</textarea>
      <div class="actions"><button type="button" class="btn" id="info-cancel">Cancel</button><button class="btn primary">Save</button></div>
    </form>`;
  $("#info-cancel").onclick = () => { st.editingInfo = false; render(); };
  $("#info-form").onsubmit = async (ev) => {
    ev.preventDefault();
    await S.saveInfo(ev.target.elements.text.value, st.user.email);
    st.editingInfo = false; render();
  };
}

// A one-time link (#import-info=...) loads text into the page. The text rides in the
// link itself, so it never sits in this public code.
// A link like .../#add-meds=Name|Other adds medicine names to everyone's standard list. The names live only in the
// link and then in the database behind sign-in, never in this public code.
async function addMedsFromLink() {
  const m = location.hash.match(/^#add-meds=(.+)$/);
  if (!m) return;
  history.replaceState(null, "", location.pathname + location.search);
  let names;
  try { names = decodeURIComponent(m[1]).split("|").map((x) => x.trim()).filter((x) => /^[\p{L}\p{N} '.-]{2,40}$/u.test(x)).slice(0, 8); }
  catch { names = []; }
  if (!names.length) return;
  for (let i = 0; i < 50 && st.stdMeds === undefined; i++) await new Promise((r) => setTimeout(r, 100));
  const cur = st.stdMeds || [];
  const add = names.filter((n) => !cur.some((c) => c.toLowerCase() === n.toLowerCase()));
  if (!add.length) { alert(`${names.join(" and ")} ${names.length > 1 ? "are" : "is"} already on everyone's medicine list.`); return; }
  if (!confirm(`Add ${add.join(" and ")} to everyone's medicine list? They'll show first when anyone logs medicine.`)) return;
  try { await S.saveStdMeds([...cur, ...add], lc(st.user.email)); st.stdMeds = [...cur, ...add]; alert(`Added ${add.join(" and ")}.`); }
  catch (e) { alert("Couldn't add them: " + (e.message || e)); }
}
async function importInfoFromLink() {
  const m = location.hash.match(/^#import-info=([A-Za-z0-9_-]+)$/);
  if (!m) return;
  history.replaceState(null, "", location.pathname + location.search);
  try {
    const b64 = m[1].replace(/-/g, "+").replace(/_/g, "/");
    const bytes = Uint8Array.from(atob(b64 + "===".slice((b64.length + 3) % 4)), (c) => c.charCodeAt(0));
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
    const text = await new Response(stream).text();
    if (!confirm("Load the sleep plan guide from this link? It replaces what's there now (the old version is kept).")) return;
    await S.saveInfo(text, st.user.email);
    document.querySelector('.tabs [data-view="plan"]').click();
  } catch (e) {
    alert("That link didn't work: " + (e.message || e));
  }
}

// ---------------- FEEDBACK ----------------
const FB_KINDS = [["fix", "Something needs a fix"], ["idea", "Idea or wish"], ["other", "Other"]];
function renderFeedback() {
  const root = $("#view-feedback"), list = st.feedback || [];
  const open = list.filter((f) => f.status !== "done");
  root.innerHTML = `
    <form class="card" id="fb-form" style="display:grid;gap:.7rem">
      <h2>Tell us what to tweak</h2>
      <div class="muted">Anything that's confusing, broken or missing. Everyone signed in can see this list.</div>
      ${chipsHTML("kind", FB_KINDS, "fix")}
      <textarea name="text" rows="4" required placeholder="e.g. The feed button should remember the last amount"></textarea>
      <button class="btn primary">Send</button>
    </form>
    <div class="card"><h3>${open.length} open</h3>${list.length ? list.map((f) => `
      <div class="fb-item ${f.status === "done" ? "done" : ""}"><div class="fb-text">${esc(f.text)}</div>
        <div class="fb-meta"><span>${esc(FB_KINDS.find((k) => k[0] === f.kind)?.[1] || "")} · ${esc(nameOf(f.by))} · ${fmtDay(f.at)}</span>
        <button class="btn small" data-fb="${f.id}" data-to="${f.status === "done" ? "open" : "done"}">${f.status === "done" ? "Reopen" : "Mark done"}</button></div></div>`).join("")
      : `<p class="muted">No feedback yet.</p>`}</div>`;
  const f = $("#fb-form", root);
  f.addEventListener("click", (ev) => {
    const c = ev.target.closest(".chip");
    if (!c) return;
    c.parentElement.querySelectorAll(".chip").forEach((x) => x.classList.toggle("on", x === c));
    f.elements.kind.value = c.dataset.val;
  });
  f.onsubmit = async (ev) => {
    ev.preventDefault();
    const text = f.elements.text.value.trim();
    if (!text) return;
    await S.addFeedback({ text, kind: f.elements.kind.value, by: st.user.email });
    render();
  };
  root.querySelectorAll("[data-fb]").forEach((b) => (b.onclick = () => S.updateFeedback(b.dataset.fb, { status: b.dataset.to, by2: st.user.email })));
}

// ---------------- sheets (bottom dialogs) ----------------
const dlg = $("#sheet"), form = $("#sheet-form");
// ---- time entry: date keeps the phone's picker, the time is typed on the number keypad ----
// "715" is 7:15, "1230" is 12:30, "7" is 7:00. AM/PM are buttons; a 24-hour time like 1915 picks PM by itself.
// A hidden input keeps the "yyyy-mm-ddThh:mm" value the rest of the sheet reads.
const DAY = 864e5;
const fmt12 = (t) => { const d = new Date(t); const h = d.getHours() % 12 || 12; return `${h}:${String(d.getMinutes()).padStart(2, "0")}`; };
function whenHTML(name, t, { req = false, dateFrom = null, follow = null } = {}) {
  const has = t != null;
  const dateT = has ? t : dateFrom ?? Date.now();
  const pm = has ? new Date(t).getHours() >= 12 : new Date(dateFrom ?? Date.now()).getHours() >= 12;
  return `<div class="when" data-name="${name}" ${req ? "data-req" : ""} ${follow ? `data-follow="${follow}"` : ""}>
    <input type="date" class="w-date" value="${toInput(dateT).slice(0, 10)}" aria-label="Date">
    <input type="text" class="w-time" inputmode="numeric" pattern="[0-9:]*" autocomplete="off" maxlength="5" value="${has ? fmt12(t) : ""}" placeholder="${req ? "7:15" : "time"}" aria-label="Time">
    <div class="ampm"><button type="button" class="chip ${pm ? "" : "on"}" data-ap="am">AM</button><button type="button" class="chip ${pm ? "on" : ""}" data-ap="pm">PM</button></div>
    <input type="hidden" name="${name}" value="${has ? toInput(t) : ""}"></div>`;
}
function parseTyped(s) {
  const raw = String(s || "").trim();
  if (!raw) return null;
  let h, m;
  const parts = raw.split(/[:.\s]/).filter(Boolean);
  if (parts.length >= 2) { h = +parts[0]; m = +parts[1]; }
  else {
    const d = raw.replace(/\D/g, "");
    if (!d) return { bad: true };
    if (d.length <= 2) { h = +d; m = 0; } else { h = +d.slice(0, d.length - 2); m = +d.slice(-2); }
  }
  if (!(h >= 0 && h <= 23 && m >= 0 && m <= 59)) return { bad: true };
  return { h, m, h24: h === 0 || h > 12 };
}
function wireWhen(box) {
  const date = box.querySelector(".w-date"), time = box.querySelector(".w-time"), hid = box.querySelector('input[type="hidden"]');
  const aps = box.querySelectorAll("[data-ap]");
  const isPM = () => box.querySelector('[data-ap="pm"]').classList.contains("on");
  const setAP = (pm) => aps.forEach((b) => b.classList.toggle("on", (b.dataset.ap === "pm") === pm));
  const update = () => {
    const p = parseTyped(time.value);
    box.classList.toggle("bad", !!p?.bad);
    if (!p || p.bad || !date.value) hid.value = "";
    else {
      let h = p.h;
      if (p.h24) setAP(h >= 12);
      else h = (h % 12) + (isPM() ? 12 : 0);
      hid.value = `${date.value}T${String(h).padStart(2, "0")}:${String(p.m).padStart(2, "0")}`;
    }
    hid.dispatchEvent(new Event("input", { bubbles: true }));
  };
  time.addEventListener("input", update);
  time.addEventListener("focus", () => {
    // an empty box that follows another (put down, woke up) starts from that box's date and AM/PM
    const src = box.dataset.follow && !time.value ? form.querySelector(`input[type="hidden"][name="${box.dataset.follow}"]`) : null;
    const ft = src ? fromInput(src.value) : null;
    if (ft != null) { date.value = toInput(ft).slice(0, 10); setAP(new Date(ft).getHours() >= 12); }
    time.select();
  });
  time.addEventListener("blur", () => { const t = fromInput(hid.value); if (t != null) time.value = fmt12(t); });
  date.addEventListener("change", update);
  date.addEventListener("input", update);
  aps.forEach((b) => (b.onclick = () => {
    setAP(b.dataset.ap === "pm");
    const p = parseTyped(time.value);
    if (p && !p.bad && p.h24) time.value = fmt12(new Date(2000, 0, 1, p.h, p.m)); // switch a typed 24h time to 12h so the button wins
    update();
  }));
  box.set = (t) => {
    if (t == null) { time.value = ""; hid.value = ""; }
    else { date.value = toInput(t).slice(0, 10); time.value = fmt12(t); setAP(new Date(t).getHours() >= 12); hid.value = toInput(t); }
    box.classList.remove("bad");
    hid.dispatchEvent(new Event("input", { bubbles: true }));
  };
}
const setWhen = (name, t) => form.querySelector(`.when[data-name="${name}"]`)?.set(t);
function whenProblem() {
  for (const box of form.querySelectorAll(".when")) {
    if (box.closest("[hidden]")) continue;
    const label = box.closest(".field")?.querySelector("label")?.childNodes[0]?.textContent.trim() || "time";
    if (box.classList.contains("bad")) return `Check the ${label.toLowerCase()} time. Type it like 715 for 7:15.`;
    if (box.hasAttribute("data-req") && !box.querySelector('input[type="hidden"]').value) return `Enter the ${label.toLowerCase()} time.`;
  }
  return "";
}
function chipsHTML(name, options, value) {
  return `<div class="chips" data-name="${name}">${options.map(([v, l]) => `<button type="button" class="chip ${v === value ? "on" : ""}" data-val="${v}">${esc(l)}</button>`).join("")}</div>
    <input type="hidden" name="${name}" value="${esc(value ?? "")}">`;
}
form.addEventListener("click", (ev) => {
  const c = ev.target.closest(".chip");
  if (!c || !c.parentElement.dataset.name) return;
  const g = c.parentElement;
  g.querySelectorAll(".chip").forEach((x) => x.classList.toggle("on", x === c));
  form.elements[g.dataset.name].value = c.dataset.val;
  form.dispatchEvent(new CustomEvent("chip", { detail: { name: g.dataset.name, val: c.dataset.val } }));
});
function openSheet(html, onSave, onDelete) {
  form.innerHTML = html + `<div class="sheet-actions">${onDelete ? `<button type="button" class="btn warn" id="s-del">Delete</button>` : ""}
    <span class="spacer"></span><button type="button" class="btn" id="s-cancel">Cancel</button><button class="btn primary" id="s-save">Save</button></div>`;
  form.querySelectorAll(".when").forEach(wireWhen);
  $("#s-cancel").onclick = () => dlg.close();
  if (onDelete) $("#s-del").onclick = async () => { if (confirm("Delete this entry?")) { await onDelete(); dlg.close(); } };
  form.onsubmit = async (ev) => {
    ev.preventDefault();
    const bad = whenProblem();
    if (bad) { alert(bad); return; }
    $("#s-save").disabled = true;
    try { if ((await onSave(form.elements)) !== false) dlg.close(); }
    catch (e) { alert("Couldn't save: " + (e.message || e)); }
    finally { const b = $("#s-save"); if (b) b.disabled = false; }
  };
  dlg.showModal();
}

function feedSheet(e = null, at = Date.now()) {
  const lastFeed = lastOf("feed");
  const food = e?.food || (lastFeed?.food === "solids" ? "formula" : lastFeed?.food) || "formula";
  openSheet(`
    <h2>${e ? "Edit feed" : "Log a feed"}</h2>
    <div class="field"><label>When</label>${whenHTML("t", e?.t ?? at, { req: true })}</div>
    <div class="field"><span class="lab">Type</span>${chipsHTML("food", FOOD_ORDER.map((f) => [f, FOODS[f].label]), food)}</div>
    <div class="field"><label>Ounces</label>
      <div class="chips" style="margin-bottom:.4rem">${[1, 2, 3, 4, 5, 6, 7, 8].map((o) => `<button type="button" class="chip oz" data-oz="${o}">${o}</button>`).join("")}<button type="button" class="chip half" title="Add half an ounce">+½</button></div>
      <input type="number" name="oz" inputmode="decimal" step="any" min="0" max="16" value="${e?.oz ?? ""}" placeholder="Tap a number, or type one like 3.5"></div>
    <div class="field"><span class="lab">Fed by</span>${chipsHTML("fb", peopleOptions(), lc(e ? creditOf(e) : st.user.email))}
      <div class="muted small">Logging for someone else? Pick them here. Anyone can fix any feed.</div></div>
    <div class="field"><label>Note</label><input name="note" value="${esc(e?.note || "")}" placeholder="e.g. new food, spit up"></div>`,
    async (f) => {
      const data = { kind: "feed", t: fromInput(f.t.value), food: f.food.value || "formula", oz: f.oz.value === "" ? null : +f.oz.value, note: f.note.value.trim(), fedBy: f.fb.value || lc(st.user.email) };
      if (e) await S.updateEvent(e.id, data); else await S.addEvent({ ...data, by: st.user.email });
    },
    e ? () => S.deleteEvent(e.id) : null);
  wireOz();
}
// Ounce chips: the picked number turns black. A typed amount like 3.3 lights up the nearest chip;
// x.5 lights up x and "+½".
function wireOz() {
  const inp = form.elements.oz, chips = form.querySelectorAll(".chip.oz"), half = form.querySelector(".chip.half");
  const val = () => parseFloat(String(inp.value).replace(",", "."));
  const paint = () => {
    const v = val(), ok = isFinite(v) && v > 0;
    const isHalf = ok && Math.abs(v - Math.floor(v) - 0.5) < 1e-6;
    const near = !ok ? null : isHalf ? Math.floor(v) : Math.min(8, Math.max(1, Math.round(v)));
    chips.forEach((c) => c.classList.toggle("on", +c.dataset.oz === near));
    half.classList.toggle("on", isHalf);
  };
  chips.forEach((c) => (c.onclick = () => { inp.value = +c.dataset.oz + (half.classList.contains("on") ? 0.5 : 0); paint(); }));
  half.onclick = () => {
    const v = isFinite(val()) ? val() : 0;
    inp.value = half.classList.contains("on") ? Math.floor(v) || "" : Math.floor(v) + 0.5;
    paint();
  };
  inp.addEventListener("input", paint);
  paint();
}

const DIAPERS = [["wet", "💧 Wet"], ["soiled", "💩 Soiled"], ["both", "💧💩 Both"]];
const DIAPER_LABEL = { wet: "wet", soiled: "soiled", both: "wet and soiled" };
function diaperLineHTML(r, last = null) {
  if (!r.diapers && !last) return "";
  return `<div class="diaper-line">🧷 <b>${r.diapers}</b> diaper${r.diapers === 1 ? "" : "s"} · 💧 ${r.wet} wet · 💩 ${r.soiled} soiled${
    last ? ` <span class="muted">· last one ${Date.now() - last.t < MIN ? "just now" : fmtDur((Date.now() - last.t) / MIN) + " ago"}</span>` : ""}</div>`;
}
function diaperSheet(e = null, at = Date.now()) {
  openSheet(`
    <h2>${e ? "Edit diaper" : "Diaper change"}</h2>
    <div class="field"><span class="lab">What was in it</span>${chipsHTML("diaper", DIAPERS, e?.diaper || "wet")}</div>
    <div class="field"><label>When</label>${whenHTML("t", e?.t ?? at, { req: true })}</div>
    <div class="field"><label>Note</label><input name="note" value="${esc(e?.note || "")}" placeholder="e.g. rash, color, blowout"></div>`,
    async (f) => {
      const data = { kind: "diaper", t: fromInput(f.t.value), diaper: f.diaper.value || "wet", note: f.note.value.trim() };
      if (data.t > Date.now() + 5 * MIN) { alert("That time is in the future."); return false; }
      if (e) await S.updateEvent(e.id, data); else await S.addEvent({ ...data, by: st.user.email });
    },
    e ? () => S.deleteEvent(e.id) : null);
}

// Medicine. No names or doses are built in: the quick picks are the names you've logged before,
// and the dose is whatever you type, as given.
const agoText = (t) => (Date.now() - t < MIN ? "just now" : fmtDur((Date.now() - t) / MIN) + " ago");
function medLineHTML(r, last = null) {
  if (!r.meds && !last) return "";
  const by = Object.entries(r.medBy).map(([n, c]) => `${esc(n)} ×${c}`).join(" · ");
  return `<div class="diaper-line">💊 <b>${r.meds}</b> dose${r.meds === 1 ? "" : "s"} today${by ? " · " + by : ""}${
    last ? ` <span class="muted">· last: ${esc(last.med || "medicine")} ${agoText(last.t)}</span>` : ""}</div>`;
}
function knownMeds() {
  const seen = new Map();
  for (const n of st.stdMeds || []) { const k = String(n).trim(); if (k && !seen.has(k.toLowerCase())) seen.set(k.toLowerCase(), k); }
  for (const e of [...st.events].reverse()) if (e.kind === "med" && e.med) { const k = e.med.trim(); if (!seen.has(k.toLowerCase())) seen.set(k.toLowerCase(), k); }
  return [...seen.values()].slice(0, Math.max(8, (st.stdMeds || []).length));
}
const isStdMed = (n) => (st.stdMeds || []).some((x) => x.toLowerCase() === String(n).trim().toLowerCase());
function medSheet(e = null, at = Date.now()) {
  const names = knownMeds();
  const start = e?.med ?? names[0] ?? "";
  openSheet(`
    <h2>${e ? "Edit medicine" : "Medicine given"}</h2>
    <div class="field"><label>Medicine</label>
      ${names.length ? `<div class="chips med-picks" style="margin-bottom:.4rem">${names.map((n) => `<button type="button" class="chip" data-med="${esc(n)}">${isStdMed(n) ? "⭐ " : ""}${esc(n)}</button>`).join("")}</div>` : ""}
      <input name="med" value="${esc(start)}" placeholder="Name of the medicine" autocomplete="off" required>
      <label class="toggle small"><input type="checkbox" id="std-med"> ⭐ Standard pick: always show this one first</label></div>
    <div class="field"><label>Dose <span class="muted">(optional)</span></label><input name="dose" value="${esc(e?.dose || "")}" placeholder="What you gave, as written on the label or by the doctor"></div>
    <div class="field"><label>When</label>${whenHTML("t", e?.t ?? at, { req: true })}</div>
    <div class="field"><span class="lab">Given by</span>${chipsHTML("gb", peopleOptions(), lc(e ? creditOf(e) : st.user.email))}</div>
    <div class="field"><label>Note</label><input name="note" value="${esc(e?.note || "")}" placeholder="e.g. after the 4 PM feed, seemed gassy"></div>`,
    async (f) => {
      const med = f.med.value.trim();
      if (!med) { alert("Add the medicine's name."); return false; }
      const data = { kind: "med", t: fromInput(f.t.value), med, dose: f.dose.value.trim(), note: f.note.value.trim(), givenBy: f.gb.value || lc(st.user.email) };
      if (data.t > Date.now() + 5 * MIN) { alert("That time is in the future."); return false; }
      if (e) await S.updateEvent(e.id, data); else await S.addEvent({ ...data, by: st.user.email });
    },
    e ? () => S.deleteEvent(e.id) : null);
  const inp = form.elements.med, picks = form.querySelectorAll(".med-picks .chip");
  const paint = () => picks.forEach((c) => c.classList.toggle("on", c.dataset.med.toLowerCase() === inp.value.trim().toLowerCase()));
  picks.forEach((c) => (c.onclick = () => { inp.value = c.dataset.med; paint(); syncStd(); }));
  // The star saves right away, so a medicine can be made a standard pick without logging a dose.
  const std = $("#std-med");
  const syncStd = () => { std.checked = !!inp.value.trim() && isStdMed(inp.value); std.disabled = !inp.value.trim(); };
  std.onchange = async () => {
    const n = inp.value.trim();
    if (!n) return;
    const cur = (st.stdMeds || []).filter((x) => x.toLowerCase() !== n.toLowerCase());
    const next = std.checked ? [...cur, n] : cur;
    try {
      await S.saveStdMeds(next, lc(st.user.email));
      st.stdMeds = next;
      const chip = [...form.querySelectorAll(".med-picks .chip")].find((c) => c.dataset.med.toLowerCase() === n.toLowerCase());
      if (chip) chip.textContent = (std.checked ? "⭐ " : "") + chip.dataset.med;
    } catch (err) { std.checked = !std.checked; alert("Couldn't save that: " + (err.message || err)); }
  };
  inp.addEventListener("input", () => { paint(); syncStd(); });
  paint(); syncStd();
}

// ---------------- VOICE (or typed) ENTRY ----------------
// A spoken or typed phrase fills in the usual form; nothing saves until someone checks it and taps Save.
const SpeechRec = typeof window !== "undefined" ? window.SpeechRecognition || window.webkitSpeechRecognition : null;
function voiceSheet() {
  openSheet(`
    <h2>🎙️ Say or type an entry</h2>
    <p class="muted small">Like "formula, 2 oz at 5 PM", "nap in the crib from 1 to 2:30", "wet diaper", "patted him back to sleep for 3 minutes" or "gave him his drops at 4". The form opens filled in so you can check it before it saves.</p>
    ${SpeechRec ? `<button type="button" class="btn big mic" id="v-mic">🎙️ Tap and talk</button>` : `<p class="muted small" id="v-nomic">Voice isn't available in this browser. Type it below, or tap the mic on your keyboard to dictate.</p>`}
    <div class="field"><label>What happened</label><textarea name="vtext" rows="3" placeholder="e.g. Grandma fed him 3 oz formula at 6:15"></textarea></div>
    <p class="muted small" id="v-msg"></p>`,
    async (f) => {
      const text = f.vtext.value.trim();
      if (!text) { $("#v-msg").textContent = SpeechRec ? "Tap the mic and talk, or type it." : "Type what happened first."; return false; }
      const people = peopleOptions().map(([em, label]) => [em, label.replace(/^[^\p{L}\p{N}]+/u, "").trim()]);
      const d = parseEntry(text, { now: Date.now(), people, medNames: knownMeds() });
      if (!d) { $("#v-msg").textContent = `I couldn't tell if that was a feed, a sleep, a diaper or medicine. Try a word like "feed", "nap", "diaper" or the medicine's name.`; return false; }
      if (d.kind === "resettle" && !sleepAt(d.t ?? Date.now())) { $("#v-msg").textContent = "I couldn't find a sleep at that time to add the resettle to. Log the sleep first, or say the time he woke."; return false; }
      if (d.kind === "wake" && !openSleep()) { $("#v-msg").textContent = `No sleep is running right now. Say when he fell asleep too, like "nap in the crib from 1 to 2:30".`; return false; }
      dlg.close();
      openDraft(d, text);
      return false;
    });
  $("#s-save").textContent = "Fill it in";
  const box = form.elements.vtext, mic = $("#v-mic");
  if (!mic) return;
  let rec = null;
  mic.onclick = () => {
    if (rec) { rec.stop(); return; }
    rec = new SpeechRec();
    rec.lang = navigator.language || "en-US";
    rec.interimResults = true;
    rec.continuous = false;
    let final = "";
    mic.textContent = "⏹️ Listening… tap to stop"; mic.classList.add("on"); $("#v-msg").textContent = "";
    rec.onresult = (ev) => {
      let interim = "";
      for (let i = ev.resultIndex; i < ev.results.length; i++) {
        if (ev.results[i].isFinal) final += ev.results[i][0].transcript; else interim += ev.results[i][0].transcript;
      }
      box.value = (final + interim).trim();
    };
    rec.onerror = (ev) => {
      $("#v-msg").textContent = ev.error === "not-allowed" || ev.error === "service-not-allowed"
        ? "The microphone isn't allowed here. Type it instead, or tap the mic on your keyboard."
        : ev.error === "no-speech" ? "I didn't hear anything. Tap the mic and try again." : "Voice didn't work this time. You can type it instead.";
    };
    rec.onend = () => {
      rec = null; mic.textContent = "🎙️ Tap and talk"; mic.classList.remove("on");
      if (final.trim() && dlg.open) form.requestSubmit();
    };
    try { rec.start(); } catch { rec = null; mic.textContent = "🎙️ Tap and talk"; mic.classList.remove("on"); $("#v-msg").textContent = "Voice didn't start. You can type it instead."; }
  };
}
const pickChip = (name, val) => { const c = [...form.querySelectorAll(`.chips[data-name="${name}"] .chip`)].find((x) => x.dataset.val === val); if (c) c.click(); };
function heardNote(text) {
  const h2 = form.querySelector("h2");
  h2 && h2.insertAdjacentHTML("afterend", `<div class="voice-heard">🎙️ You said: “${esc(text)}”. Check it, then tap Save.</div>`);
}
function openDraft(d, text) {
  const now = Date.now();
  if (d.kind === "feed") {
    feedSheet(null, d.t ?? now);
    if (d.food) pickChip("food", d.food);
    if (d.oz != null) { form.elements.oz.value = d.oz; form.elements.oz.dispatchEvent(new Event("input")); }
    if (d.who) pickChip("fb", d.who);
  } else if (d.kind === "sleep") {
    sleepSheet({ mode: d.end != null ? "past" : "start", at: d.end ?? d.t ?? now });
    if (d.place) pickChip("place", d.place);
    if (d.t != null) setWhen("t", d.t);
    if (d.end != null) setWhen("end", d.end);
    if (d.downAt != null) setWhen("down", d.downAt);
    if (d.who) pickChip("pdb", d.who);
  } else if (d.kind === "wake") {
    sleepSheet({ event: openSleep(), mode: "wake" });
    setWhen("end", d.end ?? now);
  } else if (d.kind === "resettle") {
    const sl = sleepAt(d.t ?? now);
    resettleSheet(sl);
    if (d.t != null) setWhen("t", Math.min(d.t, sleepEnd(sl)));
    if (d.min != null) { form.elements.rmin.value = d.min; form.elements.rmin.dispatchEvent(new Event("input")); }
    if (d.how?.length) form.querySelectorAll(".rs-how .chip").forEach((c) => { if (c.classList.contains("on") !== d.how.includes(c.dataset.how)) c.click(); });
    if (d.who) pickChip("rby", d.who);
  } else if (d.kind === "diaper") {
    diaperSheet(null, d.t ?? now);
    if (d.diaper) pickChip("diaper", d.diaper);
  } else if (d.kind === "med") {
    medSheet(null, d.t ?? now);
    const inp = form.elements.med;
    inp.value = d.med || ""; inp.dispatchEvent(new Event("input"));
    if (d.dose) form.elements.dose.value = d.dose;
    if (d.who) pickChip("gb", d.who);
  }
  heardNote(text);
}

// ---------------- RESETTLES ----------------
// He woke mid-sleep and someone settled him back (patting, shushing...) without ending the sleep.
// Kept inside the sleep as resettles[], so the sleep stays one piece.
const HOWS = [["pat", "Patted"], ["shush", "Shushed"], ["pacifier", "Pacifier"], ["rock", "Rocked"], ["pickup", "Picked up"], ["feed", "Fed"]];
const HOW_LABEL = Object.fromEntries(HOWS);
function resettleSheet(sleep, idx = null) {
  const list = [...(sleep.resettles || [])];
  const r = idx != null ? list[idx] : null;
  const how = new Set(r?.how || ["pat"]);
  openSheet(`
    <h2>${r ? "Edit resettle" : "Woke and resettled"}</h2>
    <p class="muted small">Part of the ${esc(PLACES[sleep.place]?.short || "")} sleep from ${fmtTime(sleep.t)}. The sleep keeps going.</p>
    <div class="field"><label>When he woke</label>${whenHTML("t", r?.t ?? Math.min(Date.now(), sleepEnd(sleep)), { req: true })}</div>
    <div class="field"><label>How long it took to settle him</label>
      <div class="chips rs-min" style="margin-bottom:.4rem">${[1, 2, 3, 5, 10, 15].map((m) => `<button type="button" class="chip" data-min="${m}">${m} min</button>`).join("")}</div>
      <input type="number" name="rmin" inputmode="numeric" min="0" max="180" value="${r?.min ?? ""}" placeholder="Minutes"></div>
    <div class="field"><span class="lab">How <span class="muted">(pick any)</span></span>
      <div class="chips rs-how">${HOWS.map(([k, l]) => `<button type="button" class="chip ${how.has(k) ? "on" : ""}" data-how="${k}">${l}</button>`).join("")}</div></div>
    <div class="field"><span class="lab">Who settled him</span>${chipsHTML("rby", peopleOptions(), lc(r?.by || st.user.email))}</div>
    <div class="field"><label>Note</label><input name="note" value="${esc(r?.note || "")}" placeholder="e.g. didn't move him, back asleep fast"></div>`,
    async (f) => {
      const t = fromInput(f.t.value);
      const end = sleep.end ?? Date.now() + 5 * MIN;
      if (t < sleep.t || t > end) { alert(`That time is outside this sleep (${fmtTime(sleep.t)} to ${sleep.end ? fmtTime(sleep.end) : "now"}).`); return false; }
      const item = { t, min: f.rmin.value === "" ? null : +f.rmin.value, how: [...how], by: f.rby.value || lc(st.user.email), note: f.note.value.trim() };
      if (idx != null) list[idx] = item; else list.push(item);
      list.sort((a, b) => a.t - b.t);
      await S.updateEvent(sleep.id, { resettles: list });
    },
    idx != null ? () => S.updateEvent(sleep.id, { resettles: list.filter((_, i) => i !== idx) }) : null);
  const inp = form.elements.rmin, mins = form.querySelectorAll(".rs-min .chip");
  const paint = () => mins.forEach((c) => c.classList.toggle("on", +c.dataset.min === +inp.value && inp.value !== ""));
  mins.forEach((c) => (c.onclick = () => { inp.value = c.dataset.min; paint(); }));
  inp.addEventListener("input", paint); paint();
  form.querySelectorAll(".rs-how .chip").forEach((c) => (c.onclick = () => {
    how.has(c.dataset.how) ? how.delete(c.dataset.how) : how.add(c.dataset.how);
    c.classList.toggle("on", how.has(c.dataset.how));
  }));
}
// The sleep a resettle at time t belongs to: one that covers t, else the sleep running now.
const sleepAt = (t) => [...st.events].reverse().find((e) => e.kind === "sleep" && e.t <= t && t <= sleepEnd(e) + 5 * MIN) || openSleep();

const OUTCOMES = [["own", "Fell asleep on his own"], ["helped", "Needed help (held or fed)"], ["stopped", "We stopped the attempt"]];

// mode: start | wake | past | (edit when event given without mode)
function sleepSheet({ event: e = null, mode = null, at = Date.now() } = {}) {
  const title = { start: "Start sleep", wake: "Woke up", past: "Add a past sleep" }[mode] || "Edit sleep";
  const L = e?.learning || {};
  const learnOn = !!L.on;
  const startT = e?.t ?? (mode === "past" ? at - 3600e3 : at);
  const endT = mode === "wake" ? Date.now() : e?.end ?? (mode === "past" ? at : null);
  const lastPlace = lastOf("sleep")?.place;
  openSheet(`
    <h2>${title}</h2>
    <div class="field"><span class="lab">Where</span>${chipsHTML("place", PLACE_ORDER.map((p) => [p, PLACES[p].label]), placeKey(e?.place || lastPlace || "crib"))}</div>
    <div class="field"><label>Put down <span class="muted">(optional)</span></label>${whenHTML("down", e?.downAt ?? null, { dateFrom: startT, follow: "t" })}</div>
    <div class="field"><label>Fell asleep</label>${whenHTML("t", startT, { req: true })}</div>
    <div class="field"><span class="lab">Took to fall asleep</span><div class="chips settle">${SETTLE.map(([m, l]) => `<button type="button" class="chip" data-m="${m}">${l}</button>`).join("")}</div>
      <div class="muted small" id="settle-note"></div></div>
    <div class="field" ${mode === "start" ? "hidden" : ""}><label>Woke up</label>${whenHTML("end", endT, { req: mode === "wake" || mode === "past", dateFrom: startT, follow: "t" })}
      ${mode === "start" || mode === "wake" ? "" : `<div class="muted">Leave empty if he's still asleep.</div>`}</div>
    <div class="field"><span class="lab">Put down by</span>${chipsHTML("pdb", peopleOptions(), lc(e ? creditOf(e) : st.user.email))}</div>
    <div class="field"><span class="lab">Team effort with <span class="muted">(optional)</span></span>${chipsHTML("help", [["", "No one"], ...peopleOptions()], e ? helperOf(e) || "" : "")}
      <div class="muted small">For example, one of you got him to sleep and the other moved him to the crib.</div>
      <div id="split-box" ${e && helperOf(e) ? "" : "hidden"}>${chipsHTML("split", SPLITS, e?.split === "full" ? "full" : "half")}</div></div>
    <label class="toggle"><input type="checkbox" name="lon" ${learnOn ? "checked" : ""}> Sleep learning attempt (put down awake, timed check-ins)</label>
    <div class="box" id="learn" ${learnOn ? "" : "hidden"}>
      <div class="row2"><div class="field"><label>Check-ins</label><input type="number" name="checks" min="0" inputmode="numeric" value="${L.checks ?? ""}"></div>
        <div class="field"><label>Minutes to fall asleep</label><input type="number" name="mts" min="0" inputmode="numeric" value="${L.minutesToSleep ?? ""}"></div></div>
      <div class="field"><span class="lab">How it went</span>${chipsHTML("outcome", OUTCOMES, L.outcome || "")}</div>
    </div>
    ${e ? `<div class="field"><span class="lab">Woke and resettled</span>
      ${(e.resettles || []).length ? `<ul class="list rs-list">${e.resettles.map((r, i) => `<li data-rs="${i}"><div class="ic">🤚</div><div class="main"><div>${fmtTime(r.t)}${r.min ? ` · ${esc(fmtDur(r.min))}` : ""}</div>
        <div class="sub">${esc((r.how || []).map((h) => HOW_LABEL[h] || h).join(", "))}${r.by ? ` · ${esc(nameOf(r.by))}` : ""}${r.note ? ` · ${esc(r.note)}` : ""}</div></div></li>`).join("")}</ul>` : ""}
      <button type="button" class="btn small" id="rs-add">+ Add a resettle</button></div>` : ""}
    <div class="field"><label>Note</label><input name="note" value="${esc(e?.note || "")}" placeholder="e.g. lots of active sleep, fussy after feed"></div>`,
    async (f) => {
      const data = {
        kind: "sleep", place: f.place.value, t: fromInput(f.t.value), end: fromInput(f.end.value), note: f.note.value.trim(),
        downAt: fromInput(f.down.value),
        putDownBy: f.pdb.value || lc(st.user.email),
        helpedBy: f.help.value && f.help.value !== (f.pdb.value || lc(st.user.email)) ? f.help.value : null,
        split: f.help.value && f.help.value !== (f.pdb.value || lc(st.user.email)) ? f.split.value || "half" : null,
        learning: f.lon.checked ? {
          on: true, checks: f.checks.value === "" ? null : +f.checks.value,
          minutesToSleep: f.mts.value === "" ? null : +f.mts.value, outcome: f.outcome.value || null,
        } : { on: false },
      };
      // Typed times that cross midnight: woke up "6:00 AM" after falling asleep at 11 PM means the next morning,
      // and put down "11:55 PM" before falling asleep at 12:05 AM means the night before.
      if (data.end != null && data.end <= data.t && data.end + DAY - data.t < 16 * 3600e3) data.end += DAY;
      if (data.downAt != null && data.downAt > data.t && data.t - (data.downAt - DAY) <= 3 * 3600e3) data.downAt -= DAY;
      if (data.end != null && data.end <= data.t) { alert("Wake-up time has to be after the fall-asleep time."); return false; }
      if (data.downAt != null && data.downAt > data.t) { alert("Put down has to be at or before the time he fell asleep."); return false; }
      if (data.downAt != null && data.t - data.downAt > 3 * 3600e3) { alert("Put down is more than 3 hours before he fell asleep. Check the times."); return false; }
      if (Math.max(data.t, data.end ?? 0) > Date.now() + 5 * MIN) { alert("That time is in the future."); return false; }
      if (data.end == null && openSleep() && openSleep().id !== e?.id) {
        alert("Another sleep is still open. End that one first (Woke up or Moved him)."); return false;
      }
      if (e) await S.updateEvent(e.id, data); else await S.addEvent({ ...data, by: st.user.email });
    },
    e ? () => S.deleteEvent(e.id) : null);
  form.elements.lon.onchange = () => { $("#learn").hidden = !form.elements.lon.checked; syncSettle(); };
  wireSettle(L);
  if (e) {
    $("#rs-add").onclick = () => { dlg.close(); resettleSheet(e); };
    form.querySelectorAll("[data-rs]").forEach((li) => (li.onclick = () => { dlg.close(); resettleSheet(e, +li.dataset.rs); }));
  }
  // Team effort: hide the person already picked under "Put down by", and show the split choice once someone helps.
  const helpChips = () => form.querySelectorAll('.chips[data-name="help"] .chip');
  const helpSync = () => {
    const pdb = form.elements.pdb.value || lc(st.user.email);
    helpChips().forEach((c) => (c.hidden = !!c.dataset.val && c.dataset.val === pdb));
    if (form.elements.help.value === pdb) {
      form.elements.help.value = "";
      helpChips().forEach((c) => c.classList.toggle("on", !c.dataset.val));
    }
    $("#split-box").hidden = !form.elements.help.value;
  };
  if (st.onChip) form.removeEventListener("chip", st.onChip);
  form.addEventListener("chip", (st.onChip = (ev) => { if (ev.detail.name === "help" || ev.detail.name === "pdb") helpSync(); }));
  helpSync();
}

// Put down vs fell asleep. The chips keep "Fell asleep" fixed and set "Put down" that many minutes earlier,
// so the sleep's length doesn't change. The gap fills "Minutes to fall asleep" for sleep learning attempts
// unless someone typed their own number there.
const SETTLE = [[0, "Right away"], [5, "5 min"], [10, "10 min"], [15, "15 min"], [20, "20 min"], [30, "30 min"]];
const settleOf = (e) => (e?.downAt != null && e.t != null && e.downAt <= e.t ? Math.round((e.t - e.downAt) / MIN) : null);
let syncSettle = () => {};
function wireSettle(L) {
  const f = form.elements, chips = form.querySelectorAll(".settle .chip"), note = $("#settle-note");
  const gap = () => { const d = fromInput(f.down.value), t = fromInput(f.t.value); return d != null && t != null ? Math.round((t - d) / MIN) : null; };
  f.mts.dataset.auto = L.minutesToSleep == null || L.minutesToSleep === gap() ? "1" : "0";
  f.mts.addEventListener("input", () => (f.mts.dataset.auto = "0"));
  syncSettle = () => {
    const g = gap();
    const near = g == null || g < 0 ? null : SETTLE.reduce((b, [m]) => (Math.abs(m - g) < Math.abs(b - g) ? m : b), 0);
    chips.forEach((c) => c.classList.toggle("on", +c.dataset.m === near));
    note.textContent = g == null ? "Tap one to fill in the put-down time." : g < 0 ? "Put down is after he fell asleep. Check the times." : `${g} min from put down to asleep.`;
    if (g != null && g >= 0 && f.mts.dataset.auto === "1") f.mts.value = g;
  };
  chips.forEach((c) => (c.onclick = () => {
    const t = fromInput(f.t.value);
    if (t == null) return;
    setWhen("down", t - +c.dataset.m * MIN);
    syncSettle();
  }));
  f.down.addEventListener("input", syncSettle);
  f.t.addEventListener("input", syncSettle);
  syncSettle();
}

function moveSheet(e) {
  openSheet(`
    <h2>Moved him</h2>
    <p class="muted">Ends the sleep in ${esc(PLACES[e.place]?.short)} and starts a new one where he is now.</p>
    <div class="field"><span class="lab">Now sleeping in</span>${chipsHTML("place", PLACE_ORDER.filter((p) => p !== placeKey(e.place)).map((p) => [p, PLACES[p].label]), "")}</div>
    <div class="field"><label>When</label>${whenHTML("t", Date.now(), { req: true })}</div>
    <div class="field"><label>Why (optional)</label><input name="note" placeholder="e.g. woke crying at 50 min, transferred back"></div>
    ${e.learning?.on ? `<div class="box"><div class="lab" style="font-weight:600">Sleep learning attempt</div>
      <div class="row2"><div class="field"><label>Check-ins</label><input type="number" name="checks" min="0" inputmode="numeric" value="${e.learning.checks ?? ""}"></div>
      <div class="field"><label>Minutes to fall asleep</label><input type="number" name="mts" min="0" inputmode="numeric" value="${e.learning.minutesToSleep ?? ""}"></div></div>
      <div class="field"><span class="lab">How it went</span>${chipsHTML("outcome", OUTCOMES, e.learning.outcome || "")}</div></div>` : ""}`,
    async (f) => {
      if (!f.place.value) { alert("Pick where he is now."); return false; }
      const t = fromInput(f.t.value);
      if (t <= e.t) { alert("The move has to be after he fell asleep."); return false; }
      if (t > Date.now() + 5 * MIN) { alert("That time is in the future."); return false; }
      const patch = { end: t, note: [e.note, f.note.value.trim() && "moved: " + f.note.value.trim()].filter(Boolean).join(" · ") };
      if (e.learning?.on) patch.learning = { on: true, checks: f.checks.value === "" ? null : +f.checks.value,
        minutesToSleep: f.mts.value === "" ? null : +f.mts.value, outcome: f.outcome.value || null };
      await S.updateEvent(e.id, patch);
      await S.addEvent({ kind: "sleep", place: f.place.value, t, end: null, note: "", learning: { on: false }, by: st.user.email, putDownBy: lc(st.user.email) });
    });
}

boot();
