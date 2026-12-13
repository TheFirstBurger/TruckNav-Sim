import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { resolveMapPath, isAllowedDownloadUrl, isTrustedHost, checkMutationRequest } from "./mapSecurity.ts";

let n = 0; const t = (name, fn) => { fn(); n++; console.log("  ok -", name); };
const mapsDir = path.resolve("/tmp/trucknav-test/maps");

console.log("legitimate values used by the real app must keep working");
const vue = fs.readFileSync(process.env.ROOT + "/app/components/layouts/gameManager.vue", "utf8");
const ids = [...new Set([...vue.matchAll(/\bid:\s*"([^"]+)"/g)].map((m) => m[1]))];
const files = [...new Set([...vue.matchAll(/getModUrls\(\s*"([^"]+)"\s*\)/g)].map((m) => m[1]))];
t(`found ${ids.length} map ids and ${files.length} archive names in gameManager.vue`, () => assert.ok(ids.length >= 10 && files.length >= 5));
for (const id of [...ids, "ets2", "ats", "none"]) t(`map id accepted: ${id}`, () => assert.equal(resolveMapPath(mapsDir, id), path.join(mapsDir, id)));
for (const f of files) for (const host of ["https://trucknavapp.com/", "https://github.com/Rares-Muntean/TruckNav-Maps/releases/download/map-assets/"])
  t(`download url accepted: ${host.slice(8, 30)}…/${f}`, () => assert.equal(isAllowedDownloadUrl(host + f), true));
t("vanilla url template with ${game}.zip", () => assert.equal(isAllowedDownloadUrl("https://trucknavapp.com/ets2.zip"), true));

console.log("map id attacks refused");
for (const bad of ["..", "../x", "..\\x", "..\\..\\AppData\\Roaming\\Microsoft\\Windows\\Start Menu\\Programs\\Startup\\x", "a/b", "a\\b", "/etc/passwd", "C:\\Windows", "C:", ".", "", " ", "x".repeat(65), "ets2.zip", ".hidden", "%2e%2e", "a\0b", null, undefined, 5, {}, ["ets2"]])
  t(`rejected: ${JSON.stringify(bad)?.slice(0, 50)}`, () => assert.equal(resolveMapPath(mapsDir, bad), null));

console.log("download url attacks refused");
for (const bad of ["http://trucknavapp.com/ets2.zip", "https://evil.test/ets2.zip", "https://github.com.evil.test/x.zip", "https://evilgithub.com/x.zip", "https://trucknavapp.com@evil.test/x.zip", "https://user:pw@github.com/x.zip", "file:///C:/Windows/win.ini", "ftp://github.com/x", "https://127.0.0.1/x.zip", "https://169.254.169.254/latest/meta-data", "javascript:alert(1)", "//github.com/x", "", null, 7])
  t(`rejected: ${String(bad).slice(0, 55)}`, () => assert.equal(isAllowedDownloadUrl(bad), false));

console.log("who may change state");
const PC = "DESKTOP-ABC";
t("phone on LAN, same-origin page -> allowed", () => assert.deepEqual(checkMutationRequest({ host: "192.168.1.50:8628", origin: "http://192.168.1.50:8628", "sec-fetch-site": "same-origin" }, PC), { ok: true }));
t("localhost web page -> allowed", () => assert.equal(checkMutationRequest({ host: "localhost:8628", origin: "http://localhost:8628" }, PC).ok, true));
t("typing the PC name in the phone browser -> allowed", () => assert.equal(checkMutationRequest({ host: "desktop-abc:8628", origin: "http://desktop-abc:8628" }, PC).ok, true));
t("non-browser tool (no Origin) -> allowed (inputs still validated)", () => assert.equal(checkMutationRequest({ host: "192.168.1.50:8628" }, PC).ok, true));
t("malicious website posting to your PC -> BLOCKED", () => assert.equal(checkMutationRequest({ host: "192.168.1.50:8628", origin: "https://evil.example", "sec-fetch-site": "cross-site" }, PC).ok, false));
t("cross-origin without sec-fetch header -> BLOCKED", () => assert.equal(checkMutationRequest({ host: "127.0.0.1:8628", origin: "https://evil.example" }, PC).ok, false));
t("DNS rebinding (Origin == Host but a real domain) -> BLOCKED", () => assert.equal(checkMutationRequest({ host: "evil.example:8628", origin: "http://evil.example:8628" }, PC).ok, false));
t("missing Host -> BLOCKED", () => assert.equal(checkMutationRequest({ origin: "http://x" }, PC).ok, false));
t("IPv6 literal host allowed", () => assert.equal(isTrustedHost("[::1]:8628", PC), true));
t("dev server origin only when explicitly allowed", () => { const h = { host: "localhost:8628", origin: "http://localhost:3000" }; assert.equal(checkMutationRequest(h, PC).ok, false); assert.equal(checkMutationRequest(h, PC, ["http://localhost:3000"]).ok, true); });
console.log(`\n${n} map-security checks passed`);
