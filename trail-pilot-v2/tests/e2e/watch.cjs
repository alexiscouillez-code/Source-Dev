// Parcours sur la montre (FIT et GPX avec ravitos et rappels pour manger), indice montagne du profil trail,
// meilleur créneau météo de la séance du jour. Contraste de la fiche montre et du bloc montagne dans les cinq apparences.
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
  for (const scope of document.querySelectorAll(root)) for (const e of scope.querySelectorAll("h2, h3, b, small, p, li, span.soft, .btn, .link, .chip")) {
    const r = e.getBoundingClientRect(), st = getComputedStyle(e);
    if (r.width < 4 || r.height < 4 || +st.opacity < 0.5 || r.top < 0 || r.bottom > innerHeight - 2 || r.left < 0 || r.right > innerWidth) continue;
    if (e.closest("button:disabled") || !e.textContent.trim() || e.closest("svg")) continue;
    out.push({ sel: e.getAttribute("class") || e.tagName.toLowerCase(), text: e.textContent.trim().slice(0, 30), x: r.left, y: r.top, w: r.width, h: r.height, color: st.color, size: parseFloat(st.fontSize), weight: Number(st.fontWeight) });
  }
  return out;
}, root);

async function measure(page, all, prefix, key, root) {
  const css = await still(page); await page.waitForTimeout(150);
  all[key] = await boxes(page, root);
  const hide = await page.addStyleTag({ content: `${root} * { color: transparent !important; -webkit-text-fill-color: transparent !important; }` });
  await page.screenshot({ path: `${OUT}/${prefix}-${key}-fond.png` });
  await hide.evaluate((e) => e.remove()); await css.evaluate((e) => e.remove());
}

