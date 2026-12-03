/**
 * Parcours de course pour la montre : tracé, ravitaillements avec l’heure de passage prévue
 * et rappels pour manger, en GPX (toutes les applis) ou en FIT « parcours » (Garmin, Coros, Suunto).
 * Le FIT porte aussi les temps de passage prévus, que les montres utilisent pour le partenaire virtuel.
 */
import { decodePolyline } from "../polyline";
import { ENUM, Fit, S32, STR, U16, U32, U32Z, U8, fitTime, semi, type Field } from "../fit-writer";
import type { RaceRoute, Strategy } from "./strategy";
import type { MindData, Moment } from "./mind";

/** Plan mental à ajouter au parcours : chaque moment dur qui a une parade devient un point. */
export interface MindMarks { mind?: MindData | null; moments?: Moment[] }

export interface TrackPoint { lat: number; lon: number; km: number; ele: number; /** Minutes depuis le départ (estimation médiane) */ min: number }
export type MarkKind = "aid" | "eat" | "mind";
export interface CourseMark { kind: MarkKind; km: number; min: number; lat: number; lon: number; ele: number; name: string; desc: string }

/** Rappel pour manger : toutes les 40 minutes environ, pas trop près d’un ravito. */
export const EAT_EVERY = 40;
const MAX_POINTS = 3000;

const R = 6371, rad = (x: number) => (x * Math.PI) / 180;
const hav = (a: [number, number], b: [number, number]) => {
  const h = Math.sin(rad(b[0] - a[0]) / 2) ** 2 + Math.cos(rad(a[0])) * Math.cos(rad(b[0])) * Math.sin(rad(b[1] - a[1]) / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
};

function interp(xs: number[], ys: number[], x: number) {
  if (!xs.length) return 0;
  if (x <= xs[0]) return ys[0];
  for (let i = 1; i < xs.length; i++) if (x <= xs[i]) { const f = xs[i] > xs[i - 1] ? (x - xs[i - 1]) / (xs[i] - xs[i - 1]) : 1; return ys[i - 1] + (ys[i] - ys[i - 1]) * f; }
  return ys[ys.length - 1];
}

/** Temps médian prévu (minutes) en fonction du kilomètre, d’après les sections de la stratégie. */
function timeline(strat: Strategy) {
  const km = [0], min = [0];
  for (const s of strat.sections) { km.push(s.to); min.push((s.arrival.low + s.arrival.high) / 2); }
  return { minAt: (k: number) => interp(km, min, k), kmAt: (m: number) => interp(min, km, m) };
}

/** Tracé GPS recalé sur la distance officielle, avec l’altitude du profil et le temps prévu à chaque point. */
export function courseTrack(route: RaceRoute, strat: Strategy): TrackPoint[] {
  if (!route.line) return [];
  let pts: [number, number][];
  try { pts = decodePolyline(route.line); } catch { return []; }
  if (pts.length < 2) return [];
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + hav(pts[i - 1], pts[i]));
  const scale = cum[cum.length - 1] > 0 ? route.distanceKm / cum[cum.length - 1] : 1;
  const pk = route.points.map((p) => p[0]), pe = route.points.map((p) => p[1]);
  const { minAt } = timeline(strat);
  const keep = Math.max(1, Math.ceil(pts.length / MAX_POINTS));
  const out: TrackPoint[] = [];
  pts.forEach((p, i) => {
    if (i % keep && i !== pts.length - 1) return;
    const km = cum[i] * scale;
    out.push({ lat: p[0], lon: p[1], km, ele: Math.round(interp(pk, pe, km)), min: minAt(km) });
  });
  return out;
}

function at(track: TrackPoint[], km: number) {
  const i = track.findIndex((t) => t.km >= km);
  return track[i < 0 ? track.length - 1 : i];
}

const short = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);
const hm = (m: number) => `${Math.floor(m / 60)}h${String(Math.round(m % 60)).padStart(2, "0")}`;

