// Mode blessure (zone, douleur, sport sans impact, reprise en marche-course guidée par la douleur) et bilan
// de préparation d'une course principale passée (fiche de la course, image à partager). Contraste dans les cinq apparences.
const fs = require("fs");
const path = require("path");
const { BASE, OUT, iso, check, newUser, openApp, scenario, db, userId } = require("./lib.cjs");

const MODES = [["light", "light", null], ["dark", "dark", null], ["glass", "glass", null], ["topo", "light", "topo"], ["frontale", "dark", "frontale"]];
const setMode = (page, [id, fam, ap]) => page.evaluate(([id, fam, ap]) => {
  const h = document.documentElement; h.dataset.theme = fam; if (ap) h.dataset.ap = ap; else delete h.dataset.ap;
  window.dispatchEvent(new CustomEvent("tp-theme", { detail: id }));
}, [id, fam, ap]);
const still = (page) => page.addStyleTag({ content: "*, *::before, *::after { animation-duration: 0s !important; animation-delay: 0s !important; transition: none !important; }" });
const boxes = (page, root) => page.evaluate((root) => {
  const out = [{ sel: "racine", w: innerWidth, h: innerHeight }];
  const nav = !document.querySelector(".panel") && document.querySelector(".bnav-pill")?.getBoundingClientRect();
  for (const scope of document.querySelectorAll(root)) for (const e of scope.querySelectorAll("h2, h3, b, small, p, li, span, .btn, label, button")) {
    const r = e.getBoundingClientRect(), st = getComputedStyle(e);
    if (r.width < 4 || r.height < 4 || +st.opacity < 0.5 || r.top < 0 || r.bottom > innerHeight - 2 || r.left < 0 || r.right > innerWidth) continue;
    if (e.closest("button:disabled") || !e.textContent.trim() || e.closest("svg") || (nav && r.bottom > nav.top - 4)) continue;
    if (e.children.length && [...e.children].some((c) => c.textContent.trim() === e.textContent.trim())) continue;
    out.push({ sel: e.getAttribute("class") || e.tagName.toLowerCase(), text: e.textContent.trim().slice(0, 30), x: r.left, y: r.top, w: r.width, h: r.height, color: st.color, size: parseFloat(st.fontSize), weight: Number(st.fontWeight) });
  }
  return out;
}, root);
const future = async (uid) => (await db().execute({ sql: "SELECT date, title, sport, template, duration_min FROM plan_sessions WHERE user_id = ? AND date > ? AND template NOT IN ('strength', 'race') ORDER BY date", args: [uid, iso(0)] })).rows;

async function measure(page, all, prefix, key, root) {
  const css = await still(page); await page.waitForTimeout(150);
  all[key] = await boxes(page, root);
  const hide = await page.addStyleTag({ content: `${root} * { color: transparent !important; -webkit-text-fill-color: transparent !important; }` });
  await page.screenshot({ path: `${OUT}/${prefix}-${key}-fond.png` });
  await hide.evaluate((e) => e.remove()); await css.evaluate((e) => e.remove());
}

