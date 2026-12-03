import { json, withUser } from "@/lib/api";
import { loadGoal, readPlanMeta, resolveToday } from "@/lib/service";
import { loadSpecifics } from "@/lib/specifics";

/** Spécificités de la course principale (chaleur, altitude, nuit) et ce que le plan en fait. */
export const GET = withUser(async (user, req) => {
  const today = resolveToday(new URL(req.url).searchParams.get("today"));
  const goal = await loadGoal(user.id);
  if (!goal || goal.date <= today) return json({ status: "nogoal" });
  const r = await loadSpecifics(user.id, goal, readPlanMeta(goal)?.estimate ?? null);
  return json({ status: "ok", ...r });
});
