import { json, withUser } from "@/lib/api";
import { estimateVo2 } from "@/lib/engine/vo2";
import { fmtPace, trainingTargets } from "@/lib/engine/paces";
import { mountainIndex, trailProfile } from "@/lib/engine/trail-profile";
import { loadActivities, loadGoal, loadProfile, readPlanMeta, resolveToday, toActivityLike, toVo2Run } from "@/lib/service";

/** Profil trail : points forts, points faibles et quoi travailler (comparé à la course choisie). */
export const GET = withUser(async (user, req) => {
  const today = resolveToday(new URL(req.url).searchParams.get("today"));
  const [rows, profile, goal] = await Promise.all([loadActivities(user.id, "0000-01-01"), loadProfile(user.id), loadGoal(user.id)]);
  const vo2 = estimateVo2(
    rows.map(toVo2Run),
    today, { hrMax: profile.hr_max, hrRest: profile.hr_rest, watch: profile.vo2_watch },
  );
  const vdot = vo2.paceVdot;
  const i = trainingTargets(vdot, vo2.hrMax, profile.hr_rest).paces.find((p) => p.key === "I");
  const meta = goal && goal.date > today ? readPlanMeta(goal) : null;
  let lossPerGain = 1, routeLoss: number | null = null;
  try { const r = goal?.route ? JSON.parse(goal.route) : null; if (r?.gainM) { lossPerGain = r.lossM / r.gainM; routeLoss = r.lossM; } } catch { /* tracé illisible */ }
  const tp = trailProfile(rows.map(toActivityLike), today, vdot,
    meta ? { longMin: meta.demands.longMin, weeklyMin: meta.demands.weeklyMin, weeklyGain: meta.demands.weeklyGain, lossPerGain } : null,
    i ? `${fmtPace(i.fast)}–${fmtPace(i.slow)}` : null);
  const acts = rows.map(toActivityLike);
  const race = meta ? { distanceKm: meta.race.distanceKm, gainM: meta.race.gainM, lossM: routeLoss } : goal && goal.date > today && goal.distance_km && goal.gain_m ? { distanceKm: goal.distance_km, gainM: goal.gain_m, lossM: routeLoss } : null;
  const mountain = mountainIndex(acts, today, race);
  return json({ ...tp, mountain: { ...mountain, raceName: race ? goal!.name : null }, race: meta ? { name: meta.race.name } : null });
});
