import { NextResponse } from "next/server";
import { callUpstream, publicError } from "@/lib/upstream";
import { isIsoDate } from "@/lib/dates";

// GET /api/history?date=YYYY-MM-DD -> Wikipedia's "On this day" events for that month/day.
// This API needs no key. It still goes through the server so it shows up in the Inspector
// and so we can trim the large reply down to what the page needs.
export async function GET(req) {
  const date = req.nextUrl.searchParams.get("date");
  if (!isIsoDate(date)) return NextResponse.json({ error: "Bad date." }, { status: 400 });
  const [, mm, dd] = date.split("-");

  const r = await callUpstream({
    api: "Wikipedia On This Day",
    url: `https://en.wikipedia.org/api/rest_v1/feed/onthisday/selected/${mm}/${dd}`,
    // Wikimedia asks every client to identify itself.
    init: { headers: { "User-Agent": "OnThisDayLearningApp/1.0 (student project)" } },
  });
  if (!r.ok) return NextResponse.json({ error: publicError("Wikipedia", r.status), inspector: [r.log] }, { status: 502 });

  const events = (r.data?.selected || [])
    .sort((a, b) => a.year - b.year)
    .slice(0, 8)
    .map((e) => ({
      year: e.year,
      text: e.text,
      url: e.pages?.[0]?.content_urls?.desktop?.page || null,
    }));
  return NextResponse.json({ events, inspector: [r.log] });
}
