/**
 * Mode blessure : sport sans impact pendant l’arrêt (selon la zone douloureuse), puis reprise en marche-course
 * par étapes. Après chaque séance de reprise, une note de douleur (0 à 10, pendant la séance et le lendemain matin)
 * décide de la suite : 0 à 3, étape suivante ; 4 ou 5, on refait l’étape ; 6 ou plus, on recule d’une étape.
 * Repères usuels du « modèle de surveillance de la douleur » ; ce n’est pas un avis médical.
 */
import type { Zone } from "./legs";

export interface Stage { run: number; walk: number; reps: number; cont?: number; label: string }
export const STAGES: Stage[] = [
  { run: 1, walk: 2, reps: 6, label: "6 × (1 min de course, 2 min de marche)" },
  { run: 2, walk: 1, reps: 6, label: "6 × (2 min de course, 1 min de marche)" },
  { run: 4, walk: 1, reps: 5, label: "5 × (4 min de course, 1 min de marche)" },
  { run: 8, walk: 1, reps: 3, label: "3 × (8 min de course, 1 min de marche)" },
  { run: 0, walk: 0, reps: 0, cont: 20, label: "20 min de course continue, facile" },
  { run: 0, walk: 0, reps: 0, cont: 30, label: "30 min de course continue, facile" },
];
/** Durée d’une étape, avec 5 min de marche avant et après. */
export const stageMinutes = (s: Stage) => 10 + (s.cont ?? s.reps * (s.run + s.walk));

export interface ReturnCheck { date: string; pain: number }
export interface ReturnState { stage: number; done: boolean; last: ReturnCheck | null; consult: boolean; hold: boolean }

/** Où en est la reprise, d’après les notes de douleur données après les séances. */
export function returnState(checks: ReturnCheck[]): ReturnState {
  let stage = 0, bad = 0, hold = false;
  const sorted = [...checks].sort((a, b) => a.date.localeCompare(b.date));
  for (const c of sorted) {
    if (c.pain <= 3) { stage = Math.min(STAGES.length, stage + 1); bad = 0; hold = false; }
    else if (c.pain <= 5) { bad++; hold = true; }
    else { stage = Math.max(0, stage - 1); bad += 2; hold = true; }
  }
  const last = sorted[sorted.length - 1] ?? null;
  return { stage, done: stage >= STAGES.length, last, consult: bad >= 2 || (last?.pain ?? 0) >= 6, hold };
}

/** Pied, cheville, mollet, tibia : les zones que l’impact charge le plus. Le vélo les épargne. */
const IMPACT: Zone[] = ["shins", "calves", "ankles", "feet"];
export interface Cross { sport: "velo" | "autre"; title: string; options: string }
export function crossFor(zone: Zone | null | undefined): Cross {
  if (!zone || IMPACT.includes(zone)) return { sport: "velo", title: "Vélo sans impact", options: "Vélo, elliptique, natation ou aquajogging" };
  if (zone === "knees") return { sport: "autre", title: "Natation ou aquajogging", options: "Natation (crawl, pull-buoy entre les jambes si besoin) ou aquajogging ; le vélo seulement s’il ne réveille aucune douleur, selle un peu haute" };
  if (zone === "lumbar" || zone === "core") return { sport: "autre", title: "Marche, natation ou vélo", options: "Marche active, natation (dos crawlé) ou vélo en position relevée" };
  return { sport: "autre", title: "Natation ou vélo souple", options: "Natation, aquajogging, ou vélo souple sans à-coups s’il ne réveille aucune douleur" };
}

const RULE = "Après la séance, note ta douleur (pendant et le lendemain matin, de 0 à 10) dans le bandeau du planning : 0 à 3, étape suivante ; 4 ou 5, tu refais cette étape ; 6 ou plus, ou si tu boites, arrête et consulte.";
const QUALITY = new Set(["tempo", "hills", "climb", "downhill", "sharpen", "test"]);

interface Item { date: string; template: string; title: string; sport: string; durationMin: number; gainM: number | null; rpeTarget: number; description: string; phase: string }

/**
 * Plan pendant et après une blessure :
 *  - pendant l’arrêt : rien, ou du sport sans impact à la place de chaque séance si la personne le peut ;
 *  - ensuite : les étapes de marche-course, une par séance, à partir de l’étape atteinte ;
 *    une fois les étapes passées, le plan reprend (il se recalcule sur la charge réelle, qui a baissé).
 *  `today` : les séances passées ne changent pas d’étape.
 */
export function applyInjury<T extends Item>(items: T[], a: { start: string; end: string; zone?: Zone | null; cross?: boolean }, state: ReturnState, today: string): T[] {
  const cross = crossFor(a.zone);
  const out: T[] = [];
  let next = state.stage;
  for (const i of items) {
    if (i.template === "race") { out.push(i); continue; }
    if (i.date >= a.start && i.date <= a.end) {
      if (!a.cross) continue;
      if (i.template === "strength") { out.push({ ...i, description: `Pendant la blessure : haut du corps et gainage, en laissant de côté tout exercice qui charge la zone douloureuse. ${i.description}` }); continue; }
      const q = QUALITY.has(i.template);
      out.push({ ...i, template: "easy", sport: cross.sport, title: cross.title, gainM: null, rpeTarget: q ? 6 : 4,
        durationMin: Math.max(30, Math.min(90, Math.round(i.durationMin / 5) * 5)),
        description: `Pendant la blessure, sans impact : ${cross.options}. ${q ? "Après 15 min faciles, 3 blocs de 8 min un peu soutenus, 3 min faciles entre." : "Tout en aisance respiratoire."} Arrête si la douleur se réveille.` });
      continue;
    }
    if (i.date > a.end && next < STAGES.length && i.template !== "strength") {
      if (i.date < today) { out.push(i); continue; }
      const st = STAGES[next];
      out.push({ ...i, template: "easy", sport: "course", gainM: null, rpeTarget: 3, durationMin: stageMinutes(st),
        title: `Reprise · étape ${next + 1}/${STAGES.length}`,
        description: `Marche-course sur terrain plat et souple : 5 min de marche, puis ${st.label}, puis 5 min de marche. ${RULE}` });
      next++;
      continue;
    }
    out.push(i);
  }
  return out;
}
