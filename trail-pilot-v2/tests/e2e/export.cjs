// Planning de toute la saison (vue « Saison » du Planning) et export PDF en A4 paysage : vue d'ensemble, planning
// semaine par semaine jusqu'à la dernière course, plan de course de chaque course principale.
const fs = require("fs");
const { execFileSync } = require("child_process");
const { BASE, OUT, iso, check, newUser, openApp, tab, scenario } = require("./lib.cjs");

const MODES = [["light", "light", null], ["dark", "dark", null], ["glass", "glass", null], ["topo", "light", "topo"], ["frontale", "dark", "frontale"]];
const setMode = (page, [id, fam, ap]) => page.evaluate(([id, fam, ap]) => {
  const h = document.documentElement; h.dataset.theme = fam; if (ap) h.dataset.ap = ap; else delete h.dataset.ap;
  window.dispatchEvent(new CustomEvent("tp-theme", { detail: id }));
}, [id, fam, ap]);
const still = (page) => page.addStyleTag({ content: "*, *::before, *::after { animation-duration: 0s !important; animation-delay: 0s !important; transition: none !important; }" });
// Position et couleur de chaque texte visible du bloc, pour contrast.py.
const boxes = (page, root) => page.evaluate((root) => {
  const out = [{ sel: "racine", w: innerWidth, h: innerHeight }];
  const nav = !document.querySelector(".panel") && document.querySelector(".bnav-pill")?.getBoundingClientRect();
  for (const scope of document.querySelectorAll(root)) for (const e of scope.querySelectorAll("h3, b, small, p, .eyebrow, .btn, .chip, .sp-month, .sp-day, .sp-legend span")) {
    const r = e.getBoundingClientRect(), st = getComputedStyle(e);
    if (r.width < 4 || r.height < 4 || +st.opacity < 0.5 || r.top < 60 || r.bottom > innerHeight - 2 || r.left < 0 || r.right > innerWidth) continue;
    if (!e.textContent.trim() || (e.closest("svg") && !e.classList.contains("sp-month")) || (nav && r.bottom > nav.top - 4)) continue;
    out.push({ sel: (e.getAttribute("class") || e.tagName.toLowerCase()), text: e.textContent.trim().slice(0, 30), x: r.left, y: r.top, w: r.width, h: r.height, color: e.closest("svg") ? st.fill : st.color, size: parseFloat(st.fontSize), weight: Number(st.fontWeight) });
  }
  return out;
}, root);

// Tracé simple : 30 km, deux bosses, deux ravitos avec barrières.
const route = () => {
  const points = [];
  for (let k = 0; k <= 300; k++) { const km = k / 10; points.push([km, Math.round(600 + 450 * Math.sin((km / 30) * Math.PI * 2) ** 2 + km * 8)]); }
  return { points, aid: [{ km: 11.5, name: "Col des Aiguilles", cutoff: 150 }, { km: 21, name: "Refuge du Lac", cutoff: 290 }], distanceKm: 30, gainM: 1600, lossM: 1500 };
};

async function setup(device) {
  const u = await newUser(device, { theme: "dark", profile: { hrMax: 188, hrRest: 48, daysPerWeek: 5, longDay: 6, maxWeeklyMinutes: 480, level: "regulier" } });
  const { api } = u;
  await api.post("/api/onboarding", {});
  for (let i = 1; i <= 24; i++) await api.activity({ date: iso(-i * 2), sport: i % 3 ? "trail" : "course", durationMin: 45 + (i % 4) * 20, distanceKm: 8 + (i % 4) * 3, gainM: 200 + i * 20, rpe: 4 + (i % 3) });
  await api.put("/api/goal", { today: iso(0), name: "Trail des Lacs", date: iso(45), distanceKm: 30, gainM: 1600 });
  await api.put(`/api/goal/trace`, { ...route(), line: null });
  await u.page.request.patch(BASE + "/api/goal/trace", { data: { startTime: "07:00", aid: route().aid } });
  await api.put("/api/goal/gear", { items: ["Veste imperméable", "Couverture de survie", "Frontale", "Réserve d’eau 1 L", "Sifflet", "Gobelet"].map((label) => ({ label, checked: false })) });
  await api.put("/api/race-mind", { date: iso(45), why: "Pour voir le lac d’en haut", word: "Souple", parades: { climb: "Je marche, bâtons, petits pas, je bois en haut." } });
  await api.post("/api/season", { today: iso(0), name: "Ultra d’automne", date: iso(120), distanceKm: 60, gainM: 3200 });
  await api.post("/api/season", { today: iso(0), name: "Course de fin de saison", date: iso(175), distanceKm: 25, gainM: 1100 });
  await api.post("/api/races", { today: iso(0), name: "Trail des Crêtes", date: iso(80), distanceKm: 15, gainM: 700, priority: "C" });
  return u;
}

