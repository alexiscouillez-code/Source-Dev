// Spécificités de course (chaleur, altitude, nuit) et séances adaptées ; plan mental (moments durs, parades,
// jour de course, fiche, GPX) ; séance guidée plein écran (chrono, étapes, pause, enregistrement).
// Contraste des trois écrans dans les cinq apparences.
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
  for (const scope of document.querySelectorAll(root)) for (const e of scope.querySelectorAll("h2, h3, b, small, p, li, span, .btn, label, button")) {
    const r = e.getBoundingClientRect(), st = getComputedStyle(e);
    if (r.width < 4 || r.height < 4 || +st.opacity < 0.5 || r.top < 0 || r.bottom > innerHeight - 2 || r.left < 0 || r.right > innerWidth) continue;
    if (e.closest("button:disabled") || !e.textContent.trim() || e.closest("svg")) continue;
    if (e.children.length && [...e.children].some((c) => c.textContent.trim() === e.textContent.trim())) continue;
    // Texte en partie caché (sous un en-tête collant, hors de la fiche) : pas mesuré.
    const hit = document.elementFromPoint(Math.min(innerWidth - 1, r.left + r.width / 2), Math.min(innerHeight - 1, r.top + r.height / 2));
    if (hit && !e.contains(hit) && !hit.contains(e)) continue;
    out.push({ sel: e.getAttribute("class") || e.tagName.toLowerCase(), text: e.textContent.trim().slice(0, 30), x: r.left, y: r.top, w: r.width, h: r.height, color: st.color, size: parseFloat(st.fontSize), weight: Number(st.fontWeight) });
  }
  return out;
}, root);
async function measure(page, all, key, root) {
  const css = await still(page); await page.waitForTimeout(150);
  all[key] = await boxes(page, root);
  const hide = await page.addStyleTag({ content: `${root} * { color: transparent !important; -webkit-text-fill-color: transparent !important; }` });
  await page.screenshot({ path: `${OUT}/mind-${key}-fond.png` });
  await hide.evaluate((e) => e.remove()); await css.evaluate((e) => e.remove());
}
// Polyline encodée (précision 1e-5).
function encode(pts) {
  let out = "", plat = 0, plon = 0;
  const enc = (v) => { v = v < 0 ? ~(v << 1) : v << 1; let s = ""; while (v >= 0x20) { s += String.fromCharCode((0x20 | (v & 0x1f)) + 63); v >>= 5; } return s + String.fromCharCode(v + 63); };
  for (const [la, lo] of pts) { const a = Math.round(la * 1e5), b = Math.round(lo * 1e5); out += enc(a - plat) + enc(b - plon); plat = a; plon = b; }
  return out;
}

