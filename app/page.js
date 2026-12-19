"use client";

import { useEffect, useRef, useState } from "react";

// NASA publishes each day's picture on US Eastern time, so the newest date that exists is
// today in New York (in Lagos just after midnight, "today" hasn't been published yet).
const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/New_York" }); // YYYY-MM-DD

export default function Home() {
  const [date, setDate] = useState(today());
  const [yearsBack, setYearsBack] = useState(10);
  const [apod, setApod] = useState(null);
  const [apodNote, setApodNote] = useState(null);
  const [apodFailed, setApodFailed] = useState(false);
  const [paper, setPaper] = useState(null);
  const [history, setHistory] = useState(null);
  const [errors, setErrors] = useState([]);
  const [loading, setLoading] = useState(false);
  const [voiceOn, setVoiceOn] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [calls, setCalls] = useState([]);
  const [leak, setLeak] = useState(null);
  const received = useRef([]); // every reply body the browser got, for the leak check

  useEffect(() => {
    track("GET", "/api/voice").then(({ body }) => setVoiceOn(Boolean(body?.enabled)));
  }, []);

  // Wraps fetch so every browser -> server call lands in the Request Inspector.
  async function track(method, path, init = {}) {
    const t0 = performance.now();
    const res = await fetch(path, { method, ...init });
    const ms = Math.round(performance.now() - t0);
    const type = res.headers.get("content-type") || "";
    let body = null, raw = "", bytes = 0;
    if (type.includes("json")) {
      raw = await res.text();
      bytes = raw.length;
      body = JSON.parse(raw);
    } else {
      body = await res.blob();
      bytes = body.size;
      raw = Array.from(res.headers.entries()).map(([k, v]) => `${k}: ${v}`).join("\n");
    }
    received.current.push(raw);
    let upstream = body?.inspector || [];
    const hdr = res.headers.get("x-inspector");
    if (hdr) upstream = [JSON.parse(atob(hdr))];
    setCalls((c) => [{ id: crypto.randomUUID(), method, path, status: res.status, ms, bytes, upstream }, ...c].slice(0, 30));
    return { res, body };
  }

  async function travel(e) {
    e?.preventDefault();
    setLoading(true);
    setErrors([]);
    setApod(null);
    setApodNote(null);
    setApodFailed(false);
    setPaper(null);
    setHistory(null);
    const [a, h, w] = await Promise.all([
      track("GET", `/api/apod?date=${date}`),
      track("GET", `/api/guardian?date=${date}&yearsBack=${yearsBack}`),
      track("GET", `/api/history?date=${date}`),
    ]);
    const errs = [];
    if (a.res.ok) {
      setApod(a.body.apod);
      const notes = [];
      if (a.body.adjustedFrom) notes.push(`NASA hasn't published ${fmt(a.body.adjustedFrom)} yet (it goes by New York time), so this is ${fmt(a.body.usedDate)}.`);
      if (a.body.apod.source !== "NASA APOD") notes.push("NASA's picture-of-the-day service is down right now, so this picture comes from the NASA Image Library instead.");
      setApodNote(notes.join(" ") || null);
    } else { setApodFailed(true); errs.push(a.body?.error || "NASA failed"); }
    if (h.res.ok) setPaper(h.body); else errs.push(h.body?.error || "Guardian failed");
    if (w.res.ok) setHistory(w.body.events); else errs.push(w.body?.error || "Wikipedia failed");
    setErrors(errs);
    setLoading(false);
    runLeakCheck();
  }

  async function speak() {
    if (!apod && !paper) return;
    setSpeaking(true);
    const parts = [];
    if (apod) parts.push(`On ${fmt(date)}, NASA's picture of the day was "${apod.title}".`);
    if (paper?.headlines?.length) {
      parts.push(`${yearsBack ? `${yearsBack} years earlier` : "That same day"}, on ${fmt(paper.paperDate)}, The Guardian reported: ` +
        paper.headlines.slice(0, 3).map((x) => x.headline).join("; ") + ".");
    }
    if (history?.length) parts.push(`And in ${history[0].year}: ${history[0].text}`);
    const { res, body } = await track("POST", "/api/voice", {
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: parts.join(" ") }),
    });
    if (res.ok) {
      const audio = new Audio(URL.createObjectURL(body));
      audio.onended = () => setSpeaking(false);
      audio.play();
    } else {
      setErrors((e) => [...e, body?.error || "Voice failed"]);
      setSpeaking(false);
    }
  }

  // Gathers everything the browser holds (page HTML, our JS bundles, every API reply)
  // and asks the server "does any of this contain one of your keys?". Answer is yes/no only.
  async function runLeakCheck() {
    setLeak({ running: true });
    const scripts = await Promise.all(
      [...document.scripts].filter((s) => s.src && s.src.startsWith(location.origin))
        .map((s) => fetch(s.src).then((r) => r.text()).catch(() => ""))
    );
    const inline = [...document.scripts].filter((s) => !s.src).map((s) => s.textContent);
    const everything = [document.documentElement.outerHTML, ...scripts, ...inline, ...received.current].join("\n");
    const r = await fetch("/api/leak-check", { method: "POST", body: everything });
    setLeak({ ...(await r.json()), files: scripts.length, replies: received.current.length, at: new Date().toLocaleTimeString() });
  }

  return (
    <main>
      <header>
        <h1>On This Day</h1>
        <p className="sub">The sky NASA photographed on a date, the news The Guardian ran on that day years before, and what history remembers.</p>
      </header>

      <form onSubmit={travel} className="controls">
        <label>Date <input type="date" value={date} min="1995-06-16" max={today()} onChange={(e) => setDate(e.target.value)} /></label>
        <label>Headlines from
          <select value={yearsBack} onChange={(e) => setYearsBack(Number(e.target.value))}>
            {[0, 1, 5, 10, 15, 20, 25].map((n) => <option key={n} value={n}>{n === 0 ? "the same day" : `${n} years earlier`}</option>)}
          </select>
        </label>
        <button disabled={loading}>{loading ? "Travelling…" : "Travel"}</button>
        {voiceOn && <button type="button" onClick={speak} disabled={speaking || (!apod && !paper)}>{speaking ? "Speaking…" : "🔊 Read it to me"}</button>}
      </form>

      {errors.map((e) => <p key={e} className="error">{e}</p>)}

      <section className="grid">
        <article className="card">
          <h2>🔭 NASA · {fmt(date)}</h2>
          {apod ? (
            <>
              {apod.image ? <a href={apod.link} target="_blank" rel="noreferrer"><img src={apod.image} alt={apod.title} /></a>
                : <p><a href={apod.link} target="_blank" rel="noreferrer">Open today's {apod.mediaType}</a></p>}
              {apodNote && <p className="note">{apodNote}</p>}
              <h3>{apod.title}</h3>
              <p className="small">© {apod.credit} · {apod.source}{apod.source !== "NASA APOD" && apod.date ? ` · taken ${fmt(apod.date)}` : ""}</p>
              <p className="explain">{apod.explanation}</p>
            </>
          ) : <p className="muted">{loading ? "Loading…" : apodFailed ? "NASA couldn't be reached for this date. Try again in a few minutes." : "Pick a date and press Travel."}</p>}
        </article>

        <article className="card paper">
          <h2>📰 The Guardian · {paper ? fmt(paper.paperDate) : "…"}</h2>
          {paper ? (
            paper.headlines.length ? (
              <ol>{paper.headlines.map((h) => (
                <li key={h.url}><a href={h.url} target="_blank" rel="noreferrer">{h.headline}</a>{h.abstract && <p className="small">{h.abstract}</p>}</li>
              ))}</ol>
            ) : <p className="muted">No Guardian articles found for this day.</p>
          ) : <p className="muted">{loading ? "Loading…" : "Front page appears here."}</p>}
        </article>
      </section>

      <article className="card history">
        <h2>📜 Wikipedia · on this date in history</h2>
        {history ? (
          history.length ? (
            <ul>{history.map((e, i) => (
              <li key={i}><strong>{e.year}</strong> {e.url ? <a href={e.url} target="_blank" rel="noreferrer">{e.text}</a> : e.text}</li>
            ))}</ul>
          ) : <p className="muted">Nothing listed for this date.</p>
        ) : <p className="muted">{loading ? "Loading…" : "Historic events appear here."}</p>}
      </article>

      <section className="inspector">
        <div className="inspector-head">
          <h2>🔍 Request Inspector</h2>
          <button type="button" onClick={runLeakCheck}>Run leak check</button>
        </div>
        <p className="small">Your browser only talks to this site's own <code>/api/*</code> routes. Those routes call NASA, The Guardian, Wikipedia and ElevenLabs with keys that live in server environment variables. Every key is shown as <code>•••</code>.</p>
        {leak && (
          <div className={`leak ${leak.running ? "" : leak.leakFound ? "bad" : "good"}`}>
            {leak.running ? "Scanning everything your browser received…" : leak.leakFound
              ? `⚠️ LEAK: a server key was found in what your browser received (${leak.at}).`
              : `✅ No key reached your browser. Scanned ${leak.bytesScanned.toLocaleString()} characters: the page, ${leak.files} script files and ${leak.replies} API replies, against ${leak.keysChecked} server keys (${leak.at}).`}
          </div>
        )}
        <p className="small legend">
          <span className="status ok">green</span> worked · <span className="status warn">amber</span> an outside API was down or slow (not your app's fault; retries and backups are listed under it) · <span className="status fail">red</span> one of your own routes failed
        </p>
        <ul className="calls">
          {calls.map((c) => (
            <li key={c.id}>
              <div className="hop"><span className="tag you">Browser → your server</span>
                <code>{c.method} {c.path}</code> <Status s={c.status} /> <span className="small">{c.ms} ms · {kb(c.bytes)}</span></div>
              {c.upstream.map((u, i) => (
                <div className="hop indent" key={i}><span className="tag srv">Server → {u.api}</span>
                  <code>{u.method} {u.url}</code> <Status s={u.status} upstream /> <span className="small">{u.note ? `${u.note} · ` : ""}{u.ms} ms{u.attempts > 1 ? ` · ${u.attempts} attempts` : ""} · key in {u.keyLocation}{Object.keys(u.headers || {}).length ? ` (${Object.entries(u.headers).map(([k, v]) => `${k}: ${v}`).join(", ")})` : ""}</span></div>
              ))}
            </li>
          ))}
          {!calls.length && <li className="muted">No requests yet.</li>}
        </ul>
      </section>
      <footer className="small">Data: NASA APOD, The Guardian Open Platform, Wikipedia (CC BY-SA), ElevenLabs.</footer>
    </main>
  );
}

// Our own routes: green below 400, red otherwise.
// Outside APIs: a 5xx, timeout or network error is their outage, shown amber as "upstream down".
function Status({ s, upstream = false }) {
  if (s === "cache hit") return <span className="status ok">cache hit</span>;
  const ok = typeof s === "number" && s < 400;
  if (ok) return <span className="status ok">{s}</span>;
  const down = upstream && (typeof s !== "number" || s >= 500);
  if (down) return <span className="status warn">{s} · upstream down</span>;
  return <span className="status fail">{s}</span>;
}
const kb = (b) => (b > 1024 ? `${(b / 1024).toFixed(1)} KB` : `${b} B`);
const fmt = (d) => new Date(d + "T12:00:00Z").toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric", timeZone: "UTC" });
