"use client";

import { useEffect, useState } from "react";
import type { Ctx } from "./AppShell";
import { api } from "./client";
import Fold from "./Fold";

type Axis = "endurance" | "volume" | "climb" | "descent" | "speed" | "consistency";
interface AxisScore { key: Axis; label: string; score: number; value: string; target: number | null; targetText: string | null }
interface Data {
  enough: boolean; sessions: number; weeks: number;
  axes: AxisScore[]; strengths: AxisScore[]; weaknesses: AxisScore[];
  advice: { key: Axis; title: string; why: string; sessions: string[] }[];
  type: { name: string; line: string } | null; race: { name: string } | null;
  mountain?: Mountain;
}
interface MSide { perKm: number; race: number | null; index: number | null }
interface Mountain {
  enough: boolean; km: number; runs: number; hilly: number; days: number; up: MSide; down: MSide;
  terrain: string; raceTerrain: string | null; index: number | null; verdict: "ok" | "proche" | "loin" | null; advice: string[]; raceName: string | null;
}

/** Profil trail : radar des qualités, points forts, points faibles et séances à travailler. */
export default function TrailProfile({ go, icon }: Pick<Ctx, "go"> & { icon?: React.ReactNode }) {
  const [d, setD] = useState<Data | null>(null);
  useEffect(() => { api<Data>("/api/trail-profile").then(setD).catch(() => setD(null)); }, []);
  // Une rubrique (ligne de liste) : le type de coureur et ce qui manque se lisent sans ouvrir la fiche.
  const weak = d?.weaknesses.map((a) => a.label.toLowerCase()).join(", ");
  return (
    <Fold fiche icon={icon} id="an-profile" eyebrow={d?.enough ? `${d.sessions} sorties sur ${d.weeks} semaines` : "Suis-je prêt pour ma course ?"} title="Ton profil trail"
      aside={!d ? <span className="chip dim">Calcul…</span> : !d.enough ? <span className="chip dim">Il faut 4 sorties sur 8 semaines</span>
        : <>{d.type && <span className="chip ember">{d.type.name}</span>}{weak && <span className="chip dim">À travailler : {weak}</span>}</>}>
      {!d ? <div className="skeleton" /> : !d.enough ? (
        <p className="empty">Il faut au moins 4 sorties sur les 8 dernières semaines pour dresser ton profil. <button className="link" onClick={() => go("runs")}>Ajouter des séances</button></p>
      ) : <ProfileBody d={d} />}
    </Fold>
  );
}

function ProfileBody({ d }: { d: Data }) {
  return (
    <div className="tprofile">
      {d.mountain?.enough && <MountainBlock m={d.mountain} />}
      <div className="tp-grid">
        <Radar axes={d.axes} />
        <div className="tp-side">
          {d.type && <div><span className="chip ember"><span className="dot" />{d.type.name}</span><p className="soft" style={{ margin: "8px 0 0" }}>{d.type.line}</p></div>}
          {d.strengths.length > 0 && (
            <div><h3>Où tu es bon</h3>
              <ul className="tp-list ok">{d.strengths.map((a) => <li key={a.key}><b>{a.label}</b><span className="mono">{a.score}</span><small>{a.value}</small></li>)}</ul>
            </div>
          )}
          {d.weaknesses.length > 0 && (
            <div><h3>Où tu l’es moins</h3>
              <ul className="tp-list low">{d.weaknesses.map((a) => <li key={a.key}><b>{a.label}</b><span className="mono">{a.score}</span><small>{a.value}{a.targetText ? ` · ${a.targetText}` : ""}</small></li>)}</ul>
            </div>
          )}
        </div>
      </div>
      {d.advice.length > 0 && (
        <div className="tp-advice">
          <h3>Quoi travailler</h3>
          <div className="tp-cards">
            {d.advice.map((a) => (
              <div key={a.key} className="tp-card">
                <b>{a.title}</b>
                <p className="muted small" style={{ margin: 0 }}>{a.why}</p>
                <ul>{a.sessions.map((s) => <li key={s}>{s}</li>)}</ul>
              </div>
            ))}
          </div>
          <p className="muted small" style={{ margin: 0 }}>Ton plan intègre déjà ces séances au fil des phases. Pour en ajouter, garde au moins une journée facile entre deux séances dures.</p>
        </div>
      )}
      <p className="muted small" style={{ margin: 0 }}>Six qualités notées de 0 à 100 sur tes 8 dernières semaines : endurance (plus longue sortie, 100 = 4 h), volume (100 = 8 h par semaine), montée (D+ par semaine et vitesse en côte), descente (D− par semaine), vitesse (VO2max) et régularité (semaines à 3 sorties ou plus). L’indice montagne compare le dénivelé par kilomètre de tes 4 dernières semaines à celui de la course (100 = aussi raide).{d.race ? ` La zone pointillée montre ce que demande ${d.race.name} : tes points faibles sont choisis par rapport à elle.` : ""}</p>
    </div>
  );
}

