"use client";

import { createPortal } from "react-dom";
import StrengthButton from "./StrengthButton";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { buzz, withTransition } from "./motion";
import { cancelLater, isPending, later, usePending } from "./undo";
import { openPanel } from "./panel";
import { movable, planActions } from "./planActions";
import { Fiche, FicheHead, useFiche } from "./Fiche";
import DaySheet from "./DaySheet";
import { downloadWorkout } from "./workout";
import type { Ctx } from "./AppShell";
import { ZONES } from "@/lib/engine/legs";
import { api, dayLabel, dayNum, fmtDur, fmtKm, fmtNum, localToday, PRESET_KEY, shortDay, type PlanSession, type Absence, type Review } from "./client";
import { IconChart, IconCheck, IconFlag, IconPause, IconShare, IconSkip, IconSync, IconTarget, IconTerrain, IconUndo, IconWatch } from "./icons";
import HeadActions from "./HeadActions";
import Flap from "./Flap";
import { StatusChip } from "./Today";
import { SessionTarget } from "./Targets";
import { dayOf, useForecast } from "./useForecast";
import type { Targets } from "./client";
import RaceStrategy from "./RaceStrategy";
import RaceWeather from "./RaceWeather";
import SideRaces, { type SideRaceRow } from "./SideRaces";
import PlanCalendar from "./PlanCalendar";
import SeasonPlan from "./SeasonPlan";
import SeasonExport from "./SeasonExport";
import Fold, { FoldRows } from "./Fold";
import RaceSpecifics from "./RaceSpecifics";
import Debriefs from "./Debriefs";
import GearList, { type GearItem } from "./GearList";
import { calibLabel } from "@/lib/engine/calibration";
import type { RaceRoute, WeatherAdjust } from "@/lib/engine/strategy";
import { durationText, parseDuration, TERRAIN_LABEL, type RaceAnchor, type Terrain } from "@/lib/engine/race-anchor";

type Verdict = "solide" | "ambitieux" | "risque" | "court";
interface PlanWeek { monday: string; phase: string; minutes: number; longMin: number; gainM: number; focus: string; light: boolean }
interface RacePlan {
  generatedOn: string;
  race: { name: string; date: string; distanceKm: number; gainM: number; effortKm: number; daysTo: number; assumed: boolean };
  estimate: { low: number; high: number }; estimateFrom?: "reference" | "vo2" | "niveau"; calib?: { factor: number; n: number } | null;
  estimateCourse?: { factor: number; from: "vainqueur" | "terrain" | null }; estimateRef?: { km: number; gain: number; min: number } | null;
  demands: { weeklyMin: number; longMin: number; weeklyGain: number; backToBack: boolean };
  current: { weeklyMin: number; longestMin: number; weeklyGain: number; hasHistory: boolean };
  reach: { weeklyMin: number; longMin: number };
  verdict: Verdict; headline: string; notes: string[]; weeks: PlanWeek[];
  diagnosis?: { causes: string[]; fixes: string[]; gaps?: { key: string; label: string; reach: number; need: number; unit: "min" | "m" }[]; options?: { title: string; text: string }[]; keep?: string };
}
type Session = PlanSession;
interface View { nextMains?: { name: string; date: string }[]; today: string; goal: { name: string; date: string; distance_km: number | null; gain_m: number | null; route?: RaceRoute | null; gear?: GearItem[]; anchor?: RaceAnchor | null } | null; plan: RacePlan | null; sessions: Session[]; doneByWeek: Record<string, number>; races: SideRaceRow[]; absence?: Absence | null; learning?: { items: { kind: string; text: string; changes: boolean }[]; off: boolean } }

const VERDICT: Record<Verdict, { label: string; color: string }> = {
  solide: { label: "Objectif solide", color: "var(--ok)" },
  ambitieux: { label: "Ambitieux mais jouable", color: "var(--lite)" },
  risque: { label: "Objectif risqué", color: "var(--danger)" },
  court: { label: "Course très proche", color: "var(--rest)" },
};
const PHASE_COLOR: Record<string, string> = {
  Fondation: "var(--chart-bar-2)", "Développement": "var(--ember-2)", "Spécifique": "var(--ember)",
  "Affûtage": "var(--ok)", "Semaine de course": "var(--snow)", Entretien: "var(--chart-bar-2)",
};
const monday = (iso: string) => { const d = new Date(`${iso}T12:00:00Z`); d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7)); return d.toISOString().slice(0, 10); };

