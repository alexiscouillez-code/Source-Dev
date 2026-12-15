import "server-only";
import { all } from "@/db/client";
import { loadCalibration } from "./calibration";
import { addDays, diffDays, mondayOf } from "./engine/dates";
import { ENGINE, raceDemands, type PlanItem, type Template } from "./engine/planner";
import { cleanAnchor } from "./engine/race-anchor";
import { projectSeason, seasonWeeks, type SeasonRaceIn } from "./engine/season-plan";
import { estimateVo2 } from "./engine/vo2";
import { cleanMind, type MindData } from "./engine/mind";
import { loadNextGoals, rollSeason } from "./season";
import { loadGoal, loadSideRaces, loadState, readAnchor, readGear, readPlanMeta, reconcile, regeneratePlan, toActivityLike, toVo2Run, type PlanRow } from "./service";

/**
 * Planning de la saison : de cette semaine à la dernière course principale. Jusqu'à la course que vise le plan, les séances
 * enregistrées (avec leur statut) ; au-delà, la prévision du moteur pour chaque course suivante (voir engine/season-plan).
 * Avec `full`, ajoute ce qu'il faut pour l'export : tracé, matériel et plan mental de chaque course principale.
 */
export async function seasonPlanView(userId: number, today: string, full = false) {
  if (await rollSeason(userId, today)) await regeneratePlan(userId, today);
  await reconcile(userId, today);
  let goal = await loadGoal(userId);
  let meta = readPlanMeta(goal);
  // Plan enregistré périmé (nouvelle semaine, autre course, moteur plus récent) : recalculé d'abord, comme dans le Planning.
  if (goal && goal.date > today && (!meta || meta.engine !== ENGINE || mondayOf(meta.generatedOn) < mondayOf(today) || meta.race.date !== goal.date)) {
    await regeneratePlan(userId, today);
    goal = await loadGoal(userId); meta = readPlanMeta(goal);
  }
  const [next, sides, { profile, acts, tl, physio }, calib] = await Promise.all([loadNextGoals(userId), loadSideRaces(userId), loadState(userId, today), loadCalibration(userId, today)]);
  const from = mondayOf(today);
  const activeOn = !!goal && goal.date >= today;
  const rows = activeOn
    ? await all<PlanRow>("SELECT * FROM plan_sessions WHERE user_id = ? AND date BETWEEN ? AND ? ORDER BY date, id", [userId, from, goal!.date])
    : await all<PlanRow>("SELECT * FROM plan_sessions WHERE user_id = ? AND date >= ? ORDER BY date, id", [userId, from]);
  const planned: PlanItem[] = rows.filter((r) => r.date > today && r.status !== "skipped").map((r) => ({
    date: r.date, template: r.template as Template, title: r.title, sport: r.sport, durationMin: r.duration_min, gainM: r.gain_m, rpeTarget: r.rpe_target, description: r.description, phase: r.phase,
  }));

  const vdot = estimateVo2(acts.map(toVo2Run), today, { hrMax: profile.hr_max, hrRest: profile.hr_rest, watch: profile.vo2_watch }).paceVdot;
  const pp = { daysPerWeek: profile.days_per_week, longDay: profile.long_day, maxWeeklyMinutes: profile.max_weekly_minutes, level: profile.level };
  const readA = (v: string | null | undefined) => { try { return v ? cleanAnchor(JSON.parse(v)) : null; } catch { return null; } };
  const upcoming = next.filter((n) => n.date > today && (!activeOn || n.date > goal!.date));
  const active: SeasonRaceIn | null = activeOn ? { key: "main", name: goal!.name, date: goal!.date, distanceKm: goal!.distance_km, gainM: goal!.gain_m, anchor: readAnchor(goal) } : null;
  const segs = projectSeason({
    today, profile: pp, physio, activities: acts.map(toActivityLike), planned, active,
    next: upcoming.map((n) => ({ key: `next:${n.id}`, name: n.name, date: n.date, distanceKm: n.distance_km, gainM: n.gain_m, anchor: readA(n.anchor) })),
    sides: sides.map((s) => ({ name: s.name, date: s.date, distanceKm: s.distanceKm, gainM: s.gainM, priority: s.priority })),
    vdot, calib: calib.n ? calib : null,
  });

  // Temps estimé avec la forme actuelle : les mêmes chiffres que dans Courses (la course active garde celui de son plan).
  const est = (r: SeasonRaceIn) => {
    const e = raceDemands({ name: r.name, date: r.date, distanceKm: r.distanceKm, gainM: r.gainM, anchor: r.anchor ?? null }, profile.level, tl.ctl, vdot, calib.factor).estimate;
    return { low: Math.round(e.low / 5) * 5, high: Math.round(e.high / 5) * 5 };
  };
  const round5 = (e: { low: number; high: number }) => ({ low: Math.round(e.low / 5) * 5, high: Math.round(e.high / 5) * 5 });
  const races = [
    ...(active && meta ? [{ key: active.key, id: null as number | null, name: active.name, date: active.date, distanceKm: goal!.distance_km, gainM: goal!.gain_m, active: true, projected: false,
      estimate: round5(meta.estimate), verdict: meta.verdict, headline: meta.headline, startsOn: meta.weeks[0]?.monday ?? from, hasRoute: !!goal!.route }] : []),
    ...segs.map((s) => {
      const n = upcoming.find((x) => `next:${x.id}` === s.race.key)!;
      return { key: s.race.key, id: n.id as number | null, name: s.race.name, date: s.race.date, distanceKm: n.distance_km, gainM: n.gain_m, active: false, projected: true,
        estimate: est(s.race), verdict: s.plan.verdict, headline: s.plan.headline, startsOn: s.plan.weeks[0]?.monday ?? s.race.date, hasRoute: !!n.route, recovery: s.recovery };
    }),
  ];
  const to = races.length ? races[races.length - 1].date : rows.length ? rows[rows.length - 1].date : addDays(today, 21);
  const weeks = seasonWeeks(from, [
    ...(active && meta ? [{ race: active.key, projected: false, weeks: meta.weeks }] : []),
    ...segs.map((s) => ({ race: s.race.key, projected: true, weeks: s.plan.weeks })),
  ], to);

  const sessions = [
    ...rows.map((r) => ({ date: r.date, template: r.template, title: r.title, sport: r.sport, durationMin: r.duration_min, gainM: r.gain_m, rpeTarget: r.rpe_target, description: r.description, phase: r.phase, status: r.status, projected: false })),
    ...segs.flatMap((s) => s.items.map((i) => ({ date: i.date, template: i.template as string, title: i.title, sport: i.sport, durationMin: i.durationMin, gainM: i.gainM, rpeTarget: i.rpeTarget, description: i.description, phase: i.phase, status: "forecast", projected: true }))),
  ].filter((s) => s.date >= from && s.date <= to);

  const view = {
    today, from, to, weeksCount: weeks.length,
    races, weeks, sessions,
    sides: sides.filter((s) => s.date >= from && s.date <= to).map((s) => ({ name: s.name, date: s.date, priority: s.priority, distanceKm: s.distanceKm, gainM: s.gainM })),
    level: profile.level, daysTo: races.length ? diffDays(today, to) : null,
  };
  if (!full) return view;

  // Export : tracé, matériel et plan mental de chaque course principale, pour son plan de course.
  const read = <T,>(v: string | null | undefined, d: T): T => { try { return v ? (JSON.parse(v) as T) : d; } catch { return d; } };
  const minds = await all<{ race_date: string; data: string }>("SELECT race_date, data FROM race_mind WHERE user_id = ? AND race_date >= ?", [userId, today]);
  const mindOf = (date: string): MindData => { const m = minds.find((x) => x.race_date === date); try { return m ? cleanMind(JSON.parse(m.data)) : { why: "", word: "", parades: {} }; } catch { return { why: "", word: "", parades: {} }; } };
  const details = races.map((r) => {
    const src = r.active ? goal! : upcoming.find((n) => `next:${n.id}` === r.key)!;
    return { key: r.key, route: read(src.route, null), gear: readGear(src), mind: mindOf(r.date) };
  });
  return { ...view, details };
}
