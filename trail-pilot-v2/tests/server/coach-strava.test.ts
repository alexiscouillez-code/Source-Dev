/**
 * Règle de l’API Strava (5.3) : rien de ce qui vient de Strava, ni brut ni dérivé, dans le contexte du coach IA.
 * Test serveur sur une base SQLite jetable : `npm run test:server`.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.TURSO_DATABASE_URL = `file:${join(mkdtempSync(join(tmpdir(), "tp-coach-")), "t.db")}`;

const day = (n: number) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
const T = day(0);

test("coach : sans sortie Strava, toute l’analyse ; avec, seulement les sorties à soi", async () => {
  const { ensureSchema } = await import("../../db/migrate");
  await ensureSchema();
  const { run, one } = await import("../../db/client");
  const { coachContext } = await import("../../lib/coach");
  const now = Date.now();
  await run("INSERT INTO app_users(email, name, pass_hash, created_at) VALUES ('a@example.test', 'A', 'x', ?)", [now]);
  const uid = (await one<{ id: number }>("SELECT id FROM app_users WHERE email = 'a@example.test'"))!.id;
  await run("INSERT INTO profiles(user_id, level, days_per_week, long_day, max_weekly_minutes, hr_max, hr_rest, updated_at) VALUES (?, 'confirme', 4, 6, 420, 188, 48, ?)", [uid, now]);
  await run("INSERT INTO goals(user_id, name, date, distance_km, gain_m, updated_at) VALUES (?, 'Ultra', ?, 50, 2500, ?)", [uid, day(60), now]);
  const act = (date: string, source: string, name: string, strava: string | null) => run(
    "INSERT INTO activities(user_id, date, sport, name, duration_min, distance_km, gain_m, avg_hr, rpe, source, strava_id, created_at, updated_at) VALUES (?, ?, 'trail', ?, 70, 12, 500, 150, 5, ?, ?, ?, ?)",
    [uid, date, name, source, strava, now, now]);
  for (let i = 1; i <= 8; i++) await act(day(-i * 2), "manual", `Sortie maison ${i}`, null);

  const { regeneratePlan } = await import("../../lib/service");
  await regeneratePlan(uid, T);
  const before = await coachContext(uid, T);
  assert.ok(before.plan && /à/.test(before.plan.temps_estime), "sans Strava : estimation du plan transmise");
  assert.equal(before.sorties_strava_non_transmises, null);
  assert.ok(typeof before.charge === "object" && "ratio_7j_6sem" in (before.charge as object), "sans Strava : charge complète");
  assert.equal(before.seances_3_dernieres_semaines.length, 8);

  for (let i = 1; i <= 6; i++) await act(day(-i * 2 - 1), "strava", `Sortie Strava ${i}`, `s${i}`);
  const after = await coachContext(uid, T);
  const text = JSON.stringify(after);
  assert.ok(!/Sortie Strava/.test(text), "aucune sortie Strava dans le contexte");
  assert.match(String(after.sorties_strava_non_transmises), /règle de Strava/);
  assert.equal(after.plan, null, "estimation et diagnostic du plan non transmis");
  assert.equal(after.decision_du_jour, null);
  assert.equal((after.charge as { base?: string }).base, "sorties importées par fichier ou saisies seulement", "charge recalculée sur les seules sorties à soi");
  assert.equal(after.seances_3_dernieres_semaines.length, 8);

  // Que des sorties Strava : ni charge, ni VO2max, ni allures.
  await run("DELETE FROM activities WHERE user_id = ? AND source = 'manual'", [uid]);
  const only = await coachContext(uid, T);
  assert.equal(typeof only.charge, "string");
  assert.equal(only.vo2max_estimee, null);
  assert.deepEqual(only.allures, []);
  assert.equal(only.seances_3_dernieres_semaines.length, 0);
});

test("déconnexion Strava : jeton révoqué (nouveau point d’accès) et sorties Strava effacées", async () => {
  process.env.STRAVA_CLIENT_ID = "123"; process.env.STRAVA_CLIENT_SECRET = "secret-de-test";
  process.env.AUTH_SECRET ??= "cle-de-test-locale-uniquement-0123456789abcdef";
  const { run, one, all } = await import("../../db/client");
  const { seal } = await import("../../lib/crypto");
  const { unlink } = await import("../../lib/strava");
  const now = Date.now();
  await run("INSERT INTO app_users(email, name, pass_hash, created_at) VALUES ('b@example.test', 'B', 'x', ?)", [now]);
  const uid = (await one<{ id: number }>("SELECT id FROM app_users WHERE email = 'b@example.test'"))!.id;
  await run("INSERT INTO strava_links(user_id, athlete_id, access_token, refresh_token, expires_at, created_at) VALUES (?, '999', ?, ?, ?, ?)", [uid, seal("jeton-acces"), seal("jeton-renouvellement"), Math.floor(now / 1000) + 3600, now]);
  await run("INSERT INTO activities(user_id, date, sport, duration_min, source, strava_id, created_at, updated_at) VALUES (?, ?, 'trail', 60, 'strava', 's1', ?, ?)", [uid, T, now, now]);
  await run("INSERT INTO activities(user_id, date, sport, duration_min, source, created_at, updated_at) VALUES (?, ?, 'trail', 45, 'manual', ?, ?)", [uid, T, now, now]);
  const sid = (await one<{ id: number }>("SELECT id FROM activities WHERE user_id = ? AND source = 'strava'", [uid]))!.id;
  await run("INSERT INTO plan_sessions(user_id, date, template, title, sport, duration_min, rpe_target, description, phase, status, activity_id, created_at, updated_at) VALUES (?, ?, 'easy', 'Endurance', 'trail', 60, 4, '', 'Base', 'done', ?, ?, ?)", [uid, T, sid, now, now]);

  const calls: { url: string; body: string; auth: string | null }[] = [];
  const real = globalThis.fetch;
  globalThis.fetch = (async (url: string | URL, init?: RequestInit) => {
    calls.push({ url: String(url), body: String(init?.body ?? ""), auth: new Headers(init?.headers).get("authorization") });
    return new Response("{}", { status: 200 });
  }) as typeof fetch;
  try { await unlink(uid); } finally { globalThis.fetch = real; }

  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "https://www.strava.com/oauth/revoke", "point d’accès de révocation (oauth/deauthorize retiré en 2027)");
  assert.equal(calls[0].body, "token=jeton-acces");
  assert.equal(calls[0].auth, `Basic ${Buffer.from("123:secret-de-test").toString("base64")}`);
  const left = await all<{ source: string }>("SELECT source FROM activities WHERE user_id = ?", [uid]);
  assert.deepEqual(left.map((a) => a.source), ["manual"], "les sorties Strava sont effacées, les autres restent");
  assert.equal((await one<{ n: number }>("SELECT COUNT(*) AS n FROM strava_links WHERE user_id = ?", [uid]))!.n, 0);
  assert.equal((await one<{ activity_id: number | null }>("SELECT activity_id FROM plan_sessions WHERE user_id = ?", [uid]))!.activity_id, null);
});