scenario("Saison complète et export PDF", async () => {
  // ---------- Données : la saison va jusqu'à la dernière course ----------
  const { page, api, errors } = await setup("phone");
  const d = await api.get(`/api/season/plan?today=${iso(0)}`);
  check(d.races.length === 3 && d.races[0].active && d.races[1].projected && d.races[2].projected, "trois courses principales : la première suivie, les deux suivantes en prévision", d.races.map((r) => [r.name, r.active, r.projected]));
  check(d.to === iso(175) && d.weeks[d.weeks.length - 1].monday <= iso(175), "planning jusqu’à la dernière course", d.to);
  const after = d.sessions.filter((s) => s.date > iso(45));
  check(after.length > 30 && after.every((s) => s.projected), "séances prévues après la première course (prévision)", after.length);
  check(d.sessions.filter((s) => s.template === "race").map((s) => s.date).join() === [iso(45), iso(80), iso(120), iso(175)].join(), "les quatre courses dans le planning (trois principales, une d’entraînement)", d.sessions.filter((s) => s.template === "race").map((s) => s.date));
  const rec = d.sessions.filter((s) => s.date > iso(45) && s.date <= iso(45 + 14));
  check(rec.every((s) => s.template === "easy" || s.template === "strength") && !d.sessions.some((s) => s.date > iso(45) && s.date <= iso(47)), "récupération après la première course : repos puis footings", rec.map((s) => s.template));
  const weeks = d.weeks.map((w) => w.monday);
  check(weeks.every((m, i) => !i || (Date.parse(m) - Date.parse(weeks[i - 1])) / 864e5 === 7), "une ligne par semaine, sans trou");

  // ---------- Vue « Saison » sur téléphone ----------
  await openApp(page);
  await tab(page, "plan");
  await page.locator('.view-switch button:has-text("Saison")').click();
  await page.waitForSelector(".sp-week", { timeout: 10000 });
  const ui = await page.evaluate(() => ({
    groups: [...document.querySelectorAll(".sp-group-head h3")].map((h) => h.textContent),
    proj: document.querySelectorAll(".sp-group.is-projected").length,
    weeks: document.querySelectorAll(".sp-week").length, races: document.querySelectorAll(".sp-week.has-race").length,
    overflow: document.documentElement.scrollWidth > innerWidth + 1,
  }));
  check(ui.groups.join("|") === "Vers Trail des Lacs|Vers Ultra d’automne|Vers Course de fin de saison", "trois périodes, une par course principale", ui.groups);
  check(ui.proj === 2 && ui.weeks === d.weeks.length && ui.races >= 4, "semaines affichées jusqu’à la dernière course, prévisions marquées", ui);
  check(!ui.overflow, "rien ne déborde sur téléphone");
  await page.screenshot({ path: `${OUT}/export-saison.png` });
  await page.locator(".sp-groups").scrollIntoViewIfNeeded(); await page.evaluate(() => scrollBy(0, -60));
  await page.screenshot({ path: `${OUT}/export-semaines.png` });
  const w = page.locator(".sp-group.is-projected .sp-week").nth(4);
  await w.locator(".sp-row").click();
  await page.waitForSelector(".sp-week.is-open .sp-sess li", { timeout: 4000 });
  check((await page.locator(".sp-week.is-open .sp-sess li").count()) >= 3, "une semaine dépliée montre ses séances");
  await w.scrollIntoViewIfNeeded(); await page.screenshot({ path: `${OUT}/export-semaine.png` });
  // Persistance : la vue Saison est gardée au retour sur le Planning.
  await tab(page, "today"); await tab(page, "plan");
  check(await page.locator('.view-switch button.on:has-text("Saison")').count() === 1, "la vue Saison est retenue");
  // Contraste dans les cinq apparences : le haut de la vue (résumé, volume) et une semaine dépliée.
  await page.waitForSelector(".sp-week", { timeout: 10000 });
  if (!(await page.locator(".sp-week.is-open").count())) await page.locator(".sp-group.is-projected .sp-week").nth(4).locator(".sp-row").click();
  await page.waitForSelector(".sp-week.is-open .sp-sess li", { timeout: 4000 });
  const all = {};
  for (const m of MODES) {
    await setMode(page, m); await page.waitForTimeout(300);
    for (const [name, sel] of [["saison", ".sp-top, .sp-vol"], ["semaine", ".sp-week.is-open"]]) {
      await page.locator(sel.split(",")[0]).first().scrollIntoViewIfNeeded(); await page.evaluate(() => scrollBy(0, -90)); await page.waitForTimeout(300);
      const css = await still(page); await page.waitForTimeout(150);
      all[`${m[0]}-${name}`] = await boxes(page, sel);
      const hide = await page.addStyleTag({ content: `:is(${sel}) * { color: transparent !important; -webkit-text-fill-color: transparent !important; } :is(${sel}) .sp-month { fill: transparent !important; }` });
      await page.screenshot({ path: `${OUT}/export-${m[0]}-${name}-fond.png` });
      await hide.evaluate((e) => e.remove()); await css.evaluate((e) => e.remove());
    }
  }
  fs.writeFileSync(`${OUT}/export-boxes.json`, JSON.stringify(all));
  check(Object.values(all).every((b) => b.length >= 5), "textes mesurés pour le contraste", Object.fromEntries(Object.entries(all).map(([k, v]) => [k, v.length])));
  await setMode(page, MODES[1]);
  check(errors.length === 0, "aucune erreur dans la page (téléphone)", errors);

  // ---------- Export PDF (ordinateur : téléchargement) ----------
  const desk = await setup("desktop");
  await openApp(desk.page);
  await tab(desk.page, "plan");
  await desk.page.locator('.view-switch button:has-text("Saison")').click();
  await desk.page.waitForSelector(".sp-week", { timeout: 10000 });
  await desk.page.locator(".sp-top .btn", { hasText: "Exporter en PDF" }).click();
  await desk.page.waitForSelector(".panel .pdf-opts", { timeout: 6000 });
  await desk.page.waitForTimeout(900);
  await desk.page.screenshot({ path: `${OUT}/export-fiche.png` });
  await desk.page.locator(".panel .btn", { hasText: "Créer le PDF" }).click();
  await desk.page.waitForSelector(".panel .pdf-ready", { timeout: 20000 });
  const [dl] = await Promise.all([desk.page.waitForEvent("download", { timeout: 10000 }), desk.page.locator(".panel .btn", { hasText: "Enregistrer ou partager" }).click()]);
  const file = `${OUT}/export-saison.pdf`;
  await dl.saveAs(file);
  check(/^trail-pilot-saison-\d{4}-\d{2}-\d{2}-\d{4}-\d{2}-\d{2}\.pdf$/.test(dl.suggestedFilename()), "nom du fichier", dl.suggestedFilename());
  const info = execFileSync("pdfinfo", [file]).toString();
  const pages = Number(/Pages:\s+(\d+)/.exec(info)?.[1]);
  check(/Page size:\s+841\.89 x 595\.28/.test(info), "A4 paysage", /Page size:.*/.exec(info)?.[0]);
  check(pages >= 6 && pages <= 14, "vue d’ensemble, planning et trois plans de course", pages);
  const txt = execFileSync("pdftotext", ["-layout", file, "-"]).toString();
  check(/Ma saison/.test(txt) && /Planning semaine par semaine/.test(txt), "pages vue d’ensemble et planning");
  check(["Trail des Lacs", "Ultra d’automne", "Course de fin de saison"].every((n) => txt.includes(`Plan de course · ${n}`)), "un plan de course par course principale");
  check(/Col des Aiguilles/.test(txt) && /Refuge du Lac/.test(txt) && /marge/.test(txt), "plan de course avec ravitos et barrières");
  check(/Récupération/.test(txt) && /Trail des Crêtes/.test(txt), "récupération et course d’entraînement dans le planning");
  check(!/[�]/.test(txt) && /é/.test(txt) && /’/.test(txt), "accents et apostrophes corrects");
  fs.mkdirSync(`${OUT}/export-pages`, { recursive: true });
  try { execFileSync("pdftoppm", ["-r", "70", "-png", file, `${OUT}/export-pages/p`]); } catch { /* aperçu facultatif */ }
  // Sans les plans de course : moins de pages.
  await desk.page.locator(".panel .btn", { hasText: "Modifier" }).click();
  await desk.page.locator(".panel .pdf-opt", { hasText: "Plans de course" }).locator("input").uncheck();
  await desk.page.locator(".panel .btn", { hasText: "Créer le PDF" }).click();
  await desk.page.waitForSelector(".panel .pdf-ready", { timeout: 20000 });
  const fewer = Number(/(\d+) page/.exec(await desk.page.locator(".panel .pdf-ready p").textContent())?.[1]);
  check(fewer < pages && fewer >= 2, "sans les plans de course : vue d’ensemble et planning seulement", { fewer, pages });
  check(desk.errors.length === 0, "aucune erreur dans la page (ordinateur)", desk.errors);
  await desk.ctx.close();
});