scenario("Spécificités, plan mental et séance guidée", async () => {
  const { page, errors, api, email } = await newUser("phone", { theme: "dark", profile: { hrMax: 188, hrRest: 48, daysPerWeek: 5, longDay: 6, maxWeeklyMinutes: 540, level: "confirme" } });
  await page.setViewportSize({ width: 390, height: 844 });
  await api.post("/api/onboarding", {});
  for (let i = 1; i <= 24; i++) await api.activity({ date: iso(-i), sport: i % 3 ? "trail" : "course", durationMin: 60 + (i % 4) * 20, distanceKm: 10 + (i % 4) * 3, gainM: 300 + i * 15, rpe: 4 + (i % 3) });
  // Entraînement à Paris (doux d'après les archives simulées), course dans l'arrière-pays niçois (chaud), départ 21 h.
  await api.put("/api/weather/training", { lat: 48.85, lon: 2.35, name: "Paris" });
  await api.put("/api/goal", { today: iso(0), name: "Ultra des Baous", date: iso(40), distanceKm: 60, gainM: 3200 });
  const uid = await userId(email);
  const all = {};
  const points = [], line = [];
  for (let k = 0; k <= 60; k += 0.5) points.push([k, k < 18 ? 400 + k * 110 : k < 30 ? 2380 - (k - 18) * 140 : k < 45 ? 700 + (k - 30) * 60 : 1600 - (k - 45) * 80]);
  for (let i = 0; i <= 600; i++) line.push([43.75 + (i * 0.1) / 111.2, 7.2]);
  const up = await api.put("/api/goal/trace", { today: iso(0), points, aid: [{ km: 18, name: "Cime" }, { km: 30, name: "Vallon" }, { km: 45, name: "Col" }], distanceKm: 60, gainM: 3300, lossM: 3200, line: encode(line) });
  check(up.ok(), "tracé enregistré");
  await page.request.patch(BASE + `/api/goal/trace?today=${iso(0)}`, { data: { startTime: "21:00" } });

  // ---------- Spécificités ----------
  const sp = await api.get(`/api/specifics?today=${iso(0)}`);
  const S = sp.specifics;
  check(S && S.heat && S.heat.level === "forte" && S.heat.race.feelsMax >= 33 && S.heat.home.feelsMax <= 20, "chaleur : course chaude, bien plus que l’entraînement", S && S.heat);
  check(S && S.altitude && S.altitude.max === 2380 && S.altitude.level === "moderee", "altitude : point haut du tracé", S && S.altitude);
  check(S && S.night && S.night.hours >= 2 && S.night.startsInDark && !S.night.assumedStart, "nuit : départ à 21 h, de nuit", S && S.night);
  const rows = (await db().execute({ sql: "SELECT date, title, template FROM plan_sessions WHERE user_id = ? AND date > ? ORDER BY date", args: [uid, iso(0)] })).rows;
  const heatS = rows.filter((r) => / · chaleur$/.test(r.title)), lampS = rows.filter((r) => /à la frontale$|départ à 21:00|de nuit$/.test(r.title)), altS = rows.filter((r) => /altitude si possible/.test(r.title));
  check(heatS.length >= 2 && heatS.every((r) => r.date >= iso(26) && r.date <= iso(37)), "plan : acclimatation à la chaleur les deux dernières semaines", heatS.map((r) => `${r.date} ${r.title}`));
  check(lampS.length >= 1 && altS.length >= 1, "plan : sorties de nuit et en altitude", { lamp: lampS.map((r) => `${r.date} ${r.title}`), alt: altS.map((r) => `${r.date} ${r.title}`) });
  await openApp(page);
  await page.goto(BASE + "/espace#plan"); await page.reload(); await page.waitForTimeout(2000);
  await page.locator("[data-fold=plan-spec] .fold-btn").first().click();
  await page.waitForSelector(".panel .spec-item", { timeout: 8000 });
  await still(page); await page.waitForTimeout(400);
  const items = await page.evaluate(() => [...document.querySelectorAll(".panel .spec-item h3")].map((h) => h.textContent));
  check(items.join("|") === "Chaleur|Altitude|Nuit", "fiche « Spécificités de ta course » : chaleur, altitude, nuit", items);
  await page.locator(".panel [data-fold-fiche=plan-spec]").screenshot({ path: `${OUT}/specifics.png` }).catch(() => {});
  for (const md of MODES) { await setMode(page, md); await page.waitForTimeout(250); await measure(page, all, `${md[0]}-spec`, ".panel .spec"); }
  await setMode(page, MODES[1]);
  await page.keyboard.press("Escape"); await page.waitForTimeout(600);

  // ---------- Plan mental ----------
  await page.locator("[data-fold=plan-strat] .fold-btn").first().click();
  await page.waitForSelector(".panel .mind", { timeout: 8000 });
  await page.waitForFunction(() => document.querySelectorAll(".panel .mind-list li").length >= 4, null, { timeout: 8000 });
  const ms = await page.evaluate(() => [...document.querySelectorAll(".panel .mind-list li b")].map((b) => b.textContent));
  check(ms.includes("La plus longue montée") && ms.includes("La plus longue descente") && ms.includes("La nuit") && ms.includes("Le creux du milieu"), "moments durs repérés (montée, descente, nuit, creux)", ms);
  await page.locator(".panel .mind textarea").fill("Pour finir mon premier ultra");
  await page.locator(".panel .mind-fields input").fill("Avance");
  await page.locator(".panel .mind-list li", { hasText: "La plus longue montée" }).locator("input").fill("Petits pas, bâtons, je mange en bas");
  await page.locator(".panel .mind .btn", { hasText: "Enregistrer mon plan mental" }).click();
  await page.waitForTimeout(1200);
  const saved = (await api.get(`/api/race-mind?date=${iso(40)}`)).mind;
  check(saved.word === "Avance" && saved.parades.climb === "Petits pas, bâtons, je mange en bas" && /premier ultra/.test(saved.why), "plan mental enregistré", saved);
  await page.locator(".panel .mind").scrollIntoViewIfNeeded(); await still(page); await page.waitForTimeout(300);
  await page.locator(".panel .mind").screenshot({ path: `${OUT}/mind.png` });
  for (const md of MODES) { await setMode(page, md); await page.waitForTimeout(250); await measure(page, all, `${md[0]}-mind`, ".panel .mind"); }
  await setMode(page, MODES[1]);
  // GPX pour la montre : la parade devient un point « Plan mental ».
  await page.locator(".panel .strat-actions .btn", { hasText: "Sur ma montre" }).click();
  await page.waitForSelector(".sheet.ce", { timeout: 5000 });
  const ceText = await page.locator(".sheet.ce > p").first().textContent();
  const [gpxDl] = await Promise.all([page.waitForEvent("download"), page.locator(".sheet.ce .btn", { hasText: "GPX" }).first().click()]);
  const gpx = fs.readFileSync(await gpxDl.path(), "utf8");
  check(/1 point de ton plan mental/.test(ceText) && /<name>Avance<\/name>/.test(gpx) && /Petits pas, bâtons/.test(gpx), "GPX : point du plan mental avec le mot-clé", ceText);
  await page.keyboard.press("Escape"); await page.waitForTimeout(400);
  // Jour de course : le mot-clé est affiché.
  await page.locator(".panel .strat-actions .btn", { hasText: "Mode jour de course" }).click();
  await page.waitForSelector(".raceday .rd-word", { timeout: 5000 });
  check(/Avance/.test(await page.locator(".raceday .rd-word").textContent()), "mode jour de course : mot-clé affiché");
  await page.locator(".raceday .rd-close").click(); await page.waitForTimeout(400);
  await page.keyboard.press("Escape"); await page.waitForTimeout(600);

  // ---------- Séance guidée ----------
  await db().execute({ sql: "DELETE FROM plan_sessions WHERE user_id = ? AND date = ?", args: [uid, iso(0)] });
  await db().execute({ sql: "INSERT INTO plan_sessions(user_id, date, template, title, sport, duration_min, gain_m, rpe_target, description, phase, status, created_at, updated_at) VALUES (?, ?, 'tempo', 'Seuil en côte', 'trail', 60, 200, 7, 'Seuil.', 'Développement', 'planned', ?, ?)", args: [uid, iso(0), Date.now(), Date.now()] });
  await page.clock.install({ time: new Date(`${iso(0)}T07:00:00`) });
  await page.goto(BASE + "/espace#today"); await page.reload(); await page.waitForTimeout(2500);
  await page.locator(".dc-next .session-tile").first().click();
  await page.locator(".btn", { hasText: "Séance guidée" }).first().click();
  await page.waitForSelector(".gr", { timeout: 5000 });
  const g0 = await page.evaluate(() => ({ name: document.querySelector(".gr-name")?.textContent, big: document.querySelector(".gr-big")?.textContent, next: document.querySelector(".gr-next")?.textContent }));
  check(g0.name === "Échauffement" && g0.big === "15:00" && /Ensuite : Seuil/.test(g0.next ?? ""), "séance guidée prête : échauffement 15 min, puis seuil", g0);
  await still(page); await page.waitForTimeout(200);
  await page.screenshot({ path: `${OUT}/guided-ready.png` });
  await page.locator(".gr .btn", { hasText: "Démarrer" }).click();
  await page.clock.runFor(16 * 60 * 1000);
  const g1 = await page.evaluate(() => ({ kind: document.querySelector(".gr-kind")?.textContent, name: document.querySelector(".gr-name")?.textContent, big: document.querySelector(".gr-big")?.textContent, target: document.querySelector(".gr-target")?.textContent }));
  check(/Répétition 1 \/ \d/.test(g1.kind ?? "") && g1.name === "Seuil" && /\d+:\d{2}/.test(g1.big ?? "") && /\/km|bpm/.test(g1.target ?? ""), "après 16 min : 1re répétition au seuil, avec la cible", g1);
  for (const md of MODES) { await setMode(page, md); await page.waitForTimeout(250); await measure(page, all, `${md[0]}-guided`, ".gr"); }
  await setMode(page, MODES[1]);
  await page.screenshot({ path: `${OUT}/guided-run.png` });
  await page.locator(".gr .btn", { hasText: "Étape suivante" }).click();
  await page.clock.runFor(500);
  check((await page.locator(".gr-name").textContent()) === "Trot", "étape suivante : récupération");
  await page.locator(".gr .btn", { hasText: "Pause" }).click();
  const paused = await page.locator(".gr-big").textContent();
  await page.clock.runFor(60 * 1000);
  check((await page.locator(".gr-big").textContent()) === paused, "pause : le chrono s’arrête", paused);
  await page.locator(".gr .btn", { hasText: "Reprendre" }).click();
  await page.clock.runFor(2000);
  await page.locator(".gr .btn", { hasText: "Terminer" }).click();
  await page.waitForSelector(".gr-end", { timeout: 4000 });
  await page.locator(".gr-rpe button", { hasText: /^6$/ }).click();
  await still(page); await page.waitForTimeout(200);
  await page.screenshot({ path: `${OUT}/guided-end.png` });
  for (const md of MODES) { await setMode(page, md); await page.waitForTimeout(250); await measure(page, all, `${md[0]}-guided-end`, ".gr"); }
  await setMode(page, MODES[1]);
  await page.locator(".gr .btn", { hasText: "Enregistrer la séance" }).click();
  await page.waitForSelector(".gr", { state: "detached", timeout: 8000 });
  const act = (await db().execute({ sql: "SELECT duration_min, rpe, name, source FROM activities WHERE user_id = ? AND date = ?", args: [uid, iso(0)] })).rows[0];
  check(act && act.name === "Seuil en côte" && Number(act.rpe) === 6 && Number(act.duration_min) === 16 && act.source === "manual", "séance enregistrée : durée réelle (pause exclue) et ressenti", act);
  const done = (await db().execute({ sql: "SELECT status FROM plan_sessions WHERE user_id = ? AND date = ?", args: [uid, iso(0)] })).rows[0];
  check(done && done.status === "done", "la séance du jour est validée", done);

  fs.writeFileSync(`${OUT}/mind-boxes.json`, JSON.stringify(all));
  check(Object.values(all).every((b) => b.length >= 3), "textes mesurés pour le contraste", Object.fromEntries(Object.entries(all).map(([k, v]) => [k, v.length])));
  check(!errors.length, "aucune erreur de page", errors);
});
