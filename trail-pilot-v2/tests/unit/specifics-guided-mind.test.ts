import { test } from "node:test";
import assert from "node:assert/strict";
import { altitudeNeed, applySpecifics, climateOf, heatNeed, localToUtc, nightDuring, specificsTips, sunTimes, type Specifics } from "../../lib/engine/specifics";
import { announce, clock, fuelCues, segments, stateAt, totalSec } from "../../lib/engine/guided";
import { biggest, cleanMind, hardMoments } from "../../lib/engine/mind";
import { buildStrategy, type RaceRoute } from "../../lib/engine/strategy";
import { courseGpx, courseMarks } from "../../lib/engine/course-export";
import { encodePolyline } from "../../lib/polyline";
import { stepsFor } from "../../components/app/workout";
import { addDays } from "../../lib/engine/dates";

const clim = (tMax: number, feelsMax: number, tMin = 12) => ({ tMax, feelsMax, tMin, years: 6, tz: "Europe/Paris" });

test("chaleur : course chaude, ou bien plus chaude que chez soi", () => {
  assert.equal(heatNeed(clim(22, 22), null), null);
  assert.equal(heatNeed(clim(28, 30), null)!.level, "moderee");
  assert.equal(heatNeed(clim(32, 34), null)!.level, "forte");
  assert.equal(heatNeed(clim(24, 25), clim(17, 17))!.gap, 8, "25 °C ressentis mais 8 °C de plus qu’à l’entraînement");
  assert.equal(heatNeed(clim(24, 25), clim(22, 23)), null);
  assert.equal(heatNeed(clim(26, 26), clim(14, 15))!.level, "forte", "10 °C d’écart");
  const c = climateOf(Array.from({ length: 30 }, (_, i) => ({ tMax: 20 + (i % 5), tMin: 10, feelsMax: 21 + (i % 5) })), 2, "Europe/Paris")!;
  assert.deepEqual([c.tMax, c.feelsMax, c.tMin, c.tz], [22, 23, 10, "Europe/Paris"]);
  assert.equal(climateOf([{ tMax: 20, tMin: 10, feelsMax: 20 }], 1), null, "trop peu de jours");
});

test("altitude : point haut, km au-dessus de 2 000 m, froid au sommet", () => {
  const pts: [number, number][] = Array.from({ length: 41 }, (_, k) => [k, 1000 + (k <= 20 ? k : 40 - k) * 80]);
  const a = altitudeNeed(pts, 10)!;
  assert.equal(a.max, 2600); assert.equal(a.level, "haute");
  assert.equal(a.above2000Km, 14);
  assert.equal(a.coldMin, Math.round(10 - 0.0065 * 1600));
  assert.equal(altitudeNeed(pts.map(([k, e]) => [k, e - 800]) as [number, number][]), null);
  assert.equal(altitudeNeed(pts.map(([k, e]) => [k, e - 550]) as [number, number][])!.level, "moderee");
});

test("soleil et nuit : lever, coucher, heures de nuit pendant la course", () => {
  const s = sunTimes("2027-08-27", 45.92, 6.87)!;
  const local = (ms: number) => new Date(ms + 2 * 3600000).toISOString().slice(11, 16);
  assert.ok(local(s.rise) >= "06:35" && local(s.rise) <= "07:00", local(s.rise));
  assert.ok(local(s.set) >= "20:10" && local(s.set) <= "20:35", local(s.set));
  assert.equal(new Date(localToUtc("2027-08-27", "18:00", "Europe/Paris")).toISOString(), "2027-08-27T16:00:00.000Z");
  assert.equal(new Date(localToUtc("2027-01-27", "18:00", "Europe/Paris")).toISOString(), "2027-01-27T17:00:00.000Z");
  const utmb = nightDuring({ date: "2027-08-27", startTime: "18:00", minutes: 30 * 60, lat: 45.92, lon: 6.87, tz: "Europe/Paris", distanceKm: 174 })!;
  assert.equal(utmb.nights.length, 2);
  assert.ok(utmb.hours > 11 && utmb.hours < 14);
  assert.equal(utmb.finishInDark, true); assert.equal(utmb.startsInDark, false);
  assert.equal(nightDuring({ date: "2027-06-12", startTime: "08:00", minutes: 300, lat: 45.9, lon: 6.9, tz: "Europe/Paris", distanceKm: 40 }), null);
  const early = nightDuring({ date: "2027-06-12", startTime: "04:00", minutes: 480, lat: 45.9, lon: 6.9, tz: "Europe/Paris", distanceKm: 60 })!;
  assert.equal(early.startsInDark, true); assert.equal(early.nights[0].kmFrom, 0);
  assert.equal(nightDuring({ date: "2027-06-12", startTime: null, minutes: 300, lat: 45.9, lon: 6.9, tz: "Europe/Paris", distanceKm: 40 }), null, "départ supposé à 7 h");
});

