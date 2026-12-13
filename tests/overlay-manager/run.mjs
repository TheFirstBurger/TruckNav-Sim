import assert from "node:assert/strict";
import fs from "node:fs";
import { calls, app, BrowserWindow } from "electron";
// Mirror of electron/src/index.ts: app.on("browser-window-created") -> close just hides.
app.on("browser-window-created", (_e, window) => {
  window.on("close", (event) => { if (!app.isQuitting) { event.preventDefault(); window.hide(); } });
});
const ov = await import("./overlay.ts");
const mainWC = { id: "main", sent: [], send(ch, d) { this.sent.push([ch, d]); }, isDestroyed: () => false };
const main = { webContents: mainWC, isDestroyed: () => false };
const logText = () => { try { return fs.readFileSync(app.getPath() + "/overlay.log", "utf8"); } catch { return ""; } };
const sleep = (ms) => new Promise((res) => setTimeout(res, ms));
let n = 0; const ok = (m) => console.log(`  ok - ${m}`, ++n && "");

ov.initOverlay({ url: "http://127.0.0.1:8628", preloadPath: "/app/build/src/overlay-preload.js", getMainWindow: () => main });
assert.equal(calls.windows.length, 0); ok("overlay is off by default (no window yet)");
assert.deepEqual([...calls.shortcuts.keys()].sort(), ["CommandOrControl+Alt+-", "CommandOrControl+Alt+L", "CommandOrControl+Alt+O", "CommandOrControl+Alt+Plus"]); ok("all 4 global shortcuts registered");

// 1) user presses Ctrl+Alt+O
calls.shortcuts.get("CommandOrControl+Alt+O")();
assert.equal(calls.windows.length, 1); const w = calls.windows[0];
const lastSettingsPush = () => mainWC.sent.filter((s) => s[0] === "settings-updated").at(-1)?.[1];
assert.equal(lastSettingsPush().overlayEnabled, true); ok("hotkey ON notifies the app window (switches can sync: overlayEnabled=true)");
assert.equal(w.loadedUrl, "http://127.0.0.1:8628/overlay/index.html"); ok("hotkey creates window and loads a VALID url (" + w.loadedUrl + ")");
assert.ok(!w.loadedUrl.includes("undefined"));
const o = w.opts;
assert.deepEqual([o.frame, o.transparent, o.alwaysOnTop, o.focusable, o.skipTaskbar, o.show], [false, true, true, false, true, false]); ok("window options: frameless, transparent, always-on-top, non-focusable, hidden until loaded");
assert.equal(o.webPreferences.sandbox, true); assert.equal(o.webPreferences.contextIsolation, true); assert.equal(o.webPreferences.nodeIntegration, false); assert.equal(o.webPreferences.partition, "overlay"); ok("secure webPreferences + isolated session");
assert.ok(w.log.some((l) => l[0] === "setAlwaysOnTop" && l[2] === "screen-saver")); ok("uses screen-saver level (above borderless game)");

// 2) state arrives from the map BEFORE the page finished loading, then the page loads
const state = { navigating: true, stepType: "exit-highway", exitCount: null, instruction: "Take exit", distance: "800", distanceUnit: "m", lane: { count: 3, active: [2], approx: true }, speed: 82, speedLimit: 90, speedUnit: "km/h" };
calls.ipc.emit("overlay-state", { sender: { id: "attacker" } }, state);
assert.equal(w.wc.sent.length, 0); ok("state from a non-main sender is ignored");
calls.ipc.emit("overlay-state", { sender: mainWC }, state);
w.loaded = false; assert.equal(w.wc.sent.length, 0); ok("state during page load is held, not lost");
w.loaded = true; w.wc.emit("did-finish-load");
assert.ok(w.log.some((l) => l[0] === "showInactive")); ok("window is shown (without stealing focus) once the page loads");
const sentOnLoad = w.wc.sent.map((s) => s[0]);
assert.ok(sentOnLoad.includes("overlay-state") && sentOnLoad.includes("overlay-locked")); ok("cached state + lock flag delivered on load");
assert.deepEqual(w.wc.sent.find((s) => s[0] === "overlay-state")[1].lane.active, [2]);
assert.ok(w.log.some((l) => l[0] === "setIgnoreMouseEvents" && l[1] === true)); ok("starts locked: click-through");
assert.ok(w.log.filter((l) => l[0] === "setIgnoreMouseEvents").every((l) => l.length === 2)); ok("no `forward` option (no system-wide mouse watching)");

// 3) live update + sanitizer
await sleep(260);
w.wc.sent.length = 0;
calls.ipc.emit("overlay-state", { sender: mainWC }, { ...state, speed: 1e9, instruction: "x".repeat(500) });
const live = w.wc.sent[0][1]; assert.equal(live.speed, 999); assert.equal(live.instruction.length, 64); ok("live updates forwarded and sanitized");

// 3b) rate limiting in the main process: a burst becomes <= 2 sends and the LAST value wins
await sleep(260); w.wc.sent.length = 0;
for (let i = 1; i <= 40; i++) calls.ipc.emit("overlay-state", { sender: mainWC }, { ...state, speed: i });
const immediate = w.wc.sent.filter((s) => s[0] === "overlay-state").length;
assert.equal(immediate, 1); ok("burst of 40 updates: 1 sent immediately");
await sleep(300);
const afterBurst = w.wc.sent.filter((s) => s[0] === "overlay-state");
assert.equal(afterBurst.length, 2); assert.equal(afterBurst.at(-1)[1].speed, 40); ok("burst of 40 updates: 2 sends total, final value (40) delivered");

// 4) lock toggle, then hotkey again closes the overlay
calls.shortcuts.get("CommandOrControl+Alt+L")();
assert.ok(w.wc.sent.some((s) => s[0] === "overlay-locked" && s[1] === false)); ok("Ctrl+Alt+L unlocks (page told to show drag mode)");
calls.shortcuts.get("CommandOrControl+Alt+O")();
assert.equal(w.isVisibleNow(), false); ok("hotkey again hides the overlay");
assert.equal(lastSettingsPush().overlayEnabled, false); ok("hotkey OFF notifies the app window (overlayEnabled=false)");

// 4b) REGRESSION: pressing the hotkey AGAIN must bring it back (a new, visible window)
calls.shortcuts.get("CommandOrControl+Alt+O")();
const w2 = calls.windows[calls.windows.length - 1];
assert.notEqual(w2, w, "a fresh window must be created");
assert.equal(w2.loadedUrl, "http://127.0.0.1:8628/overlay/index.html");
w2.loaded = true; w2.wc.emit("did-finish-load");
assert.ok(w2.log.some((l) => l[0] === "showInactive")); ok("hotkey a 3rd time brings the overlay BACK and shows it");
assert.ok(w2.wc.sent.some((s) => s[0] === "overlay-state")); ok("re-opened overlay immediately receives the last known state");
calls.shortcuts.get("CommandOrControl+Alt+O")();
calls.shortcuts.get("CommandOrControl+Alt+O")();
assert.equal(calls.windows.filter((x) => x.isVisibleNow()).length, 1); ok("toggling repeatedly never leaves stray windows (exactly 1 visible)");

// 5) the log exists and records the story
const lg = logText(); assert.match(lg, /creating overlay window, loading http:\/\/127\.0\.0\.1:8628\/overlay\/index\.html/); assert.match(lg, /first state received/); assert.match(lg, /page loaded/); assert.match(lg, /state ignored: sender is not the main window/); ok("diagnostic log records init, load, first state, rejected sender");
console.log(`\n${n} overlay-manager checks passed`);
