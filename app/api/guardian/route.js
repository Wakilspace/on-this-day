import { NextResponse } from "next/server";
import { getKey } from "@/lib/secrets";
import { callUpstream, publicError } from "@/lib/upstream";
import { isIsoDate } from "@/lib/dates";

const GUARDIAN_START = 1999; // the Guardian's online archive is reliable from about 1999

// GET /api/guardian?date=YYYY-MM-DD&yearsBack=10
// -> Top Guardian stories from the same day, `yearsBack` years earlier.
export async function GET(req) {
  const date = req.nextUrl.searchParams.get("date");
  const yearsBack = Number(req.nextUrl.searchParams.get("yearsBack") ?? 10);
  if (!isIsoDate(date) || !Number.isInteger(yearsBack) || yearsBack < 0 || yearsBack > 30) {
    return NextResponse.json({ error: "Bad date or yearsBack (0-30)." }, { status: 400 });
  }
  if (!getKey("GUARDIAN_API_KEY")) {
    return NextResponse.json({ error: "Server has no GUARDIAN_API_KEY set." }, { status: 500 });
  }

  let [y, m, d] = date.split("-").map(Number);
  y -= yearsBack;
  if (y < GUARDIAN_START) {
    return NextResponse.json({ error: `The Guardian archive starts around ${GUARDIAN_START}. Pick fewer years back.` }, { status: 400 });
  }
  if (m === 2 && d === 29 && !(y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0))) d = 28;
  const day = `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;

  const url = new URL("https://content.guardianapis.com/search");
  url.searchParams.set("from-date", day);
  url.searchParams.set("to-date", day);
  url.searchParams.set("type", "article");
  url.searchParams.set("order-by", "relevance");
  url.searchParams.set("show-fields", "trailText,thumbnail");
  url.searchParams.set("page-size", "8");
  url.searchParams.set("api-key", getKey("GUARDIAN_API_KEY"));

  const r = await callUpstream({ api: "Guardian Content API", url, secretParams: ["api-key"] });
  if (!r.ok) return NextResponse.json({ error: publicError("The Guardian", r.status), inspector: [r.log] }, { status: 502 });

  const results = r.data?.response?.results || [];
  return NextResponse.json({
    paperDate: day,
    headlines: results.map((a) => ({
      headline: a.webTitle,
      abstract: stripTags(a.fields?.trailText || ""),
      url: a.webUrl,
      section: a.sectionName || "",
      thumbnail: a.fields?.thumbnail || null,
    })),
    inspector: [r.log],
  });
}

const stripTags = (s) => s.replace(/<[^>]*>/g, "").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;/g, "'").trim();
