"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, dayLabel, fmtDur, fmtNum } from "./client";
import { kindOf } from "./DaySheet";
import { IconShare } from "./icons";
import { StatusChip } from "./Today";
import type { RaceRoute } from "@/lib/engine/strategy";
import type { MindData } from "@/lib/engine/mind";

/**
 * Planning de toute la saison : de cette semaine à la dernière course principale. Jusqu'à la course que vise le plan,
 * les séances enregistrées ; ensuite, la prévision pour chaque course suivante (recalculée après chaque course).
 * Une ligne par semaine : sept barres (une par jour, hauteur = durée, couleur = type), le total, la phase ; toucher une
 * semaine déplie ses séances.
 */
export interface SeasonSession { date: string; template: string; title: string; sport: string; durationMin: number; gainM: number | null; rpeTarget: number; description: string; phase: string; status: string; projected: boolean }
export interface SeasonPlanRace {
  key: string; id: number | null; name: string; date: string; distanceKm: number | null; gainM: number | null; active: boolean; projected: boolean;
  estimate: { low: number; high: number }; verdict: string; headline: string; startsOn: string; hasRoute: boolean; recovery?: string | null;
}
export interface SeasonPlanWeek { monday: string; phase: string; focus: string; light: boolean; race: string; projected: boolean }
export interface SeasonPlanData {
  today: string; from: string; to: string; weeksCount: number; level: string; daysTo: number | null;
  races: SeasonPlanRace[]; weeks: SeasonPlanWeek[]; sessions: SeasonSession[];
  sides: { name: string; date: string; priority: "B" | "C"; distanceKm: number | null; gainM: number | null }[];
  details?: { key: string; route: RaceRoute | null; gear: { label: string; checked: boolean }[]; mind: MindData }[];
}

