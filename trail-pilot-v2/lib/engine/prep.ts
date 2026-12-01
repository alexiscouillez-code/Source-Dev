/**
 * Bilan de la préparation d’une course principale : de la première séance du plan à la veille de la course.
 * Volume, dénivelé, heures, régularité (séances faites sur séances prévues, hors imprévus), forme de fond
 * au début et à la veille, plus longue sortie, sorties où l’alimentation a été entraînée, semaine par semaine.
 */
import { addDays, diffDays, mondayOf } from "./dates";
import { isFoot, type ActivityLike } from "./load";

export interface PrepWeek { monday: string; minutes: number; km: number; gain: number }
export interface PrepRecap {
  start: string; end: string; weeks: number;
  km: number; gain: number; minutes: number; runs: number;
  longest: { minutes: number; date: string } | null; biggestGain: { gain: number; date: string } | null;
  planned: number; done: number; consistency: number | null;
  ctl: { start: number; end: number } | null;
  fuel: { tests: number; ok: number; best: number | null };
  perWeek: PrepWeek[];
}

export function prepRecap(o: {
  start: string; raceDate: string; acts: ActivityLike[];
  sessions: { date: string; status: string; template: string }[];
  points: { date: string; ctl: number }[];
  fuel: { date: string; feel: string; target: number | null }[];
}): PrepRecap {
  const end = addDays(o.raceDate, -1);
  const inside = (d: string) => d >= o.start && d <= end;
  const acts = o.acts.filter((a) => inside(a.date));
  const foot = acts.filter((a) => isFoot(a.sport));
  const weeks = Math.max(1, Math.ceil((diffDays(o.start, end) + 1) / 7));
  const byWeek = new Map<string, PrepWeek>();
  for (let m = mondayOf(o.start); m <= end; m = addDays(m, 7)) byWeek.set(m, { monday: m, minutes: 0, km: 0, gain: 0 });
  for (const a of acts) {
    const w = byWeek.get(mondayOf(a.date)); if (!w) continue;
    w.minutes += a.durationMin;
    if (isFoot(a.sport)) { w.km += a.distanceKm ?? 0; w.gain += a.gainM ?? 0; }
  }
  const longestAct = foot.reduce<ActivityLike | null>((m, a) => (!m || a.durationMin > m.durationMin ? a : m), null);
  const climbAct = foot.reduce<ActivityLike | null>((m, a) => (!m || (a.gainM ?? 0) > (m.gainM ?? 0) ? a : m), null);
  // Séances prévues : hors course, hors séances « sautées » (imprévu déclaré) ; une séance adaptée compte comme prévue.
  const plan = o.sessions.filter((s) => inside(s.date) && s.template !== "race" && s.status !== "skipped");
  const done = plan.filter((s) => s.status === "done").length;
  const at = (d: string) => o.points.find((p) => p.date === d) ?? null;
  const p0 = at(o.start) ?? o.points.find((p) => p.date >= o.start) ?? null, p1 = at(end) ?? [...o.points].reverse().find((p) => p.date <= end) ?? null;
  const fuel = o.fuel.filter((f) => inside(f.date));
  const okTargets = fuel.filter((f) => f.feel === "ok" && f.target != null).map((f) => f.target!);
  const r = (n: number) => Math.round(n);
  return {
    start: o.start, end, weeks,
    km: r(foot.reduce((s, a) => s + (a.distanceKm ?? 0), 0)), gain: r(foot.reduce((s, a) => s + (a.gainM ?? 0), 0)),
    minutes: r(acts.reduce((s, a) => s + a.durationMin, 0)), runs: foot.length,
    longest: longestAct ? { minutes: r(longestAct.durationMin), date: longestAct.date } : null,
    biggestGain: climbAct && (climbAct.gainM ?? 0) > 0 ? { gain: r(climbAct.gainM!), date: climbAct.date } : null,
    planned: plan.length, done, consistency: plan.length ? r((done / plan.length) * 100) : null,
    ctl: p0 && p1 ? { start: r(p0.ctl), end: r(p1.ctl) } : null,
    fuel: { tests: fuel.length, ok: fuel.filter((f) => f.feel === "ok").length, best: okTargets.length ? Math.max(...okTargets) : null },
    perWeek: [...byWeek.values()].map((w) => ({ ...w, minutes: r(w.minutes), km: r(w.km), gain: r(w.gain) })),
  };
}
