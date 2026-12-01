"use client";

import Fold from "./Fold";
import AppearancePicker, { TintPicker, AutoPicker, HapticsPicker } from "@/components/AppearancePicker";
import Feedback from "./Feedback";
import { useEffect, useState } from "react";
import type { Ctx } from "./AppShell";
import { api, DAYS } from "./client";
import { HomeCard, ShoesCard } from "./Gear";

export default function Account({ me, refresh, toast, go }: Ctx) {
  return (
    <>
      <header className="head"><div><span className="eyebrow">{me.user.email}</span><h1>Compte</h1></div><a className="btn ghost sm" href="/api/auth/logout">Se déconnecter</a></header>
      <div className="grid g2 folds">
        <RaceCard me={me} go={go} />
        <ProfileCard me={me} refresh={refresh} toast={toast} />
        <ShoesCard toast={toast} />
        <HomeCard toast={toast} />
        <Feedback toast={toast} page="compte" />
        <ReminderCard me={me} refresh={refresh} toast={toast} />
        <CalendarCard toast={toast} />
        <ShareCard toast={toast} />
        <StravaCard me={me} refresh={refresh} toast={toast} />
        <StatusCard />
        <Fold id="acc-appearance" title="Apparence" defaultOpen>
          <p className="soft small" style={{ margin: 0 }}>Jour, Nuit, Verre, Topo ou Frontale. Le bouton en haut de l’écran passe aussi de l’une à l’autre.</p>
          <AppearancePicker />
          <AutoPicker />
          <TintPicker />
          <HapticsPicker />
        </Fold>
        <EmailCard me={me} toast={toast} />
        <HealthCard me={me} refresh={refresh} toast={toast} />
        <DataCard toast={toast} />
      </div>
    </>
  );
}

type P = Pick<Ctx, "me" | "refresh" | "toast">;

interface SvcState { key: string; label: string; use: string; configured: boolean; linked: boolean | null; lastOk: number | null; lastFail: number | null; error: string | null }
const ago = (t: number, now: number) => {
  const m = Math.max(0, Math.round((now - t) / 60000));
  if (m < 1) return "à l’instant";
  if (m < 60) return `il y a ${m} min`;
  const h = Math.round(m / 60);
  if (h < 48) return `il y a ${h} h`;
  return `il y a ${Math.round(h / 24)} j`;
};
/** Un état lisible par service : activé ou non, relié ou non, dernière réussite, panne en cours. */
function svcLine(s: SvcState, now: number): { tone: "ok" | "danger" | "lite" | "dim"; label: string; detail: string | null } {
  if (!s.configured) return { tone: "dim", label: "Pas activé sur le site", detail: null };
  if (s.linked === false) return { tone: "dim", label: "Non relié", detail: s.key === "push" ? "Active le rappel du check-in pour recevoir les notifications sur cet appareil." : null };
  if (s.lastFail && (!s.lastOk || s.lastFail > s.lastOk)) return { tone: "danger", label: `En panne depuis ${ago(s.lastFail, now).replace("il y a ", "")}`, detail: `${s.error ?? "Erreur"}${s.lastOk ? ` · dernière réussite ${ago(s.lastOk, now)}` : ""}` };
  if (s.lastOk) return { tone: "ok", label: "Fonctionne", detail: `Dernière réussite ${ago(s.lastOk, now)}` };
  return { tone: "lite", label: "Pas encore utilisé", detail: null };
}

function StatusCard() {
  const [d, setD] = useState<{ services: SvcState[]; now: number } | null>(null);
  const [err, setErr] = useState(false);
  const load = () => { setErr(false); api<{ services: SvcState[]; now: number }>("/api/status").then(setD).catch(() => setErr(true)); };
  useEffect(load, []);
  const lines = d?.services.map((s) => ({ s, l: svcLine(s, d.now) })) ?? [];
  const down = lines.filter((x) => x.l.tone === "danger").length;
  return (
    <Fold id="acc-status" title="État des connexions" aside={d ? <span className={`chip ${down ? "danger" : "ok"}`}><span className="dot" />{down ? `${down} en panne` : "Tout va bien"}</span> : null}>
      <p className="soft small" style={{ margin: 0 }}>Les services extérieurs dont dépend l’appli. Si quelque chose ne marche pas, c’est ici que tu le vois en premier.</p>
      {err && <p className="small" style={{ margin: 0 }}>Impossible de lire l’état. <button className="link small" onClick={load}>Réessayer</button></p>}
      {!d && !err && <p className="muted small" style={{ margin: 0 }}>Chargement…</p>}
      {d && (
        <ul className="svc-list">
          {lines.map(({ s, l }) => (
            <li key={s.key} className={`svc ${l.tone}`}>
              <div className="svc-top"><b>{s.label}</b><span className={`chip ${l.tone}`}><span className="dot" />{l.label}</span></div>
              <span className="muted small">{l.detail ?? s.use}</span>
            </li>
          ))}
        </ul>
      )}
      {d && <button className="btn ghost sm" onClick={load} style={{ justifySelf: "start" }}>Actualiser</button>}
    </Fold>
  );
}

