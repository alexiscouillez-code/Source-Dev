import { test } from "node:test";
import assert from "node:assert/strict";
import { addDays, diffDays, mondayOf } from "../../lib/engine/dates";
import { buildRacePlan, type PlannerProfile } from "../../lib/engine/planner";
import { projectSeason, seasonWeeks, type SeasonRaceIn } from "../../lib/engine/season-plan";
import type { ActivityLike } from "../../lib/engine/load";

const today = "2027-01-04";
const profile: PlannerProfile = { daysPerWeek: 5, longDay: 6, maxWeeklyMinutes: null, level: "regulier" };
const physio = { hrMax: 188, hrRest: 50 };
// Quatre semaines régulières : 5 sorties, dont une longue le dimanche.
const activities: ActivityLike[] = Array.from({ length: 28 }, (_, i) => addDays(today, -28 + i))
  .filter((d) => [0, 1, 3, 4, 6].includes((new Date(`${d}T12:00:00Z`).getUTCDay() + 6) % 7))
  .map((d, i) => ({ date: d, sport: "trail", durationMin: i % 5 === 4 ? 110 : 50, gainM: i % 5 === 4 ? 700 : 200, rpe: 4 }));
const active: SeasonRaceIn = { key: "main", name: "Ultra des Cimes", date: "2027-03-06", distanceKm: 50, gainM: 2500 };
const next: SeasonRaceIn[] = [
  { key: "next:2", name: "Trail d’été", date: "2027-07-10", distanceKm: 80, gainM: 4000 },
  { key: "next:1", name: "Trail de printemps", date: "2027-05-08", distanceKm: 30, gainM: 1500 },
];
const load = { ctl: 45, atl: 50, ratio: 1.1, calibrated: true };
const stored = buildRacePlan({ today, profile, goal: { name: active.name, date: active.date, distanceKm: 50, gainM: 2500 }, activities, load }).items;
const run = (o: Partial<Parameters<typeof projectSeason>[0]> = {}) =>
  projectSeason({ today, profile, physio, activities, planned: stored, active, next, sides: [], vdot: null, calib: null, ...o });

test("saison : un plan par course principale suivante, dans l'ordre, chacun jusqu'à sa course", () => {
  const segs = run();
  assert.deepEqual(segs.map((s) => s.race.key), ["next:1", "next:2"]);
  let prev = active.date;
  for (const s of segs) {
    assert.ok(s.items.every((p) => p.date > prev && p.date <= s.race.date), `${s.race.name} : séances entre la course précédente et la sienne`);
    const race = s.items.filter((p) => p.template === "race");
    assert.equal(race.length, 1); assert.equal(race[0].date, s.race.date);
    assert.equal(s.plan.race.date, s.race.date);
    prev = s.race.date;
  }
});

test("saison : récupération après chaque course, puis reprise, puis affûtage", () => {
  const [spring, summer] = run();
  // 50 km et 2 500 m D+ (75 km-effort) : 3 jours de repos puis 3 semaines sans intensité.
  assert.ok(!spring.items.some((p) => p.date <= addDays(active.date, 3)), "trois jours de repos après l'ultra");
  const rec = spring.items.filter((p) => p.date <= addDays(active.date, 21));
  assert.ok(rec.length > 0 && rec.every((p) => (p.template === "easy" && p.rpeTarget <= 3) || (p.template === "strength" && p.date > addDays(active.date, 10))), "seulement de l’endurance facile pendant la récupération (renforcement en seconde moitié)");
  assert.match(spring.recovery ?? "", /Récupération après Ultra des Cimes/);
  assert.ok(spring.plan.weeks.some((w) => w.phase === "Récupération"), "semaines de récupération nommées");
  // Après le printemps (45 km-effort) : 2 semaines de récupération seulement.
  assert.ok(summer.items.some((p) => p.date <= addDays(spring.race.date, 21) && p.template !== "easy"), "la reprise arrive plus vite après une course courte");
  // Affûtage avant l'ultra d'été : la semaine de course est bien plus légère que la plus grosse semaine.
  const peak = Math.max(...summer.plan.weeks.map((w) => w.minutes)), last = summer.plan.weeks[summer.plan.weeks.length - 1];
  assert.ok(last.minutes < peak * 0.6, "semaine de course allégée");
  assert.ok(summer.plan.weeks.some((w) => w.phase === "Affûtage"));
});

test("saison : la course suivante part de ce qui aura été fait d'ici là", () => {
  const [spring] = run();
  assert.ok(spring.plan.current.hasHistory, "historique : le plan enregistré compte comme fait");
  // Sans le plan enregistré (rien de prévu d'ici la course active), le point de départ serait le volume type du niveau.
  const [bare] = run({ planned: [], activities: [] });
  assert.equal(bare.plan.current.hasHistory, false);
  assert.ok(spring.plan.current.weeklyMin !== bare.plan.current.weeklyMin);
});

test("saison : une course de préparation entre deux principales est intégrée à la bonne période", () => {
  const side = { name: "Trail des Crêtes", date: "2027-04-11", distanceKm: 18, gainM: 800, priority: "C" as const };
  const [spring, summer] = run({ sides: [side] });
  assert.equal(spring.items.find((p) => p.date === side.date)?.template, "race");
  assert.ok(!summer.items.some((p) => p.date === side.date));
});

test("saison : sans course active, la première course suivante part d'aujourd'hui", () => {
  const segs = run({ active: null, planned: [] });
  assert.equal(segs[0].race.key, "next:1");
  assert.ok(segs[0].items[0].date > today && diffDays(today, segs[0].items[0].date) <= 3);
  assert.equal(segs[0].recovery, null);
});

test("semaines de la saison : continues jusqu'à la dernière course, la semaine de course reste à sa course", () => {
  const segs = run();
  const parts = [{ race: "main", projected: false, weeks: buildRacePlan({ today, profile, goal: { name: active.name, date: active.date, distanceKm: 50, gainM: 2500 }, activities, load }).plan.weeks },
    ...segs.map((s) => ({ race: s.race.key, projected: true, weeks: s.plan.weeks }))];
  const weeks = seasonWeeks(mondayOf(today), parts, "2027-07-10");
  assert.equal(weeks[0].monday, mondayOf(today));
  assert.equal(weeks[weeks.length - 1].monday, mondayOf("2027-07-10"));
  for (let i = 1; i < weeks.length; i++) assert.equal(diffDays(weeks[i - 1].monday, weeks[i].monday), 7, "une ligne par semaine, sans trou");
  const raceWeek = weeks.find((w) => w.monday === mondayOf(active.date))!;
  assert.equal(raceWeek.race, "main"); assert.equal(raceWeek.projected, false);
  assert.ok(weeks.filter((w) => w.race === "next:2").every((w) => w.projected));
});
