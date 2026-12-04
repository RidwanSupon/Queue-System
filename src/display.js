import * as Q from "./queue.js";
import { load, onExternalChange } from "./store.js";

// Public screen: tokens only, no names (privacy in a shared waiting room).
let state = load();
const $ = (id) => document.getElementById(id);

function render() {
  const now = Date.now();
  $("clock").textContent = Q.fmtTime(now);
  const serving = state.customers.filter((c) => c.status === "serving").map((c) => c.token);
  $("nowTok").textContent = serving.length ? serving.join("  ·  ") : "—";

  const fc = Q.forecast(state, now);
  const byId = Object.fromEntries(state.customers.map((c) => [c.id, c]));
  const mine = $("mine").value.trim().toUpperCase().replace(/^([WA])-?(\d+)$/, (_, p, n) => `${p}-${n.padStart(3, "0")}`);

  $("list").innerHTML = fc
    .map((f) => {
      const c = byId[f.id];
      const type = c.type === "appointment" ? `Appointment ${Q.fmtTime(c.scheduledAt)}` : "Walk-in";
      return `<tr class="${f.token === mine ? "hl" : ""}"><td>${f.position}</td><td><b>${f.token}</b></td><td>${type}</td><td>${Q.waitLabel(f.waitMin)}</td></tr>`;
    })
    .join("");

  if (!mine) $("mineOut").innerHTML = "";
  else if (serving.includes(mine)) $("mineOut").innerHTML = `<b>${mine}</b>: it's your turn now. Please go to the desk.`;
  else {
    const f = fc.find((x) => x.token === mine);
    $("mineOut").innerHTML = f
      ? `<b>${mine}</b>: you are number <b>${f.position}</b> in line. Estimated wait <b>${Q.waitLabel(f.waitMin)}</b>.`
      : `We can't find <b>${mine}</b> in today's queue. Please ask at the desk.`;
  }
}

$("mine").addEventListener("input", render);
onExternalChange((s) => {
  state = s;
  render();
});
setInterval(() => {
  state = load();
  render();
}, 15000);
render();
