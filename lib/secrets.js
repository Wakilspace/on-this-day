import "server-only"; // build fails if a browser component ever imports this file

// Every secret the server holds. Used to read keys AND to scrub them from anything we send out.
const SECRET_NAMES = ["NASA_API_KEY", "GUARDIAN_API_KEY", "ELEVENLABS_API_KEY"];

export function getKey(name) {
  return process.env[name] || "";
}

export function allSecrets() {
  return SECRET_NAMES.map((n) => process.env[n]).filter((v) => v && v.length >= 6);
}

// Replace any secret value found in a string with dots. Last line of defence for logs and errors.
export function redact(text) {
  let out = String(text ?? "");
  for (const s of allSecrets()) out = out.split(s).join("•••");
  return out;
}

export function containsSecret(text) {
  const t = String(text ?? "");
  return allSecrets().some((s) => t.includes(s));
}
