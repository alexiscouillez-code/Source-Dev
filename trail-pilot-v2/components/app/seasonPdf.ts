import { jsPDF } from "jspdf";
import { autoTable, type CellHookData, type RowInput } from "jspdf-autotable";
import { buildStrategy, clockAt, perHourNeeds, type RaceRoute, type Strategy } from "@/lib/engine/strategy";
import { hardMoments, type MindData } from "@/lib/engine/mind";
import { kindOf } from "./DaySheet";
import type { SeasonPlanData, SeasonPlanRace, SeasonSession } from "./SeasonPlan";

/**
 * Export PDF de la saison, en A4 paysage : vue d'ensemble (courses, volume semaine par semaine), planning semaine par
 * semaine (une ligne par semaine, une colonne par jour) et plan de course de chaque course principale (profil, passages,
 * ravitaillements, ce qu'il faut emporter, matériel, plan mental). Tout est calculé sur l'appareil, avec les polices de
 * l'application, pour que les accents et les espaces insécables sortent correctement.
 */
type RGB = [number, number, number];
const W = 297, H = 210, M = 12, CW = W - 2 * M;
const C = {
  ink: [20, 24, 29] as RGB, soft: [78, 88, 99] as RGB, mute: [128, 138, 148] as RGB, line: [214, 219, 224] as RGB, paper: [247, 245, 241] as RGB,
  ember: [222, 86, 30] as RGB, emberSoft: [253, 236, 227] as RGB, ok: [40, 150, 100] as RGB, lite: [196, 144, 14] as RGB, rest: [60, 124, 204] as RGB, white: [255, 255, 255] as RGB,
};
const KIND: Record<string, RGB> = { endu: C.ok, qual: C.ember, renfo: C.lite, recup: C.rest, race: C.ember };
const PHASE: Record<string, RGB> = {
  Fondation: [150, 170, 188], "Développement": [240, 158, 100], "Spécifique": C.ember, "Affûtage": C.ok, "Semaine de course": C.ink, "Récupération": [120, 170, 228], Entretien: [150, 170, 188],
};
const VERDICT: Record<string, string> = { solide: "Objectif solide", ambitieux: "Ambitieux mais jouable", risque: "Objectif risqué", court: "Course très proche" };
const mix = (c: RGB, k: number): RGB => c.map((v) => Math.round(v + (255 - v) * k)) as RGB;

/** Caractères absents des polices remplacés (flèches, symboles, émojis) ; espaces fines insécables gardées insécables. */
export const pdfText = (s: string) => s
  .replace(/ /g, " ").replace(/‑/g, "-").replace(/→/g, "–").replace(/≈/g, "~").replace(/≤/g, "au plus ").replace(/≥/g, "au moins ")
  .replace(/[✓✔☐⚑]/g, "").replace(/[\u{1F000}-\u{1FFFF}\u{2600}-\u{27BF}\u{FE0F}]/gu, "").replace(/\s{2,}/g, " ").trim();
