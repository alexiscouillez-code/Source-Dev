import { body, HttpError, json, withUser } from "@/lib/api";
import { one, run } from "@/db/client";
import { ZONES } from "@/lib/engine/legs";
import { addDays, diffDays } from "@/lib/engine/dates";
import { loadAbsence, regeneratePlan, resolveToday, type AbsenceKind } from "@/lib/service";

const KINDS: AbsenceKind[] = ["malade", "blesse", "deplacement"];
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** Mode imprévu : déclarer une période de maladie, de blessure (zone, douleur, sport sans impact) ou de déplacement, puis recalculer le plan. */
export const GET = withUser(async (user, req) => json({ absence: await loadAbsence(user.id, resolveToday(new URL(req.url).searchParams.get("today"))) }));

export const POST = withUser(async (user, req) => {
  const b = await body(req);
  const today = resolveToday(typeof b.today === "string" ? b.today : null);
  const kind = KINDS.find((k) => k === b.kind);
  const start = typeof b.start === "string" && DAY.test(b.start) ? b.start : null, end = typeof b.end === "string" && DAY.test(b.end) ? b.end : null;
  if (!kind || !start || !end) throw new HttpError(400, "Indique le motif et les dates.");
  if (end < start) throw new HttpError(400, "La date de fin est avant la date de début.");
  if (start < addDays(today, -30) || diffDays(start, end) > 90) throw new HttpError(400, "Période trop longue ou trop ancienne (90 jours au plus).");
  // Blessure : la zone douloureuse est une donnée de santé, enregistrée seulement avec l'accord santé.
  const injured = kind === "blesse";
  if (injured && b.healthConsent === true) await run("UPDATE profiles SET health_consent_at = COALESCE(health_consent_at, ?) WHERE user_id = ?", [Date.now(), user.id]);
  const consent = injured && !!(await one<{ ok: number }>("SELECT 1 AS ok FROM profiles WHERE user_id = ? AND health_consent_at IS NOT NULL", [user.id]));
  const zone = consent && typeof b.zone === "string" && b.zone in ZONES ? b.zone : null;
  const pain = injured && Number.isInteger(b.pain) && (b.pain as number) >= 0 && (b.pain as number) <= 10 ? b.pain as number : null;
  const cross = injured && b.cross === true ? 1 : 0;
  const prev = await one<{ kind: string; start_date: string }>("SELECT kind, start_date FROM absences WHERE user_id = ?", [user.id]);
  await run(`INSERT INTO absences(user_id, kind, start_date, end_date, zone, pain, cross, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(user_id) DO UPDATE SET kind = excluded.kind, start_date = excluded.start_date, end_date = excluded.end_date, zone = excluded.zone, pain = excluded.pain, cross = excluded.cross, created_at = excluded.created_at`, [user.id, kind, start, end, zone, pain, cross, Date.now()]);
  // Nouvelle blessure : la reprise repart de la première étape.
  if (!prev || prev.kind !== kind || prev.start_date !== start) await run("DELETE FROM return_checks WHERE user_id = ?", [user.id]);
  // Séances déjà passées ou du jour comprises dans la période : marquées « sautées » plutôt que « manquées ».
  if (kind !== "deplacement") await run("UPDATE plan_sessions SET status = 'skipped', updated_at = ? WHERE user_id = ? AND date BETWEEN ? AND ? AND date <= ? AND status IN ('planned', 'adapted', 'missed') AND template != 'race'", [Date.now(), user.id, start, end, today]);
  await regeneratePlan(user.id, today);
  return json({ ok: true });
});

/** Reprise après blessure : douleur notée après une séance (0 à 10), qui fait avancer, répéter ou reculer l’étape. */
export const PUT = withUser(async (user, req) => {
  const b = await body(req);
  const today = resolveToday(typeof b.today === "string" ? b.today : null);
  const pain = b.pain;
  if (!Number.isInteger(pain) || (pain as number) < 0 || (pain as number) > 10) throw new HttpError(400, "Note de douleur de 0 à 10.");
  const a = await loadAbsence(user.id, today);
  if (!a || a.kind !== "blesse" || a.end >= today) throw new HttpError(400, "Pas de reprise après blessure en cours.");
  await run("INSERT INTO return_checks(user_id, date, pain, created_at) VALUES (?, ?, ?, ?) ON CONFLICT(user_id, date) DO UPDATE SET pain = excluded.pain, created_at = excluded.created_at", [user.id, today, pain as number, Date.now()]);
  await regeneratePlan(user.id, today);
  return json({ absence: await loadAbsence(user.id, today) });
});

export const DELETE = withUser(async (user, req) => {
  const today = resolveToday(new URL(req.url).searchParams.get("today"));
  await run("DELETE FROM absences WHERE user_id = ?", [user.id]);
  await run("DELETE FROM return_checks WHERE user_id = ?", [user.id]);
  await regeneratePlan(user.id, today);
  return json({ ok: true });
});