/** Ravitaillements (avec passage prévu et ce qu’il faut prendre jusqu’au suivant) et rappels pour manger. */
export function courseMarks(route: RaceRoute, strat: Strategy, track = courseTrack(route, strat), extra: MindMarks = {}): CourseMark[] {
  if (!track.length) return [];
  const { minAt, kmAt } = timeline(strat);
  const marks: CourseMark[] = [];
  const aids = strat.sections.slice(0, -1);
  aids.forEach((s, i) => {
    const p = at(track, s.to), next = strat.sections[i + 1];
    const min = minAt(s.to);
    const take = next.carbs[1] ? `${next.carbs[0]}-${next.carbs[1]} g de glucides` : "eau seule";
    marks.push({
      kind: "aid", km: s.to, min, lat: p.lat, lon: p.lon, ele: p.ele,
      name: short(s.label, 15),
      desc: `${s.label}, km ${s.to.toFixed(1).replace(".", ",")}. Passage prévu ${hm(s.arrival.low)}-${hm(s.arrival.high)}${s.cutoff ? `, barrière ${hm(s.cutoff)}` : ""}. Jusqu’au suivant : ${take}, ${next.water[0]}-${next.water[1]} ml d’eau.`,
    });
  });
  const total = (strat.total.low + strat.total.high) / 2;
  const aidMin = marks.map((m) => m.min);
  const grams = Math.round(((strat.perHour.carbs[0] + strat.perHour.carbs[1]) / 2) * (EAT_EVERY / 60) / 5) * 5;
  for (let t = EAT_EVERY; t < total - 10; t += EAT_EVERY) {
    if (aidMin.some((a) => Math.abs(a - t) < 10)) continue;
    const km = kmAt(t), p = at(track, km);
    marks.push({ kind: "eat", km, min: t, lat: p.lat, lon: p.lon, ele: p.ele, name: `Manger ${grams} g`, desc: `Environ ${hm(t)} de course : ${grams} g de glucides (un gel ou une barre) et quelques gorgées.` });
  }
  for (const m of extra.moments ?? []) {
    const parade = extra.mind?.parades[m.key];
    if (!parade) continue;
    const p = at(track, m.km);
    marks.push({ kind: "mind", km: m.km, min: minAt(m.km), lat: p.lat, lon: p.lon, ele: p.ele, name: short(extra.mind?.word || m.title, 15), desc: `${m.title} : ${parade}` });
  }
  return marks.sort((a, b) => a.km - b.km);
}

const xml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const c6 = (n: number) => n.toFixed(6);

