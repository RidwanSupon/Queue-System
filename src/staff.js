import * as Q from "./queue.js";
import { load, save, onExternalChange, resetDemo, resetEmpty } from "./store.js";

let state = load();
let addType = "walkin";
const $ = (id) => document.getElementById(id);

function commit(next) {
  state = next;
  save(state);
  render();
}

function toast(msg) {
  const t = $("toast");
  t.textContent = msg;
  t.style.display = "block";
  clearTimeout(toast._t);
  toast._t = setTimeout(() => (t.style.display = "none"), 4000);
}

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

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
        <div><div class="big-token">${c.token}</div><div>${esc(c.name)} ${c.service ? `· <span class="muted">${esc(c.service)}</span>` : ""}</div>
        <div class="muted">Called ${Q.fmtTime(c.calledAt)} · ${Math.round((now - c.calledAt) / 60000)} min so far</div></div>
        <div class="row" style="flex:0"><button class="primary" data-finish="${c.id}">Done</button></div></div>`
        )
        .join("")
    : `<p class="muted">Nobody is being served.</p>`;

  // Suggested next
  const pick = Q.suggestNext(state, now);
  const free = serving.length < s.counters;
  $("nextBox").innerHTML = pick
    ? `<div class="serving"><div><div class="muted">Next up</div><div class="big-token" style="font-size:26px">${pick.customer.token} · ${esc(pick.customer.name)}</div>
       <div class="why">Why: ${esc(pick.reason)}</div></div>
       <button class="primary" id="callBtn" ${free ? "" : "disabled title='All counters busy. Mark someone done first.'"}>Call next</button></div>`
    : `<div class="muted">Nobody checked in and waiting.</div>`;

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
      return `<tr><td>${f.position}</td><td><b>${c.token}</b></td><td>${esc(c.name)}${c.service ? `<div class="muted">${esc(c.service)}</div>` : ""}</td>
        <td>${typeTag(c)}</td><td>${Q.waitLabel(f.waitMin)}<div class="muted">~${Q.fmtTime(f.startAt)}</div></td><td class="actions">${actions}</td></tr>`;
    })
    .join("");
  $("emptyMsg").hidden = fc.length > 0;
  $("queueCount").textContent = fc.length ? `(${fc.length})` : "";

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
    document.querySelectorAll(".seg button").forEach((x) => x.classList.toggle("on", x === b));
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
  toast(`Token ${r.customer.token} for ${name}. Position ${f?.position ?? "-"}, ${Q.waitLabel(f?.waitMin ?? 0)}.`);
  $("name").value = "";
  $("service").value = "";
  $("name").focus();
});

document.body.addEventListener("click", (e) => {
  const t = e.target;
  const now = Date.now();
  if (t.id === "callBtn") {
    const used = state.customers.filter((c) => c.status === "serving").map((c) => c.counter);
    let counter = 1;
    while (used.includes(counter)) counter++;
    const r = Q.callNext(state, now, counter);
    commit(r.state);
    if (r.called) toast(`Calling ${r.called.token} – ${r.called.name}`);
  } else if (t.dataset.finish) commit(Q.finish(state, t.dataset.finish, now));
  else if (t.dataset.checkin) commit(Q.checkIn(state, t.dataset.checkin, now));
  else if (t.dataset.noshow) commit(Q.updateCustomer(state, t.dataset.noshow, { status: "noshow" }));
  else if (t.dataset.remove) {
    if (confirm("Remove this customer from the queue?")) commit(Q.updateCustomer(state, t.dataset.remove, { status: "cancelled" }));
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

onExternalChange((s) => {
  state = s;
  render();
});
setInterval(render, 20000);
render();
