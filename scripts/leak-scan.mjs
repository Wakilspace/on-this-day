// Leak hunt. Usage:
//   npm run leak-scan                      -> scans the built browser bundle in .next/static
//   npm run leak-scan -- https://your.app  -> also scans a running site: HTML, JS, API replies and error replies
// Keys are read from .env.local (or the environment) and are never printed.
import fs from "node:fs";
import path from "node:path";

const NAMES = ["NASA_API_KEY", "GUARDIAN_API_KEY", "ELEVENLABS_API_KEY"];
const env = { ...process.env };
if (fs.existsSync(".env.local")) {
  for (const line of fs.readFileSync(".env.local", "utf8").split("\n")) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m) env[m[1]] ??= m[2].replace(/^['"]|['"]$/g, "");
  }
}
const keys = NAMES.map((n) => [n, env[n]]).filter(([, v]) => v && v.length >= 6);
if (!keys.length) { console.error("No keys found in .env.local or the environment, nothing to look for."); process.exit(2); }
console.log(`Looking for ${keys.length} key(s): ${keys.map(([n]) => n).join(", ")}\n`);

let leaks = 0, scanned = 0;
const check = (where, text) => {
  scanned++;
  for (const [name, val] of keys) if (text.includes(val)) { leaks++; console.log(`  ❌ ${name} found in ${where}`); }
};

// 1) Every file shipped to browsers, plus a sanity check that no key is exposed via NEXT_PUBLIC_.
for (const n of Object.keys(env)) if (n.startsWith("NEXT_PUBLIC_") && /KEY|SECRET|TOKEN/i.test(n)) { leaks++; console.log(`  ❌ ${n} is NEXT_PUBLIC_, so it is baked into the browser bundle`); }
const walk = (d) => fs.existsSync(d) ? fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]) : [];
const staticFiles = walk(".next/static");
if (!staticFiles.length) console.log("  (no .next/static yet, run `npm run build` first)");
for (const f of staticFiles) check(f, fs.readFileSync(f, "utf8"));
for (const f of walk(".next/server/app").filter((f) => /\.(html|rsc|body)$/.test(f))) check(f, fs.readFileSync(f, "utf8"));
console.log(`Bundle: scanned ${scanned} files`);

// 2) A running site, including the replies it sends when things go wrong.
const base = process.argv[2];
if (base) {
  const get = async (p, init) => {
    const r = await fetch(new URL(p, base), init);
    const headers = [...r.headers].map(([k, v]) => `${k}: ${v}`).join("\n");
    const body = (r.headers.get("content-type") || "").includes("audio") ? "" : await r.text();
    check(`${init?.method || "GET"} ${p} (${r.status})`, headers + "\n" + body);
    return body;
  };
  const html = await get("/");
  for (const src of [...html.matchAll(/src="([^"]+\.js[^"]*)"/g)].map((m) => m[1])) await get(src);
  const d = new Date(Date.now() - 864e5 * 3).toISOString().slice(0, 10);
  for (const p of [`/api/apod?date=${d}`, `/api/guardian?date=${d}&yearsBack=10`, `/api/history?date=${d}`, "/api/voice",
    "/api/apod?date=nope", "/api/apod?date=1990-01-01", "/api/guardian?date=2020-01-01&yearsBack=999", "/api/guardian?date=2000-01-01&yearsBack=20", "/api/does-not-exist"]) await get(p);
  await get("/api/voice", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{bad json" });
  console.log(`Live site: checked ${base}`);
}

console.log(leaks ? `\n❌ ${leaks} leak(s) found. Fix them before you publish.` : `\n✅ No keys found in ${scanned} files/replies.`);
process.exit(leaks ? 1 : 0);
