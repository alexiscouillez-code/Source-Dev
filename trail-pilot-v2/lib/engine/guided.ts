/**
 * Séance guidée sur le téléphone : la séance découpée en étapes chronométrées (répétitions dépliées),
 * les annonces vocales à chaque changement d’étape, et les rappels pour boire et manger en sortie longue.
 */
export interface GStep { name: string; min?: number; open?: boolean; zone?: [number, number]; intensity: number; notes?: string; repeat?: { from: number; times: number }; pace?: "E" | "T" | "I" }
export type SegKind = "warm" | "work" | "rest" | "cool" | "run";
export interface Segment { name: string; sec: number; start: number; kind: SegKind; zone?: [number, number]; pace?: "E" | "T" | "I"; notes?: string; rep?: { i: number; n: number } }
export interface Cue { at: number; text: string; kind: "drink" | "eat" }

const KIND: Record<number, SegKind> = { 0: "work", 1: "rest", 2: "warm", 3: "cool", 4: "rest" };

/** Déplie les répétitions : chaque étape devient un segment avec son début (secondes depuis le départ). */
export function segments(steps: GStep[]): Segment[] {
  const flat: (GStep & { rep?: { i: number; n: number } })[] = [];
  steps.forEach((s, k) => {
    if (!s.repeat) { flat.push(s); return; }
    // Le marqueur suit les étapes à répéter (de `from` jusqu’à lui) : elles sont déjà là une fois.
    const block = steps.slice(s.repeat.from, k).filter((x) => !x.repeat);
    const base = flat.length - block.length;
    block.forEach((b, j) => { flat[base + j] = { ...b, rep: { i: 1, n: s.repeat!.times } }; });
    for (let r = 2; r <= s.repeat.times; r++) block.forEach((b) => flat.push({ ...b, rep: { i: r, n: s.repeat!.times } }));
  });
  // Pas de récupération après la dernière répétition : le retour au calme suit.
  const out = flat.filter((s, i) => !(s.rep && s.rep.i === s.rep.n && s.intensity === 4 && flat[i + 1] && !flat[i + 1].rep));
  let t = 0;
  return out.filter((s) => !s.open && (s.min ?? 0) > 0).map((s) => {
    const seg: Segment = { name: s.name, sec: Math.round((s.min ?? 0) * 60), start: t, kind: s.intensity === 0 && steps.length === 1 ? "run" : KIND[s.intensity] ?? "work", zone: s.zone, pace: s.pace, notes: s.notes, rep: s.rep };
    t += seg.sec;
    return seg;
  });
}

export const totalSec = (segs: Segment[]) => (segs.length ? segs[segs.length - 1].start + segs[segs.length - 1].sec : 0);

/** Où on en est : étape en cours, secondes restantes dans l’étape, séance finie. */
export function stateAt(segs: Segment[], t: number) {
  const total = totalSec(segs);
  if (t >= total) return { index: segs.length, left: 0, done: true, total };
  let i = segs.findIndex((s) => t < s.start + s.sec);
  if (i < 0) i = segs.length - 1;
  return { index: i, left: segs[i].start + segs[i].sec - t, done: false, total };
}

/** Rappels pour boire (toutes les 20 min) et manger (toutes les 40 min) au-delà de 75 min. */
export function fuelCues(total: number): Cue[] {
  if (total < 75 * 60) return [];
  const out: Cue[] = [];
  for (let m = 20; m * 60 < total - 5 * 60; m += 20) out.push(m % 40 ? { at: m * 60, text: "Pense à boire quelques gorgées.", kind: "drink" } : { at: m * 60, text: "C’est l’heure de manger : un gel, une barre ou une compote, et de l’eau.", kind: "eat" });
  return out;
}

const minutesSpoken = (sec: number) => {
  if (sec < 60) return `${sec} secondes`;
  if (sec >= 3600) { const h = Math.floor(sec / 3600), m = Math.round((sec % 3600) / 60); return `${h === 1 ? "1 heure" : `${h} heures`}${m ? ` ${m}` : ""}`; }
  const m = Math.floor(sec / 60), s = sec % 60;
  return `${m === 1 ? "1 minute" : `${m} minutes`}${s ? ` ${s}` : ""}`;
};
const paceSpoken = (secPerKm: number) => { const m = Math.floor(secPerKm / 60), s = Math.round(secPerKm % 60); return s ? `${m} minutes ${s}` : `${m} minutes`; };

/** Texte annoncé au début d’une étape. `pace` : allure en s/km (rapide, lente) si connue ; `bpm` : zone cardio. */
export function announce(seg: Segment, next: Segment | null, o: { pace?: [number, number] | null; bpm?: [number, number] | null } = {}): string {
  const parts: string[] = [];
  parts.push(`${seg.rep && seg.kind === "work" ? `Répétition ${seg.rep.i} sur ${seg.rep.n}. ` : ""}${seg.name}, ${minutesSpoken(seg.sec)}.`);
  if (seg.kind === "work" || seg.kind === "run") {
    if (o.pace) parts.push(`Allure ${paceSpoken(o.pace[0])} à ${paceSpoken(o.pace[1])} au kilomètre.`);
    else if (o.bpm) parts.push(`Cardio entre ${o.bpm[0]} et ${o.bpm[1]}.`);
    if (seg.notes) parts.push(`${seg.notes}.`);
  } else if (seg.kind === "rest") parts.push("Récupère, en trottinant.");
  else if (seg.kind === "warm") parts.push("Facile, pour te mettre en route.");
  else if (seg.kind === "cool") parts.push("Tout doux pour finir.");
  if (!next && seg.start > 0) parts.push("C’est la dernière étape.");
  return parts.join(" ").replace(/\.\./g, ".");
}

/** « 12:05 » */
export const clock = (sec: number) => { const s = Math.max(0, Math.ceil(sec)); const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60; return `${h ? `${h}:${String(m).padStart(2, "0")}` : m}:${String(r).padStart(2, "0")}`; };
