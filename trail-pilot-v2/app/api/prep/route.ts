import { HttpError, json, withUser } from "@/lib/api";
import { loadPrep } from "@/lib/prep";
import { resolveToday } from "@/lib/service";

/** Bilan de la préparation d’une course principale passée (?key=main:<date>). */
export const GET = withUser(async (user, req) => {
  const q = new URL(req.url).searchParams;
  const key = q.get("key");
  if (!key || !/^main:\d{4}-\d{2}-\d{2}$/.test(key)) throw new HttpError(400, "Course inconnue.");
  const prep = await loadPrep(user.id, resolveToday(q.get("today")), key);
  if (!prep) throw new HttpError(404, "Course inconnue.");
  return json({ prep });
});
