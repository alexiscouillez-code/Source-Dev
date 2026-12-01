import "server-only";
import { all, one } from "@/db/client";
import { addDays, diffDays } from "./engine/dates";
import { prepRecap } from "./engine/prep";
import { timeline } from "./engine/timeline";
import { pastRaces } from "./debrief";
import { loadActivities, loadProfile, physioOf, toActivityLike } from "./service";

/**
 * Bilan de préparation d’une course principale passée : la préparation commence à la première séance du plan
 * après la course principale précédente (6 mois au plus), et finit la veille de la course.
 */
export async function loadPrep(userId: number, today: string, key: string) {
  const r = (await pastRaces(userId, today)).find((x) => x.key === key && x.main);
  if (!r) return null;
  const prev = await one<{ d: string | null }>("SELECT MAX(date) AS d FROM race_archive WHERE user_id = ? AND date < ?", [userId, r.date]);
  const floor = prev?.d && prev.d > addDays(r.date, -182) ? prev.d : addDays(r.date, -182);
  const first = await one<{ d: string | null }>("SELECT MIN(date) AS d FROM plan_sessions WHERE user_id = ? AND date > ? AND date < ?", [userId, floor, r.date]);
  let start = first?.d ?? addDays(r.date, -84);
  if (diffDays(start, r.date) < 14) start = addDays(r.date, -14);
  const eve = addDays(r.date, -1);
  const [profile, rows, sessions, fuel] = await Promise.all([
    loadProfile(userId), loadActivities(userId, addDays(start, -180)),
    all<{ date: string; status: string; template: string }>("SELECT date, status, template FROM plan_sessions WHERE user_id = ? AND date >= ? AND date <= ?", [userId, start, eve]),
    all<{ date: string; feel: string; target: number | null }>("SELECT date, feel, target FROM fuel_logs WHERE user_id = ? AND date >= ? AND date <= ?", [userId, start, eve]),
  ]);
  const acts = rows.filter((a) => a.date <= eve).map(toActivityLike);
  const tl = timeline(acts, physioOf(profile), eve, diffDays(start, eve) + 2);
  return { name: r.name, date: r.date, distanceKm: r.distanceKm, gainM: r.gainM, ...prepRecap({ start, raceDate: r.date, acts, sessions, points: tl.points, fuel }) };
}