export default function Planning({ me, refresh, toast, go }: Ctx) {
  // Ouvre l’onglet Terrains avec les réglages de la séance.
  const whereTo = (s: Pick<PlanSession, "title" | "date" | "template" | "duration_min" | "gain_m">) => {
    try { sessionStorage.setItem(PRESET_KEY, JSON.stringify({ title: s.title, date: s.date, template: s.template, durationMin: s.duration_min, gainM: s.gain_m })); } catch { /* stockage indisponible */ }
    go("terrains");
  };
  const [v, setV] = useState<View | null>(null);
  const [editing, setEditing] = useState(false);
  const [refine, setRefine] = useState(false);
  const [busy, setBusy] = useState(false);
  const [wx, setWx] = useState<WeatherAdjust | null>(null);

  // Avec `morph`, la liste se réorganise en transition de vue : chaque séance glisse vers sa nouvelle place.
  const [rev, setRev] = useState(0);
  const load = useCallback(async (morph = false) => { const d = await api<View>("/api/plan"); if (morph) withTransition(() => flushSync(() => setV(d))); else setV(d); setRev((n) => n + 1); }, []);
  useEffect(() => { load().catch((e) => toast(e.message)); }, [load, toast]);
  useEffect(() => { const on = () => { load().catch(() => {}); }; window.addEventListener("tp-synced", on); return () => window.removeEventListener("tp-synced", on); }, [load]);

  async function recalc() {
    setBusy(true);
    try { await api("/api/plan", { method: "POST" }); await Promise.all([load(), refresh()]); toast("Plan recalculé avec ta charge actuelle."); }
    catch (e) { toast(e instanceof Error ? e.message : "Erreur"); }
    finally { setBusy(false); }
  }
  // Faite, sautée, déplacée, rétablie : actions partagées avec le calendrier et les fiches (voir planActions).
  const actions = useMemo(() => planActions({ toast, after: (morph) => Promise.all([load(morph), refresh()]), fly: flyCheck }), [toast, load, refresh]);
  const setStatus = actions.setStatus, moveTo = actions.moveTo;
  // Glisser-déposer dans la liste : la séance prend le jour visé ; celle qui s'y trouvait (si elle est déplaçable) prend l'ancien jour.
  const move = (a: Session, b: Session) => moveTo(a, b.date, movable(b, v!.today) ? b : null);
  const noted = async () => { await Promise.all([load(), refresh()]); };
  // Imprévu annulé : le bandeau disparaît tout de suite, l'annulation part après 5 s sans « Annuler ».
  usePending();
  const cancelAbsence = () => {
    later("absence", { url: `/api/absence?today=${v?.today ?? ""}` }, () => Promise.all([load(), refresh()]));
    toast("Imprévu annulé : ton plan reprend son cours.", { action: { label: "Annuler", run: () => { cancelLater("absence"); toast("Imprévu maintenu."); } } });
  };
  // Nouvel imprévu : « Annuler » le retire aussitôt (une modification d'imprévu existant n'a pas d'annulation).
  const absenceSaved = async (msg: string) => {
    const fresh = !v?.absence;
    setAway(false);
    await Promise.all([load(), refresh()]);
    toast(msg, fresh ? { action: { label: "Annuler", run: async () => {
      try { await api(`/api/absence?today=${v?.today ?? ""}`, { method: "DELETE" }); await Promise.all([load(), refresh()]); toast("Imprévu retiré : ton plan reprend son cours."); }
      catch (e) { toast(e instanceof Error ? e.message : "Erreur"); }
    } } } : undefined);
  };
  const [away, setAway] = useState(false);
  // Changer de course, affiner le temps estimé : en fiche, par-dessus le planning.
  const raceF = useFiche<{ refine: boolean }>();
  // Export PDF (planning de la saison et plans de course, en paysage).
  const pdfF = useFiche<true>();
  const saved = async (msg: string) => { setEditing(false); setRefine(false); await Promise.all([load(), refresh()]); toast(msg); };

  if (!v) return <><Head /><div className="skeleton" /></>;

  if (!v.goal || !v.plan || editing) {
    return (
      <>
        <Head sub={v.goal && !editing ? "Course passée" : undefined} />
        {!editing && <Debriefs today={v.today} rev={rev} toast={toast} onAll={() => go("races")} />}
        {v.goal && !editing && <p className="muted small" style={{ margin: "0 0 10px" }}>Prochaine étape : choisis ta prochaine course, le plan repart de ta forme actuelle.</p>}
        <RaceForm goal={v.goal} today={v.today} refine={refine} onSaved={saved} onCancel={editing ? () => { setEditing(false); setRefine(false); } : undefined} />
        {!v.goal && v.sessions.length > 0 && (
          <section className="card" style={{ marginTop: 14 }}>
            <div className="card-head"><h2>En attendant : entretien</h2><div className="row"><button className="btn ghost sm" onClick={() => setAway(true)}>Imprévu</button><button className="btn ghost sm" onClick={recalc} disabled={busy}>Recalculer</button></div></div>
            <AbsenceBanner a={isPending("absence") ? null : v.absence ?? null} today={v.today} onEdit={() => setAway(true)} onCancel={cancelAbsence} onChecked={noted} toast={toast} />
            <Debriefs today={v.today} rev={rev} toast={toast} onAll={() => go("races")} />
      <LearningCard l={v.learning} onToggle={async (off) => { try { await api("/api/plan", { method: "PATCH", body: { learningOff: off, today: v.today } }); await Promise.all([load(), refresh()]); toast(off ? "Plan d’origine rétabli, sans ajustement." : "Ajustements réactivés."); } catch (e) { toast(e instanceof Error ? e.message : "Erreur"); } }} />
      {away && <AbsenceSheet a={v.absence ?? null} today={v.today} consent={!!me.settings?.healthConsent} onClose={() => setAway(false)} onSaved={absenceSaved} />}
            <p className="muted small" style={{ margin: 0 }}>Sans course choisie, Trail Pilot te propose 3 semaines pour garder ta forme, à partir de ce que tu fais en ce moment.</p>
            <PlanBoard today={v.today} rev={rev} targets={me.targets} actions={actions} onWhere={whereTo} onChanged={noted}>
              <WeekList sessions={v.sessions} weeks={[]} today={me.today} doneByWeek={v.doneByWeek} onStatus={setStatus} targets={me.targets} onWhere={whereTo} onMove={move} actions={actions} onChanged={noted} />
            </PlanBoard>
          </section>
        )}
        {!editing && <FoldRows className="plan-rows"><SideRaces races={v.races} today={v.today} mainDate={null} toast={toast} onChanged={async () => { await Promise.all([load(), refresh()]); }} /></FoldRows>}
      </>
    );
  }

  const p = v.plan;
  return (
    <>
      <Head sub={`${p.weeks.length} semaines · recalculé chaque lundi`} action={
        <HeadActions label="Plus d’actions : Planning" actions={[
          { id: "away", label: "Imprévu", Icon: IconPause, primary: true, run: () => setAway(true) },
          { id: "recalc", label: busy ? "Calcul…" : "Recalculer avec ma forme", hint: "Le plan suit ta forme du moment", Icon: IconSync, disabled: busy, run: () => recalc() },
          { id: "pdf", label: "Exporter en PDF", hint: "Planning et plans de course, en paysage", Icon: IconShare, dialog: true, run: (el) => pdfF.open(true, el) },
          { id: "race", label: "Changer de course", hint: "Autre course ou autre date", Icon: IconFlag, dialog: true, run: (el) => raceF.open({ refine: false }, el) },
        ]} />
      } />
      <AbsenceBanner a={isPending("absence") ? null : v.absence ?? null} today={v.today} onEdit={() => setAway(true)} onCancel={cancelAbsence} onChecked={noted} toast={toast} />
      <Debriefs today={v.today} rev={rev} toast={toast} onAll={() => go("races")} />
      <LearningCard l={v.learning} onToggle={async (off) => { try { await api("/api/plan", { method: "PATCH", body: { learningOff: off, today: v.today } }); await Promise.all([load(), refresh()]); toast(off ? "Plan d’origine rétabli, sans ajustement." : "Ajustements réactivés."); } catch (e) { toast(e instanceof Error ? e.message : "Erreur"); } }} />
      {away && <AbsenceSheet a={v.absence ?? null} today={v.today} consent={!!me.settings?.healthConsent} onClose={() => setAway(false)} onSaved={absenceSaved} />}
      <RaceHeader p={p} onRefine={(el) => raceF.open({ refine: true }, el)} />
      {(v.nextMains?.length ?? 0) > 0 && (
        <p className="season-next small">
          Ensuite dans ta saison : {v.nextMains!.map((n, i) => <span key={n.date}>{i ? ", " : ""}<b>{n.name}</b> ({dayLabel(n.date, { day: "numeric", month: "long" })})</span>)}. Le plan les visera à leur tour, après la récupération.{" "}
          <button type="button" className="link small" onClick={() => { window.dispatchEvent(new CustomEvent("tp-plan-view", { detail: "season" })); requestAnimationFrame(() => document.querySelector(".plan-board")?.scrollIntoView({ behavior: "smooth", block: "start" })); }}>Voir le planning de toute la saison</button>
        </p>
      )}
      <SeasonExport ctl={pdfF} today={v.today} name={me.user.name} toast={toast} />
      <Fiche ctl={raceF} kind="raceform">
        {raceF.value && (
          <>
            <FicheHead eyebrow="Ma course" title={raceF.value.refine ? "Affiner le temps estimé" : "Changer de course"} onClose={raceF.close} />
            <div className="panel-body"><RaceForm goal={v.goal} today={v.today} refine={raceF.value.refine} onSaved={async (m) => { raceF.close(); await saved(m); }} onCancel={raceF.close} /></div>
          </>
        )}
      </Fiche>
      <section className="card plan-board" style={{ marginTop: 14 }}>
        <PlanBoard today={v.today} rev={rev} targets={me.targets} actions={actions} onWhere={whereTo} onChanged={noted}
          season={<SeasonPlan today={v.today} rev={rev} onExport={(el) => pdfF.open(true, el)} />}>
          <WeekList sessions={v.sessions} weeks={p.weeks} today={v.today} doneByWeek={v.doneByWeek} onStatus={setStatus} targets={me.targets} onWhere={whereTo} onMove={move} actions={actions} onChanged={noted} />
        </PlanBoard>
      </section>
      {/* Rubriques de la course : une liste, chaque ligne ouvre sa fiche. */}
      <FoldRows eyebrow="Jusqu’au jour J" title="Ta course en détail" className="plan-rows">
        <RaceStrategy gear={v.goal.gear ?? []} raceName={v.goal.name} raceDate={v.goal.date} route={v.goal.route ?? null} estimate={p.estimate} weather={wx} toast={toast} onChanged={async () => { await Promise.all([load(), refresh()]); }} />
        <RaceWeather key={v.goal.route?.uploadedAt ?? 0} toast={toast} onAdjust={setWx} daysTo={p.race.daysTo} />
        <RaceSpecifics version={`${v.goal.date}|${v.goal.route?.uploadedAt ?? 0}|${v.goal.route?.startTime ?? ""}`} />
        <GearList key={(v.goal.gear ?? []).map((x) => x.label).join("|")} items={v.goal.gear ?? []} daysTo={p.race.daysTo} toast={toast} />
        <SideRaces races={v.races} today={v.today} mainDate={v.goal.date} toast={toast} onChanged={async () => { await Promise.all([load(), refresh()]); }} />
        <Needs p={p} />
        <Fold fiche icon={<IconChart />} id="plan-volume" title="Volume semaine par semaine" aside={<span className="chip">{p.weeks.length} semaines</span>}>
          <WeekChart weeks={p.weeks} done={v.doneByWeek} today={v.today} />
          <div className="legend">
            {["Fondation", "Développement", "Spécifique", "Affûtage"].filter((ph) => p.weeks.some((w) => w.phase === ph)).map((ph) => <span key={ph}><i style={{ background: PHASE_COLOR[ph], height: 8 }} />{ph}</span>)}
            <span><i style={{ background: "var(--snow)", height: 3 }} />Réalisé</span>
          </div>
        </Fold>
      </FoldRows>
      <p className="muted small" style={{ marginTop: 12, maxWidth: "75ch" }}>
        Le plan part de ta charge réelle (séances des 4 dernières semaines, fatigue et forme de fond) et se recalcule chaque lundi.
        Chaque check-in du matin adapte la séance du jour. Une sortie enregistrée (Strava ou fichier) valide automatiquement la séance prévue ce jour-là. Progression de {me.profile.level === "debutant" ? "6" : me.profile.level === "confirme" ? "10" : "8"} % par semaine au plus, une semaine plus légère toutes les quatre.
      </p>
    </>
  );
}

