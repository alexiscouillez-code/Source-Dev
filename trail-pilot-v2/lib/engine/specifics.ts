/**
 * Spécificités de la course : chaleur (climat habituel du lieu à cette date, comparé à celui où tu t’entraînes),
 * altitude (point le plus haut, kilomètres au-dessus de 2 000 m) et nuit (heures d’obscurité pendant la course).
 * Le plan en tire des séances : acclimatation à la chaleur, sorties à la frontale, sorties en altitude si possible.
 */
import { addDays, diffDays, mondayOf } from "./dates";

export interface Climate { tMax: number; tMin: number; feelsMax: number; years: number; tz?: string | null }
export interface Specifics {
  heat: { race: Climate; home: Climate | null; gap: number | null; level: "forte" | "moderee" } | null;
  altitude: { max: number; above2000Km: number; level: "haute" | "moderee"; coldMin: number | null } | null;
  night: { hours: number; nights: { kmFrom: number; kmTo: number }[]; startsInDark: boolean; finishInDark: boolean; assumedStart: boolean; start: string } | null;
}

const med = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); const n = s.length; return n ? (n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2) : NaN; };

/** Climat habituel : médiane des jours relevés autour de la date, sur plusieurs années. */
export function climateOf(days: { tMax: number | null; tMin: number | null; feelsMax: number | null }[], years: number, tz?: string | null): Climate | null {
  const ok = days.filter((d) => d.tMax != null && d.tMin != null && d.feelsMax != null);
  if (ok.length < 7) return null;
  return { tMax: Math.round(med(ok.map((d) => d.tMax!))), tMin: Math.round(med(ok.map((d) => d.tMin!))), feelsMax: Math.round(med(ok.map((d) => d.feelsMax!))), years, tz: tz ?? null };
}

/** Chaleur à préparer : course chaude dans l’absolu, ou bien plus chaude que là où tu t’entraînes. */
export function heatNeed(race: Climate | null, home: Climate | null): Specifics["heat"] {
  if (!race) return null;
  const gap = home ? race.feelsMax - home.feelsMax : null;
  const hot = race.feelsMax >= 27 || (race.feelsMax >= 24 && gap != null && gap >= 6);
  if (!hot) return null;
  return { race, home, gap, level: race.feelsMax >= 31 || (gap != null && gap >= 10) ? "forte" : "moderee" };
}

/** Altitude : au-dessus de 2 000 m, l’effort coûte plus ; au-dessus de 2 500 m (ou longtemps au-dessus de 2 000 m), nettement. */
export function altitudeNeed(points: [number, number][], tMin: number | null = null): Specifics["altitude"] {
  if (points.length < 2) return null;
  const max = Math.max(...points.map((p) => p[1]));
  if (max < 2000) return null;
  let km = 0;
  for (let i = 1; i < points.length; i++) if (points[i][1] >= 2000 && points[i - 1][1] >= 2000) km += points[i][0] - points[i - 1][0];
  const start = points[0][1];
  // Environ −6,5 °C par 1 000 m de montée : la nuit au plus haut, à partir de la minimale habituelle au départ.
  const coldMin = tMin != null ? Math.round(tMin - 0.0065 * Math.max(0, max - start)) : null;
  return { max: Math.round(max), above2000Km: Math.round(km * 10) / 10, level: max >= 2500 || km >= 10 ? "haute" : "moderee", coldMin };
}

// ---------- Soleil (équation du lever du soleil) ----------
const rad = (d: number) => (d * Math.PI) / 180, deg = (r: number) => (r * 180) / Math.PI;
/** Lever et coucher du soleil (instants UTC en ms) pour une date et un lieu ; null au jour ou à la nuit polaire. */
export function sunTimes(date: string, lat: number, lon: number): { rise: number; set: number } | null {
  const jd = Date.parse(`${date}T00:00:00Z`) / 86400000 + 2440587.5;
  const n = Math.ceil(jd - 2451545.0 + 0.0008);
  const J = n - lon / 360;
  const M = (357.5291 + 0.98560028 * J) % 360;
  const C = 1.9148 * Math.sin(rad(M)) + 0.02 * Math.sin(rad(2 * M)) + 0.0003 * Math.sin(rad(3 * M));
  const L = (M + C + 180 + 102.9372) % 360;
  const transit = 2451545.0 + J + 0.0053 * Math.sin(rad(M)) - 0.0069 * Math.sin(rad(2 * L));
  const dec = Math.asin(Math.sin(rad(L)) * Math.sin(rad(23.4397)));
  const cosW = (Math.sin(rad(-0.833)) - Math.sin(rad(lat)) * Math.sin(dec)) / (Math.cos(rad(lat)) * Math.cos(dec));
  if (cosW < -1 || cosW > 1) return null;
  const w = deg(Math.acos(cosW)) / 360;
  const ms = (j: number) => (j - 2440587.5) * 86400000;
  return { rise: ms(transit - w), set: ms(transit + w) };
}

