import { all, run } from "@/db/client";
import { destroySession } from "@/lib/auth";
import { json, withUser } from "@/lib/api";
import { unlink } from "@/lib/strava";

/** Export RGPD : toutes les données du compte, sans les jetons. */
export const GET = withUser(async (user) => {
  const [profile, goal, activities, checkins, plan, sideRaces, coach, terrains, dayNotes, shoes, absences, raceDebriefs, fuelLogs, fuelProducts, fuelIntakes, sweatTests, nextGoals, pastMainRaces, returnChecks, raceMind] = await Promise.all([
    all("SELECT user_id, level, days_per_week, long_day, max_weekly_minutes, hr_max, hr_rest, vo2_watch, weight_kg, reminder, onboarded_at, health_consent_at, updated_at FROM profiles WHERE user_id = ?", [user.id]),
    all("SELECT * FROM goals WHERE user_id = ?", [user.id]),
    all("SELECT * FROM activities WHERE user_id = ? ORDER BY date", [user.id]),
    all("SELECT * FROM checkins WHERE user_id = ? ORDER BY date", [user.id]),
    all("SELECT * FROM plan_sessions WHERE user_id = ? ORDER BY date", [user.id]),
    all("SELECT * FROM side_races WHERE user_id = ? ORDER BY date", [user.id]),
    all("SELECT role, content, at FROM coach_messages WHERE user_id = ? ORDER BY at", [user.id]),
    all("SELECT id, kind, name, note, lat, lon, data, created_at FROM terrains WHERE user_id = ? ORDER BY created_at", [user.id]),
    all("SELECT date, note, signals, updated_at FROM day_notes WHERE user_id = ? ORDER BY date", [user.id]),
    all("SELECT * FROM shoes WHERE user_id = ? ORDER BY created_at", [user.id]),
    all("SELECT kind, start_date, end_date, zone, pain, cross FROM absences WHERE user_id = ?", [user.id]),
    all("SELECT race_key, planned, rpe, tags, note, updated_at FROM race_debriefs WHERE user_id = ?", [user.id]),
    all("SELECT date, feel, target, updated_at FROM fuel_logs WHERE user_id = ? ORDER BY date", [user.id]),
    all("SELECT id, name, brand, kind, carbs, sodium, caffeine, unit, barcode, source, archived, created_at FROM fuel_products WHERE user_id = ? ORDER BY created_at", [user.id]),
    all("SELECT date, items, carbs, minutes, g_per_hour, target, updated_at FROM fuel_intakes WHERE user_id = ? ORDER BY date", [user.id]),
    all("SELECT date, rate, loss_pct, drank_ml, minutes, band, created_at FROM sweat_tests WHERE user_id = ? ORDER BY date", [user.id]),
    all("SELECT name, date, distance_km, gain_m, route, place, gear, anchor, chained, created_at FROM next_goals WHERE user_id = ? ORDER BY date", [user.id]),
    all("SELECT date, name, distance_km, gain_m, archived_at FROM race_archive WHERE user_id = ? ORDER BY date", [user.id]),
    all("SELECT date, pain FROM return_checks WHERE user_id = ? ORDER BY date", [user.id]),
    all("SELECT race_date, data FROM race_mind WHERE user_id = ? ORDER BY race_date", [user.id]),
  ]);
  return new Response(JSON.stringify({ exportedAt: new Date().toISOString(), user, profile: profile[0] ?? null, goal: goal[0] ?? null, activities, checkins, dayNotes, plan, sideRaces, coach, terrains, shoes, absences, raceDebriefs, fuelLogs, fuelProducts, fuelIntakes, sweatTests, nextGoals, pastMainRaces, returnChecks, raceMind }, null, 2), {
    headers: { "Content-Type": "application/json", "Content-Disposition": `attachment; filename="trail-pilot-export.json"` },
  });
});

export const DELETE = withUser(async (user) => {
  await unlink(user.id);
  await run("UPDATE feedback SET user_id = NULL WHERE user_id = ?", [user.id]);
  for (const t of ["race_mind", "return_checks", "race_archive", "next_goals", "sweat_tests", "fuel_intakes", "fuel_products", "fuel_logs", "race_debriefs", "day_notes", "shoes", "absences", "plan_learning", "plan_sessions", "checkins", "activities", "goals", "side_races", "coach_messages", "terrains", "push_subs", "app_tokens", "profiles", "app_sessions"]) await run(`DELETE FROM ${t} WHERE user_id = ?`, [user.id]);
  await run("DELETE FROM app_kv WHERE key IN (?, ?, ?)", [`cal:${user.id}`, `tracks:${user.id}`, `share:${user.id}`]);
  await run("DELETE FROM app_users WHERE id = ?", [user.id]);
  await destroySession();
  return json({ ok: true });
});
