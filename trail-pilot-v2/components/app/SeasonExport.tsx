"use client";

import { useEffect, useRef, useState } from "react";
import { api } from "./client";
import { Fiche, FicheHead, type useFiche } from "./Fiche";
import { personalWater, type HeatBand } from "@/lib/engine/nutrition";
import type { SeasonPlanData } from "./SeasonPlan";
import { haptic } from "@/components/haptics";

type PdfModule = typeof import("./seasonPdf");
interface Ready { blob: Blob; filename: string; pages: number }

/**
 * Export PDF en A4 paysage : vue d'ensemble de la saison, planning semaine par semaine jusqu'à la dernière course,
 * plan de course de chaque course principale. Le PDF est fabriqué sur l'appareil ; le partage part d'un second appui
 * (la feuille de partage du téléphone exige un geste récent).
 */
export default function SeasonExport({ ctl, today, name, toast }: { ctl: ReturnType<typeof useFiche<true>>; today: string; name: string | null; toast: (m: string) => void }) {
  const [opt, setOpt] = useState({ planning: true, races: true });
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState<Ready | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const mod = useRef<PdfModule | null>(null);
  const on = ctl.value != null;
  useEffect(() => { if (on) { setReady(null); setErr(null); } }, [on]);

  async function make() {
    setBusy(true); setErr(null); setReady(null);
    try {
      const [data, fuel, m] = await Promise.all([
        api<SeasonPlanData>(`/api/season/plan?today=${today}&export=1`),
        api<{ sweat: { rate: number; band: HeatBand } | null }>("/api/fuel/summary").catch(() => null),
        mod.current ?? import("./seasonPdf"),
      ]);
      mod.current = m;
      if (!data.races.length) { setErr("Ajoute une course principale : le PDF part de ta saison."); return; }
      const water = fuel?.sweat ? personalWater(fuel.sweat.rate, fuel.sweat.band) : null;
      setReady(await m.buildSeasonPdf(data, { ...opt, name, water }));
      haptic("success");
    } catch (e) { setErr(e instanceof Error && e.message ? `PDF impossible à créer : ${e.message}` : "PDF impossible à créer sur cet appareil."); }
    finally { setBusy(false); }
  }
  async function save() {
    if (!ready || !mod.current) return;
    const r = await mod.current.savePdf(ready.blob, ready.filename);
    if (r === "downloaded") toast("PDF enregistré dans tes téléchargements.");
    if (r === "shared") ctl.close();
  }
  const set = (k: keyof typeof opt) => (e: React.ChangeEvent<HTMLInputElement>) => { setOpt({ ...opt, [k]: e.target.checked }); setReady(null); };

  return (
    <Fiche ctl={ctl} kind="pdfexport">
      {on && (
        <>
          <FicheHead eyebrow="Ma saison" title="Exporter en PDF" onClose={ctl.close} />
          <div className="panel-body">
            <p className="soft" style={{ margin: 0 }}>Un PDF en A4 paysage, à imprimer ou à garder sur ton téléphone. La première page résume ta saison : tes courses principales et le volume prévu semaine par semaine jusqu’à la dernière.</p>
            <div className="pdf-opts">
              <label className="pdf-opt"><input type="checkbox" checked={opt.planning} onChange={set("planning")} /><b>Planning semaine par semaine</b><small>Toutes tes séances jusqu’à ta dernière course : une ligne par semaine, une colonne par jour, avec durée et dénivelé.</small></label>
              <label className="pdf-opt"><input type="checkbox" checked={opt.races} onChange={set("races")} /><b>Plans de course</b><small>Pour chaque course principale : temps visé, profil, passages aux ravitos, ce qu’il faut emporter, matériel et plan mental.</small></label>
            </div>
            {err && <p className="note err" role="alert">{err}</p>}
            {ready ? (
              <div className="pdf-ready" role="status">
                <p><b>PDF prêt</b> · {ready.pages} page{ready.pages > 1 ? "s" : ""} · {Math.max(1, Math.round(ready.blob.size / 1024))} Ko</p>
                <div className="row"><button type="button" className="btn" onClick={save}>Enregistrer ou partager</button><button type="button" className="btn ghost" onClick={() => setReady(null)}>Modifier</button></div>
              </div>
            ) : (
              <div className="row">
                <button type="button" className="btn" onClick={make} disabled={busy}>{busy ? "Création…" : "Créer le PDF"}</button>
                <button type="button" className="btn ghost" onClick={ctl.close}>Annuler</button>
              </div>
            )}
          </div>
        </>
      )}
    </Fiche>
  );
}
