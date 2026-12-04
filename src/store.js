// Storage + cross-tab sync. The staff screen and the waiting-room screen
// read the same localStorage key, and the "storage" event keeps them in step.
import { createState, rolloverIfNewDay, seedDemo, DEFAULT_SETTINGS } from "./queue.js";

const KEY = "queuewise.v1";

export function load() {
  let st;
  try {
    const raw = localStorage.getItem(KEY);
    st = raw ? JSON.parse(raw) : null;
  } catch {
    st = null;
  }
  if (!st) {
    // First visit: show something useful instead of an empty screen.
    st = seedDemo(Date.now());
    save(st);
  }
  st.settings = { ...DEFAULT_SETTINGS, ...(st.settings || {}) };
  const rolled = rolloverIfNewDay(st, Date.now());
  if (rolled !== st) save(rolled);
  return rolled;
}

export function save(st) {
  try {
    localStorage.setItem(KEY, JSON.stringify(st));
  } catch {
    /* private mode etc. - the app still works for this tab */
  }
}

export function onExternalChange(cb) {
  window.addEventListener("storage", (e) => {
    if (e.key === KEY) cb(load());
  });
}

export function resetEmpty(settings) {
  const st = createState();
  st.settings = { ...settings };
  save(st);
  return st;
}

export function resetDemo() {
  const st = seedDemo(Date.now());
  save(st);
  return st;
}
