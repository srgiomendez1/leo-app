// Starter plan shown until someone saves a plan in the app (Plan > Edit).
// It's a placeholder rhythm for a 6-month-old; replace it with the family's
// sleep plan before Dec 23.
export const DEFAULT_PLAN = {
  title: "Leo's day (starter, replace with our sleep plan)",
  effective: "",
  items: [
    { time: "07:00", kind: "feed", what: "Wake up and feed", details: "Open the curtains, start the day in daylight." },
    { time: "08:45", kind: "nap", what: "Nap 1", details: "Short wind-down, then down in the crib or bassinet." },
    { time: "10:30", kind: "feed", what: "Feed", details: "" },
    { time: "12:00", kind: "nap", what: "Nap 2", details: "" },
    { time: "13:30", kind: "feed", what: "Feed and solids", details: "Cerebelly or other solids." },
    { time: "15:30", kind: "nap", what: "Nap 3 (short)", details: "" },
    { time: "17:00", kind: "feed", what: "Feed", details: "" },
    { time: "18:30", kind: "bed", what: "Bedtime routine", details: "Bath, pajamas, last bottle, song, lights low." },
    { time: "19:15", kind: "bed", what: "In the crib", details: "Log when he falls asleep and where." },
    { time: "23:00", kind: "night", what: "Night wake-ups", details: "Log each one: time, what helped, where he went back to sleep." },
  ],
  dos: [
    "Put him down on his back, in the crib or bassinet.",
    "Keep the crib bare: firm mattress and fitted sheet only.",
    "Log every feed and sleep, even short ones, so the trends are right.",
    "Same bedtime routine, same order, every night.",
  ],
  donts: [
    "Don't fall asleep with him on a sofa or armchair.",
    "If he's asleep on you and you're getting drowsy, move him to his crib or bassinet.",
    "No pillows, blankets, bumpers or toys in the crib.",
  ],
  notes: "This is a starter plan. Edit it (Plan > Edit) once we settle the sleep plan for the Dec 23 week.",
};