/** Le planning en deux vues : calendrier du mois (par défaut) ou liste des semaines. Le choix est retenu sur l’appareil. */
/**
 * Le planning en trois vues : calendrier du mois (par défaut), liste des semaines, ou toute la saison jusqu'à la dernière
 * course (quand une course est choisie). Le choix est retenu sur l’appareil.
 */
type PlanView = "cal" | "list" | "season";
function PlanBoard({ children, season, ...cal }: { children: React.ReactNode; season?: React.ReactNode } & React.ComponentProps<typeof PlanCalendar>) {
  const [view, setView] = useState<PlanView>("cal");
  const hasSeason = !!season;
  const ok = useCallback((x: string | null): x is PlanView => x === "cal" || x === "list" || (x === "season" && hasSeason), [hasSeason]);
  useEffect(() => { try { const x = localStorage.getItem("tp-plan-view"); if (ok(x)) setView(x); } catch { /* stockage indisponible */ } }, [ok]);
  const choose = useCallback((x: PlanView) => { setView(x); try { localStorage.setItem("tp-plan-view", x); } catch { /* stockage indisponible */ } }, []);
  // Ouverture de la vue saison depuis un lien (« Voir le planning de toute la saison »).
  useEffect(() => { const on = (e: Event) => { const x = (e as CustomEvent<string>).detail; if (ok(x)) choose(x); }; window.addEventListener("tp-plan-view", on); return () => window.removeEventListener("tp-plan-view", on); }, [ok, choose]);
  const tabs: [PlanView, string][] = [["cal", "Calendrier"], ["list", "Liste"], ...(season ? [["season", "Saison"] as [PlanView, string]] : [])];
  return (
    <>
      <div className="view-switch" role="tablist" aria-label="Affichage du planning">
        {tabs.map(([k, l]) => <button key={k} role="tab" aria-selected={view === k} className={view === k ? "on" : ""} onClick={() => choose(k)}>{l}</button>)}
      </div>
      {view === "cal" ? <PlanCalendar {...cal} /> : view === "season" && season ? season : children}
    </>
  );
}

function Head({ sub, action }: { sub?: string; action?: React.ReactNode }) {
  return <header className="head"><div><span className="eyebrow">{sub ?? "Plan d’entraînement"}</span><h1>Planning</h1></div>{action}</header>;
}

// ---------- En-tête de course ----------
/** D'où vient le temps estimé, en une ligne. */
function estimateSource(p: RacePlan) {
  if (p.estimateFrom === "reference" && p.estimateRef) return `d’après ton résultat : ${fmtKm(p.estimateRef.km)} km, ${fmtNum(p.estimateRef.gain)} m D+ en ${fmtDur(p.estimateRef.min)}`;
  return p.estimateFrom === "vo2" ? "d’après ta VO2max" : "à ton niveau actuel";
}
/** Correction du parcours appliquée, en une ligne. */
function courseLabel(c: NonNullable<RacePlan["estimateCourse"]>) {
  const pct = Math.round((c.factor - 1) * 100), txt = `${pct > 0 ? "+" : pct < 0 ? "−" : "±"}${Math.abs(pct)} %`;
  return c.from === "vainqueur" ? `parcours ${txt} (temps du vainqueur précédent)` : `terrain ${txt}`;
}

function RaceHeader({ p, onRefine }: { p: RacePlan; onRefine: (el: HTMLElement) => void }) {
  const vd = VERDICT[p.verdict];
  const g = p.diagnosis?.gaps, opts = p.diagnosis?.options;
  const fix = useFiche<true>();
  return (
    <section className="card race" style={{ ["--accent" as string]: vd.color }}>
      <div className="race-top">
        <div style={{ minWidth: 0 }}>
          <span className="eyebrow">Ma course · {dayLabel(p.race.date, { weekday: "long", day: "numeric", month: "long", year: "numeric" })}</span>
          <h2 className="race-name">{p.race.name}</h2>
          <div className="specs">
            <div><b><Flap days={p.race.daysTo} className="flap-lg" /></b><small>Compte à rebours</small></div>
            <div><b>{fmtKm(p.race.distanceKm)} km</b><small>Distance</small></div>
            <div><b>{fmtNum(p.race.gainM)} m</b><small>D+</small></div>
            <div><b>{p.race.effortKm}</b><small>Km-effort</small></div>
          </div>
        </div>
        <div className="race-time">
          <small>Temps estimé pour finir</small>
          <b>{fmtDur(p.estimate.low)} – {fmtDur(p.estimate.high)}</b>
          <span>{estimateSource(p)}</span>
          {p.estimateCourse?.from && <span>{courseLabel(p.estimateCourse)}</span>}
          {calibLabel(p.calib) && <span className="calib">{calibLabel(p.calib)}</span>}
          <button type="button" className="link small race-refine" aria-haspopup="dialog" onClick={(e) => onRefine(e.currentTarget.closest<HTMLElement>(".race-time") ?? e.currentTarget)}>{p.estimateFrom === "reference" || p.estimateCourse?.from ? "Modifier les repères" : "Affiner ce temps"}</button>
        </div>
      </div>
      <div className="race-verdict">
        <span className="chip" style={{ color: vd.color, borderColor: `color-mix(in srgb, ${vd.color} 45%, transparent)` }}><span className="dot" />{vd.label}</span>
        <p>{p.headline}</p>
        {g && g.length > 0 && (
          <ul className="gaps" aria-label="Ce que le plan atteint par rapport à ce que demande la course">
            {g.map((x) => {
              const pct = Math.round((x.reach / Math.max(1, x.need)) * 100), f = (n: number) => (x.unit === "min" ? fmtDur(n) : `${fmtNum(n)} m`);
              return (
                <li key={x.key}>
                  <span className="gap-k">{x.label}</span>
                  <span className="gap-v"><b>{f(x.reach)}</b> sur {f(x.need)} · {pct} %</span>
                  <i className="gap-bar" role="img" aria-label={`${pct} % de ce que demande la course`}><i style={{ width: `${Math.min(100, pct)}%` }} /></i>
                </li>
              );
            })}
          </ul>
        )}
        {p.notes.length > 0 && <ul className="race-notes">{p.notes.map((n) => <li key={n}>{n}</li>)}</ul>}
        {opts && opts.length > 0 && (
          <div className="risk-fix">
            <button className="btn ghost sm" aria-haspopup="dialog" onClick={(e) => fix.open(true, e.currentTarget)}>{`Comment ${p.verdict === "risque" ? "réduire le risque" : "gagner de la marge"} · ${opts.length} piste${opts.length > 1 ? "s" : ""}`}</button>
            <Fiche ctl={fix} kind="tips">
              {fix.value && (
                <>
                  <FicheHead eyebrow={vd.label} title={p.verdict === "risque" ? "Comment réduire le risque" : "Comment gagner de la marge"} onClose={fix.close} />
                  <div className="panel-body">
                    <ol className="fix-list">{opts.map((o) => <li key={o.title}><b>{o.title}</b><span>{o.text}</span></li>)}</ol>
                    {p.diagnosis?.keep && <p className="fix-keep"><b>Si tu gardes cette course.</b> {p.diagnosis.keep}</p>}
                  </div>
                </>
              )}
            </Fiche>
          </div>
        )}
      </div>
      {!g && p.diagnosis && (p.diagnosis.causes.length > 0 || p.diagnosis.fixes.length > 0) && (
        <div className="diag">
          {p.diagnosis.causes.length > 0 && (
            <div><h3>Pourquoi c’est {p.verdict === "risque" ? "risqué" : "ambitieux"}</h3><ul>{p.diagnosis.causes.map((c) => <li key={c}>{c}</li>)}</ul></div>
          )}
          <div><h3>Comment le corriger</h3><ol>{p.diagnosis.fixes.map((f) => <li key={f}>{f}</li>)}</ol></div>
        </div>
      )}
    </section>
  );
}

