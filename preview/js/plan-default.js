// Plan shown until someone saves a plan in the app (Plan > Edit).
// Times follow the family's sleep plan (full plan on the Info tab).
export const DEFAULT_PLAN = {
  title: "Leo's day (sleep plan)",
  effective: "",
  items: [
    { time: "06:00", kind: "feed", what: "Day starts: lights on, feed", details: "Before 6 AM counts as night." },
    { time: "08:15", kind: "nap", what: "Nap 1", details: "Up to 1.5 hours. Into the crib awake." },
    { time: "12:00", kind: "nap", what: "Nap 2", details: "Up to 1.5 hours." },
    { time: "15:45", kind: "nap", what: "Nap 3 (short)", details: "Wake him by 4:30." },
    { time: "17:45", kind: "bed", what: "Bedtime routine", details: "Feed in a lit room, diaper, sleep sack, dim light, same song, same goodnight phrase." },
    { time: "18:30", kind: "bed", what: "In the crib, awake, lights out", details: "Leave the room. Use the check-in timer and log it." },
    { time: "23:00", kind: "night", what: "Night wake-ups", details: "Log each one: time, what helped, where he went back to sleep." },
  ],
  dos: [
    "Put him down on his back, in the crib or bassinet.",
    "Keep the crib bare: firm mattress and fitted sheet only.",
    "Same routine, same order, whoever puts him down.",
    "Into the crib awake, then leave the room.",
    "Log every feed and sleep, even short ones, so the trends are right.",
  ],
  donts: [
    "Don't fall asleep with him on a sofa or armchair.",
    "If he's asleep on you and you're getting drowsy, move him to his crib or bassinet.",
    "No pillows, blankets, bumpers or toys in the crib.",
  ],
  notes: "Times come from the sleep plan on the Info tab. Awake stretches of about 2 to 2.5 hours; let the logs move it. Daytime feeds aren't fixed, so add them here (Edit) if you want them on the printout.",
};

// Plans saved from the old starter keep showing the new times until someone edits them.
export const isOldStarter = (p) => !!p && /^Leo's day \(starter/.test(p.title || "");
