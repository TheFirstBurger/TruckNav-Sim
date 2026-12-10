import assert from "node:assert/strict";
import { formatDistance, laneGuidance, buildOverlayState, isUkLeftHandZone } from "./builder.ts";
import { sanitizeOverlayState } from "./overlayStateMain.ts";

let n = 0; const t = (name, fn) => { fn(); n++; console.log("  ok -", name); };

console.log("formatDistance");
t("metric close -> meters rounded to 10", () => assert.deepEqual(formatDistance(0.347, "metric"), { value: "350", unit: "m" }));
t("metric 1.234 km", () => assert.deepEqual(formatDistance(1.234, "metric"), { value: "1.2", unit: "km" }));
t("metric >=10 km no decimals", () => assert.deepEqual(formatDistance(42.4, "metric"), { value: "42", unit: "km" }));
t("imperial close -> feet rounded to 50", () => assert.deepEqual(formatDistance(0.1, "imperial"), { value: "350", unit: "ft" }));
t("imperial 2 km -> 1.2 mi", () => assert.deepEqual(formatDistance(2, "imperial"), { value: "1.2", unit: "mi" }));
t("garbage (NaN/negative) -> 0 m", () => { assert.deepEqual(formatDistance(NaN, "metric"), { value: "0", unit: "m" }); assert.deepEqual(formatDistance(-5, "metric"), { value: "0", unit: "m" }); });

console.log("laneGuidance");
t("right turn -> rightmost lane", () => assert.deepEqual(laneGuidance("right", 0.5, false), { count: 3, active: [2], approx: true }));
t("slight-left -> leftmost lane", () => assert.deepEqual(laneGuidance("slight-left", 0.5, false), { count: 3, active: [0], approx: true }));
t("exit-highway, right-hand traffic -> right", () => assert.deepEqual(laneGuidance("exit-highway", 1, false).active, [2]));
t("exit-highway, UK left-hand traffic -> left", () => assert.deepEqual(laneGuidance("exit-highway", 1, true).active, [0]));
t("too far away -> no strip", () => assert.equal(laneGuidance("right", 5, false), null));
t("straight / roundabout -> no strip", () => { assert.equal(laneGuidance("straight", 0.2, false), null); assert.equal(laneGuidance("roundabout", 0.2, false), null); });
t("UK zone detection", () => { assert.equal(isUkLeftHandZone(-40000, -8000), true); assert.equal(isUkLeftHandZone(1000, 1000), false); });

console.log("buildOverlayState");
const base = { navigating: true, stepType: "exit-highway", instruction: "Take the exit", distanceKm: 0.8, leftHandTraffic: false, truckSpeedKmh: 82.4, speedLimitKmh: 90, units: "metric" };
t("full state", () => { const s = buildOverlayState(base); assert.equal(s.distance, "800"); assert.equal(s.speed, 82); assert.equal(s.speedLimit, 90); assert.deepEqual(s.lane.active, [2]); });
t("imperial speeds converted", () => { const s = buildOverlayState({ ...base, units: "imperial" }); assert.equal(s.speed, 51); assert.equal(s.speedLimit, 56); assert.equal(s.speedUnit, "mph"); });
t("no speed limit -> null", () => assert.equal(buildOverlayState({ ...base, speedLimitKmh: 0 }).speedLimit, null));
t("not navigating hides maneuver but keeps speed", () => { const s = buildOverlayState({ ...base, navigating: false }); assert.equal(s.stepType, null); assert.equal(s.lane, null); assert.equal(s.instruction, ""); assert.equal(s.speed, 82); });
t("exitCount only for roundabouts", () => { assert.equal(buildOverlayState({ ...base, stepType: "roundabout", exitCount: 2 }).exitCount, 2); assert.equal(buildOverlayState({ ...base, exitCount: 2 }).exitCount, null); });

console.log("sanitizeOverlayState (untrusted IPC input)");
t("round-trips a valid state", () => { const s = buildOverlayState(base); assert.deepEqual(sanitizeOverlayState(s), s); });
t("rejects non-objects", () => { for (const bad of [null, undefined, 5, "x", []]) { const r = sanitizeOverlayState(bad); assert.ok(r === null || r.navigating === false); } });
t("drops unknown fields / HTML payloads in unknown step type", () => { const r = sanitizeOverlayState({ ...base, stepType: "<img src=x onerror=alert(1)>", evil: "x" }); assert.equal(r.stepType, null); assert.equal("evil" in r, false); });
t("truncates long strings", () => assert.equal(sanitizeOverlayState({ ...base, instruction: "A".repeat(10_000) }).instruction.length, 64));
t("clamps numbers, rejects NaN/Infinity", () => { const r = sanitizeOverlayState({ ...base, speed: 1e12, speedLimit: NaN }); assert.equal(r.speed, 999); assert.equal(r.speedLimit, null); });
t("bad lane data is bounded", () => { const r = sanitizeOverlayState({ ...base, lane: { count: 9999, active: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10], approx: true } }); assert.equal(r.lane.count, 8); assert.ok(r.lane.active.length <= 8); assert.ok(r.lane.active.every((a) => a >= 0 && a < 8)); });
console.log(`\n${n} tests passed`);