// ---------- Ce qu’il faut pour finir ----------
function Needs({ p }: { p: RacePlan }) {
  const rows = [
    { k: "Volume par semaine", now: p.current.weeklyMin, reach: p.reach.weeklyMin, need: p.demands.weeklyMin, fmt: fmtDur },
    { k: "Sortie longue", now: p.current.longestMin, reach: p.reach.longMin, need: p.demands.longMin, fmt: fmtDur },
    { k: "Dénivelé par semaine", now: p.current.weeklyGain, reach: Math.max(...p.weeks.map((w) => w.gainM)), need: p.demands.weeklyGain, fmt: (n: number) => `${fmtNum(n)} m` },
  ];
  return (
    <Fold fiche icon={<IconTarget />} id="plan-needs" title="Ce qu’il faut pour finir" aside={<span className="chip dim">{rows.filter((r) => r.reach >= r.need * 0.95).length}/{rows.length} repères atteints</span>}>
      {rows.map((r) => {
        const max = Math.max(r.need, r.reach, r.now) || 1;
        return (
          <div key={r.k} className="need">
            <div className="row between small"><span className="soft">{r.k}</span><span className="mono">{r.fmt(r.now)} <span className="muted">→</span> <b>{r.fmt(r.reach)}</b> <span className="muted">/ {r.fmt(r.need)}</span></span></div>
            <div className="need-bar" role="img" aria-label={`${r.k} : aujourd’hui ${r.fmt(r.now)}, atteint par le plan ${r.fmt(r.reach)}, conseillé ${r.fmt(r.need)}`}>
              <i className="reach" style={{ width: `${(r.reach / max) * 100}%`, background: r.reach >= r.need * 0.95 ? "var(--ok)" : "var(--lite)" }} />
              <i className="now" style={{ width: `${(r.now / max) * 100}%` }} />
              <b style={{ left: `${(r.need / max) * 100}%` }} />
            </div>
          </div>
        );
      })}
      <div className="row small muted" style={{ gap: 14 }}>
        <span><i className="key now" />Aujourd’hui</span><span><i className="key reach" />Atteint par le plan</span><span><i className="key need" />Conseillé pour finir</span>
      </div>
      {p.demands.backToBack && <p className="muted small" style={{ margin: 0 }}>Au-delà de 6 h de course, les sorties longues sont complétées par des enchaînements sur deux jours plutôt que rallongées sans fin.</p>}
    </Fold>
  );
}

// ---------- Graphique des semaines ----------
function WeekChart({ weeks, done, today }: { weeks: PlanWeek[]; done: Record<string, number>; today: string }) {
  const W = 360, H = 170, P = { l: 4, r: 4, t: 14, b: 20 };
  const max = Math.max(60, ...weeks.map((w) => Math.max(w.minutes, done[w.monday] ?? 0)));
  const bw = (W - P.l - P.r) / weeks.length;
  const y = (m: number) => H - P.b - (m / max) * (H - P.t - P.b);
  const cur = monday(today);
  const every = Math.max(1, Math.ceil(weeks.length / 6));
  const [hi, setHi] = useState<number | null>(null);
  const scrub = (e: React.PointerEvent<SVGSVGElement>) => { const r = e.currentTarget.getBoundingClientRect(); const px = ((e.clientX - r.left) / r.width) * W; setHi(Math.max(0, Math.min(weeks.length - 1, Math.floor((px - P.l) / bw)))); };
  const hw = hi != null ? weeks[hi] : null;
  const tipW = 150, tipX = hi != null ? Math.max(P.l, Math.min(W - P.r - tipW, P.l + hi * bw + bw / 2 - tipW / 2)) : 0;
  return (
    <svg className={`chart scrub${hw ? " is-scrub" : ""}`} viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Volume prévu et réalisé par semaine jusqu’à la course"
      onPointerMove={scrub} onPointerDown={scrub} onPointerLeave={() => setHi(null)} onPointerCancel={() => setHi(null)} style={{ touchAction: "pan-y" }}>
      {weeks.map((w, i) => {
        const x = P.l + i * bw;
        const d = done[w.monday];
        const isCur = w.monday === cur;
        return (
          <g key={w.monday} className={hi === i ? "wk-on" : hi != null ? "wk-off" : undefined}>
            <rect className="ch-bar wave" x={x + bw * 0.12} width={bw * 0.76} y={y(w.minutes)} height={Math.max(1, H - P.b - y(w.minutes))} rx={Math.min(3, bw / 4)}
              style={{ fill: PHASE_COLOR[w.phase] ?? "var(--chart-bar-2)", opacity: w.monday < cur ? 0.45 : w.light ? 0.6 : 1, ["--d" as string]: (i / Math.max(1, weeks.length - 1)).toFixed(3) }}>
              <title>{`Semaine du ${dayLabel(w.monday, { day: "numeric", month: "short" })} · ${w.phase} · ${fmtDur(w.minutes)} prévues${d ? `, ${fmtDur(d)} faites` : ""}`}</title>
            </rect>
            {d != null && w.monday <= cur && <rect className="ch-bar done" x={x + bw * 0.38} width={bw * 0.24} y={y(d)} height={Math.max(1, H - P.b - y(d))} rx={1} style={{ fill: "var(--snow)", ["--d" as string]: (i / Math.max(1, weeks.length - 1)).toFixed(3) }} />}
            {isCur && <rect className="ch-now" x={x + 1} y={P.t - 6} width={bw - 2} height={H - P.b - P.t + 6} rx={4} fill="none" style={{ stroke: "var(--ember)" }} strokeDasharray="3 3" />}
            {i % every === 0 && <text x={x + bw / 2} y={H - 5} textAnchor="middle">{dayLabel(w.monday, { day: "numeric", month: "short" })}</text>}
          </g>
        );
      })}
      {!hw && <text x={W - P.r} y={10} textAnchor="end" style={{ fill: "var(--ember)" }}>Jour J ⚑</text>}
      {hw && <g className="wk-tip" key={hi} transform={`translate(${tipX}, 0)`}>
        <rect width={tipW} height={30} rx={6} style={{ fill: "var(--snow)", opacity: 0.96 }} />
        <text x={8} y={12} className="wk-tip-t" style={{ fill: "var(--ink)", fontSize: 8.5, opacity: 0.7 }}>{`Sem. du ${dayLabel(hw.monday, { day: "numeric", month: "short" })} · ${hw.phase}`}</text>
        <text x={8} y={25} className="wk-tip-v" style={{ fill: "var(--ink)", fontSize: 10, fontWeight: 600 }}>{`${fmtDur(hw.minutes)} prévues${done[hw.monday] ? ` · ${fmtDur(done[hw.monday])} faites` : ""}`}</text>
      </g>}
    </svg>
  );
}

