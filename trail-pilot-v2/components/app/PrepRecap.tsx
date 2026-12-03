"use client";

import { useEffect, useState } from "react";
import { api, dayLabel, fmtDur, fmtKm, fmtNum } from "./client";
import { IconShare } from "./icons";
import { prepStory, shareImage } from "./story";

interface Prep {
  name: string; date: string; start: string; end: string; weeks: number; km: number; gain: number; minutes: number; runs: number;
  longest: { minutes: number; date: string } | null; biggestGain: { gain: number; date: string } | null;
  planned: number; done: number; consistency: number | null; ctl: { start: number; end: number } | null;
  fuel: { tests: number; ok: number; best: number | null }; perWeek: { monday: string; minutes: number; km: number; gain: number }[];
}

/** Bilan de la préparation d’une course principale, avec une image à partager (format story). */
export default function PrepRecap({ raceKey, actual, result, toast }: { raceKey: string; actual: number | null; result: string | null; toast: (m: string) => void }) {
  const [p, setP] = useState<Prep | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { api<{ prep: Prep }>(`/api/prep?key=${encodeURIComponent(raceKey)}`).then((r) => setP(r.prep)).catch(() => setP(null)); }, [raceKey]);
  if (!p || p.minutes <= 0) return null;
  const facts = [
    p.longest ? `Plus longue sortie : ${fmtDur(p.longest.minutes)}` : null,
    p.biggestGain ? `Plus gros dénivelé : ${fmtNum(p.biggestGain.gain)} m D+` : null,
    p.ctl && p.ctl.end !== p.ctl.start ? `Forme de fond ${p.ctl.start} → ${p.ctl.end}` : null,
    p.fuel.tests ? `Alimentation entraînée sur ${p.fuel.tests} sortie${p.fuel.tests > 1 ? "s" : ""}${p.fuel.best ? `, jusqu’à ${p.fuel.best}\u00a0g/h` : ""}` : null,
  ].filter((x): x is string => !!x);
  const max = Math.max(60, ...p.perWeek.map((w) => w.minutes)), peak = p.perWeek.reduce((m, w, i, a) => (w.minutes > a[m].minutes ? i : m), 0);
  async function share() {
    setBusy(true);
    try {
      const blob = await prepStory({ name: p!.name, weeks: p!.weeks, km: p!.km, gain: p!.gain, minutes: p!.minutes, runs: p!.runs, consistency: p!.consistency,
        perWeek: p!.perWeek.map((w) => w.minutes), result: actual != null ? `Arrivée en ${fmtDur(actual)}${result ? ` · ${result.toLowerCase()}` : ""}` : null, facts });
      const r = await shareImage(blob, `preparation-${p!.date}.png`, `Ma préparation : ${p!.name}`);
      if (r === "downloaded") toast("Image enregistrée.");
    } catch { toast("Image impossible à créer sur cet appareil."); }
    finally { setBusy(false); }
  }
  return (
    <section className="prep" aria-labelledby="prep-t">
      <div className="row between"><h3 id="prep-t" className="db-h" style={{ margin: 0 }}>Ta préparation</h3><button type="button" className="btn ghost sm" onClick={share} disabled={busy}><IconShare />{busy ? "Image…" : "Partager"}</button></div>
      <p className="soft small" style={{ margin: 0 }}>{p.weeks} semaine{p.weeks > 1 ? "s" : ""}, du {dayLabel(p.start, { day: "numeric", month: "long" })} à la veille de la course.</p>
      <div className="prep-grid">
        <div><small>Distance</small><b className="mono">{fmtKm(p.km)} km</b></div>
        <div><small>Dénivelé</small><b className="mono">{fmtNum(p.gain)} m</b></div>
        <div><small>Effort</small><b className="mono">{fmtDur(p.minutes)}</b></div>
        <div><small>Régularité</small><b className="mono">{p.consistency != null ? `${p.consistency} %` : "—"}</b>{p.planned > 0 && <small>{p.done} séances sur {p.planned}</small>}</div>
      </div>
      <div className="prep-bars" role="img" aria-label={`Temps d’entraînement par semaine : ${p.perWeek.map((w) => fmtDur(w.minutes)).join(", ")}`}>
        {p.perWeek.map((w, i) => <span key={w.monday} className={i === peak ? "peak" : ""} style={{ height: `${Math.max(4, (w.minutes / max) * 100)}%`, ["--i" as string]: i }} title={`Semaine du ${dayLabel(w.monday, { day: "numeric", month: "short" })} : ${fmtDur(w.minutes)}`} />)}
      </div>
      {facts.length > 0 && <ul className="reasons">{facts.map((f) => <li key={f}>{f}</li>)}</ul>}
    </section>
  );
}