function useSubmit(toast: Ctx["toast"]) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const run = async (fn: () => Promise<unknown>, ok: string) => {
    setBusy(true); setErr(null);
    try { await fn(); toast(ok); } catch (e) { setErr(e instanceof Error ? e.message : "Erreur"); } finally { setBusy(false); }
  };
  return { busy, err, run };
}

function RaceCard({ me, go }: Pick<Ctx, "me" | "go">) {
  const g = me.goal;
  return (
    <Fold id="acc-goal" title="Ma course" defaultOpen aside={<>{g && <span className="chip ember">{g.daysToGoal! > 0 ? `J-${g.daysToGoal}` : "Jour J"}</span>}</>}>
      {g ? (
        <p className="soft" style={{ margin: 0 }}><b style={{ color: "var(--snow)" }}>{g.name}</b>, le {new Date(`${g.date}T12:00:00`).toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric" })}{g.distance_km ? ` · ${String(g.distance_km).replace(".", ",")} km` : ""}{g.gain_m ? ` · ${g.gain_m} m D+` : ""}.</p>
      ) : (
        <p className="soft" style={{ margin: 0 }}>Aucune course choisie. Choisis-en une pour obtenir un plan d’entraînement jusqu’au jour J.</p>
      )}
      <button className="btn ghost" style={{ justifySelf: "start" }} onClick={() => go("plan")}>{g ? "Voir mon plan" : "Choisir ma course"}</button>
    </Fold>
  );
}

function ProfileCard({ me, refresh, toast }: P) {
  const p = me.profile;
  const [f, setF] = useState({ name: me.user.name ?? "", level: p.level, daysPerWeek: p.days_per_week, longDay: p.long_day, maxWeeklyMinutes: p.max_weekly_minutes?.toString() ?? "", hrMax: p.hr_max?.toString() ?? "", hrRest: p.hr_rest?.toString() ?? "", vo2Watch: p.vo2_watch?.toString().replace(".", ",") ?? "", weightKg: p.weight_kg?.toString().replace(".", ",") ?? "" });
  const { busy, err, run } = useSubmit(toast);
  return (
    <Fold id="acc-profile" title="Profil d’entraînement">
      <form className="form" onSubmit={(e) => { e.preventDefault(); run(async () => { await api("/api/profile", { method: "PUT", body: { ...f, vo2Watch: f.vo2Watch.replace(",", "."), weightKg: f.weightKg.replace(",", ".") } }); await refresh(); }, "Profil enregistré, planning recalculé."); }}>
        <div className="fields">
          <label className="field">Prénom<input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} maxLength={80} /></label>
          <label className="field">Niveau
            <select value={f.level} onChange={(e) => setF({ ...f, level: e.target.value as typeof f.level })}>
              <option value="debutant">Je débute</option><option value="regulier">Régulier</option><option value="confirme">Confirmé</option>
            </select>
          </label>
          <label className="field">Séances par semaine
            <select value={f.daysPerWeek} onChange={(e) => setF({ ...f, daysPerWeek: Number(e.target.value) })}>{[2, 3, 4, 5, 6, 7].map((n) => <option key={n} value={n}>{n}</option>)}</select>
          </label>
          <label className="field">Sortie longue le
            <select value={f.longDay} onChange={(e) => setF({ ...f, longDay: Number(e.target.value) })}>{DAYS.map((d, i) => <option key={d} value={i}>{d}</option>)}</select>
          </label>
          <label className="field">FC max<input inputMode="numeric" value={f.hrMax} onChange={(e) => setF({ ...f, hrMax: e.target.value })} placeholder="188" /><small>Pour estimer l’effort sans ressenti</small></label>
          <label className="field">FC repos<input inputMode="numeric" value={f.hrRest} onChange={(e) => setF({ ...f, hrRest: e.target.value })} placeholder="50" /></label>
          <label className="field">VO2max de ta montre<input inputMode="decimal" value={f.vo2Watch} onChange={(e) => setF({ ...f, vo2Watch: e.target.value })} placeholder="Facultatif" /><small>Si renseignée, elle sert à calculer tes allures</small></label>
          <label className="field">Poids (kg)<input inputMode="decimal" value={f.weightKg} onChange={(e) => setF({ ...f, weightKg: e.target.value })} placeholder="Facultatif" /><small>Seulement pour tes quantités de glucides et de protéines : pas d’IMC, pas de suivi</small></label>
        </div>
        <label className="field">Temps max par semaine (min)<input inputMode="numeric" value={f.maxWeeklyMinutes} onChange={(e) => setF({ ...f, maxWeeklyMinutes: e.target.value })} placeholder="Sans limite" /></label>
        {err && <p className="note err">{err}</p>}
        <button className="btn" type="submit" disabled={busy}>Enregistrer</button>
      </form>
    </Fold>
  );
}