// ---------- Liste des semaines ----------

/** Maintenir une séance (ou la saisir à la souris) puis la lâcher sur un autre jour. */
function useDragMove(sessions: Session[], today: string, onMove: (a: Session, b: Session) => void) {
  const st = useRef<{ s: Session; li: HTMLElement; ghost: HTMLElement | null; x0: number; y0: number; timer: number; target: HTMLElement | null } | null>(null);
  useEffect(() => () => { if (st.current) { clearTimeout(st.current.timer); st.current.ghost?.remove(); } }, []);
  return (s: Session) => (e: React.PointerEvent<HTMLElement>) => {
    if (!movable(s, today) || e.button > 0) return;
    const li = (e.currentTarget as HTMLElement).closest("li") as HTMLElement;
    const cleanup = () => {
      const c = st.current; if (!c) return;
      clearTimeout(c.timer); c.li.classList.remove("drag-src"); c.target?.classList.remove("drop-on");
      if (c.ghost) { const g = c.ghost; g.classList.add("drag-drop"); setTimeout(() => g.remove(), 260); }
      st.current = null;
      window.removeEventListener("pointermove", onMoveEv); window.removeEventListener("pointerup", onUp); window.removeEventListener("pointercancel", cleanup);
    };
    const begin = () => {
      const c = st.current; if (!c) return;
      const r = c.li.getBoundingClientRect(), g = c.li.cloneNode(true) as HTMLElement;
      g.classList.add("drag-ghost"); g.removeAttribute("data-sid"); Object.assign(g.style, { viewTransitionName: "none",  left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px` });
      document.body.appendChild(g); c.ghost = g; c.li.classList.add("drag-src"); buzz(10);
    };
    const onMoveEv = (ev: PointerEvent) => {
      const c = st.current; if (!c) return;
      if (!c.ghost) { if (Math.hypot(ev.clientX - c.x0, ev.clientY - c.y0) > 8) cleanup(); return; }
      ev.preventDefault();
      c.ghost.style.transform = `translate(${(ev.clientX - c.x0) * 0.15}px, ${ev.clientY - c.y0}px) rotate(-1.5deg) scale(1.03)`;
      const over = (document.elementFromPoint(ev.clientX, ev.clientY) as HTMLElement | null)?.closest<HTMLElement>("li[data-sid]") ?? null;
      const ok = over && over !== c.li && over.dataset.date! >= today ? over : null;
      if (ok !== c.target) { c.target?.classList.remove("drop-on"); ok?.classList.add("drop-on"); c.target = ok; if (ok) buzz(6); }
    };
    const onUp = () => {
      const c = st.current; if (!c) return;
      const tgt = c.target ? sessions.find((x) => String(x.id) === c.target!.dataset.sid) : null;
      cleanup();
      if (tgt && tgt.date !== s.date) onMove(s, tgt);
    };
    st.current = { s, li, ghost: null, x0: e.clientX, y0: e.clientY, timer: window.setTimeout(begin, e.pointerType === "mouse" ? 150 : 380), target: null };
    window.addEventListener("pointermove", onMoveEv, { passive: false }); window.addEventListener("pointerup", onUp); window.addEventListener("pointercancel", cleanup);
  };
}

function WeekList({ sessions, weeks, today, doneByWeek, onStatus, targets, onWhere, onMove, actions, onChanged }: { sessions: Session[]; weeks: PlanWeek[]; today: string; doneByWeek: Record<string, number>; onStatus: (s: Session, st: string) => void; targets?: Targets; onWhere: (s: Session) => void; onMove: (a: Session, b: Session) => void; actions: ReturnType<typeof planActions>; onChanged: () => Promise<unknown> }) {
  const drag = useDragMove(sessions, today, onMove);
  // Toucher une séance ouvre sa fiche (par-dessus la liste).
  const sheet = useFiche<Session>();
  const cur = monday(today);
  const groups = useMemo(() => {
    const m = new Map<string, Session[]>();
    for (const s of sessions) { const k = monday(s.date); m.set(k, [...(m.get(k) ?? []), s]); }
    return [...m.entries()];
  }, [sessions]);
  const [open, setOpen] = useState<Set<string>>(() => new Set([cur, groups.find(([k]) => k > cur)?.[0] ?? ""]));
  const toggle = (k: string) => setOpen((o) => { const n = new Set(o); if (n.has(k)) n.delete(k); else n.add(k); return n; });

  return (
    <div>
      {groups.map(([wk, list]) => {
        const meta = weeks.find((w) => w.monday === wk);
        const minutes = meta?.minutes ?? list.filter((s) => s.status !== "skipped").reduce((t, s) => t + s.duration_min, 0);
        const gain = meta?.gainM ?? list.reduce((t, s) => t + (s.gain_m ?? 0), 0);
        const isOpen = open.has(wk);
        const n = weeks.findIndex((w) => w.monday === wk);
        // Avancement de la semaine : séances faites sur séances prévues (hors courses et séances sautées).
        const counted = list.filter((s) => s.template !== "race" && s.status !== "skipped");
        const done = counted.filter((s) => s.status === "done").length;
        const complete = counted.length > 0 && done === counted.length;
        return (
          <div key={wk} className={`wk ${wk === cur ? "is-cur" : ""} ${wk < cur ? "is-past" : ""} ${complete ? "is-complete" : ""}`}>
            <button className="week-head" onClick={() => toggle(wk)} aria-expanded={isOpen}>
              <span className="wk-dot" style={{ background: PHASE_COLOR[meta?.phase ?? list[0].phase] ?? "var(--chart-bar-2)" }} />
              <span style={{ minWidth: 0 }}>
                <b>{n >= 0 ? `Semaine ${n + 1} · ` : ""}{wk === cur ? "Cette semaine" : `du ${dayLabel(wk, { day: "numeric", month: "long" })}`}</b>
                <span className="small muted wk-focus">{meta?.phase ?? list[0].phase}{meta ? ` — ${meta.focus}` : ""}</span>
              </span>
              <span className="small mono muted wk-sum">{fmtDur(minutes)}{gain ? ` · ${fmtNum(gain)} m` : ""}{doneByWeek[wk] ? ` · fait ${fmtDur(doneByWeek[wk])}` : ""}</span>
              <span className={`chev ${isOpen ? "on" : ""}`} aria-hidden="true">›</span>
              {counted.length > 0 && wk <= cur && (
                <span className="wk-prog" role="img" aria-label={`${done} séance${done > 1 ? "s" : ""} faite${done > 1 ? "s" : ""} sur ${counted.length}`}>
                  <i style={{ ["--p" as string]: done / counted.length }} />
                  {complete && <span className="wk-done">Semaine bouclée<span className="burst" aria-hidden="true">{Array.from({ length: 8 }, (_, k) => <i key={k} style={{ ["--a" as string]: `${k * 45}deg` }} />)}</span></span>}
                </span>
              )}
            </button>
            {isOpen && (
              <ul className="list">
                {list.map((s) => (
                  <li key={s.id} data-sid={s.id} data-date={s.date} style={{ viewTransitionName: `sess-${s.id}` }} className={`item ${s.date === today ? "today" : ""} is-${s.status} ${s.template === "race" ? "is-race" : ""} ${movable(s, today) ? "is-movable" : ""}`}>
                    <div className="date" onPointerDown={drag(s)} title={movable(s, today) ? "Maintiens pour déplacer la séance" : undefined}><small>{shortDay(s.date)}</small><b>{dayNum(s.date)}</b></div>
                    <button className="sess-open" onClick={(e) => { const li = e.currentTarget.closest("li"); if (s.template === "race" && s.date <= today) openPanel({ kind: "race", date: s.date }, li); else sheet.open(s, li); }} style={{ all: "unset", cursor: "pointer", minWidth: 0 }}
                      aria-haspopup="dialog">
                      <div className="t">{s.template === "race" ? "⚑ " : ""}{s.title}{s.template === "race" && s.date <= today && <span className="chip ember race-db">Débrief</span>}</div>
                      <div className="s">
                        {fmtDur(s.duration_min)}{s.gain_m ? ` · ${fmtNum(s.gain_m)} m D+` : ""}{s.template !== "race" ? ` · effort ${s.rpe_target}/10` : ""}
                        {s.status === "done" && s.a_duration ? ` — réalisé ${fmtDur(s.a_duration)}${s.a_distance ? `, ${fmtKm(s.a_distance)} km` : ""}` : ""}
                      </div>
                      {s.review && <ReviewLine r={s.review} />}
                    </button>
                    <div className="item-actions">
                      {s.template !== "race" && <StatusChip status={s.status} />}
                      {s.template !== "race" && s.date >= today && (s.status === "planned" || s.status === "adapted") && (
                        <>
                          <button className="iconbtn" title="Marquer comme faite" aria-label="Marquer comme faite" onClick={() => onStatus(s, "done")}><IconCheck /></button>
                          <button className="iconbtn" title="Sauter" aria-label="Sauter cette séance" onClick={() => onStatus(s, "skipped")}><IconSkip /></button>
                        </>
                      )}
                      {(s.status === "skipped" || (s.status === "done" && !s.activity_id)) && (
                        <button className="iconbtn" title="Rétablir" aria-label="Rétablir la séance" onClick={() => onStatus(s, "planned")}><IconUndo /></button>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        );
      })}
      <Fiche ctl={sheet} kind="day">
        {sheet.value && <DaySheet date={sheet.value.date} focus={sheet.value.id} today={today} targets={targets} actions={actions} onWhere={onWhere} onChanged={onChanged} close={sheet.close} />}
      </Fiche>
    </div>
  );
}

// ---------- Choix de la course ----------
const FORMATS = [
  { label: "Trail court", km: 20, d: 900 },
  { label: "Trail", km: 35, d: 1800 },
  { label: "Marathon trail", km: 45, d: 2500 },
  { label: "Ultra", km: 80, d: 4500 },
  { label: "Ultra XL", km: 120, d: 7000 },
];

function RaceForm({ goal, today, refine = false, onSaved, onCancel }: { goal: View["goal"]; today: string; refine?: boolean; onSaved: (m: string) => Promise<void>; onCancel?: () => void }) {
  const upcoming = goal && goal.date > today ? goal : null;
  const [g, setG] = useState({ name: upcoming?.name ?? "", date: upcoming?.date ?? "", distanceKm: upcoming?.distance_km?.toString().replace(".", ",") ?? "", gainM: upcoming?.gain_m?.toString() ?? "" });
  const a0 = upcoming?.anchor ?? null;
  // Repères facultatifs du temps de course (voir engine/race-anchor).
  const [an, setAn] = useState({
    terrain: (a0?.terrain ?? "mixte") as Terrain,
    refKm: a0?.ref ? String(a0.ref.km).replace(".", ",") : "", refGain: a0?.ref ? String(a0.ref.gain) : "", refTime: a0?.ref ? durationText(a0.ref.min) : "",
    winner: a0?.winnerMin ? durationText(a0.winnerMin) : "",
  });
  const refRef = useRef<HTMLDetailsElement>(null);
  useEffect(() => { if (refine && refRef.current) { refRef.current.open = true; refRef.current.scrollIntoView({ block: "center", behavior: "smooth" }); } }, [refine]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const min = (() => { const d = new Date(`${localToday()}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + 1); return d.toISOString().slice(0, 10); })();
  const max = (() => { const d = new Date(`${localToday()}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + 395); return d.toISOString().slice(0, 10); })();

  async function submit(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setErr(null);
    const refMin = parseDuration(an.refTime), winnerMin = parseDuration(an.winner);
    const refKm = Number(an.refKm.replace(",", ".")), refGain = Number(an.refGain || 0);
    const partial = !!(an.refKm || an.refTime) && !(refKm > 0 && refMin);
    if (partial) { setErr("Pour ton résultat de référence, indique au moins la distance et le temps (par exemple 4h05)."); setBusy(false); return; }
    if (an.winner && !winnerMin) { setErr("Temps du vainqueur illisible : écris-le par exemple 6h42."); setBusy(false); return; }
    const anchor = { terrain: an.terrain, winnerMin, ref: refKm > 0 && refMin ? { km: refKm, gain: refGain, min: refMin } : null };
    try { await api("/api/goal", { method: "PUT", body: { ...g, anchor } }); await onSaved("Ton plan jusqu’au jour J est prêt."); }
    catch (e2) { setErr(e2 instanceof Error ? e2.message : "Erreur"); setBusy(false); }
  }
  async function remove() {
    if (!confirm("Retirer cette course ? Le planning repassera en entretien.")) return;
    setBusy(true);
    try { await api("/api/goal", { method: "DELETE" }); await onSaved("Course retirée."); }
    catch (e2) { setErr(e2 instanceof Error ? e2.message : "Erreur"); setBusy(false); }
  }

  return (
    <section className="card race-form">
      <div className="row between">
        <div><span className="eyebrow">Étape 1</span><h2 style={{ marginTop: 4, fontSize: 26, letterSpacing: "-.03em" }}>{upcoming ? "Modifier ma course" : "Choisis ta course"}</h2></div>
        {onCancel && <button className="link small" onClick={onCancel}>Annuler</button>}
      </div>
      <p className="soft" style={{ margin: 0, maxWidth: "62ch" }}>
        Trail Pilot construit ton plan jusqu’au jour J à partir de ta charge actuelle, avec un objectif : que tu termines la course.
        Il te dit aussi si l’objectif est réaliste dans le temps qu’il reste.
      </p>
      <div className="formats" role="group" aria-label="Formats types">
        {FORMATS.map((f) => (
          <button key={f.label} type="button" className={`format ${Number(g.distanceKm.replace(",", ".")) === f.km && Number(g.gainM) === f.d ? "on" : ""}`}
            onClick={() => setG({ ...g, distanceKm: String(f.km), gainM: String(f.d), name: g.name || f.label })}>
            <b>{f.label}</b><small>{f.km} km · {fmtNum(f.d)} m</small>
          </button>
        ))}
      </div>
      <form className="form" onSubmit={submit}>
        <label className="field">Nom de la course<input value={g.name} onChange={(e) => setG({ ...g, name: e.target.value })} placeholder="Trail des Templiers" required maxLength={100} /></label>
        <div className="fields f3">
          <label className="field">Date<input type="date" value={g.date} min={min} max={max} onChange={(e) => setG({ ...g, date: e.target.value })} required /></label>
          <label className="field">Distance (km)<input inputMode="decimal" value={g.distanceKm} onChange={(e) => setG({ ...g, distanceKm: e.target.value })} placeholder="45" required /></label>
          <label className="field">D+ (m)<input inputMode="numeric" value={g.gainM} onChange={(e) => setG({ ...g, gainM: e.target.value })} placeholder="2500" required /></label>
        </div>
        <details className="race-anchor" ref={refRef} open={!!a0}>
          <summary>Affiner le temps estimé <span className="muted small">facultatif</span></summary>
          <p className="muted small" style={{ margin: 0 }}>
            Sans ces repères, le temps vient de ta VO2max, qui ne voit ni la technique, ni les descentes, ni ta gestion de course.
            Un vrai résultat et le temps du vainqueur rapprochent l’estimation de ce que prévoient les outils de suivi en course.
          </p>
          <fieldset className="field">
            <legend>Terrain de la course</legend>
            <div className="picks p4" role="radiogroup" aria-label="Terrain de la course">
              {(Object.keys(TERRAIN_LABEL) as Terrain[]).map((k) => (
                <label key={k} className={an.terrain === k ? "on" : ""}><input type="radio" name="terrain" value={k} checked={an.terrain === k} onChange={() => setAn({ ...an, terrain: k })} />{TERRAIN_LABEL[k][0].toUpperCase() + TERRAIN_LABEL[k].slice(1)}</label>
              ))}
            </div>
          </fieldset>
          <fieldset className="field">
            <legend>Un de tes résultats récents en trail</legend>
            <div className="fields f3">
              <label className="field">Distance (km)<input inputMode="decimal" value={an.refKm} onChange={(e) => setAn({ ...an, refKm: e.target.value })} placeholder="30" /></label>
              <label className="field">D+ (m)<input inputMode="numeric" value={an.refGain} onChange={(e) => setAn({ ...an, refGain: e.target.value })} placeholder="1500" /></label>
              <label className="field">Ton temps<input value={an.refTime} onChange={(e) => setAn({ ...an, refTime: e.target.value })} placeholder="4h05" /></label>
            </div>
            <small className="muted">Le plus proche possible de la course visée, en distance et en terrain, et de moins d’un an.</small>
          </fieldset>
          <label className="field">Temps du vainqueur de l’édition précédente
            <input value={an.winner} onChange={(e) => setAn({ ...an, winner: e.target.value })} placeholder="6h42" />
            <small className="muted">Sur le site de la course ou dans les résultats LiveTrail : il mesure la difficulté réelle du parcours (il remplace alors le choix du terrain).</small>
          </label>
        </details>
        {err && <p className="note err" role="alert">{err}</p>}
        <div className="row">
          <button className="btn" type="submit" disabled={busy}>{busy ? "Calcul du plan…" : upcoming ? "Recalculer mon plan" : "Créer mon plan"}</button>
          {upcoming && <button type="button" className="btn danger" onClick={remove} disabled={busy}>Retirer la course</button>}
        </div>
      </form>
    </section>
  );
}

/** Séance validée : une coche part de la ligne et rejoint la barre d’avancement de sa semaine, qui s’illumine. */
function flyCheck(id: number): Promise<void> {
  const li = document.querySelector<HTMLElement>(`li[data-sid="${id}"]`);
  const bar = li?.closest(".wk")?.querySelector<HTMLElement>(".wk-prog > i");
  if (!li || !bar || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return Promise.resolve();
  const from = (li.querySelector(".item-actions") ?? li).getBoundingClientRect(), to = bar.getBoundingClientRect();
  const x0 = from.left + from.width / 2, y0 = from.top + from.height / 2;
  const x1 = to.left + to.width * Math.min(1, Number(getComputedStyle(bar).getPropertyValue("--p") || 0) + 0.08), y1 = to.top + to.height / 2;
  const dot = document.createElement("i");
  dot.className = "fly-check"; dot.textContent = "✓";
  document.body.appendChild(dot);
  const anim = dot.animate([
    { transform: `translate(${x0}px, ${y0}px) scale(.4)`, opacity: 0 },
    { transform: `translate(${x0}px, ${y0 - 26}px) scale(1.25)`, opacity: 1, offset: 0.22 },
    { transform: `translate(${(x0 + x1) / 2}px, ${Math.min(y0, y1) - 40}px) scale(1)`, opacity: 1, offset: 0.6 },
    { transform: `translate(${x1}px, ${y1}px) scale(.35)`, opacity: 0.9 },
  ], { duration: 720, easing: "cubic-bezier(.4, 0, .2, 1)", fill: "forwards" });
  return anim.finished.then(() => {
    dot.remove();
    bar.parentElement?.classList.add("is-hit");
    setTimeout(() => bar.parentElement?.classList.remove("is-hit"), 900);
  }).catch(() => dot.remove());
}

/** Prévu / réalisé, en une ligne : verdict, durée et part du temps dans la zone visée. */
export function ReviewLine({ r }: { r: Review }) {
  const tone = r.verdict === "tenue" ? "ok" : r.verdict === "intense" ? "bad" : "lite";
  return (
    <div className={`review r-${tone}`}>
      <b>{r.label}</b>
      <span>durée {r.dur} %{r.gain != null ? ` · D+ ${r.gain} %` : ""}</span>
      {r.inZone != null && (
        <i className="review-bar" role="img" aria-label={`${r.below} % sous la zone, ${r.inZone} % dans la zone, ${r.above} % au-dessus`}>
          <i className="rb-below" style={{ flexGrow: r.below ?? 0 }} /><i className="rb-in" style={{ flexGrow: r.inZone }} /><i className="rb-above" style={{ flexGrow: r.above ?? 0 }} />
        </i>
      )}
    </div>
  );
}

const ABS_LABEL: Record<Absence["kind"], string> = { malade: "Malade", blesse: "Blessé", deplacement: "En déplacement" };
const ABS_HOW: Record<Absence["kind"], string> = {
  malade: "Pas de séance pendant la période, puis 7 jours de reprise : volume réduit d’un tiers, sans intensité.",
  blesse: "Pendant la période : repos, ou du sport sans impact si tu le peux. Ensuite, une reprise en marche-course par étapes : après chaque séance, ta note de douleur décide si tu avances. Si la douleur persiste, consulte.",
  deplacement: "Un footing court, si possible, à la place de chaque séance. Rien à rattraper au retour.",
};

function AbsenceBanner({ a, today, onEdit, onCancel, onChecked, toast }: { a: Absence | null; today: string; onEdit: () => void; onCancel: () => void; onChecked: () => Promise<void>; toast: (m: string) => void }) {
  if (!a) return null;
  const range = `${dayLabel(a.start, { day: "numeric", month: "short" })} → ${dayLabel(a.end, { day: "numeric", month: "short" })}`;
  const back = a.kind === "blesse" && a.end < today && a.ret;
  return (
    <div className={`banner absence ${back ? "injury" : ""}`} style={{ marginBottom: 14 }}>
      <div>
        <b>Imprévu : {ABS_LABEL[a.kind].toLowerCase()} · {range}</b>
        {back ? <ReturnSteps a={a} today={today} onChecked={onChecked} toast={toast} />
          : <div className="small muted">{a.end < today ? "Période terminée, la reprise progressive est en cours. " : ""}{a.kind === "blesse" && a.cross ? "Sport sans impact à la place des séances pendant la période, puis reprise en marche-course par étapes." : ABS_HOW[a.kind]}</div>}
      </div>
      <div className="row"><button className="btn ghost sm" onClick={onEdit}>Modifier</button><button className="btn ghost sm" onClick={onCancel}>Annuler</button></div>
    </div>
  );
}

const STEP_LABELS = ["1 min de course, 2 min de marche", "2 min de course, 1 min de marche", "4 min de course, 1 min de marche", "8 min de course, 1 min de marche", "20 min de course continue", "30 min de course continue"];

/** Reprise après blessure : étapes de marche-course, et la note de douleur après chaque séance. */
function ReturnSteps({ a, today, onChecked, toast }: { a: Absence; today: string; onChecked: () => Promise<void>; toast: (m: string) => void }) {
  const r = a.ret!;
  const [pain, setPain] = useState<number | null>(r.last?.date === today ? r.last.pain : null);
  const [busy, setBusy] = useState(false);
  const cur = Math.min(r.stage, STEP_LABELS.length - 1);
  async function save() {
    if (pain == null) return;
    setBusy(true);
    try {
      await api("/api/absence", { method: "PUT", body: { pain, today } });
      await onChecked();
      toast(pain <= 3 ? "Noté : prochaine séance à l’étape suivante." : pain <= 5 ? "Noté : tu refais cette étape à la prochaine séance." : "Noté : on recule d’une étape. Si la douleur reste vive, consulte un professionnel de santé.");
    } catch (e) { toast(e instanceof Error ? e.message : "Erreur"); }
    finally { setBusy(false); }
  }
  return (
    <div className="ret">
      <ol className="ret-steps" aria-label={`Reprise en marche-course : étape ${cur + 1} sur ${STEP_LABELS.length}`}>
        {STEP_LABELS.map((l, i) => <li key={l} className={i < r.stage ? "done" : i === r.stage ? "now" : ""} title={l} style={{ ["--i" as string]: i }}><span>{i + 1}</span></li>)}
      </ol>
      <p className="small">{r.done ? "Étapes de reprise passées : le plan normal reprend, sans brûler les étapes." : <>Prochaine séance : <b>étape {r.stage + 1}</b>, {STEP_LABELS[r.stage]}.{r.hold ? " Ta dernière note demandait de la refaire." : ""}</>}</p>
      {r.consult && <p className="small ret-warn" role="alert">La douleur revient ou reste forte : fais le point avec un médecin ou un kiné avant d’aller plus loin.</p>}
      {!r.done && (
        <div className="ret-check">
          <span className="small">Après ta dernière séance de reprise, ta douleur (pendant et ce matin) :</span>
          <div className="ret-scale" role="radiogroup" aria-label="Douleur de 0 à 10">
            {Array.from({ length: 11 }, (_, i) => (
              <button type="button" key={i} role="radio" aria-checked={pain === i} className={`${pain === i ? "on" : ""} ${i <= 3 ? "g" : i <= 5 ? "m" : "h"}`} onClick={() => setPain(i)}><span>{i}</span></button>
            ))}
          </div>
          <button className="btn sm" disabled={pain == null || busy} onClick={save}>{busy ? "Mise à jour…" : r.last?.date === today ? "Modifier ma note" : "Noter"}</button>
        </div>
      )}
    </div>
  );
}

/** Ce que le plan a appris du prévu / réalisé, et ce qui a été ajusté. */
function LearningCard({ l, onToggle }: { l?: View["learning"]; onToggle: (off: boolean) => void }) {
  if (!l || !l.items.length) return null;
  const changes = l.items.some((i) => i.changes);
  return (
    <div className={`banner learn ${changes && !l.off ? "on" : ""}`} style={{ marginBottom: 14 }}>
      <div>
        <b>{changes ? (l.off ? "Ajustements proposés (désactivés)" : "Plan ajusté d’après tes dernières séances") : "Ce que disent tes dernières séances"}</b>
        <ul className="learn-list">{l.items.map((i) => <li key={i.kind} className={i.changes ? "chg" : ""}>{i.text}</li>)}</ul>
      </div>
      {changes && <div className="row"><button className="btn ghost sm" onClick={() => onToggle(!l.off)}>{l.off ? "Réactiver les ajustements" : "Garder le plan d’origine"}</button></div>}
    </div>
  );
}

function AbsenceSheet({ a, today, consent: had, onClose, onSaved }: { a: Absence | null; today: string; consent: boolean; onClose: () => void; onSaved: (msg: string) => Promise<void> }) {
  const [kind, setKind] = useState<Absence["kind"]>(a?.kind ?? "malade");
  const [start, setStart] = useState(a?.start ?? today);
  const [end, setEnd] = useState(a?.end ?? addDaysClient(today, 3));
  const [pain, setPain] = useState<number>(a?.pain ?? 4);
  const [zone, setZone] = useState<string | null>(a?.zone ?? null);
  const [cross, setCross] = useState(a?.cross ?? true);
  const [consent, setConsent] = useState(had);
  const [busy, setBusy] = useState(false), [err, setErr] = useState<string | null>(null);
  async function submit(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setErr(null);
    const injury = kind === "blesse" ? { pain, cross, zone: consent ? zone : null, healthConsent: consent && !had } : {};
    try { await api("/api/absence", { method: "POST", body: { kind, start, end, today, ...injury } }); await onSaved("Plan réorganisé autour de ton imprévu."); }
    catch (e2) { setErr(e2 instanceof Error ? e2.message : "Erreur"); setBusy(false); }
  }
  // Rendue dans <body> : au-dessus de la barre du bas, même quand la fiche est haute (mode blessure).
  return createPortal(
    <div className="sheet-back" role="dialog" aria-modal="true" aria-labelledby="abs-title" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <form className="sheet form" onSubmit={submit}>
        <div className="sheet-grab" aria-hidden="true" />
        <div className="card-head"><h2 id="abs-title">Un imprévu ?</h2><button type="button" className="link small" onClick={onClose}>Fermer</button></div>
        <div className="picks" role="radiogroup" aria-label="Motif">
          {(Object.keys(ABS_LABEL) as Absence["kind"][]).map((k) => (
            <label key={k} className={kind === k ? "on" : ""}><input type="radio" name="kind" value={k} checked={kind === k} onChange={() => setKind(k)} /><span>{ABS_LABEL[k]}</span></label>
          ))}
        </div>
        <p className="muted small" style={{ margin: 0 }}>{ABS_HOW[kind]}</p>
        <div className="fields">
          <label className="field">Du<input type="date" value={start} onChange={(e) => setStart(e.target.value)} required /></label>
          <label className="field">Au (inclus)<input type="date" value={end} min={start} onChange={(e) => setEnd(e.target.value)} required /></label>
        </div>
        {kind === "blesse" && (
          <div className="inj">
            <div className="field inj-pain">
              <span id="inj-pain-l">Douleur aujourd’hui : <b className="mono">{pain}/10</b></span>
              <input type="range" min={0} max={10} step={1} value={pain} onChange={(e) => setPain(Number(e.target.value))} aria-labelledby="inj-pain-l" aria-valuetext={`${pain} sur 10`} />
            </div>
            {pain >= 7 && <p className="small ret-warn" role="alert">Douleur forte : fais-toi examiner avant de reprendre, surtout en cas de gonflement, de boiterie ou de douleur la nuit.</p>}
            {!had && (
              <label className="consent">
                <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
                <span>J’accepte que Trail Pilot enregistre où j’ai mal pour choisir le sport de remplacement. Je peux retirer cet accord et effacer ces données à tout moment dans Compte.</span>
              </label>
            )}
            {consent && (
              <>
                <small>Où ? (facultatif)</small>
                <div className="zchips">
                  {Object.entries(ZONES).map(([k, label]) => (
                    <button type="button" key={k} className={zone === k ? "on" : ""} aria-pressed={zone === k} onClick={() => setZone(zone === k ? null : k)}><span>{label}</span></button>
                  ))}
                </div>
              </>
            )}
            <label className="consent">
              <input type="checkbox" checked={cross} onChange={(e) => setCross(e.target.checked)} />
              <span>Je peux faire du sport sans impact pendant la période (vélo, natation, aquajogging…), tant qu’il ne réveille pas la douleur.</span>
            </label>
          </div>
        )}
        {err && <p className="err" role="alert">{err}</p>}
        <button className="btn" type="submit" disabled={busy}>{busy ? "Réorganisation…" : "Réorganiser mon plan"}</button>
      </form>
    </div>, document.body);
}
const addDaysClient = (d: string, n: number) => { const x = new Date(`${d}T12:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };

