"use client";

import { useEffect, useState } from "react";
import type { MindData, Moment, MomentKey } from "@/lib/engine/mind";
import { api, fmtDur } from "./client";
import { IconMind } from "./icons";

export const EMPTY_MIND: MindData = { why: "", word: "", parades: {} };

/** Plan mental chargé pour une course (par date) ; `nights` : portions de nuit de la course principale. */
export function useMind(raceDate: string | undefined) {
  const [mind, setMind] = useState<MindData>(EMPTY_MIND);
  const [nights, setNights] = useState<{ kmFrom: number; kmTo: number }[]>([]);
  useEffect(() => {
    if (!raceDate) return;
    api<{ mind: MindData }>(`/api/race-mind?date=${raceDate}`).then((r) => setMind(r.mind)).catch(() => {});
  }, [raceDate]);
  return { mind, setMind, nights, setNights };
}

/** Les moments durs du parcours, et ce que la personne fera pour chacun. */
export default function MindPlan({ moments, mind, raceDate, startClock, onSaved, toast }: {
  moments: Moment[]; mind: MindData; raceDate: string; startClock: (min: number) => string | null;
  onSaved: (m: MindData) => void; toast: (m: string) => void;
}) {
  const [why, setWhy] = useState(mind.why), [word, setWord] = useState(mind.word);
  const [parades, setParades] = useState<Partial<Record<MomentKey, string>>>(mind.parades);
  const [busy, setBusy] = useState(false);
  useEffect(() => { setWhy(mind.why); setWord(mind.word); setParades(mind.parades); }, [mind]);
  const dirty = why !== mind.why || word !== mind.word || JSON.stringify(parades) !== JSON.stringify(mind.parades);
  async function save(e: React.FormEvent) {
    e.preventDefault(); setBusy(true);
    try {
      const r = await api<{ mind: MindData }>("/api/race-mind", { method: "PUT", body: { date: raceDate, why, word, parades } });
      onSaved(r.mind); toast("Plan mental enregistré : il sera dans ton mode jour de course, ta fiche et ta montre.");
    } catch (e2) { toast(e2 instanceof Error ? e2.message : "Erreur"); }
    finally { setBusy(false); }
  }
  return (
    <form className="mind" onSubmit={save} aria-labelledby="mind-t">
      <div className="mind-top"><span className="mind-ico" aria-hidden="true"><IconMind /></span><h3 id="mind-t">Plan mental</h3></div>
      <p className="soft small" style={{ margin: 0 }}>Les moments durs se préparent avant la course. Pour chacun, note ce que tu feras : ta parade sera dans le mode jour de course, sur ta fiche et sur ta montre.</p>
      <div className="mind-fields">
        <label className="field"><span>Pourquoi je cours cette course</span><textarea rows={2} maxLength={240} value={why} onChange={(e) => setWhy(e.target.value)} placeholder="Ex. : pour prouver que je peux aller au bout d’un ultra" /></label>
        <label className="field"><span>Mon mot-clé</span><input maxLength={24} value={word} onChange={(e) => setWord(e.target.value)} placeholder="Ex. : Avance" /></label>
      </div>
      {moments.length > 0 ? (
        <ol className="mind-list">
          {moments.map((m, i) => {
            const clk = startClock(m.min);
            return (
              <li key={m.key} style={{ ["--i" as string]: i }}>
                <div className="mind-head"><b>{m.title}</b><span className="mono">km {m.km}{m.kmTo != null ? `–${m.kmTo}` : ""} · {fmtDur(Math.round(m.min))}{clk ? ` (${clk})` : ""}</span></div>
                <p>{m.detail}</p>
                <label className="field"><span>Ma parade</span><input maxLength={140} value={parades[m.key] ?? ""} placeholder={m.hint} onChange={(e) => setParades({ ...parades, [m.key]: e.target.value })} /></label>
              </li>
            );
          })}
        </ol>
      ) : <p className="muted small" style={{ margin: 0 }}>Pas de moment particulièrement dur repéré sur ce parcours : garde quand même ton mot-clé pour les coups de mou.</p>}
      <div className="row"><button className="btn sm" type="submit" disabled={busy || !dirty}>{busy ? "Enregistrement…" : "Enregistrer mon plan mental"}</button></div>
    </form>
  );
}