const VERDICT = { ok: "Terrain proche de la course", proche: "Un peu moins raide que la course", loin: "Bien moins raide que la course" } as const;

/** Indice montagne : D+ et D− par kilomètre sur 4 semaines, comparés à la course. */
function MountainBlock({ m }: { m: Mountain }) {
  return (
    <section className="mtn" aria-labelledby="mtn-title">
      <div className="mtn-head">
        <h3 id="mtn-title">Indice montagne</h3>
        {m.index != null && <b className={`mono mtn-score ${m.verdict ?? ""}`}>{m.index}<small>/100</small></b>}
        {m.verdict && <span className="soft small">{VERDICT[m.verdict]}</span>}
      </div>
      <div className="mtn-bars">
        <MtnBar label="Montée" unit="m D+ par km" side={m.up} race={m.raceName} />
        <MtnBar label="Descente" unit="m D− par km" side={m.down} race={m.raceName} />
      </div>
      <p className="soft small" style={{ margin: 0 }}>
        Sur tes {m.days} derniers jours : {m.km} km en {m.runs} sorties, terrain {m.terrain}{m.hilly ? `, dont ${m.hilly} sortie${m.hilly > 1 ? "s" : ""} à 25 m de D+ par km ou plus` : ""}.
        {m.raceName && m.raceTerrain ? ` ${m.raceName} : terrain ${m.raceTerrain}.` : " Choisis ta course pour comparer ton terrain au sien."}
      </p>
      {m.advice.length > 0 && <ul className="mtn-advice">{m.advice.map((a) => <li key={a}>{a}</li>)}</ul>}
    </section>
  );
}

function MtnBar({ label, unit, side, race }: { label: string; unit: string; side: MSide; race: string | null }) {
  const max = Math.max(10, side.perKm, side.race ?? 0) * 1.15;
  const pct = (v: number) => `${Math.min(100, (v / max) * 100).toFixed(1)}%`;
  return (
    <div className="mtn-bar">
      <div className="mtn-row"><b>{label}</b><span><b className="mono">{side.perKm}</b>{side.race != null && <small className="mono"> / {side.race}</small>} <small>{unit}</small></span></div>
      <div className="mtn-track" role="img" aria-label={`${label} : ${side.perKm} ${unit}${side.race != null ? `, la course ${side.race}` : ""}`}>
        <span className="mtn-fill" style={{ width: pct(side.perKm) }} />
        {side.race != null && <span className="mtn-goal" style={{ left: pct(side.race) }} title={race ?? "Course"} />}
      </div>
    </div>
  );
}

function Radar({ axes }: { axes: AxisScore[] }) {
  const S = 300, c = S / 2, R = 108, n = axes.length;
  const pt = (i: number, v: number) => { const a = -Math.PI / 2 + (i * 2 * Math.PI) / n; return [c + Math.cos(a) * R * (v / 100), c + Math.sin(a) * R * (v / 100)]; };
  const poly = (vals: number[]) => vals.map((v, i) => pt(i, Math.max(4, v)).map((x) => x.toFixed(1)).join(",")).join(" ");
  const hasTarget = axes.some((a) => a.target != null);
  return (
    <svg className="radar" viewBox={`-78 -4 ${S + 156} ${S + 8}`} role="img" aria-label={`Profil : ${axes.map((a) => `${a.label} ${a.score} sur 100`).join(", ")}`}>
      {[25, 50, 75, 100].map((r) => <polygon key={r} points={poly(axes.map(() => r))} className="radar-ring" />)}
      {axes.map((_, i) => { const [x, y] = pt(i, 100); return <line key={i} x1={c} y1={c} x2={x} y2={y} className="radar-ring" />; })}
      {hasTarget && <polygon points={poly(axes.map((a) => a.target ?? a.score))} className="radar-target" />}
      <polygon points={poly(axes.map((a) => a.score))} className="radar-you" />
      {axes.map((a, i) => { const [x, y] = pt(i, a.score); return <circle key={a.key} cx={x} cy={y} r={3.5} className="radar-dot" />; })}
      {axes.map((a, i) => {
        const [x, y] = pt(i, 124);
        return <text key={a.key} x={x} y={y} textAnchor={Math.abs(x - c) < 10 ? "middle" : x > c ? "start" : "end"} dominantBaseline="middle" className="radar-label">{a.label} <tspan className="radar-num">{a.score}</tspan></text>;
      })}
    </svg>
  );
}