test("séances adaptées : chaleur avant la course, frontale, sortie longue de nuit, altitude", () => {
  const race = "2027-08-27", today = "2027-06-01";
  const items: { date: string; template: string; title: string; sport: string; durationMin: number; description: string; phase: string }[] = [];
  for (let d = 1; d <= 86; d++) {
    const date = addDays(today, d); const wd = new Date(`${date}T12:00:00Z`).getUTCDay();
    if (date >= race) break;
    if (wd === 2) items.push({ date, template: "tempo", title: "Seuil", sport: "trail", durationMin: 60, description: "", phase: "D" });
    if (wd === 4) items.push({ date, template: "easy", title: "Endurance", sport: "trail", durationMin: 50, description: "", phase: "D" });
    if (wd === 6) items.push({ date, template: "long", title: "Sortie longue", sport: "trail", durationMin: 180, description: "", phase: "D" });
  }
  const s: Specifics = {
    heat: heatNeed(clim(30, 33), clim(20, 20)),
    altitude: { max: 2500, above2000Km: 12, level: "haute", coldMin: 2 },
    night: { hours: 9, nights: [{ kmFrom: 20, kmTo: 80 }], startsInDark: false, finishInDark: false, assumedStart: false, start: "18:00" },
  };
  const out = applySpecifics(items, s, race, today);
  const heat = out.filter((i) => / · chaleur$/.test(i.title));
  assert.ok(heat.length >= 3 && heat.every((i) => i.template !== "tempo" && addDays(i.date, 14) >= race && addDays(i.date, 3) <= race));
  assert.match(heat[0].description, /33 °C ressentis/);
  const lamp = out.filter((i) => /à la frontale$/.test(i.title));
  assert.ok(lamp.length >= 2 && lamp.every((i) => i.template === "easy"), "une sortie à la frontale toutes les deux semaines");
  assert.equal(out.filter((i) => / · de nuit$/.test(i.title)).length, 1, "une sortie longue de nuit");
  assert.equal(out.filter((i) => /altitude si possible/.test(i.title)).length, 2);
  assert.ok(out.every((i) => !(i.template === "tempo" && i.title !== "Seuil")), "le fractionné ne change pas");
  const dawn = applySpecifics(items, { ...s, heat: null, altitude: null, night: { ...s.night!, startsInDark: true, start: "04:00" } }, race, today);
  assert.equal(dawn.filter((i) => /départ à 04:00/.test(i.title)).length, 1);
  const tips = specificsTips(s);
  assert.deepEqual(tips.map((t) => t.key), ["heat", "altitude", "night"]);
  assert.match(tips[2].line, /du km 20 au km 80/);
  assert.match(tips[1].tips.join(" "), /autour de 2 °C au plus haut/);
});

test("séances adaptées : en enchaînement (formats longs), l'altitude et la nuit vont sur la grosse journée", () => {
  const race = "2027-08-27", today = "2027-06-01";
  const items: { date: string; template: string; title: string; sport: string; durationMin: number; description: string; phase: string }[] = [];
  for (let d = 1; d <= 86; d++) {
    const date = addDays(today, d); const wd = new Date(`${date}T12:00:00Z`).getUTCDay();
    if (date >= race) break;
    if (wd === 4) items.push({ date, template: "easy", title: "Endurance", sport: "trail", durationMin: 50, description: "", phase: "S" });
    if (wd === 6) items.push({ date, template: "b2b", title: "Enchaînement · jour 1", sport: "trail", durationMin: 200, description: "", phase: "S" });
    if (wd === 0) items.push({ date, template: "b2b", title: "Enchaînement · jour 2", sport: "trail", durationMin: 110, description: "", phase: "S" });
  }
  const s: Specifics = { heat: null, altitude: { max: 2500, above2000Km: 12, level: "haute", coldMin: 2 }, night: { hours: 9, nights: [{ kmFrom: 20, kmTo: 80 }], startsInDark: false, finishInDark: false, assumedStart: false, start: "18:00" } };
  const out = applySpecifics(items, s, race, today);
  const alt = out.filter((i) => /altitude si possible/.test(i.title));
  assert.equal(alt.length, 2);
  assert.ok(alt.every((i) => /jour 1/.test(i.title)), "le premier jour, le plus long");
  const night = out.filter((i) => / · de nuit$/.test(i.title));
  assert.equal(night.length, 1); assert.match(night[0].title, /jour 1/);
});