scenario("Blessure : sport sans impact, reprise par étapes ; bilan de préparation", async () => {
  const { page, errors, api, email } = await newUser("phone", { theme: "dark", profile: { hrMax: 188, hrRest: 48, daysPerWeek: 5, longDay: 6, maxWeeklyMinutes: 480, level: "confirme" } });
  await page.setViewportSize({ width: 390, height: 844 });
  await api.post("/api/onboarding", {});
  for (let i = 1; i <= 24; i++) await api.activity({ date: iso(-i * 2 - 6), sport: i % 3 ? "trail" : "course", durationMin: 50 + (i %4) * 20, distanceKm: 9 + (i % 4) * 3, gainM: 250 + i * 20, rpe: 4 + (i % 3) });
  await api.put("/api/goal", { today: iso(0), name: "Ultra des Cimes", date: iso(60), distanceKm: 50, gainM: 2500 });
  const uid = await userId(email);
  const all = {};

  // ---------- Déclarer une blessure terminée hier (genou), avec l'accord santé ----------
  await openApp(page);
  await page.goto(BASE + "/espace#plan"); await page.waitForTimeout(1600);
  await page.locator(".head-acts .btn", { hasText: "Imprévu" }).first().click();
  await page.waitForSelector("#abs-title", { timeout: 5000 });
  await page.locator(".picks label", { hasText: "Blessé" }).click();
  const fields = page.locator(".sheet .fields input[type=date]");
  await fields.nth(0).fill(iso(-5)); await fields.nth(1).fill(iso(-1));
  await page.locator(".inj input[type=range]").fill("5");
  await page.locator(".inj .consent", { hasText: "où j’ai mal" }).click();
  await page.locator(".inj .zchips button", { hasText: "Genoux" }).click();
  await still(page); await page.waitForTimeout(300);
  await page.locator(".sheet.form").screenshot({ path: `${OUT}/injury-sheet.png` });
  for (const md of MODES) { await setMode(page, md); await page.waitForTimeout(250); await measure(page, all, "injury", `${md[0]}-injury-sheet`, ".sheet.form"); }
  await setMode(page, MODES[1]);
  await page.locator(".sheet .btn", { hasText: "Réorganiser mon plan" }).click();
  await page.waitForSelector(".banner.injury .ret-steps", { timeout: 10000 });
  const abs = (await db().execute({ sql: "SELECT zone, pain, cross FROM absences WHERE user_id = ?", args: [uid] })).rows[0];
  check(abs.zone === "knees" && Number(abs.pain) === 5 && Number(abs.cross) === 1, "blessure enregistrée : zone (avec accord), douleur, sport sans impact", abs);
  let next = await future(uid);
  check(next[0]?.title === "Reprise · étape 1/6" && next[0].sport === "course" && Number(next[0].duration_min) === 28 && next[1]?.title === "Reprise · étape 2/6", "reprise : marche-course par étapes à partir de demain", next.slice(0, 3));
  const b1 = await page.evaluate(() => ({ now: [...document.querySelectorAll(".ret-steps li")].findIndex((l) => l.classList.contains("now")), text: document.querySelector(".ret p")?.textContent }));
  check(b1.now === 0 && /étape 1, 1 min de course, 2 min de marche/.test(b1.text ?? ""), "bandeau : étape 1 sur 6", b1);
  await page.locator(".banner.injury").screenshot({ path: `${OUT}/injury-banner.png` });
  for (const md of MODES) { await setMode(page, md); await page.waitForTimeout(250); await measure(page, all, "injury", `${md[0]}-injury-banner`, ".banner.injury"); }
  await setMode(page, MODES[1]);

  // ---------- Note de douleur après la séance : 2/10 → étape suivante ; 7/10 → on recule, consulter ----------
  await page.locator(".ret-scale button", { hasText: /^2$/ }).click();
  await page.locator(".ret-check .btn").click();
  await page.waitForFunction(() => [...document.querySelectorAll(".ret-steps li")].findIndex((l) => l.classList.contains("now")) === 1, null, { timeout: 8000 });
  next = await future(uid);
  check(next[0]?.title === "Reprise · étape 2/6", "douleur 2/10 : la prochaine séance passe à l’étape 2", next[0]);
  await page.locator(".ret-scale button", { hasText: /^7$/ }).click();
  await page.locator(".ret-check .btn", { hasText: "Modifier ma note" }).click();
  await page.waitForSelector(".banner.injury .ret-warn", { timeout: 8000 });
  next = await future(uid);
  check(next[0]?.title === "Reprise · étape 1/6", "douleur 7/10 (note du jour corrigée) : retour à l’étape 1, conseil de consulter", next[0]);
  await page.locator(".banner.injury").screenshot({ path: `${OUT}/injury-banner-warn.png` });
  for (const md of MODES) { await setMode(page, md); await page.waitForTimeout(250); await measure(page, all, "injury", `${md[0]}-injury-warn`, ".banner.injury"); }
  await setMode(page, MODES[1]);

  // ---------- Blessure à venir (mollet) : vélo sans impact à la place des séances ----------
  const r = await api.post("/api/absence", { today: iso(0), kind: "blesse", start: iso(1), end: iso(6), pain: 3, cross: true, zone: "calves" });
  check(r.ok(), "nouvelle période de blessure enregistrée");
  const during = (await future(uid)).filter((s) => s.date <= iso(6));
  check(during.length > 0 && during.every((s) => s.sport === "velo" && s.title === "Vélo sans impact"), "pendant l’arrêt : vélo sans impact (zone mollet)", during);
  const checks = (await db().execute({ sql: "SELECT COUNT(*) AS n FROM return_checks WHERE user_id = ?", args: [uid] })).rows[0].n;
  check(Number(checks) === 0, "nouvelle blessure : la reprise repart de zéro");
  await api.post("/api/absence", { today: iso(0), kind: "blesse", start: iso(1), end: iso(6), pain: 3, cross: false, zone: "calves" });
  check(!(await future(uid)).some((s) => s.date <= iso(6)), "sans sport de remplacement : repos pendant l’arrêt");
  // Retrait de l'accord santé : la zone est effacée.
  await page.request.delete(BASE + "/api/health");
  const z = (await db().execute({ sql: "SELECT zone FROM absences WHERE user_id = ?", args: [uid] })).rows[0].zone;
  check(z === null, "retrait de l’accord santé : zone de la blessure effacée", z);
  await page.request.delete(BASE + `/api/absence?today=${iso(0)}`);

  // ---------- Bilan de préparation d'une course principale passée ----------
  const race = iso(-3);
  const now = Date.now();
  await db().execute({ sql: "INSERT INTO race_archive(user_id, date, name, distance_km, gain_m, plan_meta, route, archived_at) VALUES (?, ?, 'Trail d’automne', 42, 2400, ?, NULL, ?)", args: [uid, race, JSON.stringify({ estimate: { low: 330, high: 380 } }), now] });
  for (let w = 1; w <= 10; w++) for (const [d, status] of [[1, "done"], [3, w % 4 ? "done" : "missed"], [6, "done"]]) {
    const date = iso(-3 - w * 7 + d);
    await db().execute({ sql: "INSERT INTO plan_sessions(user_id, date, template, title, sport, duration_min, gain_m, rpe_target, description, phase, status, created_at, updated_at) VALUES (?, ?, 'easy', 'Endurance', 'trail', 60, 300, 4, '', 'Développement', ?, ?, ?)", args: [uid, date, status, now, now] });
  }
  await api.activity({ date: race, sport: "trail", durationMin: 352, distanceKm: 42, gainM: 2400, rpe: 8, name: "Trail d’automne" });
  await db().execute({ sql: "INSERT INTO fuel_logs(user_id, date, feel, target, updated_at) VALUES (?, ?, 'ok', 70, ?)", args: [uid, iso(-20), now] });
  const prep = (await api.get(`/api/prep?key=main:${race}&today=${iso(0)}`)).prep;
  check(prep && prep.weeks === 10 && prep.planned === 30 && prep.done === 28 && prep.consistency === 93 && prep.km > 100 && prep.fuel.best === 70 && prep.perWeek.length >= 10, "bilan : 10 semaines, 28 séances sur 30, volume et alimentation", prep && { weeks: prep.weeks, planned: prep.planned, done: prep.done, km: prep.km, fuel: prep.fuel });
  await page.goto(BASE + "/espace#plan"); await page.reload(); await page.waitForTimeout(2200);
  await page.locator(".race-row", { hasText: "Trail d’automne" }).click();
  await page.waitForSelector(".panel .prep", { timeout: 10000 });
  await still(page); await page.waitForTimeout(500);
  // Les chiffres défilent jusqu'à leur valeur : on attend la fin du décompte.
  await page.waitForFunction(() => document.querySelector(".prep-grid > div:nth-child(4) b")?.textContent === "93 %", null, { timeout: 5000 }).catch(() => {});
  const pv = await page.evaluate(() => ({ bars: document.querySelectorAll(".prep-bars span").length, peak: document.querySelectorAll(".prep-bars .peak").length, reg: document.querySelector(".prep-grid > div:nth-child(4) b")?.textContent, facts: [...document.querySelectorAll(".prep .reasons li")].map((l) => l.textContent) }));
  check(pv.bars >= 10 && pv.peak === 1 && pv.reg === "93 %" && pv.facts.some((f) => /jusqu’à 70\sg\/h/.test(f)), "fiche de la course : bilan de préparation", pv);
  await page.locator(".panel .prep").screenshot({ path: `${OUT}/prep.png` });
  for (const md of MODES) { await setMode(page, md); await page.waitForTimeout(250); await measure(page, all, "injury", `${md[0]}-prep`, ".panel .prep"); }
  await setMode(page, MODES[1]);
  const [img] = await Promise.all([page.waitForEvent("download", { timeout: 15000 }), page.locator(".prep .btn", { hasText: "Partager" }).click()]);
  const imgPath = path.join(OUT, "prep-story.png"); await img.saveAs(imgPath);
  const png = fs.readFileSync(imgPath);
  check(img.suggestedFilename() === `preparation-${race}.png` && png.readUInt32BE(16) === 1080 && png.readUInt32BE(20) === 1920, "image du bilan au format story (1080 × 1920)", { name: img.suggestedFilename(), w: png.readUInt32BE(16), h: png.readUInt32BE(20) });

  fs.writeFileSync(`${OUT}/injury-boxes.json`, JSON.stringify(all));
  check(Object.values(all).every((b) => b.length >= 3), "textes mesurés pour le contraste", Object.fromEntries(Object.entries(all).map(([k, v]) => [k, v.length])));
  check(!errors.length, "aucune erreur de page", errors);
});
