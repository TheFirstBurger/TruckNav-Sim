import assert from "node:assert/strict";
const dir = process.argv[2];
const results = [];
let n = 0;

const E = (to, weight, roadTier, extra = {}) => ({
  to, weight, hIn: 0, hOut: 0, isFerry: false, requiredDlc: 0,
  startIndex: 0, pointCount: 2, maneuverType: 0, exitNumber: 0, roadTier, ...extra,
});

// Straight-line east. Node ids -> [lng, lat]. Weights are game-space meters.
// A(1) --hwy--> B(2) --hwy--> C(3, bump) --hwy--> D(4) --hwy--> E(5)
//                 B --local--> X(6) --local--> D   (shortcut)
async function run(label, hwyLoopHalf, localHalf, mode) {
  const { calculateRoute } = await import(`${dir}/algorithm.ts?fresh=${n++}`); // fresh module => fresh caches
  const coords = new Map([
    [1, [0, 0]], [2, [0.1, 0]], [3, [0.275, 0.05]], [4, [0.45, 0]], [5, [0.55, 0]], [6, [0.275, 0]],
  ]);
  const adj = new Map([
    [1, [E(2, 600, 3)]],
    [2, [E(3, hwyLoopHalf, 3), E(6, localHalf, 0)]],
    [3, [E(4, hwyLoopHalf, 3)]],
    [6, [E(4, localHalf, 0)]],
    [4, [E(5, 600, 3)]],
    [5, []],
  ]);
  const r = calculateRoute(1, new Set([5]), null, adj, coords, "road", [], [0.55, 0], mode);
  const via = r?.nodeSequence.includes(6) ? "LOCAL shortcut (leaves highway)" : r?.nodeSequence.includes(3) ? "HIGHWAY" : "no route";
  results.push({ label, mode, via });
  console.log(`${label.padEnd(58)} mode=${String(mode).padEnd(8)} -> ${via}   [${r?.nodeSequence.join(">")}]`);
}

console.log("Highway B->D = 3200m, local B->D = 2200m (31% shorter by distance)");
for (const m of ["best", "shortest"]) await run("30% shorter local shortcut", 1600, 1100, m);
console.log("\nHighway B->D = 8000m (big loop), local B->D = 2200m (72% shorter)");
for (const m of ["best", "shortest"]) await run("shortcut is MUCH shorter (should still be taken)", 4000, 1100, m);

// ---- assertions (the actual regression test) ----
const pick = (label, mode) => results.find((r) => r.label === label && r.mode === mode).via;
assert.match(pick("30% shorter local shortcut", "best"), /HIGHWAY/, "best mode must stay on the highway when the shortcut is only ~30% shorter");
assert.match(pick("30% shorter local shortcut", "shortest"), /LOCAL/, "shortest mode is distance-based and may leave the highway");
assert.match(pick("shortcut is MUCH shorter (should still be taken)", "best"), /LOCAL/, "best mode must still take a genuinely much shorter shortcut");
console.log("\nrouting assertions passed");
