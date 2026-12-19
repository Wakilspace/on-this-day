# On This Day: sky & headlines

Pick a date. The app shows NASA's Astronomy Picture of the Day for that date, the top
Guardian stories from the same day 0 to 25 years earlier, and Wikipedia's "on this day"
history events. An AI voice (ElevenLabs) can read it all aloud. A **Request Inspector** shows every call, and a
**leak check** proves no API key reached your browser.

## How the keys stay secret

```
Browser ──▶ /api/apod, /api/guardian, /api/history, /api/voice   (your Vercel server)
                │  reads NASA_API_KEY, GUARDIAN_API_KEY, ELEVENLABS_API_KEY from env vars
                ▼
   api.nasa.gov · content.guardianapis.com · en.wikipedia.org (no key) · api.elevenlabs.io
```

- Keys live only in `process.env` on the server (`.env.local` locally, Vercel env vars live).
  None use the `NEXT_PUBLIC_` prefix, which would bake them into the browser bundle.
- `lib/secrets.js` imports `server-only`, so the build fails if browser code ever imports it.
- Routes return an **allow-list** of fields, never the raw upstream reply.
- Upstream error bodies are **never forwarded** (some APIs echo your key back). The browser gets
  a friendly message; the server log gets a `redact()`ed copy.
- Inspector entries mask key params/headers as `•••`, then run through `redact()` again.
- `/api/leak-check` takes everything the browser received and answers only yes/no.
- `/api/voice` caps text at 600 characters so strangers can't drain your quota with huge requests.

## 1. Get keys (free)

| API | Where | Notes |
|---|---|---|
| NASA | https://api.nasa.gov | Key arrives by email instantly |
| The Guardian | https://open-platform.theguardian.com/access/ → **Register developer key** | Free, arrives by email. Archive is reliable from about 1999 |
| Wikipedia | nothing to sign up for | Keyless; shown in the Inspector as "key in none" |
| ElevenLabs (optional) | https://elevenlabs.io → Profile → API Keys | Without it the voice button hides |

## 2. Run locally

```bash
npm install
cp .env.example .env.local   # paste your keys into .env.local
npm run dev                  # http://localhost:3000
```

## 3. Leak hunt before publishing

```bash
npm run build
npm run leak-scan                          # scans the browser bundle
npm start &                                # in another terminal
npm run leak-scan -- http://localhost:3000 # also scans pages, JS, API replies and error replies
```

Then in the app, press **Run leak check** in the Inspector, and look at DevTools → Network:
every request goes to your own `/api/*`, never to nasa.gov or guardianapis.com.

## 4. Deploy to Vercel

```bash
npm i -g vercel
vercel                       # log in, link a new project
vercel env add NASA_API_KEY production
vercel env add GUARDIAN_API_KEY production
vercel env add ELEVENLABS_API_KEY production   # optional
vercel --prod
npm run leak-scan -- https://<your-app>.vercel.app
```

(Or push to GitHub and import it at vercel.com/new, adding the keys under Settings → Environment Variables.)

## 5. When an outside API goes down

NASA's APOD API (api.nasa.gov) sometimes answers `503` or hangs. The app copes instead of failing:

- **Timeout and retry** (`lib/upstream.js`): every outside call gives up after 8 s (shown as `timeout`). APOD is retried once on a 5xx, timeout or network error (the Inspector shows `2 attempts`).
- **Backup picture** (`app/api/apod/route.js`): if APOD still fails, the server asks the keyless NASA Image and Video Library for a galaxy, nebula or planet picture from the same year, and the page explains it in a small note. It returns 502 only if both fail.
- **Time zones**: NASA dates pictures by New York time, so the date picker stops at today in New York, and a later date is moved back to it (`adjustedFrom` in the reply).
- **Caching**: real APOD pictures are kept in server memory (200 dates) and sent with `Cache-Control: public, s-maxage=86400` so Vercel's CDN caches them. Backup pictures are kept for 10 minutes, and APOD is skipped for 2 minutes after a failure.
- **Inspector colours**: green = worked, amber = an outside API was down (not your app's fault), red = one of your own routes failed.

Live: https://on-this-day-theta.vercel.app