function StravaCard({ me, refresh, toast }: P) {
  const s = me.strava;
  const { busy, err, run } = useSubmit(toast);
  return (
    <Fold id="acc-strava" title="Strava" aside={<><span className={`chip ${s.connected ? "ok" : "dim"}`}><span className="dot" />{s.connected ? "Connecté" : "Non connecté"}</span></>}>
      {!s.configured ? (
        <p className="muted" style={{ margin: 0 }}>La connexion Strava n’est pas encore activée sur le site.</p>
      ) : s.connected ? (
        <>
          <p className="soft" style={{ margin: 0 }}>Compte {s.athleteName ?? "Strava"}. {s.lastSyncAt ? `Dernière synchro le ${new Date(s.lastSyncAt).toLocaleString("fr-FR", { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" })}.` : ""} Les nouvelles activités arrivent automatiquement.</p>
          {s.lastError && <p className="note err">{s.lastError}</p>}
          {err && <p className="note err">{err}</p>}
          <div className="row">
            <button className="btn ghost" disabled={busy} onClick={() => run(async () => { await api("/api/strava/sync", { method: "POST" }); await refresh(); }, "Synchronisation terminée.")}>Synchroniser</button>
            <button className="btn danger" disabled={busy} onClick={() => { if (confirm("Déconnecter Strava ? Les sorties venues de Strava seront effacées de Trail Pilot (règle de Strava). Celles importées par fichier ou saisies à la main restent.")) run(async () => { await api("/api/strava", { method: "DELETE" }); await refresh(); }, "Strava déconnecté."); }}>Déconnecter</button>
          </div>
        </>
      ) : (
        <>
          <p className="soft" style={{ margin: 0 }}>Importe tes 120 derniers jours, puis chaque nouvelle activité automatiquement. Trail Pilot ne lit que tes activités et ne publie rien.</p>
          <a className="btn strava" href="/api/strava/connect" style={{ justifySelf: "start" }}>Connecter Strava</a>
        </>
      )}
    </Fold>
  );
}

function DataCard({ toast }: Pick<Ctx, "toast">) {
  const [busy, setBusy] = useState(false);
  async function del() {
    if (prompt("Pour supprimer définitivement ton compte et toutes tes données, tape SUPPRIMER") !== "SUPPRIMER") return;
    setBusy(true);
    try { await api("/api/account", { method: "DELETE" }); window.location.assign("/"); } catch (e) { toast(e instanceof Error ? e.message : "Erreur"); setBusy(false); }
  }
  return (
    <Fold id="acc-data" title="Mes données">
      <p className="soft" style={{ margin: 0 }}>Tes séances, check-in et ton planning t’appartiennent. Télécharge-les à tout moment au format JSON.</p>
      <div className="row">
        <a className="btn ghost" href="/api/account" download>Exporter mes données</a>
        <button className="btn danger" onClick={del} disabled={busy}>Supprimer mon compte</button>
      </div>
    </Fold>
  );
}

