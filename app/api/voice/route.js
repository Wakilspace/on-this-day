import { NextResponse } from "next/server";
import { getKey } from "@/lib/secrets";
import { callUpstream, publicError } from "@/lib/upstream";

// GET  /api/voice  -> { enabled } so the page knows whether to show the button (never the key itself).
export async function GET() {
  return NextResponse.json({ enabled: Boolean(getKey("ELEVENLABS_API_KEY")) });
}

// POST /api/voice { text } -> audio/mpeg narrated by ElevenLabs.
export async function POST(req) {
  const key = getKey("ELEVENLABS_API_KEY");
  if (!key) return NextResponse.json({ error: "Voice is not set up on this server." }, { status: 501 });

  const { text } = await req.json().catch(() => ({}));
  if (typeof text !== "string" || !text.trim()) return NextResponse.json({ error: "No text." }, { status: 400 });
  // Cap the length so strangers can't burn your voice quota with huge requests.
  const clipped = text.slice(0, 600);

  const voice = encodeURIComponent(process.env.ELEVENLABS_VOICE_ID || "JBFqnCBsd6RMkjVDRZzb");
  const r = await callUpstream({
    api: "ElevenLabs TTS",
    url: `https://api.elevenlabs.io/v1/text-to-speech/${voice}?output_format=mp3_44100_128`,
    secretHeaders: { "xi-api-key": key },
    init: {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: clipped, model_id: "eleven_flash_v2_5" }),
    },
    as: "binary",
  });
  if (!r.ok) return NextResponse.json({ error: publicError("ElevenLabs", r.status), inspector: [r.log] }, { status: 502 });

  return new NextResponse(r.data, {
    headers: {
      "Content-Type": "audio/mpeg",
      // The Inspector entry rides along in a header (already masked).
      "X-Inspector": Buffer.from(JSON.stringify(r.log)).toString("base64"),
    },
  });
}
