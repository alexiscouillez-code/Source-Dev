/**
 * Cibles corrigées selon les conditions du jour.
 *  - Chaleur : au-delà d’environ 18 °C ressentis, l’allure à effort égal ralentit d’environ 0,6 % par degré
 *    (soit 3 à 8 % entre 24 et 30 °C, les repères usuels), plafonné à 12 %. La FC cible ne change pas :
 *    c’est elle qui protège de la surchauffe. On conseille de courir tôt quand l’après-midi est chaud.
 *  - Froid, vent fort, pluie, neige : pas de correction chiffrée, des consignes.
 *  - Terrain : quand la séance prévoit beaucoup de dénivelé, l’allure sur plat n’a pas de sens en côte.
 * Les prévisions sont journalières (maximum de la journée) : la correction est un plafond, pas une règle horaire.
 */
export interface HourWeather { h: number; feels: number; rain: number; wind: number; code: number; day: boolean }
export interface DayWeather { date: string; tMin: number; tMax: number; feelsMax: number; rainProb: number | null; windMax: number; code: number; label: string; hours?: HourWeather[] }
export interface Conditions { factor: number; feels: number | null; notes: string[]; tone: "chaud" | "tres-chaud" | "froid" | "normal"; hilly: boolean }

const SNOW = [71, 73, 75, 77, 85, 86];
const STORM = [95, 96, 99];

export function heatFactor(feels: number) {
  return 1 + Math.min(0.12, Math.max(0, feels - 18) * 0.006);
}

export function conditionsFor(s: { template: string; sport?: string; durationMin: number; gainM: number | null }, w?: DayWeather | null): Conditions {
  const notes: string[] = [];
  let factor = 1, tone: Conditions["tone"] = "normal";
  const trail = s.sport === "trail" || (s.gainM ?? 0) >= 150;
  if (w) {
    factor = heatFactor(w.feelsMax);
    if (w.feelsMax >= 30) { tone = "tres-chaud"; notes.push(`Jusqu’à ${w.feelsMax} °C ressentis : cours avant 9 h si tu peux. Sinon ralentis franchement, bois toutes les 15 min et garde la FC dans la zone, même si l’allure s’effondre.`); }
    else if (w.feelsMax >= 22) { tone = "chaud"; notes.push(`Jusqu’à ${w.feelsMax} °C ressentis : allure ralentie d’environ ${Math.round((factor - 1) * 100)} % au plus chaud. Le matin, l’allure habituelle reste valable.`); }
    else if (w.tMin <= -2 || w.feelsMax <= 2) { tone = "froid"; notes.push(`Froid (${w.tMin} °C le matin) : échauffement plus long, couches fines et gants. Les premières minutes paraîtront plus dures, c’est normal.`); }
    if (w.windMax >= 35) notes.push(`Vent fort (${w.windMax} km/h) : vent de face, cale-toi sur la FC plutôt que sur l’allure.`);
    if (STORM.includes(w.code)) notes.push("Orages annoncés : évite les crêtes et les sommets, garde une sortie de repli.");
    else if (SNOW.includes(w.code) && trail) notes.push("Neige annoncée : sentiers glissants, réduis l’allure en descente et prévois une couche de plus.");
    else if ((w.rainProb ?? 0) >= 70 && trail) notes.push("Pluie probable : rochers et racines glissants, raccourcis la foulée en descente.");
  }
  const perHour = s.durationMin > 0 && s.gainM ? (s.gainM / s.durationMin) * 60 : 0;
  const hilly = perHour >= 250 || (s.gainM ?? 0) >= 400;
  if (hilly && (s.template === "easy" || s.template === "long" || s.template === "test"))
    notes.push(`${s.gainM} m de D+ prévus : l’allure ne vaut que sur le plat. En côte, suis la FC et marche dès qu’elle dépasse la zone ; en descente, reste relâché sans chercher le chrono.`);
  return { factor, feels: w ? w.feelsMax : null, notes, tone, hilly };
}

/** Allure corrigée (secondes par km) : on ralentit, on n’accélère jamais. */
export const slowed = (sec: number, factor: number) => Math.round(sec * Math.max(1, factor));

/**
 * Meilleur créneau pour courir dans la journée, heure par heure : le moins de chaleur, de froid, de pluie
 * et de vent, de jour, entre 6 h et 21 h (et pas avant l’heure actuelle pour aujourd’hui).
 */
export interface RunWindow { start: number; end: number; feels: number; rain: number; wind: number; factor: number; dark: boolean; hottest: { h: number; feels: number } | null; storm: boolean }
export function hourCost(x: HourWeather) {
  return (x.feels > 16 ? (x.feels - 16) ** 2 * 0.4 : 0) + (x.feels < 2 ? (2 - x.feels) ** 2 * 0.3 : 0)
    + x.rain / 10 + (x.rain >= 60 ? 5 : 0) + Math.max(0, x.wind - 20) * 0.3 + (STORM.includes(x.code) ? 100 : 0) + (x.day ? 0 : 12);
}
export function bestWindow(hours: HourWeather[] | undefined, durationMin: number, fromHour = 0): RunWindow | null {
  if (!hours?.length) return null;
  const len = Math.max(1, Math.ceil(durationMin / 60));
  const by = new Map(hours.map((x) => [x.h, x]));
  let best: { s: number; cost: number } | null = null;
  for (let s = Math.max(6, fromHour); s + len <= 22; s++) {
    const span = Array.from({ length: len }, (_, k) => by.get(s + k));
    if (span.some((x) => !x)) continue;
    const cost = span.reduce((t, x) => t + hourCost(x!), 0) / len;
    if (!best || cost < best.cost - 0.25) best = { s, cost };
  }
  if (!best) return null;
  const span = Array.from({ length: len }, (_, k) => by.get(best!.s + k)!);
  const feels = Math.max(...span.map((x) => x.feels));
  const daylight = hours.filter((x) => x.day && x.h >= Math.max(6, fromHour) && x.h <= 21);
  const hot = daylight.length ? daylight.reduce((m, x) => (x.feels > m.feels ? x : m)) : null;
  return {
    start: best.s, end: best.s + durationMin / 60, feels, rain: Math.max(...span.map((x) => x.rain)), wind: Math.max(...span.map((x) => x.wind)),
    factor: heatFactor(feels), dark: span.some((x) => !x.day), storm: span.some((x) => STORM.includes(x.code)),
    hottest: hot && hot.feels - feels >= 4 ? { h: hot.h, feels: hot.feels } : null,
  };
}
/** « 7 h », « 8 h 15 » */
export const clockH = (h: number) => { const m = Math.round((h % 1) * 60 / 5) * 5; const hh = Math.floor(h) + (m === 60 ? 1 : 0); return `${hh} h${m && m !== 60 ? ` ${String(m).padStart(2, "0")}` : ""}`; };