scenario("Montre, indice montagne et meilleur créneau", async () => {
  const { page, errors, api, email } = await newUser("phone", { theme: "dark", profile: { hrMax: 188, hrRest: 48, daysPerWeek: 5, longDay: 6, maxWeeklyMinutes: 480, level: "confirme" } });
  await page.setViewportSize({ width: 390, height: 844 });
  // Heure fixée à 6 h 30 : le meilleur créneau du jour reste à venir quelle que soit l'heure du test.
  await page.clock.setFixedTime(new Date(`${iso(0)}T06:30:00`));
  await api.post("/api/onboarding", {});
  for (let i = 1; i <= 20; i++) await api.activity({ date: iso(-i), sport: i % 3 ? "trail" : "course", durationMin: 55 + (i % 4) * 15, distanceKm: 9 + (i % 4) * 2, gainM: 120 + (i % 5) * 40, rpe: 4 + (i % 3) });
  await api.put("/api/goal", { today: iso(0), name: "Trail du Test", date: iso(35), distanceKm: 30, gainM: 1800 });
  const uid = await userId(email);
  const all = {};

  // ---------- Indice montagne : terrain des 4 dernières semaines face à la course ----------
  const tp = await api.get(`/api/trail-profile?today=${iso(0)}`);
  const m = tp.mountain;
  check(m && m.enough && m.up.race === 60 && m.up.perKm > 5 && m.up.perKm < 30 && m.verdict === "loin" && m.raceName === "Trail du Test", "indice montagne : D+ par km comparé à la course", m && { up: m.up, verdict: m.verdict });
  await openApp(page);
  await page.goto(BASE + "/espace#analysis"); await page.waitForTimeout(1500);
  await page.locator("[data-fold=an-profile] .fold-btn").first().click();
  await page.waitForSelector(".panel .mtn", { timeout: 8000 });
  await still(page); await page.waitForTimeout(500);
  const mb = await page.evaluate(() => ({ score: document.querySelector(".mtn-score")?.textContent, bars: document.querySelectorAll(".mtn-bar").length, goal: document.querySelectorAll(".mtn-goal").length, advice: document.querySelectorAll(".mtn-advice li").length, text: document.querySelector(".mtn > p")?.textContent }));
  check(/\/100$/.test(mb.score ?? "") && mb.bars === 2 && mb.goal === 2 && mb.advice >= 2 && /Trail du Test : terrain très raide/.test(mb.text ?? ""), "bloc montagne : score, montée et descente face à la course, conseils", mb);
  await page.locator(".panel .mtn").screenshot({ path: `${OUT}/mountain.png` });
  for (const md of MODES) { await setMode(page, md); await page.waitForTimeout(250); await measure(page, all, "watch", `${md[0]}-mtn`, ".panel .mtn"); }
  await setMode(page, MODES[1]);
  await page.keyboard.press("Escape"); await page.waitForTimeout(600);

  // ---------- Parcours sur la montre ----------
  await page.goto(BASE + "/espace#plan"); await page.waitForTimeout(1600);
  await page.locator("[data-fold=plan-strat] .fold-btn").first().click();
  await page.waitForSelector(".panel [data-fold-fiche=plan-strat]", { timeout: 6000 });
  await page.locator(".panel .strat input[type=file]").setInputFiles(path.join(__dirname, "fixtures/course.gpx"));
  await page.waitForSelector(".panel .strat-table", { timeout: 20000 });
  await page.locator(".panel .strat-actions .btn", { hasText: "Sur ma montre" }).click();
  await page.waitForSelector(".sheet.ce", { timeout: 5000 });
  const intro = await page.locator(".sheet.ce > p").first().textContent();
  check(/2 ravitos avec ton heure de passage prévue/.test(intro) && /rappels? pour manger/.test(intro), "fiche montre : ravitos et rappels annoncés", intro);
  const dlp = page.waitForEvent("download", { timeout: 8000 }).catch(() => null);
  await page.locator(".sheet.ce .btn", { hasText: ".fit" }).click();
  const fitDl = await dlp;
  if (!fitDl) { console.log("DEBUG", errors, await page.evaluate(() => document.body.innerText.match(/.{0,80}(impossible|manquant|Error|erreur).{0,80}/i)?.[0])); throw new Error("pas de téléchargement FIT"); }
  const fitPath = path.join(OUT, fitDl.suggestedFilename()); await fitDl.saveAs(fitPath);
  const { Decoder, Stream } = await import("@garmin/fitsdk");
  const dec = new Decoder(Stream.fromByteArray(Array.from(fs.readFileSync(fitPath))));
  const ok = dec.isFIT() && dec.checkIntegrity();
  const { messages, errors: fitErr } = dec.read();
  const cps = messages.coursePointMesgs ?? [];
  const rec = messages.recordMesgs ?? [];
  const t0 = rec.length ? new Date(rec[0].timestamp) : null;
  check(ok && !fitErr.length && messages.fileIdMesgs[0].type === "course" && /^trail-du-test\.fit$/.test(fitDl.suggestedFilename()), "fichier FIT valide (type parcours)", { ok, fitErr: fitErr.length, name: fitDl.suggestedFilename() });
  check(cps.filter((c) => c.type === "aidStation").map((c) => c.name).join("|") === "Ravito Refuge…|Ravitaillement…" && cps.some((c) => c.type === "energyGel"), "points de parcours : deux ravitos et des rappels pour manger", cps.map((c) => `${c.type}:${c.name}`));
  check(rec.length > 50 && t0 && t0.getHours() === 8 && t0.toISOString().slice(0, 10) <= iso(35), "tracé horodaté depuis le départ prévu (8 h le jour de la course)", t0 && t0.toString());
  const [gpxDl] = await Promise.all([page.waitForEvent("download"), page.locator(".sheet.ce .btn", { hasText: "GPX" }).first().click()]);
  const gpx = fs.readFileSync(await gpxDl.path(), "utf8");
  check(/<wpt /.test(gpx) && /Ravito Refuge/.test(gpx) && /Passage prévu/.test(gpx) && /<trkpt /.test(gpx), "fichier GPX : tracé et points d’étape commentés");
  await still(page); await page.waitForTimeout(300);
  await page.locator(".sheet.ce").screenshot({ path: `${OUT}/watch-sheet.png` });
  for (const md of MODES) { await setMode(page, md); await page.waitForTimeout(250); await measure(page, all, "watch", `${md[0]}-watch`, ".sheet.ce"); }
  await setMode(page, MODES[1]);
  await page.keyboard.press("Escape"); await page.waitForTimeout(400);
  check(!(await page.locator(".sheet.ce").count()), "la fiche montre se ferme avec Échap");
  await page.keyboard.press("Escape"); await page.waitForTimeout(600);

  // ---------- Meilleur créneau : prévision heure par heure (cache simulé) ----------
  await api.put("/api/weather/training", { lat: 45.9, lon: 6.87, name: "Chamonix" });
  const hours = Array.from({ length: 24 }, (_, h) => ({ h, feels: 14 + Math.max(0, 14 - Math.abs(15 - h) * 2), rain: h >= 18 ? 70 : 5, wind: 8, code: 1, day: h >= 7 && h <= 18 }));
  const days = Array.from({ length: 15 }, (_, i) => ({ date: iso(i), tMin: 10, tMax: 26, feelsMax: 28, rainProb: 20, rainMm: 0, windMax: 10, code: 1, label: "Ensoleillé", ...(i < 2 ? { hours } : {}) }));
  await db().execute({ sql: "INSERT OR REPLACE INTO app_kv(key, value, updated_at) VALUES (?, ?, ?)", args: [`wxt2:45.90,6.87,${iso(0)}`, JSON.stringify(days), Date.now()] });
  await db().execute({ sql: "DELETE FROM plan_sessions WHERE user_id = ? AND date = ?", args: [uid, iso(0)] });
  await db().execute({ sql: "INSERT INTO plan_sessions(user_id, date, template, title, sport, duration_min, gain_m, rpe_target, description, phase, status, created_at, updated_at) VALUES (?, ?, 'easy', 'Endurance', 'trail', 60, 200, 4, 'Endurance facile.', 'Développement', 'planned', ?, ?)", args: [uid, iso(0), Date.now(), Date.now()] });
  await page.goto(BASE + "/espace#today"); await page.reload(); await page.waitForTimeout(2200);
  // La fiche de la séance du jour porte le meilleur créneau.
  await page.locator(".dc-next .session-tile").first().click();
  await page.waitForSelector(".cond", { timeout: 8000 }).catch(() => {});
  await page.waitForTimeout(800);
  const win = await page.locator(".cond-win").first().textContent({ timeout: 8000 }).catch(() => null);
  if (!win) { const wx = await api.get(`/api/weather/training?today=${iso(0)}`); console.log("DEBUG wx", wx.status, wx.days?.[0]?.date, wx.days?.[0]?.hours?.length, await page.evaluate(() => ({ session: document.querySelectorAll(".session").length, target: document.querySelectorAll(".target").length, cond: document.querySelectorAll(".cond").length, missing: document.querySelector(".target-missing")?.textContent, title: [...document.querySelectorAll(".session-title")].map((x) => x.textContent), now: new Date().toString() }))); await page.screenshot({ path: `${OUT}/debug-today.png`, fullPage: true }); }
  check(/Meilleur créneau : 7 h – 8 h/.test(win ?? "") && /Évite 15 h : 28 °C ressentis/.test(win ?? "") && /allure habituelle/.test(win ?? ""), "séance du jour : meilleur créneau (le matin), heure à éviter", win);
  await page.locator(".cond").first().screenshot({ path: `${OUT}/weather-window.png` }).catch(() => {});
  await page.locator(".cond").first().scrollIntoViewIfNeeded();
  for (const md of MODES) { await setMode(page, md); await page.waitForTimeout(250); await measure(page, all, "watch", `${md[0]}-meteo`, ".cond"); }

  fs.writeFileSync(`${OUT}/watch-boxes.json`, JSON.stringify(all));
  check(Object.values(all).every((b) => b.length >= 3), "textes mesurés pour le contraste", Object.fromEntries(Object.entries(all).map(([k, v]) => [k, v.length])));
  check(!errors.length, "aucune erreur de page", errors);
});
