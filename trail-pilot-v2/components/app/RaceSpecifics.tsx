"use client";

import { useEffect, useState } from "react";
import Fold from "./Fold";
import { api } from "./client";
import { IconSunMoon } from "./icons";

interface Tip { key: "heat" | "altitude" | "night"; title: string; line: string; plan: string; tips: string[] }
interface Data { status: "ok" | "nogoal"; tips?: Tip[]; known?: { place: string | null; climate: boolean; route: boolean; startTime: string | null; estimate: boolean } }

/** Spécificités de la course (chaleur, altitude, nuit) : ce qui t’attend, ce que le plan prépare, et le jour J. */
export default function RaceSpecifics({ version }: { version: string }) {
  const [d, setD] = useState<Data | null>(null);
  useEffect(() => { api<Data>("/api/specifics").then(setD).catch(() => setD(null)); }, [version]);
  if (!d || d.status !== "ok") return null;
  const tips = d.tips ?? [], k = d.known!;
  const missing = [
    !k.place && "le lieu de départ (importe le tracé ou choisis le lieu dans la météo de course) pour la chaleur et la nuit",
    k.place && !k.climate && "le climat du lieu, momentanément indisponible",
    !k.route && "le tracé de la course pour l’altitude",
    !k.startTime && tips.some((t) => t.key === "night") && "l’heure de départ (dans ta stratégie) pour placer la nuit au bon kilomètre",
  ].filter((x): x is string => !!x);
  return (
    <Fold fiche icon={<IconSunMoon />} id="plan-spec" title="Spécificités de ta course"
      aside={tips.length ? <span className="chip">{tips.map((t) => t.title).join(" · ")}</span> : <span className="chip dim">Rien de particulier</span>}>
      <div className="spec">
        {!tips.length && <p className="soft">Ni chaleur, ni altitude, ni nuit à préparer d’après ce qu’on sait de ta course : le plan reste centré sur la distance et le dénivelé.</p>}
        {tips.map((t, i) => (
          <section key={t.key} className={`spec-item ${t.key}`} aria-labelledby={`spec-${t.key}`} style={{ ["--i" as string]: i }}>
            <h3 id={`spec-${t.key}`}>{t.title}</h3>
            <p className="spec-line">{t.line}</p>
            <p className="spec-plan"><b>Dans ton plan :</b> {t.plan}</p>
            <ul className="reasons">{t.tips.map((x) => <li key={x}>{x}</li>)}</ul>
          </section>
        ))}
        {missing.length > 0 && <p className="muted small" style={{ margin: 0 }}>Pour être plus précis, il manque {missing.join(" ; ")}.</p>}
      </div>
    </Fold>
  );
}