/** GPX 1.1 : le tracé et des points d’étape pour les ravitos et les rappels. */
export function courseGpx(name: string, route: RaceRoute, strat: Strategy, extra: MindMarks = {}): string {
  const track = courseTrack(route, strat);
  const marks = courseMarks(route, strat, track, extra);
  const wpt = marks.map((m) => `  <wpt lat="${c6(m.lat)}" lon="${c6(m.lon)}"><ele>${m.ele}</ele><name>${xml(m.name)}</name><desc>${xml(m.desc)}</desc><sym>${m.kind === "aid" ? "Food Source" : m.kind === "mind" ? "Flag, Red" : "Flag, Blue"}</sym><type>${m.kind === "aid" ? "Ravitaillement" : m.kind === "mind" ? "Plan mental" : "Rappel alimentation"}</type></wpt>`);
  const trk = track.map((p) => `      <trkpt lat="${c6(p.lat)}" lon="${c6(p.lon)}"><ele>${p.ele}</ele></trkpt>`);
  return [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<gpx version="1.1" creator="Trail Pilot" xmlns="http://www.topografix.com/GPX/1/1">`,
    `  <metadata><name>${xml(name)}</name></metadata>`,
    ...wpt,
    `  <trk><name>${xml(name)}</name><type>trail_running</type>`,
    `    <trkseg>`,
    ...trk,
    `    </trkseg>`,
    `  </trk>`,
    `</gpx>`,
    "",
  ].join("\n");
}

/**
 * FIT « parcours » : chaque point porte l’heure prévue (départ + temps estimé), pour le partenaire virtuel ;
 * les ravitos et les rappels sont des points de parcours qui s’annoncent à l’approche.
 * `startMs` : heure de départ (par défaut, maintenant).
 */
export function courseFit(name: string, route: RaceRoute, strat: Strategy, startMs = Date.now(), extra: MindMarks = {}): Uint8Array {
  const track = courseTrack(route, strat);
  const marks = courseMarks(route, strat, track, extra);
  if (!track.length) throw new Error("Tracé GPS manquant");
  const t0 = fitTime(startMs), ts = (min: number) => t0 + Math.round(min * 60);
  const last = track[track.length - 1];
  const f = new Fit();

  const FID: Field[] = [[0, 1, ENUM], [1, 2, U16], [2, 2, U16], [3, 4, U32Z], [4, 4, U32]];
  f.def(0, 0, FID);
  f.msg(0, FID, [6, 255, 0, Math.floor(Math.random() * 2 ** 31) + 1, fitTime(Date.now())]);

  const CO: Field[] = [[4, 1, ENUM], [7, 1, ENUM], [5, 32, STR]];
  f.def(1, 31, CO);
  f.msg(1, CO, [1, 3, name || "Course"]);

  const LAP: Field[] = [[253, 4, U32], [2, 4, U32], [3, 4, S32], [4, 4, S32], [5, 4, S32], [6, 4, S32], [7, 4, U32], [8, 4, U32], [9, 4, U32], [21, 2, U16], [22, 2, U16]];
  f.def(2, 19, LAP);
  const secs = Math.round(last.min * 60);
  f.msg(2, LAP, [t0, t0, semi(track[0].lat), semi(track[0].lon), semi(last.lat), semi(last.lon), secs * 1000, secs * 1000, Math.round(route.distanceKm * 100000), Math.round(route.gainM), Math.round(route.lossM)]);

  const EV: Field[] = [[253, 4, U32], [0, 1, ENUM], [1, 1, ENUM], [4, 1, U8]];
  f.def(3, 21, EV);
  f.msg(3, EV, [t0, 0, 0, 0]);

  const REC: Field[] = [[253, 4, U32], [0, 4, S32], [1, 4, S32], [5, 4, U32], [2, 2, U16]];
  f.def(4, 20, REC);
  let prev = -1;
  for (const p of track) {
    const t = Math.max(prev + 1, ts(p.min)); prev = t; // horodatage strictement croissant
    f.msg(4, REC, [t, semi(p.lat), semi(p.lon), Math.round(p.km * 100000), Math.max(0, Math.round((p.ele + 500) * 5))]);
  }

  const CP: Field[] = [[254, 2, U16], [1, 4, U32], [2, 4, S32], [3, 4, S32], [4, 4, U32], [5, 1, ENUM], [6, 24, STR]];
  f.def(5, 32, CP);
  marks.forEach((m, i) => f.msg(5, CP, [i, ts(m.min), semi(m.lat), semi(m.lon), Math.round(m.km * 100000), m.kind === "aid" ? 28 : m.kind === "mind" ? 0 : 32, m.name]));

  f.msg(3, EV, [Math.max(prev, ts(last.min)), 0, 4, 0]);
  return f.bytes();
}

/** Heure de départ prévue (date de la course et heure saisie, sinon 8 h), en millisecondes. */
export function startOf(date: string | null | undefined, time: string | null | undefined): number {
  const m = /^(\d{1,2}):(\d{2})$/.exec(time ?? "");
  const d = date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : new Date().toISOString().slice(0, 10);
  const hh = m ? m[1].padStart(2, "0") : "08", mm = m ? m[2] : "00";
  const t = new Date(`${d}T${hh}:${mm}:00`).getTime();
  return Number.isFinite(t) ? t : Date.now();
}
