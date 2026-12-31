// Pure helpers: labels, day bucketing and the numbers behind the dashboard.
export const PLACES = {
  crib: { label: "Crib", short: "Crib", indep: true, color: "#0076b6" },
  pack_n_play: { label: "Pack n play / travel crib", short: "Pack n play", indep: true, color: "#3f6489" },
  parents_bassinet: { label: "Parents' room, bassinet", short: "Bassinet", indep: true, color: "#8fb3cf" },
  // Older logs: "Nursery, crib" was merged into Crib (Dec 2026). Kept so those sleeps still read and count as Crib.
  nursery_crib: { label: "Crib", short: "Crib", indep: true, color: "#0076b6", alias: "crib" },
  parents_on: { label: "Parents' room, on a parent", short: "On parent (P)", indep: false, color: "#d9a066" },
  nursery_on: { label: "Nursery, on a parent", short: "On parent (N)", indep: false, color: "#b4683c" },
  // Car seat: logged like any sleep, but never counted as on his own or toward the crib leaderboard.
  car_seat: { label: "Car seat", short: "Car seat", indep: false, color: "#6f7782", icon: "🚗" },
};
export const PLACE_ORDER = ["crib", "pack_n_play", "parents_bassinet", "parents_on", "nursery_on", "car_seat"];
export const placeKey = (p) => PLACES[p]?.alias || p;

export const FOODS = {
  formula: { label: "Formula", color: "#6f8aa6" },
  breast: { label: "Mama's milk", color: "#d39cb0" },
  solids: { label: "Solids", color: "#9aae74" },
  other: { label: "Other", color: "#b0b7bc" },
};
export const FOOD_ORDER = ["formula", "breast", "solids", "other"];

const DAY = 864e5;
export const MIN = 6e4;

export function startOfDay(t) {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}
export function addDays(t, n) {
  const d = new Date(t);
  d.setDate(d.getDate() + n);
  return d.getTime();
}
export const dayKey = (t) => {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

export function fmtDur(min) {
  min = Math.max(0, Math.round(min));
  if (min < 60) return `${min}m`;
  return `${Math.floor(min / 60)}h ${String(min % 60).padStart(2, "0")}m`;
}
export const fmtTime = (t) => new Date(t).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
export const fmtDay = (t) => new Date(t).toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" });
export const fmtOz = (oz) => (Math.round(oz * 10) / 10).toString();

// Effective end of a sleep (open sleeps run to now).
export const sleepEnd = (e, now = Date.now()) => (e.end ?? now);

// Minutes of a sleep falling inside [a, b).
export function overlapMin(e, a, b, now = Date.now()) {
  const s = Math.max(e.t, a), f = Math.min(sleepEnd(e, now), b);
  return f > s ? (f - s) / MIN : 0;
}

// Merge back-to-back independent sleeps (e.g. bassinet -> crib move) into stretches.
export function independentStretches(events, now = Date.now()) {
  const sl = events
    .filter((e) => e.kind === "sleep" && PLACES[e.place]?.indep)
    .sort((a, b) => a.t - b.t);
  const out = [];
  for (const e of sl) {
    const end = sleepEnd(e, now);
    const last = out[out.length - 1];
    if (last && e.t - last.end <= 3 * MIN) last.end = Math.max(last.end, end);
    else out.push({ start: e.t, end });
  }
  return out.map((s) => ({ ...s, min: (s.end - s.start) / MIN }));
}

// One summary row per day in [from, to).
export function dailySummary(events, from, days, now = Date.now()) {
  const rows = [];
  const stretches = independentStretches(events, now);
  for (let i = 0; i < days; i++) {
    const a = addDays(from, i), b = addDays(from, i + 1);
    const r = { day: a, oz: 0, ozBy: {}, feeds: 0, sleepMin: 0, sleepBy: {}, longestIndep: 0, attempts: [], diapers: 0, wet: 0, soiled: 0, meds: 0, medBy: {}, resettles: 0, resettleMin: 0 };
    FOOD_ORDER.forEach((f) => (r.ozBy[f] = 0));
    PLACE_ORDER.forEach((p) => (r.sleepBy[p] = 0));
    for (const e of events) {
      if (e.kind === "feed" && e.t >= a && e.t < b) {
        r.feeds++;
        r.oz += +e.oz || 0;
        r.ozBy[e.food in r.ozBy ? e.food : "other"] += +e.oz || 0;
      } else if (e.kind === "diaper" && e.t >= a && e.t < b) {
        r.diapers++;
        if (e.diaper !== "soiled") r.wet++;
        if (e.diaper !== "wet") r.soiled++;
      } else if (e.kind === "med" && e.t >= a && e.t < b) {
        r.meds++;
        const k = (e.med || "Medicine").trim();
        r.medBy[k] = (r.medBy[k] || 0) + 1;
      } else if (e.kind === "sleep") {
        const m = overlapMin(e, a, b, now);
        if (m > 0) {
          r.sleepMin += m;
          const pk = placeKey(e.place);
          if (pk in r.sleepBy) r.sleepBy[pk] += m;
        }
        if (e.learning?.on && e.t >= a && e.t < b) r.attempts.push(e);
        for (const rs of e.resettles || []) if (rs.t >= a && rs.t < b) { r.resettles++; r.resettleMin += +rs.min || 0; }
      }
    }
    for (const s of stretches) if (s.start >= a && s.start < b) r.longestIndep = Math.max(r.longestIndep, s.min);
    rows.push(r);
  }
  return rows;
}

export function avg(xs) {
  xs = xs.filter((x) => x != null && !isNaN(x));
  return xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : 0;
}