export const PHASE_TONE: Record<string, string> = {
  Fondation: "fond", "Développement": "dev", "Spécifique": "spec", "Affûtage": "taper", "Semaine de course": "race", "Récupération": "recup", Entretien: "fond",
};
const add = (d: string, n: number) => { const x = new Date(`${d}T12:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const short = (d: string) => dayLabel(d, { day: "numeric", month: "short" }).replace(".", "");
const counted = (s: SeasonSession) => s.template !== "race" && s.status !== "skipped";

export function useSeasonPlan(today: string, rev: number) {
  const [d, setD] = useState<SeasonPlanData | null>(null);
  const [err, setErr] = useState(false);
  const load = useCallback(async () => { try { setErr(false); setD(await api<SeasonPlanData>(`/api/season/plan?today=${today}`)); } catch { setErr(true); } }, [today]);
  useEffect(() => { load(); }, [load, rev]);
  return { data: d, err, reload: load };
}

export default function SeasonPlan({ today, rev, onExport }: { today: string; rev: number; onExport: (el: HTMLElement) => void }) {
  const { data: d, err, reload } = useSeasonPlan(today, rev);
  const [open, setOpen] = useState<string | null>(null);
  const byDay = useMemo(() => {
    const m = new Map<string, SeasonSession[]>();
    for (const s of d?.sessions ?? []) m.set(s.date, [...(m.get(s.date) ?? []), s]);
    return m;
  }, [d]);
  const groups = useMemo(() => {
    if (!d) return [];
    const out: { race: SeasonPlanRace | null; weeks: SeasonPlanWeek[] }[] = [];
    for (const w of d.weeks) {
      const last = out[out.length - 1];
      if (last && (last.race?.key ?? "") === w.race) last.weeks.push(w);
      else out.push({ race: d.races.find((r) => r.key === w.race) ?? null, weeks: [w] });
    }
    return out;
  }, [d]);

  if (err) return <p className="empty">Planning de la saison indisponible. <button className="link" onClick={reload}>Réessayer</button></p>;
  if (!d) return <div className="skeleton" style={{ height: 360 }} />;
  if (!d.races.length) return <p className="empty">Ajoute une course principale pour voir ta saison semaine par semaine.</p>;

  const last = d.races[d.races.length - 1];
  const dayMax = Math.max(90, ...d.sessions.filter(counted).map((s) => s.durationMin));
  return (
    <div className="sp">
      <div className="sp-top">
        <p className="sp-sum"><b>{d.weeks.length} semaines</b> jusqu’à {last.name}, le {dayLabel(last.date, { day: "numeric", month: "long", year: "numeric" })}
          {d.races.length > 1 && <> · <b>{d.races.length}</b> courses principales</>}</p>
        <button type="button" className="btn sm" onClick={(e) => onExport(e.currentTarget)}><IconShare />Exporter en PDF</button>
      </div>
      <SeasonVolume d={d} />
      <ol className="sp-groups">
        {groups.map((g, gi) => {
          const prev = gi > 0 ? groups[gi - 1].race : null;
          return (
            <li key={`${g.race?.key ?? "x"}${g.weeks[0].monday}`} className={`sp-group${g.race?.projected ? " is-projected" : ""}`}>
              {g.race && (
                <div className="sp-group-head">
                  <div>
                    <span className="eyebrow">{g.race.active ? "Plan en cours" : "Prévision"}</span>
                    <h3>Vers {g.race.name}</h3>
                  </div>
                  <span className="chip">{dayLabel(g.race.date, { day: "numeric", month: "short" }).replace(".", "")}</span>
                </div>
              )}
              {g.race?.projected && <p className="sp-note small">Prévision d’après ton plan actuel{prev ? <>, recalculée avec tes vraies sorties le lendemain de <b>{prev.name}</b></> : null}. Temps estimé <b className="mono">{fmtDur(g.race.estimate.low)} – {fmtDur(g.race.estimate.high)}</b>.</p>}
              <ul className="sp-weeks">
                {g.weeks.map((w) => {
                  const days = Array.from({ length: 7 }, (_, i) => add(w.monday, i));
                  const ss = days.flatMap((x) => byDay.get(x) ?? []);
                  const minutes = ss.filter(counted).reduce((t, s) => t + s.durationMin, 0);
                  const gain = ss.filter(counted).reduce((t, s) => t + (s.gainM ?? 0), 0);
                  const race = ss.find((s) => s.template === "race");
                  const now = today >= w.monday && today <= add(w.monday, 6);
                  const id = `spw-${w.monday}`;
                  const isOpen = open === w.monday;
                  return (
                    <li key={w.monday} className={`sp-week${now ? " is-now" : ""}${race ? " has-race" : ""}${isOpen ? " is-open" : ""}`}>
                      <button type="button" className="sp-row" aria-expanded={isOpen} aria-controls={id} onClick={() => setOpen(isOpen ? null : w.monday)}
                        aria-label={`Semaine du ${dayLabel(w.monday, { day: "numeric", month: "long" })}, ${w.phase}, ${minutes ? fmtDur(minutes) : "repos"}${race ? `, course : ${race.title}` : ""}`}>
                        <span className="sp-when"><b>{short(w.monday)} – {short(add(w.monday, 6))}</b><small className={`sp-phase ph-${PHASE_TONE[w.phase] ?? "fond"}`}>{now ? "Cette semaine · " : ""}{w.phase}</small></span>
                        <span className="sp-days" aria-hidden="true">
                          {days.map((x) => {
                            const list = (byDay.get(x) ?? []).filter((s) => s.status !== "skipped");
                            const r = list.find((s) => s.template === "race");
                            const tot = list.filter((s) => s.template !== "race").reduce((t, s) => t + s.durationMin, 0);
                            const main = [...list].sort((a, b) => b.durationMin - a.durationMin)[0];
                            if (r) return <i key={x} className="sp-bar is-race" title={r.title}><em>⚑</em></i>;
                            if (!main) return <i key={x} className="sp-bar is-rest" />;
                            return <i key={x} className={`sp-bar ev-${kindOf(main.template)}${list.every((s) => s.status === "done") ? " is-done" : ""}`} style={{ ["--h" as string]: Math.max(0.14, Math.min(1, tot / dayMax)) }} />;
                          })}
                        </span>
                        <span className="sp-tot"><b className="mono">{minutes ? fmtDur(minutes) : "—"}</b>{gain >= 50 && <small>+{fmtNum(gain)} m</small>}</span>
                      </button>
                      {isOpen && (
                        <div className="sp-detail" id={id}>
                          <p className="small soft">{w.focus}</p>
                          <ul className="sp-sess">
                            {days.flatMap((x) => (byDay.get(x) ?? []).map((s, i) => (
                              <li key={`${x}${i}`} className={`ev-${kindOf(s.template)}-b${s.status === "skipped" ? " is-skipped" : ""}`}>
                                <span className="sp-day">{dayLabel(x, { weekday: "short", day: "numeric" }).replace(".", "")}</span>
                                <span className="sp-what"><b>{s.title}</b><small>{s.description}</small></span>
                                <span className="sp-num mono">{fmtDur(s.durationMin)}{s.gainM ? <small>+{fmtNum(s.gainM)} m</small> : null}</span>
                                {!s.projected && s.status !== "planned" && <StatusChip status={s.status} />}
                              </li>
                            )))}
                            {!ss.length && <li className="sp-empty small muted">Repos.</li>}
                          </ul>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            </li>
          );
        })}
      </ol>
      <p className="muted small" style={{ margin: 0 }}>Jusqu’à ta prochaine course, ce sont les séances de ton plan. Au-delà, Trail Pilot prévoit la suite comme il la calculera : récupération, reprise, progression puis affûtage avant chaque course. Le plan de chaque course est recalculé le lendemain de la précédente, sur ce que tu auras vraiment fait.</p>
    </div>
  );
}

/** Volume de chaque semaine sur toute la saison, coloré par phase, avec les courses principales. */
function SeasonVolume({ d }: { d: SeasonPlanData }) {
  const ref = useRef<HTMLElement>(null);
  const [W, setW] = useState(340);
  useEffect(() => {
    const el = ref.current; if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(240, Math.round(e.contentRect.width))));
    ro.observe(el); return () => ro.disconnect();
  }, []);
  const H = 124, top = 26, bottom = 20;
  const mins = d.weeks.map((w) => d.sessions.filter((s) => s.date >= w.monday && s.date <= add(w.monday, 6) && counted(s)).reduce((t, s) => t + s.durationMin, 0));
  const max = Math.max(60, ...mins);
  const n = d.weeks.length, gap = n > 30 ? 1.5 : 3, bw = (W - gap * (n - 1)) / n;
  const x = (i: number) => i * (bw + gap);
  const y = (m: number) => top + (1 - m / max) * (H - top - bottom);
  const months: { i: number; label: string }[] = [];
  d.weeks.forEach((w, i) => { const first = Array.from({ length: 7 }, (_, k) => add(w.monday, k)).find((x) => x.endsWith("-01")); if (first && i > 0) months.push({ i, label: dayLabel(first, { month: "short" }).replace(".", "") }); });
  const label = `Volume par semaine sur ${n} semaines, jusqu’à ${fmtDur(max)} ; courses : ${d.races.map((r) => r.name).join(", ")}`;
  return (
    <figure className="sp-vol" ref={ref}>
      <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} role="img" aria-label={label}>
        <line x1={0} x2={W} y1={H - bottom} y2={H - bottom} className="sp-axis" />
        {d.weeks.map((w, i) => (
          <rect key={w.monday} x={x(i)} y={y(mins[i])} width={Math.max(1, bw)} height={Math.max(0, H - bottom - y(mins[i]))} rx={Math.min(3, bw / 3)}
            className={`sp-vbar ph-${PHASE_TONE[w.phase] ?? "fond"}${w.projected ? " is-projected" : ""}`}><title>{`${short(w.monday)} : ${fmtDur(mins[i])} · ${w.phase}`}</title></rect>
        ))}
        {d.races.map((r, k) => {
          const i = d.weeks.findIndex((w) => r.date >= w.monday && r.date <= add(w.monday, 6));
          if (i < 0) return null;
          const cx = x(i) + bw / 2;
          return <g key={r.key} className="sp-flag"><line x1={cx} x2={cx} y1={6} y2={H - bottom} /><path d={`M${cx} 6 h12 l-4 4.5 l4 4.5 h-12 z`} /><text x={cx + (cx > W - 30 ? -4 : 15)} y={15} textAnchor={cx > W - 30 ? "end" : "start"}>{k + 1}</text></g>;
        })}
        {months.map((m) => <text key={m.i} x={x(m.i)} y={H - 5} className="sp-month">{m.label}</text>)}
      </svg>
      <figcaption className="sp-legend">
        {["fond:Fondation", "dev:Développement", "spec:Spécifique", "taper:Affûtage", "recup:Récupération"].map((p) => { const [k, l] = p.split(":"); return d.weeks.some((w) => PHASE_TONE[w.phase] === k) ? <span key={k}><i className={`ph-${k}`} />{l}</span> : null; })}
        {d.weeks.some((w) => w.projected) && <span><i className="is-projected" />Prévision</span>}
      </figcaption>
    </figure>
  );
}