test("séance guidée : répétitions dépliées, état au chrono, annonces, rappels", () => {
  const segs = segments(stepsFor({ template: "tempo", duration_min: 60, title: "Seuil" }));
  assert.deepEqual(segs.map((x) => x.name), ["Échauffement", "Seuil", "Trot", "Seuil", "Trot", "Seuil", "Retour au calme"]);
  assert.deepEqual(segs[3].rep, { i: 2, n: 3 });
  assert.equal(totalSec(segs), 61 * 60);
  const st = stateAt(segs, 15 * 60 + 30);
  assert.equal(st.index, 1); assert.equal(st.left, 9.5 * 60);
  assert.equal(stateAt(segs, 61 * 60).done, true);
  assert.equal(announce(segs[3], segs[4], { pace: [255, 270] }), "Répétition 2 sur 3. Seuil, 10 minutes. Allure 4 minutes 15 à 4 minutes 30 au kilomètre. Soutenu mais contrôlé.");
  assert.equal(announce(segs[2], segs[3]), "Trot, 3 minutes. Récupère, en trottinant.");
  assert.match(announce(segs[6], null), /C’est la dernière étape\.$/);
  const long = segments(stepsFor({ template: "long", duration_min: 150, title: "SL" }));
  assert.equal(long.length, 1); assert.equal(long[0].kind, "run");
  assert.equal(announce(long[0], null, { bpm: [130, 150] }), "Sortie longue, 2 heures 30. Cardio entre 130 et 150. En montée, marche dès que la FC dépasse la zone.");
  assert.deepEqual(fuelCues(150 * 60).map((c) => `${c.at / 60}${c.kind[0]}`), ["20d", "40e", "60d", "80e", "100d", "120e", "140d"]);
  assert.deepEqual(fuelCues(60 * 60), []);
  assert.equal(clock(3725), "1:02:05"); assert.equal(clock(59.2), "1:00"); assert.equal(clock(0), "0:00");
});

test("plan mental : montée et descente les plus longues, moments durs dans l’ordre", () => {
  const pts: [number, number][] = [];
  for (let k = 0; k <= 40; k += 0.5) pts.push([k, k < 5 ? 1000 - k * 20 : k < 15 ? 900 + (k - 5) * 100 + (k % 2 ? -15 : 0) : k < 25 ? 1900 - (k - 15) * 120 : 700 + (k - 25) * 30]);
  assert.deepEqual(biggest(pts, 1), { from: 5, to: 15, gain: 1015 });
  assert.deepEqual(biggest(pts, -1), { from: 15, to: 25, gain: 1200 });
  const route: RaceRoute = { points: pts, aid: [{ km: 15, name: "Col" }], distanceKm: 40, gainM: 1500, lossM: 1500 };
  const strat = buildStrategy(route, { low: 400, high: 460 });
  const m = hardMoments(route, strat, [{ kmFrom: 20, kmTo: 32 }]);
  assert.deepEqual(m.map((x) => x.key), ["climb", "descent", "gap", "night", "middle", "final"]);
  assert.match(m[0].detail, /1015 m de D\+ sur 10 km, 10 % de moyenne/);
  assert.match(m.find((x) => x.key === "gap")!.detail, /jusqu’à l’arrivée/);
  const short = hardMoments({ ...route, points: pts.map(([k]) => [k, 500]) as [number, number][] }, buildStrategy({ ...route, points: pts.map(([k]) => [k, 500]) as [number, number][] }, { low: 100, high: 110 }));
  assert.deepEqual(short, [], "course courte et plate : rien de particulier");
  assert.deepEqual(cleanMind({ why: "  pour  aller au bout ", word: "x".repeat(40), parades: { climb: "petits pas", foo: "?", night: "" } }), { why: "pour aller au bout", word: "x".repeat(24), parades: { climb: "petits pas" } });
});

test("parcours sur la montre : les parades du plan mental deviennent des points", () => {
  const line: [number, number][] = Array.from({ length: 401 }, (_, i) => [45 + (i * 0.1) / 111.2, 6.5]);
  const pts: [number, number][] = [];
  for (let k = 0; k <= 40; k += 0.5) pts.push([k, k < 15 ? 900 + k * 70 : k < 25 ? 1950 - (k - 15) * 100 : 950]);
  const route: RaceRoute = { points: pts, aid: [{ km: 20, name: "Col" }], distanceKm: 40, gainM: 1050, lossM: 1000, line: encodePolyline(line) };
  const strat = buildStrategy(route, { low: 300, high: 330 });
  const moments = hardMoments(route, strat);
  const mind = { why: "", word: "Avance", parades: { climb: "petits pas, bâtons" } };
  const marks = courseMarks(route, strat, undefined, { mind, moments });
  const mm = marks.filter((x) => x.kind === "mind");
  assert.equal(mm.length, 1);
  assert.equal(mm[0].name, "Avance");
  assert.match(mm[0].desc, /La plus longue montée : petits pas, bâtons/);
  assert.match(courseGpx("Test", route, strat, { mind, moments }), /<type>Plan mental<\/type>/);
  assert.equal(courseMarks(route, strat).filter((x) => x.kind === "mind").length, 0);
});
