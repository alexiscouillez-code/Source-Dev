"use client";

import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { courseFit, courseGpx, courseMarks, startOf, EAT_EVERY } from "@/lib/engine/course-export";
import type { RaceRoute, Strategy } from "@/lib/engine/strategy";
import type { MindData, Moment } from "@/lib/engine/mind";

const slug = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^\w]+/g, "-").replace(/^-|-$/g, "").slice(0, 40).toLowerCase() || "parcours";

function save(data: Uint8Array | string, name: string, type: string) {
  const url = URL.createObjectURL(new Blob([data as BlobPart], { type }));
  const a = document.createElement("a");
  a.href = url; a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

/** Parcours sur la montre : fichier FIT (Garmin) ou GPX (toutes les applis), avec ravitos et rappels pour manger. */
export default function CourseExport({ route, strat, name, date, mind, moments, onClose, toast }: {
  route: RaceRoute; strat: Strategy; name?: string; date?: string; mind?: MindData; moments?: Moment[]; onClose: () => void; toast: (m: string) => void;
}) {
  const title = (name || route.name || "Course").trim();
  const extra = useMemo(() => ({ mind, moments }), [mind, moments]);
  const marks = useMemo(() => courseMarks(route, strat, undefined, extra), [route, strat, extra]);
  const aid = marks.filter((m) => m.kind === "aid").length, eat = marks.filter((m) => m.kind === "eat").length, mental = marks.filter((m) => m.kind === "mind").length;
  const [share, setShare] = useState(false);
  const gpxName = `${slug(title)}.gpx`, fitName = `${slug(title)}.fit`;
  const gpxFile = () => new File([courseGpx(title, route, strat, extra)], gpxName, { type: "application/gpx+xml" });
  useEffect(() => { try { setShare(typeof navigator.canShare === "function" && navigator.canShare({ files: [gpxFile()] })); } catch { setShare(false); } }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // Échap ferme cette fenêtre seulement, pas la fiche de stratégie en dessous (écoute en capture, avant elle).
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); onClose(); } }; window.addEventListener("keydown", k, true); return () => window.removeEventListener("keydown", k, true); }, [onClose]);

  function fit() {
    try { save(courseFit(title, route, strat, startOf(date, route.startTime), extra), fitName, "application/vnd.ant.fit"); toast("Parcours téléchargé (.fit)."); }
    catch (e) { toast(e instanceof Error ? e.message : "Export impossible"); }
  }
  function gpx() { save(courseGpx(title, route, strat, extra), gpxName, "application/gpx+xml"); toast("Parcours téléchargé (.gpx)."); }
  async function shareGpx() {
    try { await navigator.share({ files: [gpxFile()], title }); }
    catch (e) { if ((e as Error)?.name !== "AbortError") gpx(); }
  }

  return createPortal(
    <div className="sheet-back ce-back" role="dialog" aria-modal="true" aria-labelledby="ce-title" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="sheet wh ce">
        <div className="sheet-grab" aria-hidden="true" />
        <div className="row between"><h2 id="ce-title" style={{ margin: 0 }}>Le parcours sur ta montre</h2><button className="iconbtn" aria-label="Fermer" onClick={onClose}>×</button></div>
        <p>Le tracé de {title}, {aid ? `${aid} ravito${aid > 1 ? "s" : ""} avec ton heure de passage prévue et ce qu’il faut prendre jusqu’au suivant` : "sans ravito indiqué"}, {mental ? "" : "et "}{eat} rappel{eat > 1 ? "s" : ""} pour manger, environ toutes les {EAT_EVERY} minutes{mental ? `, et ${mental} point${mental > 1 ? "s" : ""} de ton plan mental (ton mot-clé à l’approche des moments durs)` : ""}. La montre les annonce à l’approche.</p>
        <div className="ce-files">
          <button className="btn" onClick={fit}>Fichier Garmin (.fit)</button>
          <button className="btn ghost" onClick={gpx}>Fichier GPX</button>
          {share && <button className="btn ghost" onClick={shareGpx}>Partager le GPX</button>}
        </div>
        <section>
          <h3>Garmin</h3>
          <ol>
            <li>Sur ordinateur, dans Garmin Connect (site web) : <b>Entraînement et planification › Parcours › Importer</b>, choisis le fichier, enregistre puis envoie-le à la montre.</li>
            <li>Ou par câble : copie le fichier .fit dans le dossier <b className="mono">GARMIN/NewFiles</b> de la montre.</li>
            <li>Sur la montre : lance la course, puis <b>Navigation › Parcours</b>.</li>
          </ol>
        </section>
        <section>
          <h3>Coros, Suunto et autres</h3>
          <p>Importe le GPX dans l’appli de la montre (rubrique itinéraires ou parcours){share ? ", par exemple avec « Partager le GPX » depuis ton téléphone" : ""}. Chaque marque a sa démarche, vérifie dans son aide.</p>
        </section>
        <p className="muted small">Le fichier .fit contient aussi tes temps de passage prévus : sur les montres qui le gèrent, le partenaire virtuel te dit si tu es en avance ou en retard. Les ravitos ajoutés ou modifiés ensuite demandent un nouvel envoi.</p>
      </div>
    </div>, document.body);
}
