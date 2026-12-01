import { test } from "node:test";
import assert from "node:assert/strict";
import { applyInjury, crossFor, returnState, STAGES, stageMinutes } from "../../lib/engine/injury";
import { bestWindow, clockH, type HourWeather } from "../../lib/engine/conditions";
import { mountainIndex } from "../../lib/engine/trail-profile";
import { prepRecap } from "../../lib/engine/prep";
import { addDays } from "../../lib/engine/dates";
import type { ActivityLike } from "../../lib/engine/load";

const T = "2026-12-01";
const run = (date: string, km: number, gain: number, min = km * 6, sport: ActivityLike["sport"] = "trail"): ActivityLike => ({ date, sport, durationMin: min, distanceKm: km, gainM: gain, lossM: gain, avgHr: null, maxHr: null, rpe: 4 });

test("indice montagne : D+ par km sur 4 semaines face à la course", () => {
  const acts = [run(addDays(T, -2), 10, 150), run(addDays(T, -6), 12, 200), run(addDays(T, -10), 15, 300), run(addDays(T, -40), 20, 2000)];
  const m = mountainIndex(acts, T, { distanceKm: 40, gainM: 2000 });
  assert.equal(m.runs, 3, "seulement les 28 derniers jours");
  assert.equal(m.up.perKm, Math.round(650 / 37));
  assert.equal(m.up.race, 50);
  assert.equal(m.terrain, "vallonné"); assert.equal(m.raceTerrain, "très raide");
  assert.equal(m.verdict, "loin");
  assert.ok(m.index! < 50);
  assert.ok(m.advice.some((a) => /40 m de D\+ par km/.test(a)), "parcours conseillé à 80 % de la pente de la course");
  const flat = mountainIndex(acts, T, { distanceKm: 40, gainM: 300 });
  assert.equal(flat.verdict, "ok");
  assert.match(flat.advice[0], /colle à celui de la course/);
  assert.equal(mountainIndex(acts, T, null).index, null);
  assert.equal(mountainIndex([run(addDays(T, -1), 5, 100)], T, null).enough, false);
});

const hours = (f: (h: number) => Partial<HourWeather>): HourWeather[] => Array.from({ length: 24 }, (_, h) => ({ h, feels: 15, rain: 0, wind: 5, code: 1, day: h >= 7 && h <= 18, ...f(h) }));

test("meilleur créneau : tôt quand l’après-midi est chaud, de jour, pas avant l’heure actuelle", () => {
  const hot = hours((h) => ({ feels: 14 + Math.max(0, 12 - Math.abs(15 - h) * 2) }));
  const w = bestWindow(hot, 60)!;
  assert.ok(w.start <= 8, `créneau du matin (${w.start} h)`);
  assert.equal(w.dark, false);
  assert.ok(w.hottest && w.hottest.h === 15 && w.hottest.feels === 26);
  assert.ok(w.factor < 1.01);
  const later = bestWindow(hot, 60, 17)!;
  assert.ok(later.start >= 17);
  const rainy = hours((h) => ({ rain: h < 12 ? 90 : 10 }));
  assert.ok(bestWindow(rainy, 90)!.start >= 12, "la pluie du matin pousse à l’après-midi");
  const storm = hours((h) => ({ code: h >= 14 ? 95 : 1 }));
  assert.ok(bestWindow(storm, 60)!.start < 14);
  assert.equal(bestWindow(undefined, 60), null);
  assert.equal(bestWindow(hot, 60, 22), null);
  assert.equal(clockH(7), "7 h"); assert.equal(clockH(8.25), "8 h 15"); assert.equal(clockH(9.999), "10 h");
});

test("reprise après blessure : la douleur fait avancer, répéter ou reculer l’étape", () => {
  assert.deepEqual(returnState([]), { stage: 0, done: false, last: null, consult: false, hold: false });
  const s = returnState([{ date: "2026-12-02", pain: 2 }, { date: "2026-12-04", pain: 1 }, { date: "2026-12-06", pain: 5 }]);
  assert.equal(s.stage, 2); assert.equal(s.hold, true); assert.equal(s.consult, false);
  const back = returnState([{ date: "2026-12-02", pain: 2 }, { date: "2026-12-04", pain: 7 }]);
  assert.equal(back.stage, 0); assert.equal(back.consult, true);
  const done = returnState(Array.from({ length: 6 }, (_, i) => ({ date: addDays(T, i * 2), pain: 1 })));
  assert.equal(done.done, true);
  assert.equal(stageMinutes(STAGES[0]), 28);
  assert.equal(stageMinutes(STAGES[5]), 40);
});

