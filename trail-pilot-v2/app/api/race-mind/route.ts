import { body, HttpError, json, withUser } from "@/lib/api";
import { one, run } from "@/db/client";
import { cleanMind, type MindData } from "@/lib/engine/mind";

const dateOf = (v: unknown) => { if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) throw new HttpError(400, "Course inconnue."); return v; };

/** Plan mental d'une course (?date=AAAA-MM-JJ) : pourquoi, mot-clé, parades. */
export const GET = withUser(async (user, req) => {
  const date = dateOf(new URL(req.url).searchParams.get("date"));
  const r = await one<{ data: string }>("SELECT data FROM race_mind WHERE user_id = ? AND race_date = ?", [user.id, date]);
  let data: MindData = { why: "", word: "", parades: {} };
  try { if (r) data = cleanMind(JSON.parse(r.data)); } catch { /* données illisibles */ }
  return json({ mind: data });
});

export const PUT = withUser(async (user, req) => {
  const b = await body(req);
  const date = dateOf(b.date);
  const data = cleanMind(b);
  if (!data.why && !data.word && !Object.keys(data.parades).length) {
    await run("DELETE FROM race_mind WHERE user_id = ? AND race_date = ?", [user.id, date]);
    return json({ mind: data });
  }
  await run("INSERT INTO race_mind(user_id, race_date, data, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(user_id, race_date) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at", [user.id, date, JSON.stringify(data), Date.now()]);
  return json({ mind: data });
});