const dur = (m: number) => { const r = Math.round(m); return r >= 60 ? `${Math.floor(r / 60)} h ${String(r % 60).padStart(2, "0")}` : `${r} min`; };
const num = (n: number) => Math.round(n).toLocaleString("fr-FR").replace(/ /g, " ");
const km = (k: number) => k.toFixed(k < 10 ? 1 : 0).replace(".", ",");
/** Date en français (« 1er février » et non « 1 février »). */
const date = (iso: string, o: Intl.DateTimeFormatOptions) => new Date(`${iso}T12:00:00Z`).toLocaleDateString("fr-FR", { ...o, timeZone: "UTC" }).replace(/(^|\s)1 (?=\p{L})/u, "$11er ");
const add = (d: string, n: number) => { const x = new Date(`${d}T12:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const shortD = (d: string) => date(d, { day: "numeric", month: "short" }).replace(".", "");
const counted = (s: SeasonSession) => s.template !== "race" && s.status !== "skipped";

async function base64(url: string) {
  const buf = new Uint8Array(await (await fetch(url)).arrayBuffer());
  let s = "";
  for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return btoa(s);
}
async function withFonts(doc: jsPDF) {
  const [r, b, m] = await Promise.all(["/pdf/bricolage-400.ttf", "/pdf/bricolage-700.ttf", "/pdf/mono-400.ttf"].map(base64));
  doc.addFileToVFS("brico-400.ttf", r); doc.addFont("brico-400.ttf", "brico", "normal");
  doc.addFileToVFS("brico-700.ttf", b); doc.addFont("brico-700.ttf", "brico", "bold");
  doc.addFileToVFS("mono-400.ttf", m); doc.addFont("mono-400.ttf", "mono", "normal");
}

export interface PdfOptions { planning: boolean; races: boolean; name: string | null; water: [number, number] | null }

export async function buildSeasonPdf(d: SeasonPlanData, o: PdfOptions): Promise<{ blob: Blob; pages: number; filename: string }> {
  const doc = new jsPDF({ orientation: "landscape", unit: "mm", format: "a4", compress: true });
  await withFonts(doc);
  doc.setProperties({ title: pdfText(`Ma saison – Trail Pilot`), subject: "Planning et plans de course", creator: "Trail Pilot" });
  // Titre de chaque page ; les pages ajoutées par un tableau qui déborde reprennent le titre précédent, « (suite) ».
  const titleAt = new Map<number, string>();
  const page = (title: string) => { if (titleAt.size) doc.addPage(); titleAt.set(doc.getNumberOfPages(), title); };
  const titleOf = (i: number) => { for (let k = i; k >= 1; k--) { const t = titleAt.get(k); if (t) return k === i ? t : `${t.replace(/ \(suite\)$/, "")} (suite)`; } return ""; };
  const text = (s: string, x: number, y: number, opt: { size?: number; bold?: boolean; mono?: boolean; color?: RGB; align?: "left" | "right" | "center"; maxWidth?: number } = {}) => {
    doc.setFont(opt.mono ? "mono" : "brico", opt.bold ? "bold" : "normal"); doc.setFontSize(opt.size ?? 10); doc.setTextColor(...(opt.color ?? C.ink));
    doc.text(pdfText(s), x, y, { align: opt.align ?? "left", maxWidth: opt.maxWidth });
  };
  const lines = (s: string, width: number, size: number, bold = false) => { doc.setFont("brico", bold ? "bold" : "normal"); doc.setFontSize(size); return doc.splitTextToSize(pdfText(s), width) as string[]; };
  const byDay = new Map<string, SeasonSession[]>();
  for (const s of d.sessions) byDay.set(s.date, [...(byDay.get(s.date) ?? []), s]);
  const weekMin = (monday: string) => Array.from({ length: 7 }, (_, i) => add(monday, i)).flatMap((x) => byDay.get(x) ?? []).filter(counted).reduce((t, s) => t + s.durationMin, 0);

  overview(doc, d, { page, text, lines, weekMin });
  if (o.planning) planning(doc, d, { page, byDay });
  if (o.races) for (const r of d.races) racePage(doc, d, r, o, { page, text, lines });

  // En-tête et pied de chaque page (le total des pages n'est connu qu'à la fin).
  const n = doc.getNumberOfPages();
  const made = date(d.today, { day: "numeric", month: "long", year: "numeric" });
  for (let i = 1; i <= n; i++) {
    doc.setPage(i);
    text("TRAIL PILOT", M, 10, { size: 8, bold: true, color: C.ember });
    text(titleOf(i), M + 23, 10, { size: 8, bold: true });
    text(`${o.name ? `${o.name} · ` : ""}édité le ${made}`, W - M, 10, { size: 8, color: C.soft, align: "right" });
    doc.setDrawColor(...C.line); doc.setLineWidth(0.3); doc.line(M, 12.5, W - M, 12.5);
    text(d.races.some((r) => r.projected) ? "Au-delà de ta prochaine course, le planning est une prévision : il est recalculé le lendemain de chaque course, sur ce que tu as vraiment fait." : "Le plan se recalcule chaque lundi sur ta forme réelle.", M, H - 6, { size: 7, color: C.mute });
    text(`${i} / ${n}`, W - M, H - 6, { size: 7.5, color: C.soft, align: "right", mono: true });
  }
  const blob = doc.output("blob");
  const last = d.races[d.races.length - 1];
  return { blob, pages: n, filename: `trail-pilot-saison-${d.from}${last ? `-${last.date}` : ""}.pdf` };
}

type Text = (s: string, x: number, y: number, opt?: { size?: number; bold?: boolean; mono?: boolean; color?: RGB; align?: "left" | "right" | "center"; maxWidth?: number }) => void;
type Lines = (s: string, width: number, size: number, bold?: boolean) => string[];

// ---------- Vue d'ensemble ----------
function overview(doc: jsPDF, d: SeasonPlanData, h: { page: (t: string) => void; text: Text; lines: Lines; weekMin: (m: string) => number }) {
  const { text, lines } = h;
  h.page("Ma saison");
  const last = d.races[d.races.length - 1];
  text("Ma saison", M, 27, { size: 24, bold: true });
  text(`${d.weeks.length} semaines · ${d.races.length} course${d.races.length > 1 ? "s" : ""} principale${d.races.length > 1 ? "s" : ""} · du ${date(d.from, { day: "numeric", month: "long", year: "numeric" })} au ${last ? date(last.date, { day: "numeric", month: "long", year: "numeric" }) : "—"}`, M, 34, { size: 10.5, color: C.soft });

  // Cartes des courses principales (4 par ligne au plus).
  const per = Math.min(4, Math.max(1, d.races.length)), gap = 5, cw = (CW - gap * (per - 1)) / per, ch = 33;
  let y = 40;
  d.races.forEach((r, i) => {
    const col = i % per, x = M + col * (cw + gap);
    if (i && col === 0) y += ch + gap;
    doc.setFillColor(...(r.active ? C.emberSoft : C.paper)); doc.setDrawColor(...(r.active ? C.ember : C.line)); doc.setLineWidth(r.active ? 0.5 : 0.3);
    doc.roundedRect(x, y, cw, ch, 2.5, 2.5, "FD");
    doc.setFillColor(...(r.active ? C.ember : mix(C.ember, 0.35))); doc.circle(x + 7, y + 7.5, 3.6, "F");
    text(String(i + 1), x + 7, y + 8.9, { size: 9, bold: true, color: C.white, align: "center" });
    const name = lines(r.name, cw - 16, 11, true).slice(0, 2);
    name.forEach((l, k) => text(l, x + 13, y + 8.6 + k * 4.6, { size: 11, bold: true }));
    const y2 = y + 9 + name.length * 4.6;
    text(date(r.date, { weekday: "long", day: "numeric", month: "long", year: "numeric" }), x + 13, y2 + 1, { size: 8.5, color: C.soft });
    text(`${r.distanceKm ? `${km(r.distanceKm)} km` : "distance à préciser"}${r.gainM ? ` · ${num(r.gainM)} m D+` : ""}`, x + 13, y2 + 5.4, { size: 8.5, color: C.soft });
    text(`${dur(r.estimate.low)} – ${dur(r.estimate.high)}`, x + 13, y + ch - 4, { size: 10.5, bold: true });
    text(r.active ? "Plan en cours" : "Prévision", x + cw - 4, y + ch - 4, { size: 7.5, bold: true, color: r.active ? C.ember : C.soft, align: "right" });
  });
  y += ch + 9;

  // Volume par semaine, coloré par phase, avec les courses.
  text("Volume prévu semaine par semaine", M, y, { size: 11, bold: true });
  doc.setFont("brico", "bold"); doc.setFontSize(11);
  text("heures d’entraînement, courses non comptées · barres claires : prévision", M + doc.getTextWidth(pdfText("Volume prévu semaine par semaine")) + 4, y, { size: 8, color: C.soft });
  const top = y + 9, bottom = H - 30 - (d.sides.length ? 7 : 0), left = M + 9, right = W - M;
  const mins = d.weeks.map((w) => h.weekMin(w.monday));
  const maxH = Math.max(2, Math.ceil(Math.max(...mins, 60) / 60));
  const step = maxH > 12 ? 4 : maxH > 6 ? 2 : 1, cap = Math.ceil(maxH / step) * step;
  const yOf = (m: number) => bottom - (m / 60 / cap) * (bottom - top);
  doc.setLineWidth(0.2);
  for (let v = 0; v <= cap; v += step) {
    doc.setDrawColor(...(v ? C.line : C.mute)); doc.line(left, yOf(v * 60), right, yOf(v * 60));
    text(`${v} h`, left - 1.5, yOf(v * 60) + 1.2, { size: 7, color: C.soft, align: "right", mono: true });
  }
  const n = d.weeks.length, g = n > 40 ? 0.6 : 1.2, bw = (right - left - g * (n - 1)) / n;
  d.weeks.forEach((w, i) => {
    const x = left + i * (bw + g), c = PHASE[w.phase] ?? PHASE.Fondation;
    doc.setFillColor(...(w.projected ? mix(c, 0.45) : c));
    if (mins[i] > 0) doc.rect(x, yOf(mins[i]), bw, bottom - yOf(mins[i]), "F");
    const first = Array.from({ length: 7 }, (_, k) => add(w.monday, k)).find((x2) => x2.endsWith("-01"));
    if (first || i === 0) text(date(first ?? w.monday, { month: "short" }).replace(".", ""), x, bottom + 4.2, { size: 7, color: C.soft });
  });
  d.races.forEach((r, k) => {
    const i = d.weeks.findIndex((w) => r.date >= w.monday && r.date <= add(w.monday, 6));
    if (i < 0) return;
    const cx = left + i * (bw + g) + bw / 2;
    doc.setDrawColor(...C.ember); doc.setLineWidth(0.35); doc.setLineDashPattern([1, 1], 0); doc.line(cx, top - 4, cx, bottom); doc.setLineDashPattern([], 0);
    doc.setFillColor(...C.ember); doc.triangle(cx, top - 7, cx + 5, top - 5.5, cx, top - 4, "F");
    text(String(k + 1), cx + 5.6, top - 4.6, { size: 7.5, bold: true, color: C.ember });
  });
  // Légende des phases.
  let lx = M; const ly = bottom + 10;
  for (const ph of ["Fondation", "Développement", "Spécifique", "Affûtage", "Semaine de course", "Récupération"].filter((p) => d.weeks.some((w) => w.phase === p))) {
    doc.setFillColor(...PHASE[ph]); doc.rect(lx, ly - 2.6, 4, 2.8, "F");
    text(ph, lx + 5.5, ly, { size: 8, color: C.soft });
    doc.setFont("brico", "normal"); doc.setFontSize(8); lx += 5.5 + doc.getTextWidth(pdfText(ph)) + 6;
  }
  if (d.sides.length) {
    const s = `Courses de préparation : ${d.sides.map((x) => `${x.name} (${x.priority === "B" ? "objectif secondaire" : "entraînement"}, ${shortD(x.date)})`).join(", ")}.`;
    lines(s, CW, 8.5).slice(0, 2).forEach((l, k) => text(l, M, ly + 6 + k * 4, { size: 8.5, color: C.soft }));
  }
}

// ---------- Planning semaine par semaine ----------
const DAYS = ["Lun", "Mar", "Mer", "Jeu", "Ven", "Sam", "Dim"];
function planning(doc: jsPDF, d: SeasonPlanData, h: { page: (t: string) => void; byDay: Map<string, SeasonSession[]> }) {
  h.page("Planning semaine par semaine");
  doc.setFont("brico", "bold"); doc.setFontSize(16); doc.setTextColor(...C.ink); doc.text(pdfText("Planning semaine par semaine"), M, 24);
  // Légende des types de séance.
  let lx = M + 92;
  for (const [k, l] of [["endu", "Endurance"], ["qual", "Qualité"], ["renfo", "Renforcement"], ["recup", "Récupération"], ["race", "Course"]] as const) {
    doc.setFillColor(...KIND[k]); doc.rect(lx, 21.4, 1.4, 3.2, "F");
    doc.setFont("brico", "normal"); doc.setFontSize(8); doc.setTextColor(...C.soft); doc.text(l, lx + 2.6, 24);
    lx += 2.6 + doc.getTextWidth(l) + 6;
  }
  const body: RowInput[] = [];
  const meta: ({ kind: "group" } | { kind: "week"; monday: string; projected: boolean; phase: string })[] = [];
  let prevRace = "";
  for (const w of d.weeks) {
    if (w.race !== prevRace) {
      const r = d.races.find((x) => x.key === w.race);
      if (r) {
        body.push([{ content: pdfText(`Vers ${r.name} · ${date(r.date, { weekday: "long", day: "numeric", month: "long", year: "numeric" })} · ${r.active ? "plan en cours" : "prévision, recalculée après la course précédente"}`), colSpan: 8 }]);
        meta.push({ kind: "group" });
      }
      prevRace = w.race;
    }
    const days = Array.from({ length: 7 }, (_, i) => add(w.monday, i));
    const ss = days.flatMap((x) => h.byDay.get(x) ?? []);
    const minutes = ss.filter(counted).reduce((t, s) => t + s.durationMin, 0), gain = ss.filter(counted).reduce((t, s) => t + (s.gainM ?? 0), 0);
    body.push([
      pdfText(`${shortD(w.monday)} – ${shortD(days[6])}\n${w.phase}\n${minutes ? dur(minutes) : "repos"}${gain >= 50 ? ` · +${num(gain)} m` : ""}`),
      ...days.map((x) => {
        const list = h.byDay.get(x) ?? [];
        if (!list.length) return "";
        return pdfText(list.map((s) => {
          if (s.template === "race") return `${s.title}\n${dur(s.durationMin)}${s.gainM ? ` · ${num(s.gainM)} m D+` : ""}`;
          const st = s.status === "done" ? " (faite)" : s.status === "skipped" ? " (sautée)" : s.status === "missed" ? " (manquée)" : "";
          return `${s.title}${st}\n${dur(s.durationMin)}${s.gainM ? ` · +${num(s.gainM)} m` : ""}`;
        }).join("\n"));
      }),
    ]);
    meta.push({ kind: "week", monday: w.monday, projected: w.projected, phase: w.phase });
  }
  const dayW = (CW - 34) / 7;
  autoTable(doc, {
    startY: 29, margin: { left: M, right: M, top: 18, bottom: 12 }, theme: "grid", showHead: "everyPage", rowPageBreak: "avoid",
    head: [["Semaine", ...DAYS]], body,
    styles: { font: "brico", fontSize: 7, textColor: C.ink, lineColor: C.line, lineWidth: 0.2, cellPadding: { top: 4.4, right: 1.6, bottom: 1.8, left: 2.6 }, valign: "top", overflow: "linebreak", minCellHeight: 15 },
    headStyles: { fillColor: C.ink, textColor: C.white, fontStyle: "bold", fontSize: 8, cellPadding: { top: 2, right: 2, bottom: 2, left: 2.6 }, minCellHeight: 0 },
    columnStyles: { 0: { cellWidth: 34, fontStyle: "bold" }, ...Object.fromEntries(DAYS.map((_, i) => [i + 1, { cellWidth: dayW }])) },
    didParseCell: (c: CellHookData) => {
      if (c.section !== "body") return;
      const m = meta[c.row.index];
      if (m.kind === "group") { Object.assign(c.cell.styles, { fillColor: C.paper, fontStyle: "bold", fontSize: 8.5, minCellHeight: 0, cellPadding: { top: 2.2, right: 2, bottom: 2.2, left: 2.6 }, textColor: C.ink }); return; }
      if (m.projected) c.cell.styles.fillColor = [252, 251, 249];
      if (c.column.index === 0) return;
      const list = h.byDay.get(add(m.monday, c.column.index - 1)) ?? [];
      if (list.some((s) => s.template === "race")) Object.assign(c.cell.styles, { fillColor: C.emberSoft, fontStyle: "bold" });
    },
    didDrawCell: (c: CellHookData) => {
      if (c.section !== "body") return;
      const m = meta[c.row.index];
      if (m.kind !== "week") return;
      if (c.column.index === 0) { doc.setFillColor(...(PHASE[m.phase] ?? PHASE.Fondation)); doc.rect(c.cell.x, c.cell.y, 1.2, c.cell.height, "F"); return; }
      const day = add(m.monday, c.column.index - 1);
      const list = (h.byDay.get(day) ?? []).filter((s) => s.status !== "skipped");
      doc.setFont("mono", "normal"); doc.setFontSize(6); doc.setTextColor(...C.mute);
      doc.text(String(Number(day.slice(8))), c.cell.x + c.cell.width - 1.4, c.cell.y + 2.9, { align: "right" });
      const main = [...list].sort((a, b) => (b.template === "race" ? 1 : 0) - (a.template === "race" ? 1 : 0) || b.durationMin - a.durationMin)[0];
      if (main) { doc.setFillColor(...(KIND[kindOf(main.template)] ?? C.ok)); doc.rect(c.cell.x, c.cell.y, 1.1, c.cell.height, "F"); }
      if (!list.length) { doc.setFont("brico", "normal"); doc.setFontSize(6.5); doc.setTextColor(...C.mute); doc.text("Repos", c.cell.x + 2.6, c.cell.y + 7.2); }
    },
  });
}

// ---------- Plan de course ----------
function racePage(doc: jsPDF, d: SeasonPlanData, r: SeasonPlanRace, o: PdfOptions, h: { page: (t: string) => void; text: Text; lines: Lines }) {
  const { text, lines } = h;
  const det = d.details?.find((x) => x.key === r.key);
  const route: RaceRoute | null = det?.route && det.route.points?.length > 1 ? det.route : null;
  const strat: Strategy | null = route ? buildStrategy(route, r.estimate, null, { water: o.water }) : null;
  h.page(`Plan de course · ${r.name}`);
  text(r.name, M, 25, { size: 20, bold: true });
  const start = route?.startTime ?? null;
  text(`${date(r.date, { weekday: "long", day: "numeric", month: "long", year: "numeric" })}${start ? ` · départ ${start.replace(":", "h")}` : ""} · ${route ? `${km(route.distanceKm)} km · ${num(route.gainM)} m D+` : `${r.distanceKm ? `${km(r.distanceKm)} km` : "distance à préciser"}${r.gainM ? ` · ${num(r.gainM)} m D+` : ""}`}`, M, 32, { size: 10, color: C.soft });
  text(`${r.active ? "Plan en cours" : "Prévision"} · ${VERDICT[r.verdict] ?? ""}`, W - M, 25, { size: 9, bold: true, color: r.active ? C.ember : C.soft, align: "right" });

  const total = strat?.total ?? r.estimate;
  const ph = strat?.perHour ?? { ...perHourNeeds((r.estimate.low + r.estimate.high) / 2), water: o.water ?? perHourNeeds(0).water };
  const kpis: [string, string, string?][] = [
    ["Temps visé", `${dur(total.low)} – ${dur(total.high)}`],
    ...(start ? [["Arrivée estimée", `${clockAt(start, total.low)} – ${clockAt(start, total.high)}`] as [string, string]] : []),
    ["Glucides par heure", `${ph.carbs[0]}–${ph.carbs[1]} g`],
    ["Eau par heure", `${ph.water[0]}–${ph.water[1]} ml`, o.water ? "d’après ta sudation" : undefined],
    ["Sodium par heure", `${ph.sodium[0]}–${ph.sodium[1]} mg`],
    ["Sur toute la course", (() => {
      const t = strat?.totals ?? { carbs: [Math.round((total.low / 60) * ph.carbs[0] / 5) * 5, Math.round((total.high / 60) * ph.carbs[1] / 5) * 5], water: [(total.low / 60) * ph.water[0], (total.high / 60) * ph.water[1]] };
      return `${num(t.carbs[0])}–${num(t.carbs[1])} g · ${(t.water[0] / 1000).toFixed(1).replace(".", ",")}–${(t.water[1] / 1000).toFixed(1).replace(".", ",")} L`;
    })(), "glucides et eau"],
  ];
  const kw = (CW - 4 * (kpis.length - 1)) / kpis.length;
  kpis.forEach(([l, v, sub], i) => {
    const x = M + i * (kw + 4);
    doc.setFillColor(...C.paper); doc.setDrawColor(...C.line); doc.setLineWidth(0.25); doc.roundedRect(x, 37, kw, 17, 2, 2, "FD");
    text(l, x + 3, 42, { size: 7.5, color: C.soft });
    doc.setFont("brico", "bold"); let fs = 12.5; doc.setFontSize(fs);
    while (fs > 8 && doc.getTextWidth(pdfText(v)) > kw - 6) { fs -= 0.5; doc.setFontSize(fs); }
    text(v, x + 3, 49, { size: fs, bold: true });
    if (sub) text(sub, x + 3, 52.4, { size: 6.5, color: C.mute });
  });

  let y = 61;
  if (route && strat) {
    y = profile(doc, route, y, text) + 4;
    const tight = strat.sections.filter((s) => s.margin != null && s.margin < 30);
    const carry = (s: Strategy["sections"][number]) => `${s.gels[1] ? `${s.gels[0] === s.gels[1] ? s.gels[1] : `${s.gels[0]}–${s.gels[1]}`} gel${s.gels[1] > 1 ? "s" : ""} · ` : ""}${s.flasks[0] === s.flasks[1] ? s.flasks[1] : `${s.flasks[0]}–${s.flasks[1]}`} flasque${s.flasks[1] > 1 ? "s" : ""}`;
    autoTable(doc, {
      startY: y, margin: { left: M, right: M, top: 18, bottom: 12 }, theme: "grid", showHead: "everyPage", rowPageBreak: "avoid",
      head: [["Section", "Distance · dénivelé", "Temps de la section", "Passage", ...(start ? ["Heure"] : []), "Barrière", "Emporter pour la section"]],
      body: strat.sections.map((s) => [
        pdfText(`${s.label}\nkm ${String(s.from).replace(".", ",")} – ${String(s.to).replace(".", ",")}`),
        pdfText(`${km(s.km)} km\n+${num(s.gain)} / −${num(s.loss)} m`),
        pdfText(`${dur(s.minutes.low)} – ${dur(s.minutes.high)}\n${s.pace} /km`),
        pdfText(`${dur(s.arrival.low)} – ${dur(s.arrival.high)}`),
        ...(start ? [`${clockAt(start, s.arrival.low)} – ${clockAt(start, s.arrival.high)}`] : []),
        pdfText(s.cutoff ? `${dur(s.cutoff)}\n${s.margin! < 0 ? `hors délai de ${dur(-s.margin!)}` : `marge ${dur(s.margin!)}`}` : "—"),
        pdfText(`${s.carbs[1] ? `${s.carbs[0]}–${s.carbs[1]} g de glucides` : "eau seule"}\n${carry(s)}`),
      ]),
      styles: { font: "brico", fontSize: 8, textColor: C.ink, lineColor: C.line, lineWidth: 0.2, cellPadding: { top: 1.8, right: 2, bottom: 1.8, left: 2.4 }, valign: "middle" },
      headStyles: { fillColor: C.ink, textColor: C.white, fontStyle: "bold", fontSize: 8 },
      columnStyles: { 0: { fontStyle: "bold", cellWidth: 46 } },
      didParseCell: (c: CellHookData) => {
        if (c.section !== "body") return;
        const s = strat.sections[c.row.index];
        if (s.margin != null && s.margin < 30) c.cell.styles.fillColor = s.margin < 0 ? [252, 222, 214] : C.emberSoft;
      },
    });
    y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 6;
    const notes = [
      `Au départ, emporte ${carry(strat.sections[0])} pour la première section. Un gel apporte environ 25 g de glucides, une flasque contient 500 ml.`,
      ...(tight.length ? [`Points serrés : ${tight.map((s) => `${s.label} (${s.margin! < 0 ? `hors délai de ${dur(-s.margin!)}` : `marge ${dur(s.margin!)}`})`).join(", ")}. Pars prudemment et ne t’attarde pas aux ravitos qui précèdent.`] : []),
    ];
    for (const n of notes) { const ls = lines(n, CW, 8.5); if (y + ls.length * 4 > H - 14) { h.page(`Plan de course · ${r.name} (suite)`); y = 22; } ls.forEach((l) => { text(l, M, y, { size: 8.5, color: C.soft }); y += 4; }); y += 1; }
  } else {
    const msg = "Tracé du parcours non importé : importe le GPX de la course dans Trail Pilot (Planning ou Courses, rubrique Stratégie de course) pour obtenir le profil, les temps de passage à chaque ravitaillement et ce qu’il faut emporter section par section.";
    lines(msg, CW, 9.5).forEach((l) => { text(l, M, y + 2, { size: 9.5, color: C.soft }); y += 4.8; });
    y += 3;
    lines(r.headline, CW, 9.5).forEach((l) => { text(l, M, y + 2, { size: 9.5 }); y += 4.8; });
    if (r.recovery) { y += 1; lines(r.recovery, CW, 9).forEach((l) => { text(l, M, y + 2, { size: 9, color: C.soft }); y += 4.5; }); }
    y = prep(doc, d, r, y + 4, text) + 2;
  }
  // Matériel et plan mental, côte à côte.
  const gear = det?.gear ?? [];
  const mind: MindData = det?.mind ?? { why: "", word: "", parades: {} };
  const moments = route && strat ? hardMoments(route, strat, []) : [];
  const parades = moments.filter((m) => mind.parades[m.key]);
  const hasMind = !!(mind.word || mind.why || parades.length);
  if (!gear.length && !hasMind) return;
  const colW = gear.length && hasMind ? (CW - 8) / 2 : CW;
  const gearRows = Math.ceil(gear.length / (colW > 150 ? 3 : 2));
  const mindLines = hasMind ? [
    ...(mind.word ? [`Mot-clé : « ${mind.word} »`] : []),
    ...(mind.why ? lines(`Pourquoi je cours : ${mind.why}`, colW, 8.5) : []),
    ...parades.flatMap((m) => lines(`${m.title} (km ${String(m.km).replace(".", ",")}${m.kmTo != null ? `–${String(m.kmTo).replace(".", ",")}` : ""}) : ${mind.parades[m.key]}`, colW, 8.5)),
  ] : [];
  y += 4;
  const need = 8 + Math.max(gearRows * 4.6, mindLines.length * 4.2);
  if (y + need > H - 12) { h.page(`Plan de course · ${r.name} (suite)`); y = 24; }
  let x = M;
  if (gear.length) {
    text("Matériel", x, y, { size: 10, bold: true });
    const cols = colW > 150 ? 3 : 2, cw2 = colW / cols;
    gear.forEach((g, i) => {
      const gx = x + (i % cols) * cw2, gy = y + 5 + Math.floor(i / cols) * 4.6;
      doc.setDrawColor(...C.soft); doc.setLineWidth(0.25); doc.rect(gx, gy - 2.6, 2.8, 2.8, "S");
      text(lines(g.label, cw2 - 6, 8.5)[0] ?? "", gx + 4.2, gy, { size: 8.5 });
    });
    x += colW + 8;
  }
  if (hasMind) {
    text("Plan mental", x, y, { size: 10, bold: true });
    mindLines.forEach((l, i) => text(l, x, y + 5 + i * 4.2, { size: 8.5, color: i === 0 && mind.word ? C.ember : C.ink, bold: i === 0 && !!mind.word }));
  }
}

/** Préparation d'une course : volume de chaque semaine (couleur = phase) et repères (plus longue sortie, affûtage…). Renvoie le bas. */
function prep(doc: jsPDF, d: SeasonPlanData, r: SeasonPlanRace, y0: number, text: Text) {
  const weeks = d.weeks.filter((w) => w.race === r.key);
  if (!weeks.length) return y0;
  const inPrep = d.sessions.filter((s) => s.date >= weeks[0].monday && s.date <= r.date);
  const mins = weeks.map((w) => inPrep.filter((s) => s.date >= w.monday && s.date <= add(w.monday, 6) && counted(s)).reduce((t, s) => t + s.durationMin, 0));
  text(`Préparation : ${weeks.length} semaine${weeks.length > 1 ? "s" : ""}, du ${date(weeks[0].monday, { day: "numeric", month: "long" })} à la course`, M, y0, { size: 10.5, bold: true });
  const chartW = CW * 0.6, top = y0 + 7, bottom = Math.min(H - 34, top + 50);
  const max = Math.max(60, ...mins), n = weeks.length, g = n > 24 ? 0.8 : 1.4, bw = (chartW - g * (n - 1)) / n;
  weeks.forEach((w, i) => {
    const x = M + i * (bw + g), hgt = (mins[i] / max) * (bottom - top - 5);
    doc.setFillColor(...(w.projected ? mix(PHASE[w.phase] ?? PHASE.Fondation, 0.2) : PHASE[w.phase] ?? PHASE.Fondation));
    if (hgt > 0) doc.rect(x, bottom - hgt, bw, hgt, "F");
    if (bw >= 7 && mins[i]) text(dur(mins[i]).replace(" h ", "h").replace(" min", "′"), x + bw / 2, bottom - hgt - 1.2, { size: 6, color: C.soft, align: "center" });
    if (i % Math.ceil(n / 10) === 0) text(shortD(w.monday), x, bottom + 3.6, { size: 6.3, color: C.soft });
  });
  doc.setDrawColor(...C.mute); doc.setLineWidth(0.2); doc.line(M, bottom, M + chartW, bottom);
  let lx = M; const ly = bottom + 9;
  for (const p of [...new Set(weeks.map((w) => w.phase))]) {
    doc.setFillColor(...(PHASE[p] ?? PHASE.Fondation)); doc.rect(lx, ly - 2.6, 4, 2.8, "F");
    text(p, lx + 5.5, ly, { size: 8, color: C.soft });
    doc.setFont("brico", "normal"); doc.setFontSize(8); lx += 5.5 + doc.getTextWidth(pdfText(p)) + 6;
  }
  // Repères, à droite du graphique.
  const day = (x: string) => date(x, { weekday: "short", day: "numeric", month: "short" }).replace(/\./g, "");
  const longs = inPrep.filter((s) => ["long", "test", "b2b"].includes(s.template)).sort((a, b) => b.durationMin - a.durationMin);
  const test = inPrep.find((s) => s.template === "test");
  const taper = weeks.find((w) => w.phase === "Affûtage");
  const firstQ = r.recovery ? inPrep.find((s) => ["hills", "climb", "tempo", "downhill"].includes(s.template)) : null;
  const peak = mins.indexOf(Math.max(...mins));
  const marks: [string, string][] = [
    ...(firstQ ? [["Retour de l’intensité", `${day(firstQ.date)} · ${firstQ.title}`] as [string, string]] : []),
    ...(test ? [["Sortie test", `${day(test.date)} · ${dur(test.durationMin)}${test.gainM ? ` · +${num(test.gainM)} m` : ""}`] as [string, string]] : []),
    ...(longs[0] && longs[0] !== test ? [["Plus longue sortie", `${day(longs[0].date)} · ${dur(longs[0].durationMin)}${longs[0].gainM ? ` · +${num(longs[0].gainM)} m` : ""}`] as [string, string]] : []),
    ...inPrep.filter((s) => s.template === "race" && s.date !== r.date).map((s) => ["Course de préparation", `${day(s.date)} · ${s.title.replace(/ · course de préparation$/, "")}`] as [string, string]),
    ["Plus grosse semaine", `${dur(mins[peak])}, semaine du ${date(weeks[peak].monday, { day: "numeric", month: "long" })}`],
    ...(taper ? [["Début de l’affûtage", `semaine du ${date(taper.monday, { day: "numeric", month: "long" })}`] as [string, string]] : []),
  ];
  const rx = M + chartW + 10;
  let ry = top + 2;
  text("Repères", rx, ry, { size: 9, bold: true, color: C.ember }); ry += 5.5;
  for (const [l, v] of marks) { text(l, rx, ry, { size: 8.5, bold: true }); text(v, rx, ry + 4, { size: 8.5, color: C.soft, maxWidth: CW - chartW - 10 }); ry += 10; }
  return Math.max(ly + 3, ry);
}

/** Profil du parcours, ravitaillements marqués. Renvoie le bas du dessin. */
function profile(doc: jsPDF, route: RaceRoute, y0: number, text: Text) {
  const pts = route.points, top = y0 + 4, bottom = y0 + 40, left = M + 11, right = W - M;
  const max = Math.max(...pts.map((p) => p[1])), min = Math.min(...pts.map((p) => p[1]));
  const lo = Math.floor(min / 100) * 100, hi = Math.ceil(max / 100) * 100 || lo + 100;
  const x = (k: number) => left + (k / route.distanceKm) * (right - left);
  const y = (e: number) => bottom - ((e - lo) / Math.max(1, hi - lo)) * (bottom - top);
  const step = Math.max(1, Math.floor(pts.length / 600));
  const path = pts.filter((_, i) => i % step === 0 || i === pts.length - 1);
  doc.setLineWidth(0.2);
  for (const v of [lo, Math.round((lo + hi) / 200) * 100, hi]) { doc.setDrawColor(...C.line); doc.line(left, y(v), right, y(v)); text(`${num(v)} m`, left - 1.5, y(v) + 1.1, { size: 6.5, color: C.soft, align: "right", mono: true }); }
  // Aire sous la courbe : bandes verticales fines, puis la ligne du profil.
  doc.setFillColor(...C.emberSoft);
  for (let i = 1; i < path.length; i++) { const a = path[i - 1], b = path[i]; const x1 = x(a[0]), x2 = x(b[0]); if (x2 > x1) doc.rect(x1, Math.min(y(a[1]), y(b[1])), x2 - x1 + 0.05, bottom - Math.min(y(a[1]), y(b[1])), "F"); }
  doc.setDrawColor(...C.ember); doc.setLineWidth(0.45);
  doc.lines(path.slice(1).map((p, i) => [x(p[0]) - x(path[i][0]), y(p[1]) - y(path[i][1])]), x(path[0][0]), y(path[0][1]), [1, 1], "S", false);
  const ele = (k: number) => { const i = pts.findIndex((p) => p[0] >= k); if (i <= 0) return pts[Math.max(0, i)][1]; const a = pts[i - 1], b = pts[i], f = b[0] > a[0] ? (k - a[0]) / (b[0] - a[0]) : 0; return a[1] + (b[1] - a[1]) * f; };
  route.aid.forEach((a, i) => {
    const ax = x(a.km);
    doc.setDrawColor(...C.soft); doc.setLineWidth(0.2); doc.setLineDashPattern([0.8, 0.8], 0); doc.line(ax, y(ele(a.km)), ax, bottom); doc.setLineDashPattern([], 0);
    doc.setFillColor(...C.ink); doc.circle(ax, y(ele(a.km)), 0.9, "F");
    text(`${a.name || "Ravito"} · km ${String(a.km).replace(".", ",")}`, ax, y0 + (i % 2 ? 1.4 : -1.4), { size: 6.3, color: C.soft, align: ax > right - 25 ? "right" : ax < left + 25 ? "left" : "center" });
  });
  for (let i = 0; i <= 5; i++) { const k = Math.round((route.distanceKm * i) / 5); text(`${k} km`, x(k), bottom + 3.8, { size: 6.5, color: C.soft, align: i === 0 ? "left" : i === 5 ? "right" : "center", mono: true }); }
  return bottom + 5;
}

/** Enregistre ou partage le PDF : feuille de partage sur téléphone, téléchargement sur ordinateur. */
export async function savePdf(blob: Blob, filename: string): Promise<"shared" | "downloaded" | "cancelled"> {
  const file = new File([blob], filename, { type: "application/pdf" });
  const nav = navigator as Navigator & { canShare?: (d: { files: File[] }) => boolean };
  const touch = typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches;
  if (touch && nav.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file], title: "Ma saison – Trail Pilot" }); return "shared"; }
    catch (e) { if (e instanceof DOMException && e.name === "AbortError") return "cancelled"; }
  }
  const url = URL.createObjectURL(blob), a = document.createElement("a");
  a.href = url; a.download = filename; document.body.appendChild(a); a.click(); a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
  return "downloaded";
}
