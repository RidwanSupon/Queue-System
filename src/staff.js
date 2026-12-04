import * as Q from "./queue.js";
import { load, save, onExternalChange, resetDemo, resetEmpty } from "./store.js";

let state = load();
let addType = "walkin";
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

function commit(next) {
  state = next;
  save(state);
  render();
}

let undoState = null;
function toast(msg, undoable = null) {
  const t = $("toast");
  undoState = undoable;
  t.innerHTML = esc(msg) + (undoable ? ` <button class="btn" id="undoBtn" style="margin-left:10px">Undo</button>` : "");
  t.style.pointerEvents = undoable ? "auto" : "none";
  t.classList.add("show");
  clearTimeout(toast._t);
  toast._t = setTimeout(() => { t.classList.remove("show"); undoState = null; }, undoable ? 6000 : 3500);
}
const tok = (c) => `<span class="tok ${c.type === "appointment" ? "a" : "w"}">${c.token}</span>`;
function doneAndNext() {
  const now = Date.now();
  const cur = state.customers.find((c) => c.status === "serving");
  let st = state;
  if (cur) st = Q.finish(st, cur.id, now);
  const used = st.customers.filter((c) => c.status === "serving").map((c) => c.counter);
  let counter = 1;
  while (used.includes(counter)) counter++;
  if (st.customers.filter((c) => c.status === "serving").length >= st.settings.counters) return commit(st);
  const r = Q.callNext(st, now, counter);
  commit(r.state);
  toast(r.called ? `Now calling ${r.called.token} · ${r.called.name}` : cur ? `${cur.token} done. Nobody else is waiting.` : "Nobody is waiting.");
}


function typeTag(c) {
  if (c.status === "booked") return `<span class="tag booked">Booked · not here</span>`;
  if (Q.isLateArrival(c, state.settings)) return `<span class="tag late">Appt · late</span>`;
  if (c.type === "appointment") return `<span class="tag appointment">Appt ${Q.fmtTime(c.scheduledAt)}</span>`;
  return `<span class="tag walkin">Walk-in</span>`;
}

function render() {
  const now = Date.now();
  state = Q.rolloverIfNewDay(state, now);
  const s = state.settings;
  $("clock").textContent = new Date(now).toLocaleString([], { weekday: "short", hour: "numeric", minute: "2-digit" });

  // Now serving
  const serving = state.customers.filter((c) => c.status === "serving");
  $("servingList").innerHTML = serving.length
    ? serving
        .map(
          (c) => `<div class="serving" style="margin-bottom:10px">
        <div><div class="eyebrow">Counter ${c.counter || 1}</div><div class="big-token">${c.token}</div><div style="font-weight:600">${esc(c.name)} ${c.service ? `· <span class="muted">${esc(c.service)}</span>` : ""}</div>
        <div class="muted">Called ${Q.fmtTime(c.calledAt)} · ${Math.round((now - c.calledAt) / 60000)} min so far</div></div>
        <div class="actions-row"><button class="btn" data-finish="${c.id}">Done</button><button class="primary done" id="doneNext">Done &amp; call next →</button></div></div>`
        )
        .join("")
    : `<p class="muted" style="margin:0">Counter is free. Call the next customer when you're ready.</p>`;

  // Suggested next
  const pick = Q.suggestNext(state, now);
  const free = serving.length < s.counters;
  $("nextBox").innerHTML = pick
    ? `<div class="serving"><div><div class="eyebrow">Next up</div><div class="big-token">${pick.customer.token} · ${esc(pick.customer.name)}</div>
       <div class="why">Why: ${esc(pick.reason)}</div></div>
       ${free ? `<button class="primary" id="callBtn">Call next →</button>` : `<span class="muted">Counter busy</span>`}</div>`
    : `<div class="muted">Nobody is checked in and waiting right now.</div>`;

  // Queue table with forecast
  const fc = Q.forecast(state, now);
  const byId = Object.fromEntries(state.customers.map((c) => [c.id, c]));
  $("queueBody").innerHTML = fc
    .map((f) => {
      const c = byId[f.id];
      const actions =
        c.status === "booked"
          ? `<button class="btn" data-checkin="${c.id}">Check in</button> <button class="btn danger" data-noshow="${c.id}">No-show</button>`
          : `<button class="btn danger" data-remove="${c.id}">Remove</button>`;
      return `<tr><td>${f.position}</td><td>${tok(c)}</td><td>${esc(c.name)}${c.service ? `<div class="muted">${esc(c.service)}</div>` : ""}</td>
        <td>${typeTag(c)}</td><td><span class="wait">${Q.waitLabel(f.waitMin)}</span><div class="muted">~${Q.fmtTime(f.startAt)}</div></td><td class="actions">${actions}</td></tr>`;
    })
    .join("");
  $("emptyMsg").hidden = fc.length > 0;
  $("queueCount").textContent = fc.length || "";

  // Stats
  const done = state.customers.filter((c) => c.status === "done").length;
  $("sWaiting").textContent = state.customers.filter((c) => c.status === "waiting").length;
  $("sDone").textContent = done;
  const avg = Q.averageServiceMin(state);
  $("sAvg").textContent = avg;
  $("avgNote").textContent =
    s.learnFromHistory && done >= 3 ? "Average learned from the last completed services." : `Using the default of ${s.defaultServiceMin} min until 3 services are done.`;

  // Settings + explainer values
  $("setDefault").value = s.defaultServiceMin;
  $("setCounters").value = s.counters;
  $("setEarly").value = s.earlyWindowMin;
  $("setLate").value = s.lateGraceMin;
  $("setCap").value = s.walkInCapMin;
  $("setLearn").checked = s.learnFromHistory;
  document.querySelectorAll(".vEarly").forEach((e) => (e.textContent = s.earlyWindowMin));
  document.querySelectorAll(".vLate").forEach((e) => (e.textContent = s.lateGraceMin));
  document.querySelectorAll(".vCap").forEach((e) => (e.textContent = s.walkInCapMin));
}

