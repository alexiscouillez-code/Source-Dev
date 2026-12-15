import { addDays, diffDays, mondayOf } from "./dates";
import { withSideRaces, withStrength, type SideRace } from "./extras";
import type { ActivityLike, Physio, Sport } from "./load";
import { buildRacePlan, type PlanItem, type PlannerProfile, type PlanWeek, type RacePlan } from "./planner";
import type { RaceAnchor } from "./race-anchor";
import { effortOf, recoveryDays, withRecovery } from "./season";
import { timeline } from "./timeline";

/**
 * Planning de toute la saison, jusqu'à la dernière course principale.
 *
 * Le plan enregistré ne vise que la prochaine course principale : c'est lui qui s'affiche jusqu'à elle. Pour chacune des
 * suivantes, le moteur refait ce qu'il fera le lendemain de la course précédente : il part de l'historique tel qu'il sera
 * à ce moment-là (tes vraies sorties, puis les séances prévues d'ici là, course comprise), récupère, reconstruit le volume
 * et s'affûte. C'est une prévision : le vrai plan est recalculé après chaque course, sur ce que tu auras réellement fait.
 */
export interface SeasonRaceIn { key: string; name: string; date: string; distanceKm: number | null; gainM: number | null; anchor?: RaceAnchor | null }
export interface SeasonSegment { race: SeasonRaceIn; plan: RacePlan; items: PlanItem[]; recovery: string | null }

const SPORTS = new Set<Sport>(["trail", "course", "rando", "velo", "renfo", "autre"]);
/** Une séance prévue vue comme une sortie faite (pour l'historique des courses suivantes) : durée, dénivelé, effort visé. */
export const asDone = (p: Pick<PlanItem, "date" | "sport" | "durationMin" | "gainM" | "rpeTarget">): ActivityLike => ({
  date: p.date, sport: SPORTS.has(p.sport as Sport) ? (p.sport as Sport) : "course", durationMin: p.durationMin, gainM: p.gainM, rpe: p.rpeTarget,
});

export function projectSeason(o: {
  today: string; profile: PlannerProfile; physio: Physio;
  /** Sorties réelles, jusqu'à aujourd'hui. */
  activities: ActivityLike[];
  /** Séances du plan enregistré après aujourd'hui, course active comprise. */
  planned: PlanItem[];
  /** Course que vise le plan enregistré (null : aucune). */
  active: SeasonRaceIn | null;
  /** Courses principales suivantes, dans l'ordre des dates. */
  next: SeasonRaceIn[];
  sides: SideRace[]; vdot: number | null; calib: { factor: number; n: number } | null;
}): SeasonSegment[] {
  let history: ActivityLike[] = [...o.activities.filter((a) => a.date <= o.today), ...o.planned.filter((p) => p.date > o.today).map(asDone)];
  let prev = o.active && o.active.date >= o.today ? o.active : null;
  const out: SeasonSegment[] = [];
  for (const race of [...o.next].sort((a, b) => a.date.localeCompare(b.date))) {
    if (prev && race.date <= prev.date) continue;
    // Le plan suivant est calculé le lendemain de la course précédente (sinon, dès aujourd'hui).
    const t0 = prev ? addDays(prev.date, 1) : o.today;
    if (diffDays(t0, race.date) < 2) continue;
    const hist = history.filter((a) => a.date <= t0);
    const tl = timeline(hist, o.physio, t0);
    const r = buildRacePlan({
      today: t0, profile: o.profile, activities: hist, vdot: o.vdot, calib: o.calib,
      goal: { name: race.name, date: race.date, distanceKm: race.distanceKm, gainM: race.gainM, anchor: race.anchor ?? null },
      load: { ctl: tl.ctl, atl: tl.atl, ratio: tl.ratio, calibrated: tl.calibrated },
    });
    let items = r.items, recovery: string | null = null;
    if (prev) {
      const rec = withRecovery(items, prev, t0); items = rec.items; recovery = rec.note;
      // Semaines entièrement dans la récupération : affichées comme telles (le plan les compte comme de la fondation).
      const end = addDays(prev.date, recoveryDays(effortOf(prev.distanceKm, prev.gainM)));
      const name = prev.name;
      r.plan.weeks = r.plan.weeks.map((w) => (addDays(w.monday, 6) <= end ? { ...w, phase: "Récupération", focus: `Récupération après ${name} : repos, puis footings faciles`, light: true } : w));
    }
    items = withSideRaces(withStrength(items), o.sides, { start: addDays(t0, 1), level: o.profile.level, ctl: tl.ctl, mainDate: race.date });
    out.push({ race, plan: r.plan, items, recovery });
    history = [...hist, ...items.map(asDone)];
    prev = race;
  }
  return out;
}

export interface SeasonWeek { monday: string; phase: string; focus: string; light: boolean; race: string; projected: boolean }

/**
 * Semaines de la saison, du lundi `from` au lundi de la dernière course : phase et thème de chaque semaine, d'après le plan
 * qui la couvre. La semaine d'une course garde la course (et non le début du plan suivant).
 */
export function seasonWeeks(from: string, parts: { race: string; projected: boolean; weeks: PlanWeek[] }[], to: string): SeasonWeek[] {
  const byMonday = new Map<string, SeasonWeek>();
  for (const p of parts) for (const w of p.weeks) {
    if (w.monday < from || byMonday.has(w.monday)) continue;
    byMonday.set(w.monday, { monday: w.monday, phase: w.phase, focus: w.focus, light: w.light, race: p.race, projected: p.projected });
  }
  const out: SeasonWeek[] = [];
  const last = mondayOf(to);
  let fallback = parts[0] ? { race: parts[0].race, projected: parts[0].projected } : { race: "", projected: false };
  for (let m = mondayOf(from); m <= last; m = addDays(m, 7)) {
    const w = byMonday.get(m);
    if (w) { out.push(w); fallback = { race: w.race, projected: w.projected }; }
    else out.push({ monday: m, phase: "Récupération", focus: "Récupération, puis reprise en douceur", light: true, ...fallback });
  }
  return out;
}
