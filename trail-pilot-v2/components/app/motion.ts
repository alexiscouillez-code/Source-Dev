"use client";
import { haptic } from "@/components/haptics";

/**
 * Fait défiler les chiffres jusqu’à leur valeur (KPI, J-xx, pourcentages…) dès qu’ils apparaissent.
 * Ne touche qu’aux nœuds texte composés d’un seul nombre, et s’arrête si React change la valeur
 * entre-temps. Rien ne bouge si l’utilisateur a demandé de réduire les animations.
 */
const SELECTOR = ".g-num, .kpi b, .zbig, .race-time b, .side-goal b, .specs b, .vo2-big, .num-up, .ready-now b, .records b, .db-top b, .gap-v b, .form-facts b, .cal-sum b, .shoe .mono, .gc-big, .rg-line .mono, .mtn-score, .prep-grid b";
/** Durées « 4 h 08 » ou « 45 min » : elles défilent en minutes. */
const DUR = /^(\d{1,3}) h (\d{2})$|^(\d{1,3}) min$/;
const NUM = /^([^\d+\-−]*[+\-−]?)(\d[\d\u202f\u00a0 ]*(?:,\d+)?)(\D{0,8})$/;

export function startCountUps(root: HTMLElement) {
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return () => {};
  const seen = new WeakSet<Text>();
  let raf = 0;

  const run = (node: Text, target: number, fmt: (v: number) => string, dur: number) => {
    const final = node.nodeValue;
    const t0 = performance.now();
    let last = fmt(0);
    node.nodeValue = last;
    const step = (t: number) => {
      if (node.nodeValue !== last) return; // React a mis la valeur à jour : on s’efface
      const k = Math.max(0, Math.min(1, (t - t0) / dur));
      last = k >= 1 ? final! : fmt(target * (1 - Math.pow(1 - k, 3)));
      node.nodeValue = last;
      if (k < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  };

  const animate = (node: Text) => {
    const d = DUR.exec((node.nodeValue ?? "").trim());
    if (d && node.nodeValue === node.nodeValue?.trim()) {
      const hm = d[1] != null, total = hm ? Number(d[1]) * 60 + Number(d[2]) : Number(d[3]);
      if (total > 0) run(node, total, (v) => { const r = Math.round(v); return hm ? `${Math.floor(r / 60)} h ${String(r % 60).padStart(2, "0")}` : `${r} min`; }, 1100);
      return;
    }
    const m = NUM.exec(node.nodeValue ?? "");
    if (!m) return;
    const [, pre, raw, post] = m;
    if (/^['’]/.test(post)) return; // allure « 7'06 » : on ne fait pas défiler les minutes seules
    const target = Number(raw.replace(/[\s\u202f\u00a0]/g, "").replace(",", "."));
    if (!Number.isFinite(target) || target === 0) return;
    const decimals = raw.includes(",") ? raw.split(",")[1].length : 0;
    const grouped = /[\s\u202f\u00a0]/.test(raw);
    const fmt = (v: number) => {
      const s = v.toLocaleString("fr-FR", { minimumFractionDigits: decimals, maximumFractionDigits: decimals, useGrouping: grouped });
      return `${pre}${s}${post}`;
    };
    const final = node.nodeValue;
    const t0 = performance.now(), dur = Math.min(1400, 700 + Math.log10(target + 1) * 220);
    let last = fmt(0);
    node.nodeValue = last;
    const step = (t: number) => {
      if (node.nodeValue !== last) return; // React a mis la valeur à jour : on s’efface
      const k = Math.max(0, Math.min(1, (t - t0) / dur)); // l’horodatage du rafraîchissement peut précéder t0
      last = k >= 1 ? final! : fmt(target * (1 - Math.pow(1 - k, 3)));
      node.nodeValue = last;
      if (k < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  };

  const scan = () => {
    raf = 0;
    root.querySelectorAll<HTMLElement>(SELECTOR).forEach((el) => {
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      for (let n = walker.nextNode() as Text | null; n; n = walker.nextNode() as Text | null) {
        if (seen.has(n)) continue;
        seen.add(n);
        animate(n);
      }
    });
  };
  const mo = new MutationObserver(() => { if (!raf) raf = requestAnimationFrame(scan); });
  mo.observe(root, { subtree: true, childList: true });
  scan();
  return () => { mo.disconnect(); cancelAnimationFrame(raf); };
}

/**
 * Révèle graphiques et blocs de données quand ils arrivent à l’écran : la classe « is-in » lance leur animation
 * (courbes qui se tracent, barres qui poussent, points qui s’allument). Elle est retirée quand le bloc est
 * entièrement sorti de l’écran, pour que l’animation rejoue au retour. Sans JavaScript ou avec « réduire les
 * animations », rien n’est masqué : la classe « mo » sur <html> conditionne tous les états de départ.
 */
export const REVEAL = "svg.chart, .radar, .month-bars, .week-bars, .gaps, .zbar, .ready-plot, .shoe-list, .gc-gauge, .gc-ring, .vo2-scale, .cal-grid, .night .glass, .dotprofile, .dotgrid, .radar-dots, .mtn-bars, .prep-bars, .ret-steps, .spec, .mind-list, .plate-ring, .season-strip, .strat-table";
export function startReveals(root: HTMLElement) {
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches || !("IntersectionObserver" in window)) return () => {};
  document.documentElement.classList.add("mo");
  // Éléments actuellement à l'écran : React peut réécrire leur attribut class (survol, déplacement…) et effacer « is-in ».
  const shown = new WeakSet<Element>();
  const io = new IntersectionObserver((entries) => {
    for (const e of entries) {
      if (e.isIntersecting && (e.intersectionRatio >= 0.2 || e.intersectionRect.height >= window.innerHeight * 0.4)) { shown.add(e.target); e.target.classList.add("is-in"); }
      else if (!e.isIntersecting) { shown.delete(e.target); e.target.classList.remove("is-in"); }
    }
  }, { threshold: [0, 0.2] });
  const keep = new MutationObserver((list) => { for (const m of list) { const t = m.target as Element; if (shown.has(t) && !t.classList.contains("is-in")) t.classList.add("is-in"); } });
  keep.observe(root, { subtree: true, attributes: true, attributeFilter: ["class"] });
  const seen = new WeakSet<Element>();
  let raf = 0;
  const scan = () => { raf = 0; root.querySelectorAll(REVEAL).forEach((el) => { if (!seen.has(el)) { seen.add(el); io.observe(el); } }); };
  const mo = new MutationObserver(() => { if (!raf) raf = requestAnimationFrame(scan); });
  mo.observe(root, { subtree: true, childList: true });
  scan();
  return () => { mo.disconnect(); io.disconnect(); keep.disconnect(); cancelAnimationFrame(raf); document.documentElement.classList.remove("mo"); };
}

/** Vrai si l’appareil accepte les animations. */
export const motionOk = () => typeof window !== "undefined" && !window.matchMedia("(prefers-reduced-motion: reduce)").matches;

type VTDoc = Document & { startViewTransition?: (cb: () => void | Promise<void>) => { finished: Promise<void>; ready?: Promise<void>; updateCallbackDone?: Promise<void> } };
/**
 * Applique un changement d’affichage dans une transition de vue (morphing natif du navigateur) quand c’est possible.
 * `update` doit modifier le DOM de façon synchrone (flushSync) : la capture « après » est prise à sa fin.
 */
export function withTransition(update: () => void, kind?: string) {
  const d = document as VTDoc;
  if (!d.startViewTransition || !motionOk()) { update(); return; }
  const html = document.documentElement;
  if (kind) html.dataset.vt = kind;
  // Changement d'onglet : la vue ne « vole » pas de son ancienne place à la nouvelle (retour en haut de page,
  // sélecteur Analyse qui apparaît…) : l'ancienne reste exactement où on la voyait, la nouvelle arrive à sa place.
  // On mesure le décalage entre les deux et on le donne à l'ancienne image (--vt-dy, voir motion2.css).
  const page = kind === "fwd" || kind === "back";
  const top = () => document.querySelector<HTMLElement>(".view")?.getBoundingClientRect().top ?? 0;
  const before = page ? top() : 0;
  const t = d.startViewTransition(() => {
    update();
    if (page) html.style.setProperty("--vt-dy", `${Math.round(before - top())}px`);
  });
  // Une transition interrompue (nouvel état pendant l’animation) n’est pas une erreur : on l’ignore.
  t.ready?.catch(() => {});
  t.updateCallbackDone?.catch(() => {});
  t.finished.catch(() => {}).finally(() => { if (document.documentElement.dataset.vt === kind) delete document.documentElement.dataset.vt; });
}

/**
 * Retrait ou retour d'éléments d'une liste en transition de vue : l'élément retiré se replie et s'efface, les
 * autres glissent à leur nouvelle place ; un élément qui revient (Annuler) se redéploie. Les noms de transition
 * (`data-vt-id`) ne sont posés que le temps de l'animation, pour ne pas gêner les changements d'onglet.
 * `update` doit modifier le DOM de façon synchrone (flushSync).
 */
export function morphItems(sel: string, update: () => void) {
  const d = document as VTDoc;
  if (!d.startViewTransition || !motionOk()) { update(); return; }
  const tag = (on: boolean) => document.querySelectorAll<HTMLElement>(sel).forEach((el) => {
    if (el.dataset.vtId) el.style.viewTransitionName = on ? `mi-${el.dataset.vtId.replace(/[^a-zA-Z0-9_-]/g, "-")}` : "";
  });
  const html = document.documentElement;
  tag(true);
  html.dataset.vt = "items";
  const t = d.startViewTransition(() => { update(); tag(true); });
  t.ready?.catch(() => {});
  t.updateCallbackDone?.catch(() => {});
  t.finished.catch(() => {}).finally(() => { tag(false); if (html.dataset.vt === "items") delete html.dataset.vt; });
}

/** Petite vibration de retour (voir components/haptics.ts : réglage dans Compte, tic sur iPhone). */
export const buzz = (ms: number | number[] = 12) => haptic(ms);