// --- events ---
document.querySelectorAll(".seg button").forEach((b) =>
  b.addEventListener("click", () => {
    addType = b.dataset.type;
    document.querySelectorAll(".seg button").forEach((x) => { x.classList.toggle("on", x === b); x.setAttribute("aria-selected", x === b); });
    $("name").focus();
    $("apptFields").hidden = addType !== "appointment";
    if (addType === "appointment" && !$("time").value) {
      const d = new Date(Date.now() + 30 * 60000);
      d.setMinutes(Math.ceil(d.getMinutes() / 15) * 15);
      $("time").value = `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes() % 60).padStart(2, "0")}`;
    }
  })
);

$("addForm").addEventListener("submit", (e) => {
  e.preventDefault();
  const name = $("name").value.trim();
  if (!name) return;
  const now = Date.now();
  let scheduledAt = null;
  if (addType === "appointment") {
    if (!$("time").value) return toast("Pick an appointment time.");
    const [h, m] = $("time").value.split(":").map(Number);
    const d = new Date(now);
    d.setHours(h, m, 0, 0);
    // A time far in the past almost certainly means "after midnight" on a late shift.
    if (d.getTime() < now - 6 * 60 * 60000) d.setDate(d.getDate() + 1);
    scheduledAt = d.getTime();
  }
  const r = Q.addCustomer(state, { name, type: addType, scheduledAt, service: $("service").value, arrived: $("arrived").checked }, now);
  commit(r.state);
  const f = Q.forecast(state, now).find((x) => x.id === r.customer.id);
  toast(`✓ ${r.customer.token} for ${name} · #${f?.position ?? "-"} in line · ${Q.waitLabel(f?.waitMin ?? 0)}`);
  $("name").value = "";
  $("service").value = "";
  $("name").focus();
});

document.body.addEventListener("click", (e) => {
  const t = e.target;
  const now = Date.now();
  if (t.id === "undoBtn" && undoState) {
    commit(undoState);
    undoState = null;
    $("toast").classList.remove("show");
    return;
  }
  if (t.id === "doneNext") return doneAndNext();
  if (t.id === "callBtn") {
    const used = state.customers.filter((c) => c.status === "serving").map((c) => c.counter);
    let counter = 1;
    while (used.includes(counter)) counter++;
    const r = Q.callNext(state, now, counter);
    commit(r.state);
    if (r.called) toast(`Now calling ${r.called.token} · ${r.called.name}`);
  } else if (t.dataset.finish) commit(Q.finish(state, t.dataset.finish, now));
  else if (t.dataset.checkin) commit(Q.checkIn(state, t.dataset.checkin, now));
  else if (t.dataset.noshow) {
    const prev = state;
    commit(Q.updateCustomer(state, t.dataset.noshow, { status: "noshow" }));
    toast("Marked as no-show", prev);
  }
  else if (t.dataset.remove) {
    const prev = state;
    const c = state.customers.find((x) => x.id === t.dataset.remove);
    commit(Q.updateCustomer(state, t.dataset.remove, { status: "cancelled" }));
    toast(`Removed ${c.token} · ${c.name}`, prev);
  } else if (t.id === "resetDemo") {
    if (confirm("Replace today's queue with demo data?")) {
      state = resetDemo();
      render();
    }
  } else if (t.id === "resetEmpty") {
    if (confirm("Clear the whole queue for today?")) {
      state = resetEmpty(state.settings);
      render();
    }
  }
});

const settingInputs = { setDefault: "defaultServiceMin", setCounters: "counters", setEarly: "earlyWindowMin", setLate: "lateGraceMin", setCap: "walkInCapMin" };
for (const [id, key] of Object.entries(settingInputs)) {
  $(id).addEventListener("change", (e) => {
    const v = Number(e.target.value);
    if (!Number.isFinite(v) || v < Number(e.target.min)) return render();
    commit({ ...state, settings: { ...state.settings, [key]: v } });
  });
}
$("setLearn").addEventListener("change", (e) => commit({ ...state, settings: { ...state.settings, learnFromHistory: e.target.checked } }));

document.addEventListener("keydown", (e) => {
  if (e.target.matches("input, select, textarea") || e.metaKey || e.ctrlKey || e.altKey) return;
  if (e.key === "n" || e.key === "N") { e.preventDefault(); doneAndNext(); }
});

onExternalChange((s) => {
  state = s;
  render();
});
setInterval(render, 20000);
render();
