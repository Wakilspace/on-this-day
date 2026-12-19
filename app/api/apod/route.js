import { NextResponse } from "next/server";
import { getKey } from "@/lib/secrets";
import { callUpstream, publicError } from "@/lib/upstream";
import { isIsoDate, APOD_START, todayInNewYork } from "@/lib/dates";

// Successful APOD replies by date. A past day's picture never changes, so we keep it
// in memory and skip NASA next time. (On Vercel each server instance has its own copy;
// the Cache-Control header below lets Vercel's CDN cache it for everyone as well.)
const cache = new Map();
const CACHE_MAX = 200;
const CDN_CACHE = "public, s-maxage=86400, stale-while-revalidate=604800";

// While APOD is down, remember backup pictures for 10 minutes and skip APOD for 2 minutes
// after a failure, so visitors don't each wait for the same timeouts.
const backupCache = new Map();
const BACKUP_TTL = 10 * 60 * 1000;
const DOWN_PAUSE = 2 * 60 * 1000;
let apodDownUntil = 0;

const cacheHop = (date, note) => ({ api: "Server cache", method: "GET", url: `apod:${date}`, headers: {}, status: "cache hit", ms: 0, attempts: 0, keyLocation: "none", note });

// GET /api/apod?date=YYYY-MM-DD  -> NASA Astronomy Picture of the Day, minus the key.
// If APOD is down, falls back to the keyless NASA Image and Video Library.
export async function GET(req) {
  const requested = req.nextUrl.searchParams.get("date");
  if (!isIsoDate(requested) || requested < APOD_START) {
    return NextResponse.json({ error: `Pick a date on or after ${APOD_START}.` }, { status: 400 });
  }
  const nyToday = todayInNewYork();
  const date = requested > nyToday ? nyToday : requested;
  const adjustedFrom = date !== requested ? requested : undefined;

  if (cache.has(date)) {
    return NextResponse.json({ apod: cache.get(date), usedDate: date, adjustedFrom, inspector: [cacheHop(date, "NASA not called")] }, { headers: { "Cache-Control": CDN_CACHE } });
  }
  const recent = backupCache.get(date);
  if (recent && Date.now() - recent.at < BACKUP_TTL) {
    return NextResponse.json({ apod: recent.apod, usedDate: date, adjustedFrom, inspector: [cacheHop(date, "backup picture from a few minutes ago, NASA not called")] }, { headers: { "Cache-Control": "no-store" } });
  }

  let r;
  if (Date.now() < apodDownUntil) {
    // APOD just failed for someone else: don't make this visitor wait 16 s for the same outcome.
    r = { ok: false, status: 503, log: { api: "NASA APOD", method: "GET", url: "https://api.nasa.gov/planetary/apod", headers: {}, status: "skipped", ms: 0, attempts: 0, keyLocation: "query: api_key", note: "failed in the last 2 minutes, not called" } };
  } else {
    const url = new URL("https://api.nasa.gov/planetary/apod");
    url.searchParams.set("date", date);
    url.searchParams.set("thumbs", "true");
    url.searchParams.set("api_key", getKey("NASA_API_KEY") || "DEMO_KEY");
    r = await callUpstream({ api: "NASA APOD", url, secretParams: ["api_key"], timeoutMs: 8000, retries: 1 });
    if (!r.ok && r.status >= 500) apodDownUntil = Date.now() + DOWN_PAUSE;
  }

  if (r.ok) {
    // Send only the fields the page needs (an allow-list, never the raw upstream reply).
    const d = r.data;
    const apod = {
      date: d.date,
      title: d.title,
      explanation: d.explanation,
      mediaType: d.media_type,
      image: d.media_type === "image" ? d.url : d.thumbnail_url || null,
      link: d.hdurl || d.url,
      credit: d.copyright?.trim() || "NASA",
      source: "NASA APOD",
    };
    remember(date, apod);
    return NextResponse.json({ apod, usedDate: date, adjustedFrom, inspector: [r.log] }, { headers: { "Cache-Control": CDN_CACHE } });
  }

  // A 4xx (bad key, rate limit) is our problem to fix, so report it rather than hide it.
  // A 5xx, timeout or network error is NASA's outage: try the backup library.
  const upstreamDown = typeof r.status !== "number" || r.status >= 500;
  if (upstreamDown) {
    const b = await backup(date);
    if (b.apod) {
      // Kept only briefly and not CDN-cached: once NASA recovers we want the real APOD again.
      if (backupCache.size >= CACHE_MAX) backupCache.delete(backupCache.keys().next().value);
      backupCache.set(date, { apod: b.apod, at: Date.now() });
      return NextResponse.json({ apod: b.apod, usedDate: date, adjustedFrom, inspector: [r.log, ...b.logs] }, { headers: { "Cache-Control": "no-store" } });
    }
    return NextResponse.json({ error: publicError("NASA", r.status), inspector: [r.log, ...b.logs] }, { status: 502 });
  }
  return NextResponse.json({ error: publicError("NASA", r.status), inspector: [r.log] }, { status: 502 });
}

function remember(date, apod) {
  if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value); // drop the oldest
  cache.set(date, apod);
}

// NASA Image and Video Library: no key needed. Picks a topic and a picture by day,
// first from the same year, then from any year.
async function backup(date) {
  const [y, m, d] = date.split("-").map(Number);
  const dayNum = Math.floor(Date.UTC(y, m - 1, d) / 864e5);
  const topic = ["galaxy", "nebula", "planet"][dayNum % 3];
  const logs = [];

  for (const withYear of [true, false]) {
    const url = new URL("https://images-api.nasa.gov/search");
    url.searchParams.set("q", topic);
    url.searchParams.set("media_type", "image");
    if (withYear) {
      url.searchParams.set("year_start", String(y));
      url.searchParams.set("year_end", String(y));
    }
    const r = await callUpstream({ api: "NASA Image Library (backup)", url, timeoutMs: 8000 });
    logs.push(r.log);
    if (!r.ok) return { apod: null, logs };
    const items = (r.data?.collection?.items || []).filter((i) => i.data?.[0] && i.links?.[0]?.href);
    if (!items.length) continue;
    const item = items[dayNum % Math.min(items.length, 20)];
    const meta = item.data[0];
    const desc = String(meta.description || "").replace(/<[^>]*>/g, "").trim();
    return {
      logs,
      apod: {
        date: (meta.date_created || "").slice(0, 10),
        title: meta.title,
        explanation: desc.length > 700 ? desc.slice(0, 700) + "…" : desc,
        mediaType: "image",
        image: item.links[0].href,
        link: `https://images.nasa.gov/details/${encodeURIComponent(meta.nasa_id)}`,
        credit: meta.photographer || meta.center || "NASA",
        source: "NASA Image Library (backup)",
      },
    };
  }
  return { apod: null, logs };
}
