import "server-only";
import { one, run } from "@/db/client";
import { addDays } from "./engine/dates";
import { decodePolyline } from "./polyline";
import { altitudeNeed, climateOf, heatNeed, nightDuring, specificsTips, type Climate, type Specifics } from "./engine/specifics";
import type { Place } from "./weather";

const BASE = () => process.env.CLIMATE_BASE || "https://archive-api.open-meteo.com/v1";
const YEARS = 6;

/**
 * Climat habituel d’un lieu autour d’une date (± 7 jours, sur les 6 dernières années connues), d’après les archives
 * Open-Meteo. Gardé un an en cache ; un échec est retenu 6 heures pour ne pas ralentir chaque recalcul du plan.
 */
export async function climateAt(lat: number, lon: number, date: string): Promise<Climate | null> {
  const key = `clim:${lat.toFixed(1)},${lon.toFixed(1)},${date.slice(5)}`;
  const c = await one<{ value: string; updated_at: number }>("SELECT value, updated_at FROM app_kv WHERE key = ?", [key]);
  if (c) {
    const v = JSON.parse(c.value) as Climate | { fail: true };
    if ("fail" in v ? Date.now() - c.updated_at < 6 * 3600000 : Date.now() - c.updated_at < 365 * 86400000) return "fail" in v ? null : v;
  }
  try {
    const thisYear = new Date().getUTCFullYear();
    const md = date.slice(5);
    const wins = Array.from({ length: YEARS + 1 }, (_, k) => thisYear - k)
      .map((y) => ({ from: addDays(`${y}-${md === "02-29" ? "02-28" : md}`, -7), to: addDays(`${y}-${md === "02-29" ? "02-28" : md}`, 7) }))
      .filter((w) => w.to < addDays(new Date().toISOString().slice(0, 10), -7)).slice(0, YEARS);
    let tz: string | null = null;
    const days = (await Promise.all(wins.map(async (w) => {
      const q = new URLSearchParams({ latitude: lat.toFixed(3), longitude: lon.toFixed(3), start_date: w.from, end_date: w.to, timezone: "auto", daily: "temperature_2m_max,temperature_2m_min,apparent_temperature_max" });
      const res = await fetch(`${BASE()}/archive?${q}`, { signal: AbortSignal.timeout(8000) });
      if (!res.ok) throw new Error(`Open-Meteo archives ${res.status}`);
      const j = (await res.json()) as { timezone?: string; daily?: Record<string, (number | null)[]> };
      tz ??= j.timezone ?? null;
      const d = j.daily ?? {};
      return (d.temperature_2m_max ?? []).map((_, i) => ({ tMax: d.temperature_2m_max?.[i] ?? null, tMin: d.temperature_2m_min?.[i] ?? null, feelsMax: d.apparent_temperature_max?.[i] ?? null }));
    }))).flat();
    const clim = climateOf(days, wins.length, tz);
    await run("INSERT OR REPLACE INTO app_kv(key, value, updated_at) VALUES (?, ?, ?)", [key, JSON.stringify(clim ?? { fail: true }), Date.now()]);
    return clim;
  } catch (e) {
    console.error("Climat indisponible", e instanceof Error ? e.message : e);
    await run("INSERT OR REPLACE INTO app_kv(key, value, updated_at) VALUES (?, ?, ?)", [key, JSON.stringify({ fail: true }), Date.now()]).catch(() => {});
    return null;
  }
}

const km = (a: Place, b: Place) => 6371 * 2 * Math.asin(Math.sqrt(Math.sin(((b.lat - a.lat) * Math.PI) / 360) ** 2 + Math.cos((a.lat * Math.PI) / 180) * Math.cos((b.lat * Math.PI) / 180) * Math.sin(((b.lon - a.lon) * Math.PI) / 360) ** 2));

export interface GoalForSpecifics { date: string; distance_km: number | null; gain_m: number | null; route?: string | null; place?: string | null }

/** Spécificités de la course principale : chaleur, altitude, nuit, avec les conseils et ce que le plan en fait. */
export async function loadSpecifics(userId: number, goal: GoalForSpecifics, estimate: { low: number; high: number } | null) {
  let route: { points?: [number, number][]; line?: string | null; startTime?: string | null; distanceKm?: number } | null = null;
  try { route = goal.route ? JSON.parse(goal.route) : null; } catch { route = null; }
  let start: Place | null = null;
  try { const p = route?.line ? decodePolyline(route.line)[0] : null; if (p) start = { name: "Départ du tracé", lat: p[0], lon: p[1] }; } catch { /* tracé illisible */ }
  if (!start) { try { start = goal.place ? JSON.parse(goal.place) : null; } catch { start = null; } }
  const prof = await one<{ home: string | null }>("SELECT home FROM profiles WHERE user_id = ?", [userId]);
  let home: Place | null = null;
  try { home = prof?.home ? JSON.parse(prof.home) : null; } catch { home = null; }

  const race = start ? await climateAt(start.lat, start.lon, goal.date) : null;
  const homeClim = home && start && km(home, start) > 30 ? await climateAt(home.lat, home.lon, addDays(goal.date, -14)) : null;
  const distanceKm = route?.distanceKm ?? goal.distance_km ?? 0;
  const minutes = estimate ? (estimate.low + estimate.high) / 2 : null;
  const sun = start ?? home;
  const specifics: Specifics = {
    heat: heatNeed(race, homeClim),
    altitude: route?.points?.length ? altitudeNeed(route.points, race?.tMin ?? null) : null,
    night: sun && minutes && distanceKm ? nightDuring({ date: goal.date, startTime: route?.startTime ?? null, minutes, lat: sun.lat, lon: sun.lon, tz: race?.tz ?? "Europe/Paris", distanceKm }) : null,
  };
  return {
    specifics, tips: specificsTips(specifics),
    known: { place: start?.name ?? null, climate: !!race, route: !!route?.points?.length, startTime: route?.startTime ?? null, estimate: !!estimate },
  };
}
