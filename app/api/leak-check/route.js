import { NextResponse } from "next/server";
import { containsSecret, allSecrets } from "@/lib/secrets";

// POST /api/leak-check  body: everything the browser has received (page HTML, scripts, API replies).
// The server compares it against its real keys and answers only yes/no, so the check itself leaks nothing.
export async function POST(req) {
  const text = await req.text();
  return NextResponse.json({
    keysChecked: allSecrets().length,
    bytesScanned: text.length,
    leakFound: containsSecret(text),
  });
}
