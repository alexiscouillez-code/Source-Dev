import { json, withUser } from "@/lib/api";
import { resolveToday } from "@/lib/service";
import { seasonPlanView } from "@/lib/seasonPlan";

/** Planning de toute la saison, jusqu'à la dernière course principale (?export=1 : avec tracés, matériel et plans mentaux). */
export const GET = withUser(async (user, req) => {
  const q = new URL(req.url).searchParams;
  return json(await seasonPlanView(user.id, resolveToday(q.get("today")), q.get("export") === "1"));
});
