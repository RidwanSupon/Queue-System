// Queue logic for QueueWise. Pure functions, no DOM, so it can be tested in Node.
//
// The core rule, in plain words:
//   1. Walk-ins are served first come, first served.
//   2. A checked-in appointment jumps ahead once its slot is "due"
//      (scheduled time minus a small early window has arrived).
//   3. If an appointment arrives later than the grace period, it loses its slot
//      and joins the walk-in line by its check-in time.
//   4. Fairness guard: a walk-in that has already waited longer than the cap
//      gets served before the next appointment (the appointment then runs a little late).
//
// Waiting time is estimated by simulating the rule above forward in time,
// using an average service duration (the setting, or the average of recent
// completed services once there is enough data).

export const DEFAULT_SETTINGS = {
  defaultServiceMin: 15, // used until we have real data
  counters: 1, // how many staff serve at the same time
  earlyWindowMin: 5, // appointment can be called this many minutes before its slot
  lateGraceMin: 15, // arriving later than this after the slot = treated as walk-in
  walkInCapMin: 45, // fairness guard: max wait before a walk-in beats a due appointment
  learnFromHistory: true,
};

const MIN = 60 * 1000;

export function createState() {
  return {
    day: dayKey(Date.now()),
    seq: { W: 0, A: 0 },
    customers: [], // see addCustomer for shape
    settings: { ...DEFAULT_SETTINGS },
  };
}

export function dayKey(ts) {
  const d = new Date(ts);
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
}

// Tokens reset every day. Keep settings.
export function rolloverIfNewDay(state, now) {
  const today = dayKey(now);
  if (state.day === today) return state;
  return { ...createState(), settings: state.settings, day: today };
}

export function addCustomer(state, { name, type, scheduledAt, phoneLast4, service, arrived }, now) {
  const prefix = type === "appointment" ? "A" : "W";
  const seq = { ...state.seq, [prefix]: state.seq[prefix] + 1 };
  const token = `${prefix}-${String(seq[prefix]).padStart(3, "0")}`;
  const isAppt = type === "appointment";
  const customer = {
    id: `${token}-${now}`,
    token,
    name: name.trim(),
    type: isAppt ? "appointment" : "walkin",
    service: service || "",
    phoneLast4: phoneLast4 || "",
    scheduledAt: isAppt ? scheduledAt : null,
    createdAt: now,
    // walk-ins are physically here when added; appointments can be booked ahead
    checkedInAt: isAppt ? (arrived ? now : null) : now,
    status: isAppt && !arrived ? "booked" : "waiting", // booked | waiting | serving | done | noshow | cancelled
    calledAt: null,
    finishedAt: null,
    counter: null,
  };
  return { state: { ...state, seq, customers: [...state.customers, customer] }, customer };
}

export function updateCustomer(state, id, patch) {
  return { ...state, customers: state.customers.map((c) => (c.id === id ? { ...c, ...patch } : c)) };
}

export function checkIn(state, id, now) {
  return updateCustomer(state, id, { status: "waiting", checkedInAt: now });
}

// An appointment keeps its priority only if it checked in on time.
export function isLateArrival(c, settings) {
  if (c.type !== "appointment" || !c.checkedInAt) return false;
  return c.checkedInAt > c.scheduledAt + settings.lateGraceMin * MIN;
}

// The time a customer is "in the line" for fairness ordering.
function lineTime(c) {
  return c.checkedInAt ?? c.createdAt;
}

export function averageServiceMin(state) {
  const s = state.settings;
  if (!s.learnFromHistory) return s.defaultServiceMin;
  const done = state.customers
    .filter((c) => c.status === "done" && c.calledAt && c.finishedAt)
    .sort((a, b) => b.finishedAt - a.finishedAt)
    .slice(0, 10)
    .map((c) => (c.finishedAt - c.calledAt) / MIN)
    .filter((m) => m >= 1 && m <= 180); // ignore obvious mistakes (double clicks, forgot to finish)
  if (done.length < 3) return s.defaultServiceMin;
  const avg = done.reduce((a, b) => a + b, 0) / done.length;
  return Math.round(avg * 10) / 10;
}

// Pick who goes next at time `t` from a list of waiting customers.
// Returns { customer, reason } or null.
export function pickNext(waiting, t, settings) {
  if (waiting.length === 0) return null;
  const early = settings.earlyWindowMin * MIN;

  const dueAppts = waiting
    .filter((c) => c.type === "appointment" && !isLateArrival(c, settings) && c.scheduledAt - early <= t)
    .sort((a, b) => a.scheduledAt - b.scheduledAt);

  const line = waiting
    .filter((c) => c.type === "walkin" || isLateArrival(c, settings))
    .sort((a, b) => lineTime(a) - lineTime(b));

  const oldest = line[0];
  const appt = dueAppts[0];

  if (appt && oldest) {
    const waitedMin = (t - lineTime(oldest)) / MIN;
    if (waitedMin >= settings.walkInCapMin) {
      return {
        customer: oldest,
        reason: `${oldest.token} has waited ${Math.round(waitedMin)} min, which is over the ${settings.walkInCapMin}-min fairness cap, so they go before appointment ${appt.token}.`,
      };
    }
    return {
      customer: appt,
      reason: `Appointment ${appt.token} is due (${fmtTime(appt.scheduledAt)}), so it goes before walk-in ${oldest.token}.`,
    };
  }
  if (appt) return { customer: appt, reason: `Appointment ${appt.token} is due (${fmtTime(appt.scheduledAt)}).` };
  if (oldest) {
    const why = isLateArrival(oldest, settings)
      ? `${oldest.token} arrived after the ${settings.lateGraceMin}-min grace period, so they are served in arrival order.`
      : `${oldest.token} is the longest-waiting walk-in.`;
    return { customer: oldest, reason: why };
  }
  // Only appointments that are not due yet. Serve the earliest one if it is here
  // (nobody else is waiting, so calling them early costs no one anything).
  const firstAppt = [...waiting].sort((a, b) => a.scheduledAt - b.scheduledAt)[0];
  return {
    customer: firstAppt,
    reason: `No walk-ins are waiting, so appointment ${firstAppt.token} (booked ${fmtTime(firstAppt.scheduledAt)}) can be seen early.`,
  };
}

