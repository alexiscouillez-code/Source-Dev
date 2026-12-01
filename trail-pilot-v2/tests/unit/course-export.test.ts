import { test } from "node:test";
import assert from "node:assert/strict";
import { Decoder, Stream } from "@garmin/fitsdk";
import { buildStrategy, type RaceRoute } from "../../lib/engine/strategy";
import { courseFit, courseGpx, courseMarks, courseTrack, startOf } from "../../lib/engine/course-export";
import { workoutFit } from "../../components/app/workout";
import { encodePolyline } from "../../lib/polyline";

// Parcours de 30 km plein nord (≈ 0,27° de latitude), deux ravitos.
const line: [number, number][] = Array.from({ length: 301 }, (_, i) => [45 + (i * 0.1) / 111.2, 6.5]);
const route: RaceRoute = {
  points: Array.from({ length: 31 }, (_, k) => [k, 1000 + (k < 15 ? k * 60 : (30 - k) * 60)]),
  aid: [{ km: 10, name: "Refuge du Lac Blanc" }, { km: 20, name: "Col", cutoff: 300 }],
  distanceKm: 30, gainM: 900, lossM: 900, line: encodePolyline(line), startTime: "07:30",
};
const strat = buildStrategy(route, { low: 240, high: 270 });

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Msgs = Record<string, Record<string, any>[]>;
const decode = (bytes: Uint8Array): Msgs => {
  const d = new Decoder(Stream.fromByteArray(Array.from(bytes)));
  assert.ok(d.isFIT() && d.checkIntegrity(), "fichier FIT valide (en-tête et CRC)");
  const { messages, errors } = d.read();
  assert.deepEqual(errors, []);
  return messages as unknown as Msgs;
};

test("tracé recalé sur la distance officielle, temps prévu croissant", () => {
  const t = courseTrack(route, strat);
  assert.ok(t.length > 100);
  assert.ok(Math.abs(t[t.length - 1].km - 30) < 0.01);
  assert.ok(Math.abs(t[t.length - 1].min - (240 + 270) / 2) < 1);
  assert.ok(t.every((p, i) => !i || p.min >= t[i - 1].min));
  assert.equal(t[150].ele, 1900, "altitude reprise du profil");
  assert.deepEqual(courseTrack({ ...route, line: null }, strat), []);
});

test("ravitos avec passage prévu, rappels pour manger loin des ravitos", () => {
  const m = courseMarks(route, strat);
  const aid = m.filter((x) => x.kind === "aid"), eat = m.filter((x) => x.kind === "eat");
  assert.equal(aid.length, 2);
  assert.equal(aid[0].name, "Refuge du Lac…", "nom court pour l’écran de la montre");
  assert.match(aid[1].desc, /barrière 5h00/);
  assert.match(aid[0].desc, /Jusqu’au suivant : \d+-\d+ g de glucides/);
  assert.ok(eat.length >= 3);
  assert.ok(eat.every((e) => aid.every((a) => Math.abs(a.min - e.min) >= 10)));
  assert.ok(m.every((x, i) => !i || x.km >= m[i - 1].km), "dans l’ordre du parcours");
});

test("GPX : tracé et points d’étape échappés", () => {
  const g = courseGpx("UTMB <test> & co", route, strat);
  assert.match(g, /^<\?xml/);
  assert.match(g, /<name>UTMB &lt;test&gt; &amp; co<\/name>/);
  assert.equal((g.match(/<wpt /g) ?? []).length, courseMarks(route, strat).length);
  assert.ok((g.match(/<trkpt /g) ?? []).length > 100);
});

test("FIT parcours lisible par le SDK Garmin : tracé horodaté et points de parcours", () => {
  const start = startOf("2027-06-12", route.startTime);
  const msgs = decode(courseFit("Trail du Lac", route, strat, start));
  assert.equal(msgs.fileIdMesgs[0].type, "course");
  assert.equal(msgs.courseMesgs[0].name, "Trail du Lac");
  assert.equal(msgs.courseMesgs[0].sport, "running");
  assert.equal(msgs.lapMesgs.length, 1);
  assert.ok(Math.abs(msgs.lapMesgs[0].totalDistance - 30000) < 1);
  const rec = msgs.recordMesgs;
  assert.ok(rec.length > 100);
  assert.equal(new Date(rec[0].timestamp).getTime(), start, "premier point à l’heure de départ");
  const lastS = (new Date(rec[rec.length - 1].timestamp).getTime() - start) / 1000;
  assert.ok(Math.abs(lastS - 255 * 60) < 120, "dernier point à l’heure d’arrivée prévue");
  assert.ok(Math.abs(rec[0].positionLat * (180 / 2 ** 31) - 45) < 1e-4);
  assert.ok(Math.abs(rec[rec.length - 1].distance - 30000) < 5);
  assert.ok(Math.abs(rec[150].altitude - 1900) < 1);
  const cp = msgs.coursePointMesgs;
  assert.deepEqual(cp.filter((c) => c.type === "aidStation").map((c) => c.name), ["Refuge du Lac…", "Col"]);
  assert.ok(cp.some((c) => c.type === "energyGel"));
});

test("FIT séance (écriture partagée) toujours valide", () => {
  const msgs = decode(workoutFit({ template: "tempo", duration_min: 60, title: "Seuil en côte avec un nom très long", gain_m: 200 }));
  assert.equal(msgs.fileIdMesgs[0].type, "workout");
  assert.ok(msgs.workoutStepMesgs.length >= 4);
});

test("heure de départ : date et heure saisies, sinon 8 h", () => {
  assert.equal(new Date(startOf("2027-06-12", "7:05")).getHours(), 7);
  assert.equal(new Date(startOf("2027-06-12", null)).getHours(), 8);
});
