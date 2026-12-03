/**
 * Plan mental de course : les moments durs prévisibles du parcours (la plus longue montée, la plus longue descente,
 * le creux du milieu de course, la nuit, le plus long tronçon sans ravito, le final), pour que chacun prépare sa parade.
 */
import type { RaceRoute, Strategy } from "./strategy";

export type MomentKey = "climb" | "descent" | "middle" | "night" | "gap" | "final";
export interface Moment { key: MomentKey; km: number; kmTo?: number; title: string; detail: string; min: number; hint: string }
export interface MindData { why: string; word: string; parades: Partial<Record<MomentKey, string>> }

/** La plus grande montée (ou descente) continue, en tolérant de petits replats ou contre-pentes (moins de `slack` m). */
export function biggest(points: [number, number][], dir: 1 | -1, slack = 30) {
  if (points.length < 2) return null;
  const e = (i: number) => points[i][1] * dir;
  let best = { from: 0, to: 0, gain: 0 }, lo = 0, hi = 0;
  const record = () => { if (e(hi) - e(lo) > best.gain) best = { from: points[lo][0], to: points[hi][0], gain: e(hi) - e(lo) }; };
  for (let i = 1; i < points.length; i++) {
    if (e(hi) - e(i) > slack) { record(); lo = i; hi = i; continue; }
    if (e(i) > e(hi)) hi = i;
    if (e(i) < e(lo)) { lo = i; hi = i; }
  }
  record();
  return best.gain > 0 ? { from: best.from, to: best.to, gain: Math.round(best.gain) } : null;
}

const fr1 = (n: number) => (Math.round(n * 10) / 10).toString().replace(".", ",");
const hm = (m: number) => `${Math.floor(m / 60)}h${String(Math.round(m % 60)).padStart(2, "0")}`;

/** Les moments durs, dans l’ordre du parcours. `nights` : portions de nuit (km), si la course en a. */
export function hardMoments(route: RaceRoute, strat: Strategy, nights: { kmFrom: number; kmTo: number }[] = []): Moment[] {
  const km = [0, ...strat.sections.map((s) => s.to)], min = [0, ...strat.sections.map((s) => (s.arrival.low + s.arrival.high) / 2)];
  const at = (k: number) => { for (let i = 1; i < km.length; i++) if (k <= km[i]) { const f = km[i] > km[i - 1] ? (k - km[i - 1]) / (km[i] - km[i - 1]) : 1; return min[i - 1] + (min[i] - min[i - 1]) * f; } return min[min.length - 1]; };
  const kmAt = (m: number) => { for (let i = 1; i < min.length; i++) if (m <= min[i]) { const f = min[i] > min[i - 1] ? (m - min[i - 1]) / (min[i] - min[i - 1]) : 1; return km[i - 1] + (km[i] - km[i - 1]) * f; } return km[km.length - 1]; };
  const total = (strat.total.low + strat.total.high) / 2;
  const out: Moment[] = [];
  const up = biggest(route.points, 1);
  if (up && up.gain >= 300) {
    const len = up.to - up.from;
    out.push({ key: "climb", km: up.from, kmTo: up.to, min: at(up.from), title: "La plus longue montée",
      detail: `${up.gain} m de D+ sur ${fr1(len)} km${len > 0 ? `, ${Math.round(up.gain / (len * 10))} % de moyenne` : ""}.`,
      hint: "Ex. : petits pas, bâtons, je mange en bas, je ne regarde pas le sommet." });
  }
  const down = biggest(route.points, -1);
  if (down && down.gain >= 300) {
    out.push({ key: "descent", km: down.from, kmTo: down.to, min: at(down.from), title: "La plus longue descente",
      detail: `${down.gain} m de D− sur ${fr1(down.to - down.from)} km : les cuisses vont chauffer.`,
      hint: "Ex. : relâché, pas courts, je laisse filer sans freiner." });
  }
  if (total >= 180) {
    const m = total * 0.65;
    out.push({ key: "middle", km: Math.round(kmAt(m)), min: m, title: "Le creux du milieu",
      detail: "Vers les deux tiers du temps de course : l’euphorie du départ est loin et l’arrivée pas encore en vue. C’est souvent là que le mental flanche.",
      hint: "Ex. : je découpe jusqu’au prochain ravito, je mange, je souris." });
  }
  const night = nights.find((n) => n.kmTo - n.kmFrom >= 3);
  if (night) {
    out.push({ key: "night", km: night.kmFrom, kmTo: night.kmTo, min: at(night.kmFrom), title: "La nuit",
      detail: `Du km ${night.kmFrom} au km ${night.kmTo} environ. Le coup de barre arrive souvent entre 3 h et 5 h du matin.`,
      hint: "Ex. : je mange chaud, je rallume la musique, j’attends le jour." });
  }
  // Plus long tronçon entre deux ravitos, en temps.
  const gap = strat.sections.reduce<Strategy["sections"][number] | null>((m, s) => (!m || (s.minutes.low + s.minutes.high) > (m.minutes.low + m.minutes.high) ? s : m), null);
  if (gap && strat.sections.length > 1 && (gap.minutes.low + gap.minutes.high) / 2 >= 120) {
    out.push({ key: "gap", km: gap.from, kmTo: gap.to, min: at(gap.from), title: "Le plus long tronçon sans ravito",
      detail: `${fr1(gap.to - gap.from)} km, ${hm(gap.minutes.low)} à ${hm(gap.minutes.high)} jusqu’à ${gap.label === "Arrivée" ? "l’arrivée" : gap.label}.`,
      hint: "Ex. : je pars plein, je bois toutes les 15 min, je compte les gels." });
  }
  if (total >= 120) {
    const k = Math.round(route.distanceKm * 0.85);
    out.push({ key: "final", km: k, min: at(k), title: "Le final",
      detail: `Les ${Math.round(route.distanceKm - k)} derniers kilomètres : tout fait mal, mais l’arrivée approche.`,
      hint: "Ex. : je pense à la ligne, à ceux qui m’attendent." });
  }
  return out.sort((a, b) => a.km - b.km);
}

/** Nettoie ce que la personne a écrit (longueurs bornées, moments connus seulement). */
export function cleanMind(b: Record<string, unknown>): MindData {
  const t = (v: unknown, n: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, n) : "");
  const keys: MomentKey[] = ["climb", "descent", "middle", "night", "gap", "final"];
  const p = (b.parades && typeof b.parades === "object" ? b.parades : {}) as Record<string, unknown>;
  return { why: t(b.why, 240), word: t(b.word, 24), parades: Object.fromEntries(keys.map((k) => [k, t(p[k], 140)]).filter(([, v]) => v)) };
}