test("sport sans impact selon la zone, puis étapes de marche-course", () => {
  assert.equal(crossFor("calves").sport, "velo");
  assert.equal(crossFor("knees").sport, "autre");
  assert.match(crossFor("knees").options, /Natation/);
  assert.equal(crossFor(null).sport, "velo");
  const item = (date: string, template: string, durationMin = 60) => ({ date, template, title: template, sport: "trail", durationMin, gainM: 400, rpeTarget: template === "tempo" ? 7 : 4, description: "", phase: "Développement" });
  const items = [item("2026-12-02", "tempo"), item("2026-12-03", "strength", 30), item("2026-12-04", "long", 150), item("2026-12-07", "easy"), item("2026-12-09", "tempo"), item("2026-12-10", "strength", 30), item("2026-12-11", "race")];
  const a = { start: "2026-12-01", end: "2026-12-05", zone: "knees" as const, cross: true };
  const out = applyInjury(items, a, returnState([]), T);
  assert.equal(out[0].sport, "autre"); assert.equal(out[0].rpeTarget, 6); assert.equal(out[0].gainM, null);
  assert.match(out[1].description, /haut du corps/);
  assert.equal(out[2].durationMin, 90, "sortie longue sans impact plafonnée à 1 h 30");
  assert.equal(out[3].title, "Reprise · étape 1/6"); assert.equal(out[3].durationMin, 28); assert.match(out[3].description, /0 à 3, étape suivante/);
  assert.equal(out[4].title, "Reprise · étape 2/6");
  assert.equal(out[5].template, "strength", "le renfo reste");
  assert.equal(out[6].template, "race", "la course ne bouge pas");
  const rest = applyInjury(items, { ...a, cross: false }, returnState([{ date: "2026-12-06", pain: 1 }]), T);
  assert.ok(!rest.some((i) => i.date <= "2026-12-05" && i.template !== "race"), "sans sport de remplacement : repos pendant l’arrêt");
  assert.equal(rest.find((i) => i.date === "2026-12-07")!.title, "Reprise · étape 2/6", "repart de l’étape atteinte");
});

test("bilan de préparation : volume, régularité, forme, alimentation, semaines", () => {
  const start = "2026-09-07", race = "2026-11-29";
  const acts = [run("2026-09-08", 10, 300), run("2026-10-10", 30, 1500, 240), run("2026-11-20", 12, 400), run("2026-11-29", 42, 2500, 360), run("2026-09-01", 50, 3000), run("2026-10-11", 0, 0, 60, "velo")];
  const sessions = [{ date: "2026-09-08", status: "done", template: "easy" }, { date: "2026-09-10", status: "missed", template: "tempo" }, { date: "2026-09-12", status: "skipped", template: "easy" }, { date: "2026-10-10", status: "done", template: "long" }, { date: "2026-11-29", status: "planned", template: "race" }];
  const points = [{ date: "2026-09-07", ctl: 30.4 }, { date: "2026-11-28", ctl: 48.6 }];
  const fuel = [{ date: "2026-10-10", feel: "ok", target: 60 }, { date: "2026-11-01", feel: "ko", target: 80 }];
  const p = prepRecap({ start, raceDate: race, acts, sessions, points, fuel });
  assert.equal(p.end, "2026-11-28"); assert.equal(p.weeks, 12);
  assert.equal(p.km, 52, "sans la course ni ce qui précède la préparation"); assert.equal(p.gain, 2200);
  assert.equal(p.minutes, 60 + 240 + 72 + 60, "le vélo compte dans le temps d’effort");
  assert.equal(p.runs, 3);
  assert.deepEqual(p.longest, { minutes: 240, date: "2026-10-10" });
  assert.equal(p.planned, 3); assert.equal(p.done, 2); assert.equal(p.consistency, 67);
  assert.deepEqual(p.ctl, { start: 30, end: 49 });
  assert.deepEqual(p.fuel, { tests: 2, ok: 1, best: 60 });
  assert.equal(p.perWeek.length, 12);
  assert.equal(p.perWeek.find((w) => w.monday === "2026-10-05")!.minutes, 300);
});