/** Décalage (minutes) d’un fuseau horaire à un instant donné. */
export function zoneOffset(tz: string, ms: number): number {
  try {
    const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
    return Math.round((Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute) - Math.floor(ms / 60000) * 60000) / 60000);
  } catch { return 0; }
}
/** Heure locale du lieu (« HH:MM » le jour donné) → instant UTC. */
export function localToUtc(date: string, hm: string, tz: string): number {
  const [h, m] = hm.split(":").map(Number);
  const guess = Date.UTC(+date.slice(0, 4), +date.slice(5, 7) - 1, +date.slice(8, 10), h, m);
  const first = guess - zoneOffset(tz, guess) * 60000;
  return guess - zoneOffset(tz, first) * 60000;
}

/**
 * Heures de nuit pendant la course (du coucher du soleil + 30 min au lever − 30 min, le crépuscule laissant voir).
 * `minutes` : durée prévue ; `kmAt` : kilomètre atteint à une minute de course (linéaire par défaut).
 */
export function nightDuring(o: { date: string; startTime: string | null; minutes: number; lat: number; lon: number; tz: string; distanceKm: number; kmAt?: (min: number) => number }): Specifics["night"] {
  const assumedStart = !o.startTime || !/^\d{1,2}:\d{2}$/.test(o.startTime);
  const start = assumedStart ? "07:00" : o.startTime!;
  const t0 = localToUtc(o.date, start, o.tz), t1 = t0 + o.minutes * 60000;
  const spans: [number, number][] = [];
  for (let k = -1; k <= Math.ceil(o.minutes / 1440) + 1; k++) {
    const a = sunTimes(addDays(o.date, k), o.lat, o.lon), b = sunTimes(addDays(o.date, k + 1), o.lat, o.lon);
    if (!a || !b) continue;
    const from = Math.max(t0, a.set + 30 * 60000), to = Math.min(t1, b.rise - 30 * 60000);
    if (to - from >= 20 * 60000) spans.push([from, to]);
  }
  const hours = spans.reduce((t, [a, b]) => t + (b - a), 0) / 3600000;
  if (hours < 0.75) return null;
  const kmAt = o.kmAt ?? ((m: number) => (o.distanceKm * m) / o.minutes);
  const at = (ms: number) => Math.round(kmAt((ms - t0) / 60000));
  return { hours: Math.round(hours * 10) / 10, nights: spans.map(([a, b]) => ({ kmFrom: at(a), kmTo: at(b) })), startsInDark: spans[0][0] === t0, finishInDark: spans[spans.length - 1][1] === t1, assumedStart, start };
}

// ---------- Séances adaptées ----------
interface Item { date: string; template: string; title: string; sport: string; durationMin: number; description: string; phase: string }
const RUN = (i: Item) => (i.sport === "trail" || i.sport === "course") && (i.template === "easy" || i.template === "long" || i.template === "b2b");
/** Grosse sortie de la semaine : sortie longue, sortie test, ou premier jour d'un enchaînement (formats longs). */
const LONG = (i: Item) => (i.sport === "trail" || i.sport === "course") && (i.template === "long" || i.template === "test" || (i.template === "b2b" && /jour 1/.test(i.title)));

/**
 * Adapte les séances aux spécificités : chaleur (du 14e au 3e jour avant), nuit (de 8 semaines à 15 jours avant)
 * et altitude (de 6 semaines à 15 jours avant). Une séance ne reçoit qu’une adaptation.
 */
export function applySpecifics<T extends Item>(items: T[], s: Specifics, raceDate: string, today: string): T[] {
  const out = items.map((i) => ({ ...i }));
  const touched = new Set<T>();
  const inWin = (i: T, from: number, to: number) => i.date > today && diffDays(i.date, raceDate) <= from && diffDays(i.date, raceDate) >= to;
  if (s.heat) {
    for (const i of out) if (RUN(i) && inWin(i, 14, 3) && i.durationMin >= 30) {
      touched.add(i);
      i.title = `${i.title} · chaleur`;
      i.description = `Acclimatation à la chaleur (ta course : ${s.heat.race.feelsMax} °C ressentis en général) : cours aux heures chaudes, ou un peu plus couvert que nécessaire, ${Math.min(90, Math.max(45, i.durationMin))} min au plus dans ces conditions, effort facile. Bois régulièrement ; arrête-toi si tu as des frissons, des vertiges ou mal à la tête. ${i.description}`;
    }
  }
  if (s.night) {
    // Une sortie à la frontale toutes les deux semaines, la sortie longue de nuit (ou au lever) une fois pour les longues nuits.
    const weeks = new Map<string, T[]>();
    for (const i of out) if ((RUN(i) || LONG(i)) && inWin(i, 56, 15) && !touched.has(i)) { const w = mondayOf(i.date); weeks.set(w, [...(weeks.get(w) ?? []), i]); }
    const order = [...weeks.keys()].sort().reverse();
    let longDone = false;
    order.forEach((w, k) => {
      const list = weeks.get(w)!;
      const long = list.find(LONG);
      if (!longDone && long && s.night!.hours >= 3 && diffDays(long.date, raceDate) >= 21) {
        longDone = true; touched.add(long);
        if (s.night!.startsInDark) {
          long.title = `${long.title} · départ à ${s.night!.start}`;
          long.description = `Répétition du départ : pars à ${s.night!.start}, l’heure de ta course, à la frontale. Lève-toi et mange comme le jour J pour tester ce qui passe. ${long.description}`;
        } else {
          long.title = `${long.title} · de nuit`;
          long.description = `Répétition de la nuit : fais au moins la deuxième moitié à la frontale, sur un sentier que tu connais. Continue de manger et de boire comme en course, même sans faim. Préviens quelqu’un de ton parcours. ${long.description}`;
        }
        return;
      }
      if (k % 2) return;
      const easy = [...list].reverse().find((i) => i.template === "easy");
      if (!easy) return;
      touched.add(easy);
      easy.title = `${easy.title} · à la frontale`;
      easy.description = `De nuit, à la frontale, sur un sentier que tu connais : règle ta lampe, vérifie son autonomie et tes piles de rechange, habitue tes yeux aux pierres et aux racines. ${easy.description}`;
    });
  }
  if (s.altitude) {
    const longs = out.filter((i) => LONG(i) && inWin(i, 42, 15) && !touched.has(i)).slice(-2);
    for (const i of longs) {
      i.title = `${i.title} · altitude si possible`;
      i.description = `Si tu peux, fais-la en montagne, vers ${Math.min(s.altitude.max, 2200)} m ou plus : ton corps découvre l’effort en altitude (souffle plus court, allure plus lente à effort égal). Sinon, garde ton parcours habituel. ${i.description}`;
    }
  }
  return out;
}