const b64ToBytes = (b64: string) => {
  const s = atob((b64 + "=".repeat((4 - (b64.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
};

/** Rappel du check-in du matin par notification. */
function ReminderCard({ me, refresh, toast }: P) {
  const [support, setSupport] = useState<"ok" | "ios" | "no" | null>(null);
  const [perm, setPerm] = useState<NotificationPermission | null>(null);
  const [here, setHere] = useState(false);
  const { busy, err, run } = useSubmit(toast);

  useEffect(() => {
    const ios = /iPhone|iPad|iPod/.test(navigator.userAgent);
    const standalone = window.matchMedia("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone;
    if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) { setSupport(ios && !standalone ? "ios" : "no"); return; }
    setSupport("ok"); setPerm(Notification.permission);
    navigator.serviceWorker.getRegistration("/").then((r) => r?.pushManager.getSubscription()).then((sub) => setHere(!!sub)).catch(() => {});
  }, []);

  async function enable() {
    const { publicKey } = await api<{ publicKey: string | null }>("/api/push");
    if (!publicKey) throw new Error("Les notifications ne sont pas encore activées sur le site.");
    const p = await Notification.requestPermission();
    setPerm(p);
    if (p !== "granted") throw new Error("Autorise les notifications pour Trail Pilot dans les réglages du navigateur.");
    const reg = await navigator.serviceWorker.register("/sw.js", { scope: "/" });
    await navigator.serviceWorker.ready;
    const sub = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(publicKey) }));
    await api("/api/push", { method: "POST", body: { subscription: sub.toJSON() } });
    setHere(true); await refresh();
  }
  async function disable() {
    const reg = await navigator.serviceWorker.getRegistration("/");
    const sub = await reg?.pushManager.getSubscription();
    await api("/api/push", { method: "DELETE", body: sub ? { endpoint: sub.endpoint } : {} });
    await sub?.unsubscribe();
    setHere(false); await refresh();
  }

  const on = me.settings.reminder && here;
  return (
    <Fold id="acc-reminder" title="Rappel du check-in" aside={<><span className={`chip ${on ? "ok" : "dim"}`}><span className="dot" />{on ? "Activé" : "Désactivé"}</span></>}>
      <p className="soft" style={{ margin: 0 }}>Chaque matin vers 7 h, une notification te rappelle ton check-in s’il n’est pas encore fait, avec la séance prévue ce jour-là. Tu peux répondre directement depuis la notification (« En forme », « Fatigué ») : la décision du jour s’affiche sans ouvrir l’appli. Les boutons de réponse n’existent pas sur iPhone : là, toucher la notification ouvre le check-in.</p>
      {!me.push ? <p className="muted small" style={{ margin: 0 }}>Les notifications ne sont pas encore activées sur le site.</p>
        : support === "ios" ? <p className="note small" style={{ margin: 0 }}>Sur iPhone, ajoute d’abord Trail Pilot à l’écran d’accueil (bouton Partager, puis « Sur l’écran d’accueil »), ouvre-le depuis l’icône et reviens ici.</p>
        : support === "no" ? <p className="muted small" style={{ margin: 0 }}>Ce navigateur ne gère pas les notifications.</p>
        : perm === "denied" ? <p className="note small" style={{ margin: 0 }}>Les notifications sont bloquées pour ce site. Autorise-les dans les réglages du navigateur, puis réessaie.</p>
        : null}
      {err && <p className="note err">{err}</p>}
      {me.push && support === "ok" && (
        <div className="row">
          {on ? <button className="btn ghost" disabled={busy} onClick={() => run(disable, "Rappel désactivé.")}>Désactiver sur cet appareil</button>
            : <button className="btn" disabled={busy || perm === "denied"} onClick={() => run(enable, "Rappel activé : une notification de test vient de partir.")}>Activer le rappel</button>}
        </div>
      )}
      {me.settings.reminder && !here && support === "ok" && <p className="muted small" style={{ margin: 0 }}>Le rappel est actif sur un autre appareil.</p>}
    </Fold>
  );
}

/** Abonnement agenda : le plan apparaît dans Google Agenda, Apple Calendrier ou Outlook et se met à jour seul. */
function CalendarCard({ toast }: Pick<Ctx, "toast">) {
  const [url, setUrl] = useState<string | null | undefined>(undefined);
  const { busy, err, run } = useSubmit(toast);
  useEffect(() => { api<{ url: string | null }>("/api/calendar").then((r) => setUrl(r.url)).catch(() => setUrl(null)); }, []);
  const webcal = url?.replace(/^https?:/, "webcal:");
  async function copy() {
    try { await navigator.clipboard.writeText(url!); toast("Lien copié."); } catch { toast("Copie impossible : sélectionne le lien à la main."); }
  }
  return (
    <Fold id="acc-agenda" title="Agenda" aside={<><span className={`chip ${url ? "ok" : "dim"}`}><span className="dot" />{url ? "Lien actif" : "Non relié"}</span></>}>
      <p className="soft" style={{ margin: 0 }}>Ajoute ton plan à ton agenda : chaque séance apparaît le bon jour, avec sa durée et ses consignes, et se met à jour quand le plan change.</p>
      {url === undefined ? null : url ? (
        <>
          <div className="row">
            <a className="btn" href={`https://calendar.google.com/calendar/r?cid=${encodeURIComponent(webcal!)}`} target="_blank" rel="noopener noreferrer">Google Agenda</a>
            <a className="btn ghost" href={webcal}>Apple / Outlook</a>
            <a className="btn ghost" href={`${url}?download=1`}>Télécharger (.ics)</a>
          </div>
          <div className="cal-url"><input readOnly value={url} aria-label="Lien d’abonnement" onFocus={(e) => e.currentTarget.select()} /><button className="btn ghost sm" type="button" onClick={copy}>Copier</button></div>
          <p className="muted small" style={{ margin: 0 }}>Ce lien est personnel : toute personne qui l’a voit ton planning. Google Agenda le relit toutes les quelques heures, Apple et Outlook plus souvent.</p>
          {err && <p className="note err">{err}</p>}
          <div className="row">
            <button className="btn ghost sm" disabled={busy} onClick={() => { if (confirm("Créer un nouveau lien ? L’ancien cessera de fonctionner : il faudra réabonner ton agenda.")) run(async () => setUrl((await api<{ url: string }>("/api/calendar", { method: "POST" })).url), "Nouveau lien créé."); }}>Nouveau lien</button>
            <button className="btn danger sm" disabled={busy} onClick={() => { if (confirm("Désactiver le lien ? Ton agenda ne recevra plus le planning.")) run(async () => { await api("/api/calendar", { method: "DELETE" }); setUrl(null); }, "Lien désactivé."); }}>Désactiver</button>
          </div>
        </>
      ) : (
        <>
          {err && <p className="note err">{err}</p>}
          <button className="btn" style={{ justifySelf: "start" }} disabled={busy} onClick={() => run(async () => setUrl((await api<{ url: string }>("/api/calendar", { method: "POST" })).url), "Lien d’agenda créé.")}>Relier mon agenda</button>
        </>
      )}
    </Fold>
  );
}

/** Partage du planning en lecture seule (coach, ami, club), par un lien secret révocable. */
function ShareCard({ toast }: Pick<Ctx, "toast">) {
  const [url, setUrl] = useState<string | null | undefined>(undefined);
  const { busy, err, run } = useSubmit(toast);
  useEffect(() => { api<{ url: string | null }>("/api/share").then((r) => setUrl(r.url)).catch(() => setUrl(null)); }, []);
  async function copy() {
    try { await navigator.clipboard.writeText(url!); toast("Lien copié."); } catch { toast("Copie impossible : sélectionne le lien à la main."); }
  }
  async function send() {
    // Sur téléphone : la feuille de partage du système (messages, WhatsApp, e-mail…).
    try { await navigator.share({ title: "Mon plan Trail Pilot", text: "Voici mon plan d’entraînement, en lecture seule :", url: url! }); }
    catch (e) { if ((e as Error).name !== "AbortError") copy(); }
  }
  const canShare = typeof navigator !== "undefined" && "share" in navigator;
  return (
    <Fold id="acc-share" title="Partager mon plan" aside={<span className={`chip ${url ? "ok" : "dim"}`}><span className="dot" />{url ? "Lien actif" : "Non partagé"}</span>}>
      <p className="soft" style={{ margin: 0 }}>Envoie un lien à ton coach, un ami ou ton club : il voit ta course, ton calendrier, tes prochaines séances (faites ou non) et ta stratégie de course, sans compte et sans pouvoir rien modifier.</p>
      <p className="muted small" style={{ margin: 0 }}>Jamais partagés : ton check-in, tes commentaires, tes douleurs et mesures de santé, ton e-mail, et le détail de tes sorties.</p>
      {url === undefined ? null : url ? (
        <>
          <div className="row">
            {canShare && <button className="btn" onClick={send}>Envoyer le lien</button>}
            <a className="btn ghost" href={url} target="_blank" rel="noopener noreferrer">Voir comme eux</a>
          </div>
          <div className="cal-url"><input readOnly value={url} aria-label="Lien de partage" onFocus={(e) => e.currentTarget.select()} /><button className="btn ghost sm" type="button" onClick={copy}>Copier</button></div>
          {err && <p className="note err">{err}</p>}
          <div className="row">
            <button className="btn ghost sm" disabled={busy} onClick={() => { if (confirm("Créer un nouveau lien ? L’ancien cessera de fonctionner pour ceux qui l’ont.")) run(async () => setUrl((await api<{ url: string }>("/api/share", { method: "POST" })).url), "Nouveau lien créé."); }}>Nouveau lien</button>
            <button className="btn danger sm" disabled={busy} onClick={() => { if (confirm("Arrêter le partage ? Le lien cessera de fonctionner.")) run(async () => { await api("/api/share", { method: "DELETE" }); setUrl(null); }, "Partage arrêté."); }}>Arrêter le partage</button>
          </div>
        </>
      ) : (
        <>
          {err && <p className="note err">{err}</p>}
          <button className="btn" style={{ justifySelf: "start" }} disabled={busy} onClick={() => run(async () => setUrl((await api<{ url: string }>("/api/share", { method: "POST" })).url), "Lien de partage créé.")}>Créer un lien de partage</button>
        </>
      )}
    </Fold>
  );
}

/** Confirmation de l’adresse e-mail. */
function EmailCard({ me, toast }: Pick<Ctx, "me" | "toast">) {
  const { busy, err, run } = useSubmit(toast);
  const [flash, setFlash] = useState<string | null>(null);
  useEffect(() => {
    const u = new URL(window.location.href), v = u.searchParams.get("verif");
    if (!v) return;
    setFlash(v === "ok" ? "Adresse confirmée, merci !" : "Ce lien de confirmation n’est plus valable. Demandes-en un nouveau.");
    u.searchParams.delete("verif"); window.history.replaceState(null, "", u.pathname + u.hash);
  }, []);
  return (
    <Fold id="acc-email" title="Adresse e-mail" aside={<><span className={`chip ${me.user.emailVerified ? "ok" : "lite"}`}><span className="dot" />{me.user.emailVerified ? "Confirmée" : "À confirmer"}</span></>}>
      <p className="soft" style={{ margin: 0 }}>{me.user.email}. {me.user.emailVerified ? "Tu pourras récupérer ton compte si tu oublies ton mot de passe." : "Confirme-la pour pouvoir récupérer ton compte si tu oublies ton mot de passe."}</p>
      {flash && <p className="note small" style={{ margin: 0 }}>{flash}</p>}
      {err && <p className="note err">{err}</p>}
      {!me.user.emailVerified && (me.mail
        ? <button className="btn ghost" style={{ justifySelf: "start" }} disabled={busy} onClick={() => run(() => api("/api/auth/verify", { method: "POST" }), "E-mail de confirmation envoyé.")}>Renvoyer l’e-mail de confirmation</button>
        : <p className="muted small" style={{ margin: 0 }}>L’envoi d’e-mails n’est pas encore activé sur le site.</p>)}
    </Fold>
  );
}

/** Accord pour enregistrer les zones douloureuses (données de santé). */
function HealthCard({ me, refresh, toast }: P) {
  const { busy, err, run } = useSubmit(toast);
  return (
    <Fold id="acc-health" title="Données de santé" aside={<><span className={`chip ${me.settings.healthConsent ? "ok" : "dim"}`}><span className="dot" />{me.settings.healthConsent ? "Accord donné" : "Pas d’accord"}</span></>}>
      <p className="soft" style={{ margin: 0 }}>Au check-in, tu peux indiquer où tu as mal (genou, mollet…) et noter ta FC au réveil et ta VFC, pour que l’X-Ray et la séance du jour en tiennent compte. Ces informations ne sont enregistrées qu’avec ton accord et ne sont jamais partagées.</p>
      {err && <p className="note err">{err}</p>}
      {me.settings.healthConsent
        ? <button className="btn danger" style={{ justifySelf: "start" }} disabled={busy} onClick={() => { if (confirm("Retirer ton accord ? Les zones douloureuses, FC au réveil et VFC déjà enregistrées seront effacées.")) run(async () => { await api("/api/health", { method: "DELETE" }); await refresh(); }, "Accord retiré, données effacées."); }}>Retirer mon accord et effacer</button>
        : <p className="muted small" style={{ margin: 0 }}>Tu pourras donner ton accord dans le check-in, au moment de signaler une douleur ou de noter tes mesures.</p>}
    </Fold>
  );
}
