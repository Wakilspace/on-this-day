import "server-only";
import { redact } from "./secrets";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Calls an outside API from the server and returns { ok, status, data, log }.
// `log` is the Request Inspector entry: safe to send to the browser because
// secret query params are masked before it is built, and redact() runs over it again.
//
// timeoutMs: give up on a slow API instead of making the visitor wait (default 8 s).
// retries:   extra attempts after a network error, a timeout or a 5xx (default 0).
export async function callUpstream({
  api, url, secretParams = [], secretHeaders = {}, init = {}, as = "json", timeoutMs = 8000, retries = 0,
}) {
  const u = new URL(url);
  const shown = new URL(u);
  for (const p of secretParams) if (shown.searchParams.has(p)) shown.searchParams.set(p, "•••");

  const started = Date.now();
  const log = {
    api,
    method: init.method || "GET",
    url: decodeURI(shown.toString()),
    headers: Object.fromEntries(Object.keys(secretHeaders).map((h) => [h, "•••"])),
    status: null,
    ms: null,
    attempts: 0,
    keyLocation: secretParams.length ? `query: ${secretParams.join(", ")}` : Object.keys(secretHeaders).length ? `header: ${Object.keys(secretHeaders).join(", ")}` : "none",
  };

  let result;
  for (let attempt = 0; attempt <= retries; attempt++) {
    if (attempt > 0) await sleep(500);
    log.attempts = attempt + 1;
    result = await attemptOnce(api, u, init, secretHeaders, as, timeoutMs, log);
    if (!result.retryable) break;
  }
  log.ms = Date.now() - started;
  return { ok: result.ok, status: result.status, data: result.data, log: sanitize(log) };
}

async function attemptOnce(api, u, init, secretHeaders, as, timeoutMs, log) {
  try {
    const res = await fetch(u, {
      ...init,
      headers: { ...(init.headers || {}), ...secretHeaders },
      cache: "no-store",
      signal: AbortSignal.timeout(timeoutMs),
    });
    log.status = res.status;
    if (!res.ok) {
      // Never forward the upstream error body: some APIs echo your key back in it.
      const body = await res.text().catch(() => "");
      console.error(`[${api}] ${res.status}`, redact(body).slice(0, 300));
      return { ok: false, status: res.status, data: null, retryable: res.status >= 500 };
    }
    const data = as === "json" ? await res.json() : Buffer.from(await res.arrayBuffer());
    return { ok: true, status: res.status, data, retryable: false };
  } catch (err) {
    const timedOut = err?.name === "TimeoutError" || err?.name === "AbortError";
    log.status = timedOut ? "timeout" : "network error";
    console.error(`[${api}] ${timedOut ? `timed out after ${timeoutMs} ms` : "fetch failed:"}`, timedOut ? "" : redact(err?.message));
    return { ok: false, status: timedOut ? 504 : 502, data: null, retryable: true };
  }
}

function sanitize(obj) {
  return JSON.parse(redact(JSON.stringify(obj)));
}

// Friendly, key-free error message for the browser.
export function publicError(api, status) {
  if (status === 401 || status === 403) return `${api} rejected the server's key. Check it in your environment variables.`;
  if (status === 429) return `${api} rate limit hit. Try again in a minute.`;
  if (status === 404) return `${api} has nothing for that date.`;
  if (status === 504) return `${api} took too long to answer. Try again in a few minutes.`;
  if (typeof status === "number" && status >= 500) return `${api}'s own servers are down or slow right now (${status}). Try again in a few minutes.`;
  return `${api} request failed (${status}).`;
}
