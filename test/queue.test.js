import { test } from "node:test";
import assert from "node:assert/strict";
import * as Q from "../src/queue.js";

const MIN = 60000;
const T0 = new Date(2026, 11, 5, 10, 0).getTime(); // 10:00

function build(list) {
  let st = Q.createState();
  st.day = Q.dayKey(T0);
  const out = {};
  for (const [key, o, at] of list) {
    const r = Q.addCustomer(st, o, at);
    st = r.state;
    out[key] = r.customer;
  }
  return { st, c: out };
}

test("walk-ins are first come, first served", () => {
  const { st } = build([
    ["a", { name: "A", type: "walkin" }, T0 - 10 * MIN],
    ["b", { name: "B", type: "walkin" }, T0 - 5 * MIN],
  ]);
  assert.equal(Q.suggestNext(st, T0).customer.name, "A");
});

test("a due appointment goes before an earlier walk-in", () => {
  const { st } = build([
    ["w", { name: "Walk", type: "walkin" }, T0 - 10 * MIN],
    ["p", { name: "Appt", type: "appointment", scheduledAt: T0 + 3 * MIN, arrived: true }, T0 - 2 * MIN],
  ]);
  assert.equal(Q.suggestNext(st, T0).customer.name, "Appt"); // within 5-min early window
});

test("an appointment that is not due yet does not jump the line", () => {
  const { st } = build([
    ["w", { name: "Walk", type: "walkin" }, T0 - 10 * MIN],
    ["p", { name: "Appt", type: "appointment", scheduledAt: T0 + 30 * MIN, arrived: true }, T0 - 2 * MIN],
  ]);
  assert.equal(Q.suggestNext(st, T0).customer.name, "Walk");
});

test("late appointment loses priority and joins by check-in time", () => {
  const { st } = build([
    ["p", { name: "LateAppt", type: "appointment", scheduledAt: T0 - 30 * MIN, arrived: true }, T0 - 1 * MIN],
    ["w", { name: "Walk", type: "walkin" }, T0 - 10 * MIN],
  ]);
  assert.equal(Q.suggestNext(st, T0).customer.name, "Walk");
});

test("fairness cap: a walk-in waiting too long beats a due appointment", () => {
  const { st } = build([
    ["w", { name: "LongWait", type: "walkin" }, T0 - 50 * MIN],
    ["p", { name: "Appt", type: "appointment", scheduledAt: T0, arrived: true }, T0 - 5 * MIN],
  ]);
  const pick = Q.suggestNext(st, T0);
  assert.equal(pick.customer.name, "LongWait");
  assert.match(pick.reason, /fairness cap/);
});

test("forecast: waits grow by the average service time", () => {
  const { st } = build([
    ["a", { name: "A", type: "walkin" }, T0 - 3 * MIN],
    ["b", { name: "B", type: "walkin" }, T0 - 2 * MIN],
    ["c", { name: "C", type: "walkin" }, T0 - 1 * MIN],
  ]);
  const f = Q.forecast(st, T0);
  assert.deepEqual(f.map((x) => x.waitMin), [0, 15, 30]);
});

test("forecast: a booked (not arrived) appointment still holds its slot", () => {
  const { st } = build([
    ["a", { name: "A", type: "walkin" }, T0 - 3 * MIN],
    ["b", { name: "B", type: "walkin" }, T0 - 2 * MIN],
    ["p", { name: "Appt", type: "appointment", scheduledAt: T0 + 15 * MIN, arrived: false }, T0 - 60 * MIN],
  ]);
  const f = Q.forecast(st, T0);
  // A at 0, then at 10:15 the appointment is due and goes before B
  assert.deepEqual(f.map((x) => x.token), ["W-001", "A-001", "W-002"]);
  assert.equal(f[2].waitMin, 30);
});

test("forecast: two counters halve the wait", () => {
  const { st } = build([
    ["a", { name: "A", type: "walkin" }, T0 - 4 * MIN],
    ["b", { name: "B", type: "walkin" }, T0 - 3 * MIN],
    ["c", { name: "C", type: "walkin" }, T0 - 2 * MIN],
    ["d", { name: "D", type: "walkin" }, T0 - 1 * MIN],
  ]);
  st.settings.counters = 2;
  assert.deepEqual(Q.forecast(st, T0).map((x) => x.waitMin), [0, 0, 15, 15]);
});

test("average learns from completed services after 3 samples", () => {
  let { st, c } = build([
    ["a", { name: "A", type: "walkin" }, T0 - 90 * MIN],
    ["b", { name: "B", type: "walkin" }, T0 - 80 * MIN],
    ["d", { name: "D", type: "walkin" }, T0 - 70 * MIN],
  ]);
  st = Q.updateCustomer(st, c.a.id, { status: "done", calledAt: T0 - 60 * MIN, finishedAt: T0 - 50 * MIN });
  assert.equal(Q.averageServiceMin(st), 15); // only 1 sample -> default
  st = Q.updateCustomer(st, c.b.id, { status: "done", calledAt: T0 - 50 * MIN, finishedAt: T0 - 40 * MIN });
  st = Q.updateCustomer(st, c.d.id, { status: "done", calledAt: T0 - 40 * MIN, finishedAt: T0 - 30 * MIN });
  assert.equal(Q.averageServiceMin(st), 10);
});

test("tokens are per type and reset on a new day", () => {
  let { st } = build([
    ["a", { name: "A", type: "walkin" }, T0],
    ["p", { name: "P", type: "appointment", scheduledAt: T0, arrived: true }, T0],
    ["b", { name: "B", type: "walkin" }, T0],
  ]);
  assert.deepEqual(st.customers.map((x) => x.token), ["W-001", "A-001", "W-002"]);
  st = Q.rolloverIfNewDay(st, T0 + 24 * 60 * MIN);
  assert.equal(st.customers.length, 0);
  assert.equal(st.seq.W, 0);
});

test("demo data builds a sensible queue", () => {
  const st = Q.seedDemo(T0);
  const f = Q.forecast(st, T0);
  assert.ok(f.length >= 5);
  assert.ok(f.every((x, i) => i === 0 || x.waitMin >= f[i - 1].waitMin));
});
