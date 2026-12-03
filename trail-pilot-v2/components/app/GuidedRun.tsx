"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { announce, clock, fuelCues, segments, stateAt, totalSec, type Segment } from "@/lib/engine/guided";
import { fmtPace } from "@/lib/engine/paces";
import { haptic } from "@/components/haptics";
import { api, type PlanSession, type Targets } from "./client";
import { stepsFor } from "./workout";

const KIND_LABEL: Record<Segment["kind"], string> = { warm: "Échauffement", work: "Effort", rest: "Récupération", cool: "Retour au calme", run: "En cours" };
const VOICE_KEY = "trail-pilot-voice";

/**
 * Séance guidée plein écran : chrono par étape, cible (allure, cardio), étape suivante, annonces vocales,
 * trois bips avant chaque changement, écran gardé allumé, rappels pour boire et manger en sortie longue.
 * Le temps est recalculé à partir de l’horloge : une mise en veille de l’onglet ne décale rien.
 */
export default function GuidedRun({ s, targets, today, onClose, onSaved, toast }: {
  s: PlanSession; targets?: Targets; today: string; onClose: () => void; onSaved: () => Promise<void> | void; toast: (m: string) => void;
}) {
  const segs = useMemo(() => segments(stepsFor(s)), [s]);
  const total = totalSec(segs);
  const cues = useMemo(() => fuelCues(total), [total]);
  const [phase, setPhase] = useState<"ready" | "run" | "pause" | "done">("ready");
  const [now, setNow] = useState(0);
  const [voice, setVoice] = useState(true);
  const [rpe, setRpe] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const run = useRef({ startedAt: 0, paused: 0, pauseAt: 0, shift: 0, said: -1, beeped: "", cue: 0 });
  const audio = useRef<AudioContext | null>(null);

  useEffect(() => { try { setVoice(localStorage.getItem(VOICE_KEY) !== "off"); } catch { /* stockage indisponible */ } }, []);

  const raw = useCallback(() => {
    const r = run.current;
    if (!r.startedAt) return 0;
    return ((r.pauseAt || Date.now()) - r.startedAt - r.paused) / 1000;
  }, []);
  const t = Math.min(total, raw() + run.current.shift);
  const st = stateAt(segs, t);
  const seg = segs[Math.min(st.index, segs.length - 1)];
  const next = segs[st.index + 1] ?? null;

  const pace = (x: Segment | null) => {
    const p = x?.pace ? targets?.paces.find((q) => q.key === x.pace) : null;
    return p ? [p.fast, p.slow] as [number, number] : null;
  };
  const bpm = (x: Segment | null) => {
    if (!x?.zone || !targets) return null;
    const lo = targets.zones.find((z) => z.z === x.zone![0]), hi = targets.zones.find((z) => z.z === x.zone![1]);
    return lo && hi ? [lo.low, hi.high] as [number, number] : null;
  };

  const say = useCallback((text: string) => {
    if (!voice || typeof speechSynthesis === "undefined") return;
    try {
      const u = new SpeechSynthesisUtterance(text);
      u.lang = "fr-FR"; u.rate = 1.02;
      const fr = speechSynthesis.getVoices().find((v) => v.lang?.toLowerCase().startsWith("fr"));
      if (fr) u.voice = fr;
      speechSynthesis.speak(u);
    } catch { /* synthèse vocale indisponible */ }
  }, [voice]);
  const beep = useCallback((hz = 880, ms = 140) => {
    const ctx = audio.current; if (!ctx) return;
    try {
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.frequency.value = hz; o.connect(g); g.connect(ctx.destination);
      g.gain.setValueAtTime(0.0001, ctx.currentTime); g.gain.exponentialRampToValueAtTime(0.25, ctx.currentTime + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + ms / 1000);
      o.start(); o.stop(ctx.currentTime + ms / 1000 + 0.05);
    } catch { /* son indisponible */ }
  }, []);

  // Horloge : une image toutes les 250 ms ; annonces, bips et rappels selon le temps écoulé.
  useEffect(() => {
    if (phase !== "run") return;
    const id = setInterval(() => {
      const r = run.current, el = Math.min(total, raw() + r.shift), cur = stateAt(segs, el);
      setNow(Date.now());
      if (cur.done) {
        setPhase("done"); r.pauseAt = Date.now(); beep(660, 500); haptic("success");
        say(`Séance terminée. ${clock(raw())} d’effort. Bravo !`);
        return;
      }
      if (cur.index !== r.said) {
        r.said = cur.index; haptic("tap");
        const sg = segs[cur.index];
        say(announce(sg, segs[cur.index + 1] ?? null, { pace: pace(sg), bpm: bpm(sg) }));
      }
      const left = Math.ceil(cur.left), tag = `${cur.index}:${left}`;
      if (left <= 3 && left >= 1 && r.beeped !== tag) { r.beeped = tag; beep(left === 1 ? 1175 : 880); }
      while (r.cue < cues.length && el >= cues[r.cue].at) { const c = cues[r.cue++]; if (el - c.at < 30) { say(c.text); haptic("warn"); } }
    }, 250);
    return () => clearInterval(id);
  }, [phase, segs, total, cues, raw, say, beep]); // eslint-disable-line react-hooks/exhaustive-deps

  // Écran gardé allumé pendant la séance.
  useEffect(() => {
    if (phase !== "run" || !("wakeLock" in navigator)) return;
    let lock: { release: () => Promise<void> } | null = null, off = false;
    const get = () => (navigator as Navigator & { wakeLock: { request: (t: "screen") => Promise<{ release: () => Promise<void> }> } }).wakeLock.request("screen").then((l) => { if (off) l.release(); else lock = l; }).catch(() => {});
    get();
    const vis = () => { if (document.visibilityState === "visible") get(); };
    document.addEventListener("visibilitychange", vis);
    return () => { off = true; document.removeEventListener("visibilitychange", vis); lock?.release().catch(() => {}); };
  }, [phase]);

  useEffect(() => () => { try { speechSynthesis.cancel(); } catch { /* rien */ } audio.current?.close().catch(() => {}); }, []);
  // Échap ne doit pas fermer la fiche de séance en dessous (ce qui couperait la séance) : il ferme la séance guidée.
  const closeRef = useRef<() => void>(() => {});
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closeRef.current(); } }; window.addEventListener("keydown", k, true); return () => window.removeEventListener("keydown", k, true); }, []);

  function start() {
    // Son et voix doivent être lancés par un geste : on les prépare ici.
    try { audio.current ??= new (window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext)(); audio.current.resume(); } catch { audio.current = null; }
    run.current = { startedAt: Date.now(), paused: 0, pauseAt: 0, shift: 0, said: -1, beeped: "", cue: 0 };
    setPhase("run"); setNow(Date.now()); haptic("success");
  }
  function pause() { run.current.pauseAt = Date.now(); setPhase("pause"); try { speechSynthesis.cancel(); } catch { /* rien */ } say("Pause."); }
  function resume() { const r = run.current; r.paused += Date.now() - r.pauseAt; r.pauseAt = 0; setPhase("run"); say("C’est reparti."); }
  function skip() {
    const r = run.current, el = raw() + r.shift, cur = stateAt(segs, el);
    if (cur.done) return;
    const nx = segs[cur.index + 1];
    if (!nx) { r.shift += cur.left + 0.01; return; }
    r.shift += nx.start - el + 0.01; setNow(Date.now());
  }
  function toggleVoice() {
    const v = !voice; setVoice(v);
    try { localStorage.setItem(VOICE_KEY, v ? "on" : "off"); } catch { /* rien */ }
    if (!v) try { speechSynthesis.cancel(); } catch { /* rien */ }
  }
  function finish() { if (phase === "run") run.current.pauseAt = Date.now(); setPhase("done"); try { speechSynthesis.cancel(); } catch { /* rien */ } }
  function close() { if ((phase === "run" || phase === "pause") && !window.confirm("Arrêter la séance guidée ?")) return; onClose(); }
  closeRef.current = close;

  async function save() {
    const minutes = Math.max(3, Math.round(raw() / 60));
    setSaving(true);
    try {
      await api("/api/activities", { method: "POST", body: { today, date: today, sport: s.sport === "velo" || s.sport === "autre" || s.sport === "rando" ? s.sport : s.sport === "course" ? "course" : "trail", name: s.title, durationMin: minutes, rpe } });
      toast(`Séance enregistrée : ${minutes} min.`);
      await onSaved(); onClose();
    } catch (e) { toast(e instanceof Error ? e.message : "Erreur"); setSaving(false); }
  }

  void now;
  const p = pace(seg), b = bpm(seg);
  const segPct = seg ? Math.min(100, ((seg.sec - (st.done ? 0 : st.left)) / seg.sec) * 100) : 100;
  const elapsed = raw();
  return createPortal(
    <div className={`gr gr-${phase} gr-${seg?.kind ?? "run"}${phase === "run" && !st.done && st.left <= 3.05 ? " gr-hot" : ""}`} role="dialog" aria-modal="true" aria-labelledby="gr-title">
      <header className="gr-head">
        <div><small>Séance guidée</small><h2 id="gr-title">{s.title}</h2></div>
        <div className="gr-tools">
          <button type="button" className="btn ghost sm" aria-pressed={voice} onClick={toggleVoice}>Voix {voice ? "activée" : "coupée"}</button>
          <button type="button" className="iconbtn" aria-label="Fermer la séance guidée" onClick={close}>×</button>
        </div>
      </header>

      {phase === "done" ? (
        <section className="gr-end" aria-live="polite">
          <span className="gr-burst burst" aria-hidden="true">{Array.from({ length: 12 }, (_, k) => <i key={k} style={{ ["--a" as string]: `${k * 30}deg` }} />)}</span>
          <p className="gr-big mono">{clock(elapsed)}</p>
          <p>Séance terminée{elapsed < total * 0.8 ? " (arrêtée avant la fin)" : ""}. Comment c’était ?</p>
          <div className="gr-rpe" role="radiogroup" aria-label="Ressenti de 1 à 10">
            {Array.from({ length: 10 }, (_, i) => i + 1).map((n) => <button type="button" key={n} role="radio" aria-checked={rpe === n} className={rpe === n ? "on" : ""} onClick={() => setRpe(n)}><span>{n}</span></button>)}
          </div>
          <small className="soft">1 : très facile · 10 : à fond</small>
          <button type="button" className="btn" disabled={saving || rpe == null} onClick={save}>{saving ? "Enregistrement…" : "Enregistrer la séance"}</button>
          <p className="soft small">Si ta montre ou Strava enregistre déjà cette sortie, inutile : elle validera la séance toute seule.</p>
          <button type="button" className="btn ghost" onClick={onClose}>Fermer sans enregistrer</button>
        </section>
      ) : (
        <>
          <section className="gr-now" aria-live="polite">
            <p className="gr-kind" key={`k${st.index}`}>{seg?.rep && seg.kind === "work" ? `Répétition ${seg.rep.i} / ${seg.rep.n}` : KIND_LABEL[seg?.kind ?? "run"]}</p>
            <h3 className="gr-name" key={`n${st.index}`}>{seg?.name}</h3>
            <p className="gr-big mono" aria-label={`Reste ${clock(phase === "ready" ? seg?.sec ?? 0 : st.left)}`}>{clock(phase === "ready" ? seg?.sec ?? 0 : st.left)}</p>
            <div className="gr-bar" aria-hidden="true"><span style={{ width: `${phase === "ready" ? 0 : segPct}%` }} /></div>
            {(p || b) && <p className="gr-target">{p && <b className="mono">{fmtPace(p[0])}–{fmtPace(p[1])} /km</b>}{p && b && " · "}{b && <span className="mono">{b[0]}–{b[1]} bpm</span>}</p>}
            {seg?.notes && <p className="gr-notes">{seg.notes}</p>}
          </section>
          <p className="gr-next" key={`x${st.index}`}>{next ? <>Ensuite : <b>{next.name}</b>, {clock(next.sec)}</> : "Dernière étape"}</p>
          <div className="gr-total"><span>Écoulé <b className="mono">{clock(phase === "ready" ? 0 : st.done ? total : Math.min(total, elapsed + run.current.shift))}</b></span><span>Total <b className="mono">{clock(total)}</b></span></div>
          <div className="gr-acts">
            {phase === "ready" && <button type="button" className="btn gr-go" onClick={start}>Démarrer</button>}
            {phase === "run" && <button type="button" className="btn gr-go" onClick={pause}>Pause</button>}
            {phase === "pause" && <button type="button" className="btn gr-go" onClick={resume}>Reprendre</button>}
            {phase !== "ready" && <button type="button" className="btn ghost" onClick={skip} disabled={!next && phase !== "run"}>Étape suivante</button>}
            {phase !== "ready" && <button type="button" className="btn ghost" onClick={finish}>Terminer</button>}
          </div>
          {phase === "ready" && <p className="soft small gr-help">Garde l’écran allumé (l’appli s’en charge si ton téléphone le permet) et le son activé : chaque étape est annoncée, avec trois bips avant le changement{cues.length ? ", et un rappel pour boire ou manger toutes les 20 minutes" : ""}.</p>}
        </>
      )}
    </div>, document.body);
}