// Simulate the queue forward to get position + estimated start time for everyone waiting.
// Booked appointments that have not arrived are assumed to arrive on time, so they
// still take their slot in the estimate (otherwise walk-ins would see a falsely short wait).
export function forecast(state, now) {
  const s = state.settings;
  const avg = averageServiceMin(state) * MIN;
  const early = s.earlyWindowMin * MIN;

  // When will each counter be free?
  const serving = state.customers.filter((c) => c.status === "serving");
  const counters = [];
  for (let i = 0; i < Math.max(1, s.counters); i++) {
    const c = serving.find((x) => x.counter === i + 1) || serving[i];
    if (c) {
      const elapsed = now - c.calledAt;
      // If they are already over the average, assume a couple more minutes, not zero.
      counters.push(now + Math.max(avg - elapsed, 2 * MIN));
    } else counters.push(now);
  }

  let pool = state.customers
    .filter((c) => c.status === "waiting" || c.status === "booked")
    .map((c) => (c.status === "booked" ? { ...c, checkedInAt: c.scheduledAt, _expected: true } : c));

  const result = [];
  let guard = 0;
  while (pool.length && guard++ < 500) {
    // next free counter
    let ci = 0;
    for (let i = 1; i < counters.length; i++) if (counters[i] < counters[ci]) ci = i;
    let t = counters[ci];

    // only people who are (expected to be) in the building by time t
    let present = pool.filter((c) => lineTime(c) <= t);
    if (present.length === 0) {
      // jump forward to the next arrival / slot
      t = Math.min(...pool.map((c) => Math.max(lineTime(c), c.type === "appointment" ? c.scheduledAt - early : 0)));
      counters[ci] = t;
      present = pool.filter((c) => lineTime(c) <= t);
    }
    // don't call an appointment that hasn't arrived and isn't due, if anyone else is around
    const pick = pickNext(present, t, s);
    if (!pick) break;
    const c = pick.customer;
    result.push({ id: c.id, token: c.token, startAt: t, waitMin: Math.max(0, Math.round((t - now) / MIN)), expected: !!c._expected });
    counters[ci] = t + avg;
    pool = pool.filter((x) => x.id !== c.id);
  }
  return result.map((r, i) => ({ ...r, position: i + 1 }));
}

// Who should staff call now? Only people actually checked in.
export function suggestNext(state, now) {
  const waiting = state.customers.filter((c) => c.status === "waiting");
  return pickNext(waiting, now, state.settings);
}

export function callNext(state, now, counter = 1) {
  const pick = suggestNext(state, now);
  if (!pick) return { state, called: null, reason: "Nobody is checked in and waiting." };
  const next = updateCustomer(state, pick.customer.id, { status: "serving", calledAt: now, counter });
  return { state: next, called: pick.customer, reason: pick.reason };
}

export function finish(state, id, now) {
  return updateCustomer(state, id, { status: "done", finishedAt: now });
}

export function fmtTime(ts) {
  const d = new Date(ts);
  return d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

// A friendly range instead of a fake-precise number.
export function waitLabel(min) {
  if (min <= 2) return "Next / any moment";
  if (min < 8) return "under 10 min";
  // roughly ±20%, rounded to 5 minutes
  const lo = Math.floor((min * 0.8) / 5) * 5;
  const hi = Math.max(lo + 5, Math.ceil((min * 1.2) / 5) * 5);
  return `about ${lo}–${hi} min`;
}

// Fictional demo data, positioned relative to "now" so it always makes sense.
export function seedDemo(now) {
  let st = createState();
  const add = (o, at) => {
    const r = addCustomer(st, o, at);
    st = r.state;
    return r.customer;
  };
  const m = (x) => now + x * MIN;
  const done1 = add({ name: "Rafiq Hasan", type: "walkin", service: "General check-up" }, m(-70));
  st = updateCustomer(st, done1.id, { status: "done", calledAt: m(-65), finishedAt: m(-52) });
  const done2 = add({ name: "Nusrat Jahan", type: "appointment", scheduledAt: m(-50), service: "Follow-up", arrived: true }, m(-55));
  st = updateCustomer(st, done2.id, { status: "done", calledAt: m(-50), finishedAt: m(-34) });
  const done3 = add({ name: "Tanvir Ahmed", type: "walkin", service: "Dressing" }, m(-45));
  st = updateCustomer(st, done3.id, { status: "done", calledAt: m(-34), finishedAt: m(-20) });
  const cur = add({ name: "Sadia Karim", type: "walkin", service: "General check-up" }, m(-30));
  st = updateCustomer(st, cur.id, { status: "serving", calledAt: m(-6), counter: 1 });
  add({ name: "Imran Chowdhury", type: "walkin", service: "Prescription renewal" }, m(-22));
  add({ name: "Farhana Akter", type: "appointment", scheduledAt: m(10), service: "Consultation", arrived: true }, m(-3));
  add({ name: "Mahmud Rahman", type: "walkin", service: "BP check" }, m(-12));
  add({ name: "Ayesha Siddiqua", type: "appointment", scheduledAt: m(40), service: "Follow-up", arrived: false }, m(-120));
  add({ name: "Kamal Uddin", type: "walkin", service: "General check-up" }, m(-2));
  return st;
}
