// Turns a spoken or typed phrase into a draft entry, such as
// "feed in the nursery, formula, 2 oz at 5 pm" or "nap in the crib from 1 to 2:30".
// Pure function: no page access, so it can be tested on its own. Nothing here saves anything;
// the app opens the matching form filled in, for a person to check and save.

const MIN = 60e3, HOUR = 3600e3, DAY = 864e5;

const WORDS = {
  zero: 0, one: 1, a: 1, an: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18,
  nineteen: 19, twenty: 20, thirty: 30, forty: 40, "forty-five": 45, fifty: 50,
};

// Lower case, spoken numbers as digits, "p.m." as pm, words split from punctuation.
export function normalize(text) {
  let s = ` ${String(text || "").toLowerCase()} `;
  s = s.replace(/[’']/g, "'").replace(/a\.\s?m\.?/g, "am").replace(/p\.\s?m\.?/g, "pm").replace(/o'clock/g, "");
  s = s.replace(/(\d)\s*(am|pm)\b/g, "$1 $2");
  s = s.replace(/\b(\d+)\s+and\s+a\s+half\b/g, (_, n) => String(+n + 0.5));
  s = s.replace(/\b(one|two|three|four|five|six|seven|eight|nine|ten)\s+and\s+a\s+half\b/g, (_, w) => String(WORDS[w] + 0.5));
  s = s.replace(/\bhalf an? (hour|ounce)\b/g, "0.5 $1");
  s = s.replace(/\b(twenty|thirty|forty|fifty)[ -](one|two|three|four|five|six|seven|eight|nine)\b/g, (_, a, b) => String(WORDS[a] + WORDS[b]));
  // "five thirty" -> "5:30", "seven fifteen" -> "7:15", "six oh five" -> "6:05"
  s = s.replace(/\b(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|\d{1,2})\s+(?:oh\s+(one|two|three|four|five|six|seven|eight|nine)|(fifteen|thirty|forty-five|forty five|forty|fifty|twenty|ten|\d{2}))\b(?=\s*(am|pm|$|[,.]|\s))/g,
    (m, h, oh, mm) => {
      const H = /\d/.test(h) ? +h : WORDS[h];
      const M = oh ? WORDS[oh] : /\d/.test(mm) ? +mm : WORDS[mm.replace(" ", "-")];
      return H >= 1 && H <= 12 && M < 60 ? `${H}:${String(M).padStart(2, "0")}` : m;
    });
  s = s.replace(/\b(zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|forty-five|fifty)\b(?!\s+(?:of|more))/g,
    (w) => String(WORDS[w]));
  s = s.replace(/\b(an?)\s+(hour|ounce)\b/g, "1 $2");
  s = s.replace(/[,;!?]/g, " ").replace(/\s+/g, " ");
  return s;
}

const has = (s, re) => re.test(s);
const plain = (x) => String(x || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
// A medicine name the phrase mentions: the whole name, or a word sharing its first 6 letters
// (speech can turn a Spanish name into its English form).
function medIn(s, medNames) {
  const p = plain(s), words = p.split(/[^a-z0-9]+/).filter(Boolean);
  return medNames.find((n) => { const q = plain(n).trim(); return q && (p.includes(` ${q}`) || (q.length >= 6 && words.some((w) => w.length >= 6 && w.slice(0, 6) === q.slice(0, 6)))); }) || null;
}

// The most recent moment at h:m (today or yesterday) that isn't in the future.
function pastAt(now, h, m) {
  const d = new Date(now);
  d.setHours(h, m, 0, 0);
  let t = d.getTime();
  if (t > now + 5 * MIN) t -= DAY;
  return t;
}
// A time without AM or PM: the more recent of the two readings that isn't in the future.
function resolveClock(now, h, m, mer, after = null) {
  const hours = mer === "am" ? [h % 12] : mer === "pm" ? [(h % 12) + 12] : h > 12 ? [h] : h === 0 ? [0] : [h % 12, (h % 12) + 12];
  let cands = hours.map((H) => pastAt(now, H, m));
  if (after != null) {
    // an end time: the first reading after the start, within 16 hours
    cands = hours.flatMap((H) => { const t = pastAt(now, H, m); return [t, t + DAY]; }).filter((t) => t > after && t - after < 16 * HOUR);
    return cands.length ? Math.min(...cands) : null;
  }
  return Math.max(...cands);
}

// Every clock time in the phrase, in order, as {h, m, mer, index}.
function clockTimes(s) {
  const out = [];
  const re = /\b(noon|midnight)\b|\b(\d{1,2}):(\d{2})\s*(am|pm)?\b|\b(\d{3,4})\s*(am|pm)\b|\b(\d{1,2})\s*(am|pm)\b|\b(?:at|around|by|from|to|until|till|til|since)\s+(\d{1,2})(?:\.(\d{2}))?\b(?![:.]\d)(?!\s*(?:am|pm|oz|ounce|ml|min|minute|hour|hr|mg|drop)\b)/g;
  let m;
  while ((m = re.exec(s))) {
    if (m[1]) out.push({ h: m[1] === "noon" ? 12 : 0, m: 0, mer: m[1] === "noon" ? "pm" : "am", index: m.index });
    else if (m[2]) out.push({ h: +m[2], m: +m[3], mer: m[4] || null, index: m.index });
    else if (m[5]) { const n = m[5]; out.push({ h: +n.slice(0, -2), m: +n.slice(-2), mer: m[6], index: m.index }); }
    else if (m[7]) out.push({ h: +m[7], m: 0, mer: m[8], index: m.index });
    else if (m[9]) out.push({ h: +m[9], m: m[10] ? +m[10] : 0, mer: null, index: m.index });
  }
  return out.filter((c) => c.h <= 23 && c.m < 60 && !(c.mer && (c.h < 1 || c.h > 12)));
}

const PLACE_WORDS = [
  ["car_seat", /\bcar ?seat\b|\bin the car\b/],
  ["pack_n_play", /\bpack ?(?:n|and|in|'n'|-n-) ?play\b|\bpack-n-play\b|\bpack n play\b|\bplay ?yard\b|\bplaypen\b|\btravel crib\b|\bportable crib\b/],
  ["parents_bassinet", /\bbassinet\b/],
];
function placeOf(s, names = []) {
  for (const [p, re] of PLACE_WORDS) if (re.test(s)) return p;
  const onParent = /\bon (?:me|mom|mommy|mama|dad|daddy|papa|grandma|grandpa|a parent|the parent|parent|my chest|his chest|her chest|chest)\b|\bheld\b|\bholding\b|\bin (?:my|her|his|our) arms\b|\bcontact nap\b/.test(s);
  const onPerson = names.some((n) => n && new RegExp(`\\bon ${n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`).test(s));
  const nursery = /\bnursery\b|\bhis room\b/.test(s), parents = /\bour room\b|\bparents'? room\b|\bmaster\b|\bbedroom\b/.test(s);
  if (onParent || onPerson) return nursery && !parents ? "nursery_on" : "parents_on";
  if (/\bcrib\b/.test(s)) return "crib";
  return null;
}

function kindOf(s, medNames) {
  if (has(s, /\bdiaper\b|\bnappy\b|\bpee(d)?\b|\bpoop(ed|y)?\b|\bsoiled\b|\bdirty\b|\bblowout\b/)) return "diaper";
  if (has(s, /\bmedicine\b|\bmeds?\b|\bdose\b|\bdrops\b|\bml\b|\bmg\b/) || medIn(s, medNames)) return "med";
  if (has(s, /\bresettl|\bsettled? him\b|\bsettle him back\b|\bsoothed\b|\bpatt?(?:ed|ing)\b|\bshush(?:ed|ing)?\b|\bpacifier\b|\bbinky\b|\bpaci\b|\bback to sleep\b/)
    && !has(s, /\bfrom \S+ (?:to|until|till) \S+(?! min)|\bfeed\b|\bfed\b|\bbottle\b|\bdiaper\b|\boz\b|\bounces?\b/)) return "resettle";
  if (has(s, /\b(?:gave|give)(?: him)?\b/) && !has(s, /\bfeed\b|\bfed\b|\bbottle\b|\bformula\b|\bmilk\b|\boz\b|\bounces?\b|\bsolids?\b|\bbath\b/)) return "med";
  if (has(s, /\bwoke\b|\bwoken\b|\bawake\b|\bup from\b|\bwake ?up\b/) && !has(s, /\bnap\b|\bslept\b|\bfrom \S+ (?:to|until|till)\b/)) return "wake";
  if (has(s, /\bsleep\b|\bsleeping\b|\bslept\b|\basleep\b|\bnap\b|\bnapping\b|\bput (?:him )?down\b|\bdown for\b|\bbedtime\b/)) return "sleep";
  if (has(s, /\bfeed\b|\bfed\b|\bfeeding\b|\bbottle\b|\bate\b|\beat\b|\bformula\b|\bmilk\b|\bnursed\b|\bnursing\b|\bbreast\b|\bsolids\b|\boz\b|\bounces?\b/)) return "feed";
  return null;
}

// people: [[email, name]]; returns the email of the one named in the phrase, if exactly one is.
function personOf(s, people) {
  const hits = people.filter(([, name]) => {
    const n = String(name || "").toLowerCase().replace(/[^\p{L}\p{N}' ]/gu, "").trim();
    return n && new RegExp(`\\b${n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`).test(s);
  });
  return hits.length === 1 ? hits[0][0] : null;
}

/**
 * @param {string} text spoken or typed phrase
 * @param {{now?: number, people?: [string,string][], medNames?: string[]}} ctx
 * @returns {null | object} a draft: {kind, t, ...} with only what the phrase said; `heard` lists what was understood.
 */
export function parseEntry(text, { now = Date.now(), people = [], medNames = [] } = {}) {
  let s = normalize(text);
  if (!s.trim()) return null;
  const kind = kindOf(s, medNames);
  if (!kind) return null;
  const d = { kind };
  const yesterday = /\byesterday\b|\blast night\b/.test(s);

  // amounts first, so "2 oz" and "10 minutes" aren't read as clock times
  const oz = s.match(/\b(\d+(?:\.\d+)?)\s*(?:oz|ounces?)\b/);
  if (oz) { d.oz = +oz[1]; s = s.replace(oz[0], " "); }
  const dose = s.match(/\b(\d+(?:\.\d+)?)\s*(ml|milliliters?|mg|milligrams?|drops?)\b/);
  if (dose && kind === "med") { d.dose = `${dose[1]} ${/^ml|^milli.*l/.test(dose[2]) ? "mL" : /^mg|^milligram/.test(dose[2]) ? "mg" : +dose[1] === 1 ? "drop" : "drops"}`; s = s.replace(dose[0], " "); }
  const settle = s.match(/\b(?:took|taking)\s+(\d+)\s*(?:min|mins|minutes)\b|\basleep (?:after|in)\s+(\d+)\s*(?:min|mins|minutes)\b|\b(\d+)\s*(?:min|mins|minutes) to (?:fall asleep|fall a sleep|settle|go down)\b/);
  if (settle) { d.settleMin = +(settle[1] || settle[2] || settle[3]); s = s.replace(settle[0], " "); }
  else if (/\b(?:fell asleep|asleep) (?:right away|straight away|immediately)\b/.test(s)) d.settleMin = 0;
  const span = s.match(/\b(\d+)\s*(?:-|to|or)\s*(\d+)\s*(?:min|mins|minutes)\b/);
  let spanMin = null;
  if (span) { spanMin = Math.max(+span[1], +span[2]); s = s.replace(span[0], " "); }
  const dur = s.match(/\bfor\s+(\d+(?:\.\d+)?)\s*(hours?|hrs?|minutes?|mins?)\b(?:\s+and\s+(\d+)\s*(?:minutes?|mins?))?/);
  let durMin = null;
  if (dur) { durMin = /^h/.test(dur[2]) ? +dur[1] * 60 + (dur[3] ? +dur[3] : 0) : +dur[1]; s = s.replace(dur[0], " "); }
  const ago = s.match(/\b(\d+(?:\.\d+)?)\s*(hours?|hrs?|minutes?|mins?)\s+ago\b/);

  // times
  const clocks = clockTimes(s);
  let t = null, end = null;
  if (ago) t = now - (/^h/.test(ago[2]) ? +ago[1] * HOUR : +ago[1] * MIN);
  else if (clocks[0]) t = resolveClock(now, clocks[0].h, clocks[0].m, clocks[0].mer);
  else if (/\bjust now\b|\bright now\b|\bnow\b/.test(s)) t = now;
  if (t != null && yesterday && !ago && t > now - 12 * HOUR) t -= DAY;
  if (clocks[1] && t != null && (kind === "sleep")) {
    const c = clocks[1];
    // "from 1 to 2:30": the end takes the start's AM/PM when it has none of its own
    const mer = c.mer || (clocks[0].mer && c.h < 12 && c.h >= (clocks[0].h % 12) ? clocks[0].mer : null);
    end = resolveClock(t, c.h, c.m, mer, t);
    if (end == null) end = resolveClock(now, c.h, c.m, mer, t);
  }
  if (t != null) d.t = t;
  if (kind === "sleep") {
    if (end != null) d.end = end;
    else if (durMin != null && t != null) d.end = t + durMin * MIN;
    else if (durMin != null && t == null) { d.end = now; d.t = now - durMin * MIN; }
    if (d.settleMin != null && d.t != null) d.downAt = d.t - d.settleMin * MIN;
    const p = placeOf(s, people.map(([, n]) => String(n || "").toLowerCase().trim()));
    if (p) d.place = p;
  }
  if (kind === "wake" && t != null) { d.end = t; delete d.t; }
  if (kind === "resettle") {
    const mins = spanMin ?? durMin ?? d.settleMin ?? (() => { const m = s.match(/\b(\d+)\s*(?:min|mins|minutes)\b(?!\s+ago)/); return m ? +m[1] : null; })();
    if (mins != null) d.min = mins;
    delete d.settleMin;
    const how = [];
    if (/\bpatt?(?:ed|ing)?\b|\bpat\b/.test(s)) how.push("pat");
    if (/\bshush/.test(s)) how.push("shush");
    if (/\bpacifier\b|\bbinky\b|\bpaci\b/.test(s)) how.push("pacifier");
    if (/\brock(?:ed|ing)?\b/.test(s)) how.push("rock");
    if (/\bpick(?:ed)? (?:him )?up\b|\bheld him\b/.test(s)) how.push("pickup");
    if (how.length) d.how = how;
  }
  if (kind === "feed") {
    if (/\bformula\b/.test(s)) d.food = "formula";
    else if (/\bbreast\b|\bmama'?s milk\b|\bmom'?s milk\b|\bmommy'?s milk\b|\bmother'?s milk\b|\bnursed\b|\bnursing\b|\bpumped\b|\bbreastmilk\b/.test(s)) d.food = "breast";
    else if (/\bsolids?\b|\bpuree\b|\bfood\b|\bcereal\b|\bpouch\b/.test(s)) d.food = "solids";
  }
  if (kind === "diaper") {
    const wet = /\bwet\b|\bpee(d)?\b/.test(s), soiled = /\bpoop(ed|y)?\b|\bsoiled\b|\bdirty\b|\bblowout\b|\bpoo\b/.test(s);
    d.diaper = /\bboth\b/.test(s) || (wet && soiled) ? "both" : soiled ? "soiled" : wet ? "wet" : undefined;
    if (!d.diaper) delete d.diaper;
  }
  if (kind === "med") {
    const known = medIn(s, medNames);
    if (known) d.med = known;
    else {
      const g = s.match(/\b(?:gave(?: him)?|give(?: him)?|had)\s+(?:some\s+|his\s+|the\s+)?([a-z][a-z'-]{2,20}(?:\s[a-z][a-z'-]{2,20})?)\b/);
      if (g && !/^(medicine|meds?|dose|him|it)$/.test(g[1].split(" ")[0])) d.med = g[1].replace(/\s+(at|around|this|today|yesterday|by)$/, "");
    }
  }
  const who = personOf(s, people);
  if (who) d.who = who;
  return d;
}
