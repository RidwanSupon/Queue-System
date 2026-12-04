import * as Q from "./queue.js";
import { load, onExternalChange } from "./store.js";

// Public screen: tokens only, no names (privacy in a shared waiting room).
let state = load();
let lastServing = null;
let sound = false;
const $ = (id) => document.getElementById(id);

// Remember the customer's token on this device so they don't have to retype it.
try {
  const saved = localStorage.getItem("queuewise.mytoken");
  if (saved) $("mine").value = saved;
} catch {}

function chime() {
  if (!sound) return;
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    [660, 880].forEach((f, i) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.frequency.value = f;
      o.connect(g);
      g.connect(ctx.destination);
      const t = ctx.currentTime + i * 0.25;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.25, t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.4);
      o.start(t);
      o.stop(t + 0.45);
    });
  } catch {}
}

function normalise(v) {
  return v.trim().toUpperCase().replace(/\s+/g, "").replace(/^([WA])-?(\d+)$/, (_, p, n) => `${p}-${n.padStart(3, "0")}`);
}

function render() {
  const now = Date.now();
  $("clock").textContent = Q.fmtTime(now);
  const serving = state.customers.filter((c) => c.status === "serving").map((c) => c.token);
  const key = serving.join(",");
  $("nowTok").textContent = serving.length ? serving.join(" · ") : "—";
  if (lastServing !== null && key !== lastServing && serving.length) {
    $("nowTok").classList.remove("flash");
    void $("nowTok").offsetWidth;
    $("nowTok").classList.add("flash");
    chime();
  }
  lastServing = key;

  const fc = Q.forecast(state, now);
  $("nextTok").textContent = fc.length ? `Next: ${fc.slice(0, 3).map((f) => f.token).join(", ")}` : "";
  const byId = Object.fromEntries(state.customers.map((c) => [c.id, c]));
  const mine = normalise($("mine").value);

  $("list").innerHTML = fc.length
    ? fc
        .map((f) => {
          const c = byId[f.id];
          const type = c.type === "appointment" ? `Appointment ${Q.fmtTime(c.scheduledAt)}` : "Walk-in";
          return `<tr class="${f.token === mine ? "hl" : ""}"><td>${f.position}</td><td><span class="tok ${c.type === "appointment" ? "a" : "w"}">${f.token}</span></td><td class="hide-sm">${type}</td><td><b>${Q.waitLabel(f.waitMin)}</b></td></tr>`;
        })
        .join("")
    : `<tr><td colspan="4" style="text-align:center;padding:24px">No one is waiting. You'll be next!</td></tr>`;

  if (!mine) $("mineOut").innerHTML = "";
  else if (serving.includes(mine)) $("mineOut").innerHTML = `🎉 <b>${mine}</b>: it's your turn. Please go to the desk.`;
  else {
    const f = fc.find((x) => x.token === mine);
    $("mineOut").innerHTML = f
      ? `<b>${mine}</b>: you're <b>#${f.position}</b> in line · estimated wait <b>${Q.waitLabel(f.waitMin)}</b> (around ${Q.fmtTime(f.startAt)})`
      : `We can't find <b>${mine}</b> in today's queue. Please check with the front desk.`;
  }
}

$("mine").addEventListener("input", () => {
  try { localStorage.setItem("queuewise.mytoken", $("mine").value); } catch {}
  render();
});
$("soundBtn").addEventListener("click", (e) => {
  e.preventDefault();
  sound = !sound;
  $("soundBtn").textContent = sound ? "🔔 Sound on" : "🔕 Sound off";
  if (sound) chime();
});
onExternalChange((s) => {
  state = s;
  render();
});
setInterval(() => {
  state = load();
  render();
}, 10000);
render();
