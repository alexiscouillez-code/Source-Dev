"use client";

import { fmtPace, sessionTarget } from "@/lib/engine/paces";
import type { Targets } from "./client";
import { stepsFor } from "./workout";
import { bestWindow, clockH, conditionsFor, slowed, type DayWeather, type RunWindow } from "@/lib/engine/conditions";

/** Consigne chiffrée d’une séance : allure sur plat et fréquence cardiaque, tirées de ta VO2max. */
export function SessionTarget({ targets, template, rpe, duration, title, gain, sport, day }: { targets: Targets | undefined; template: string; rpe: number; duration?: number; title?: string; gain?: number | null; sport?: string; day?: DayWeather | null }) {
  if (!targets) return null;
  const c = template === "strength" || template === "race" ? null : conditionsFor({ template, sport, durationMin: duration ?? 0, gainM: gain ?? null }, day);
  const f = c?.factor ?? 1, hot = f > 1.005;
  const t = sessionTarget(targets as Parameters<typeof sessionTarget>[0], template, rpe);
  const z = t.zones && targets.zones.length ? [targets.zones[t.zones[0] - 1], targets.zones[t.zones[1] - 1]] : null;
  if (!t.pace && !z) {
    if (template === "strength" || template === "race") return null;
    return <p className="target-missing">Renseigne ta FC max (et ta VO2max si ta montre la donne) dans Compte : chaque séance affichera ses allures et son cardio cibles.</p>;
  }
  return (
    <>
    <div className="target">
      {t.pace && <span><small>Allure sur plat{hot ? ` · corrigée chaleur (+${Math.round((f - 1) * 100)} %)` : ""}</small><b className="mono">{fmtPace(slowed(t.pace.fast, f))}–{fmtPace(slowed(t.pace.slow, f))} /km</b>{hot && <small className="muted">habituelle {fmtPace(t.pace.fast)}–{fmtPace(t.pace.slow)} · le matin, elle reste valable</small>}</span>}
      {z && <span><small>Fréquence cardiaque{z[0].z === z[1].z ? ` · zone ${z[0].z}` : ` · zones ${z[0].z}-${z[1].z}`}</small><b className="mono">{z[0].low}–{z[1].high} bpm</b></span>}
      {t.hint && <em>{t.hint}</em>}
    </div>
    {c && (c.notes.length > 0 || day) && (
      <div className={`cond cond-${c.tone}`}>
        {day && <b className="cond-day">{day.label} · {day.tMin}–{day.tMax} °C{day.feelsMax - day.tMax >= 2 ? ` (${day.feelsMax} ressentis)` : ""}{day.windMax >= 25 ? ` · vent ${day.windMax} km/h` : ""}</b>}
        {day && duration != null && <WindowLine day={day} duration={duration} />}
        {c.notes.map((n) => <p key={n}>{n}</p>)}
      </div>
    )}
    {duration != null && <Steps targets={targets} template={template} duration={duration} title={title ?? ""} factor={f} />}
    </>
  );
}

/** Meilleur créneau du jour pour cette séance (prévision heure par heure, aujourd’hui et demain). */
function WindowLine({ day, duration }: { day: DayWeather; duration: number }) {
  const now = new Date();
  const local = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  const w: RunWindow | null = bestWindow(day.hours, duration, day.date === local ? now.getHours() + 1 : 0);
  if (!w) return null;
  const pace = w.factor > 1.005 ? `allure ralentie d’environ ${Math.round((w.factor - 1) * 100)} %` : "allure habituelle";
  return (
    <p className="cond-win">
      <b>Meilleur créneau : {clockH(w.start)} – {clockH(w.end)}</b> · {w.feels} °C ressentis{w.rain >= 20 ? `, pluie ${w.rain} %` : ", sec"}{w.wind >= 25 ? `, vent ${w.wind} km/h` : ""}, {pace}.
      {w.hottest && ` Évite ${clockH(w.hottest.h)} : ${w.hottest.feels} °C ressentis.`}
      {w.dark && " Il fera nuit sur une partie de la séance : frontale et vêtements visibles."}
      {w.storm && " Orages possibles même sur ce créneau : reste près d’un abri."}
    </p>
  );
}

/** Déroulé de la séance, étape par étape, avec l’allure et le cardio de chacune. */
function Steps({ targets, template, duration, title, factor = 1 }: { targets: Targets; template: string; duration: number; title: string; factor?: number }) {
  const steps = stepsFor({ template, duration_min: duration, title });
  if (steps.length < 2) return null;
  const bpm = (z?: [number, number]) => { if (!z) return null; const lo = targets.zones.find((x) => x.z === z[0]), hi = targets.zones.find((x) => x.z === z[1]); return lo && hi ? `${lo.low}–${hi.high} bpm` : null; };
  const pace = (k?: "E" | "T" | "I") => { const p = k ? targets.paces.find((x) => x.key === k) : null; return p ? `${fmtPace(slowed(p.fast, factor))}–${fmtPace(slowed(p.slow, factor))} /km` : null; };
  const fmtMin = (m: number) => (m < 1 ? `${Math.round(m * 60)} s` : Number.isInteger(m) ? `${m} min` : `${String(m).replace(".", ",")} min`);
  const rows: { lead: string; name: string; detail: string; kind: string }[] = [];
  steps.forEach((s) => {
    // Le marqueur de répétition suit les étapes répétées : on l’affiche en tête du bloc.
    if (s.repeat) { rows.splice(s.repeat.from, 0, { lead: `${s.repeat.times} ×`, name: "à répéter :", detail: "", kind: "rep" }); return; }
    rows.push({ lead: s.open ? "—" : fmtMin(s.min ?? 0), name: s.name, detail: [pace(s.pace), bpm(s.zone)].filter(Boolean).join(" · ") + (s.notes ? `${pace(s.pace) || bpm(s.zone) ? " — " : ""}${s.notes}` : ""), kind: s.intensity === 0 ? "work" : s.intensity === 4 ? "rest" : "easy" });
  });
  return (
    <ol className="steps">
      {rows.map((r, k) => <li key={k} className={`st-${r.kind}`}><b>{r.lead}</b><span>{r.name}{r.detail && <small>{r.detail}</small>}</span></li>)}
    </ol>
  );
}

/** Tableau des allures et des zones cardio personnelles. */
export function TargetsTable({ targets }: { targets: Targets }) {
  if (!targets.paces.length && !targets.zones.length) return null;
  return (
    <div className="targets-grid">
      {targets.paces.length > 0 && (
        <div>
          <h3 style={{ marginBottom: 8 }}>Tes allures d’entraînement</h3>
          <ul className="tlist">
            {targets.paces.map((p) => (
              <li key={p.key}><span><b>{p.label}</b><small>{p.use}</small></span><span className="mono">{fmtPace(p.fast)}–{fmtPace(p.slow)}<small> /km</small></span></li>
            ))}
          </ul>
        </div>
      )}
      {targets.zones.length > 0 && (
        <div>
          <h3 style={{ marginBottom: 8 }}>Tes zones cardio</h3>
          <ul className="tlist">
            {targets.zones.map((z) => (
              <li key={z.z}><span><b><i className={`zchip z${z.z}`}>Z{z.z}</i>{z.label}</b></span><span className="mono">{z.low}–{z.high}<small> bpm</small></span></li>
            ))}
          </ul>
          <p className="muted small" style={{ margin: "8px 0 0" }}>{targets.method === "reserve" ? "Calculées sur ta réserve cardiaque (FC max et FC repos)." : "Calculées sur ta FC max. Ajoute ta FC repos pour des zones plus justes."}</p>
        </div>
      )}
    </div>
  );
}