/** Conseils du jour J et de l’avant-course, par spécificité. */
export function specificsTips(s: Specifics): { key: "heat" | "altitude" | "night"; title: string; line: string; plan: string; tips: string[] }[] {
  const out: ReturnType<typeof specificsTips> = [];
  if (s.heat) {
    const h = s.heat;
    out.push({
      key: "heat", title: "Chaleur",
      line: `En général ${h.race.tMax} °C au plus chaud (${h.race.feelsMax} °C ressentis)${h.gap != null && h.gap >= 3 ? `, ${h.gap} °C de plus que là où tu t’entraînes` : ""}.`,
      plan: "Le plan ajoute une acclimatation : tes sorties faciles des 12 derniers jours se font aux heures chaudes ou un peu plus couvert. Il faut une dizaine de jours pour que le corps s’adapte (il transpire plus tôt, le cœur monte moins vite).",
      tips: [
        "Le jour J, pars plus lentement que prévu : la chaleur ralentit de 5 à 10 % à effort égal.",
        "Bois avant d’avoir soif, avec du sel (boisson ou pastilles) ; mouille ta casquette et ta nuque à chaque ravito.",
        "Vêtements clairs, casquette, lunettes, crème solaire.",
      ],
    });
  }
  if (s.altitude) {
    const a = s.altitude;
    out.push({
      key: "altitude", title: "Altitude",
      line: `Point le plus haut : ${a.max} m${a.above2000Km >= 1 ? `, dont ${a.above2000Km.toString().replace(".", ",")} km au-dessus de 2 000 m` : ""}.`,
      plan: "Le plan te propose deux sorties longues en montagne, si tu peux, entre 6 et 2 semaines avant la course. Sinon, aucun souci : garde tes parcours habituels.",
      tips: [
        "En haut, ralentis à effort égal : le souffle est plus court, c’est normal. Marche plus tôt dans les montées.",
        "Mange et bois régulièrement, l’appétit baisse en altitude.",
        ...(a.coldMin != null ? [`Il peut faire autour de ${a.coldMin} °C au plus haut, la nuit ou par mauvais temps : couche chaude et coupe-vent dans le sac.`] : []),
        "Maux de tête qui ne passent pas, nausées, essoufflement au repos : redescends et préviens un signaleur.",
      ],
    });
  }
  if (s.night) {
    const n = s.night;
    out.push({
      key: "night", title: "Nuit",
      line: `Environ ${n.hours.toString().replace(".", ",")} h de nuit pendant la course, ${n.nights.length > 1 ? `${n.nights.length} nuits : ${n.nights.map((x) => `du km ${x.kmFrom} au km ${x.kmTo}`).join(", puis ")}` : `du km ${n.nights[0].kmFrom} au km ${n.nights[0].kmTo}`} environ${n.assumedStart ? " (départ supposé à 7 h : indique l’heure de départ dans ta stratégie)" : ""}.`,
      plan: `Le plan ajoute une sortie à la frontale toutes les deux semaines${n.hours >= 3 ? (n.startsInDark ? ", et une sortie longue qui part à l’heure de ta course" : ", et une sortie longue en partie de nuit") : ""}.`,
      tips: [
        "Frontale puissante (300 lumens ou plus sur les sentiers techniques), batterie chargée, et une deuxième lampe ou des piles de rechange.",
        "La nuit, on oublie de manger : garde tes rappels, et prends du chaud au ravito si tu peux.",
        "Coup de barre entre 3 h et 5 h : c’est attendu. Ralentis, mange, il passe souvent avec le jour.",
      ],
    });
  }
  return out;
}
