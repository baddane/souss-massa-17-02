import { useEffect, useMemo, useState } from 'react';
import { supabaseOffers } from '../src/services/supabase';
import { toutesLesLignes } from '../src/services/toutesLesLignes';
import { useConfirm } from '../src/hooks/useConfirm';

// CV joints aux e-mails « Nouvelle candidature » (migration 040,
// api/_cvRecruteur.ts).
//
// Le CV ne part qu'a une adresse VERIFIEE : format, domaine qui recoit du
// courrier, aucun rebond Brevo, et preuve d'appartenance (recruteur deja
// connecte, ou validation ici). Ce panneau liste les entreprises dont
// l'adresse bloque l'envoi, avec la raison, et permet :
//   - de valider une adresse (apres controle format/MX/rebonds cote serveur) ;
//   - d'envoyer ensuite les candidatures restees en attente (30 derniers jours,
//     par lots de 10).
// Pour une entreprise a identifiant technique, l'adresse a valider est celle
// de l'onglet Prospection : rien d'autre ne la relie au compte.
// Une adresse fausse se corrige ailleurs (« Modifier » de la fiche, ou e-mail
// de l'onglet Prospection) ; la nouvelle apparait ici a la candidature suivante.

interface Envoi {
  candidature_id: string; company_id: string | null; nom_entreprise: string | null;
  destinataire: string | null; resultat: 'cv_joint' | 'sans_cv' | 'non_envoye'; raison: string | null; updated_at: string;
}
interface Groupe {
  company_id: string; nom: string; destinataire: string | null; dernier: Envoi;
  cvJoints: number; sansCv: number; nonEnvoyes: number;
}

const appeler = async (corps: Record<string, unknown>) => {
  const { data: { session } } = await supabaseOffers.auth.getSession();
  const r = await fetch('/api/send-outbox', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session?.access_token || ''}` },
    body: JSON.stringify(corps),
  });
  const j: any = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `Échec (${r.status})`);
  return j;
};

export default function CvEnvoisPanel() {
  const confirmer = useConfirm();
  const [envois, setEnvois] = useState<Envoi[] | null>(null);
  const [verifies, setVerifies] = useState<Set<string>>(new Set());
  const [enCours, setEnCours] = useState<string | null>(null);
  const [message, setMessage] = useState<{ type: 'ok' | 'err'; texte: string } | null>(null);
  const [absente, setAbsente] = useState(false);
  const [ouvert, setOuvert] = useState(true);

  const charger = async () => {
    const { data, error } = await toutesLesLignes<Envoi>((d, f) =>
      supabaseOffers.from('cv_envois').select('*')
        .order('updated_at', { ascending: false }).order('candidature_id').range(d, f));
    if (error) { setAbsente(true); setEnvois([]); return; }
    setEnvois(data);
    const v = await supabaseOffers.from('emails_verifies').select('email');
    setVerifies(new Set((v.data || []).map((x: any) => x.email)));
  };
  useEffect(() => { charger(); }, []);

  const groupes = useMemo(() => {
    const m = new Map<string, Groupe>();
    for (const e of envois || []) {
      if (!e.company_id) continue;
      let g = m.get(e.company_id);
      if (!g) {
        g = { company_id: e.company_id, nom: e.nom_entreprise || '—', destinataire: e.destinataire, dernier: e, cvJoints: 0, sansCv: 0, nonEnvoyes: 0 };
        m.set(e.company_id, g);
      }
      if (e.resultat === 'cv_joint') g.cvJoints++;
      else if (e.resultat === 'sans_cv') g.sansCv++;
      else g.nonEnvoyes++;
    }
    // A traiter : la derniere candidature n'est pas partie avec son CV.
    return [...m.values()]
      .filter((g) => g.dernier.resultat !== 'cv_joint')
      .sort((a, b) => (b.nonEnvoyes + b.sansCv) - (a.nonEnvoyes + a.sansCv));
  }, [envois]);

  const totaux = useMemo(() => {
    const t = { cv_joint: 0, sans_cv: 0, non_envoye: 0 };
    const depuis = Date.now() - 30 * 86400_000;
    for (const e of envois || []) if (new Date(e.updated_at).getTime() >= depuis) t[e.resultat]++;
    return t;
  }, [envois]);

  if (absente) {
    return (
      <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 mb-4 text-sm text-amber-900">
        Envoi des CV aux recruteurs : migration 040 à appliquer (tables <code>cv_envois</code> et <code>emails_verifies</code>).
        En attendant, aucun CV n'est joint : les recruteurs reçoivent la notification habituelle.
      </div>
    );
  }
  if (!envois) return null;

  const valider = async (g: Groupe) => {
    const email = (g.destinataire ?? '').trim().toLowerCase();
    if (!email) return;
    if (!(await confirmer({
      message: `Valider ${email} pour ${g.nom} ? Les prochains CV de ses candidats lui seront envoyés en pièce jointe. Ne validez que si vous êtes sûr que l'adresse est bien celle de l'entreprise.`,
      confirmLabel: 'Valider',
    }))) return;
    setEnCours(g.company_id); setMessage(null);
    try {
      const v = await appeler({ mode: 'verifier_adresse', email });
      if (!v.ok) throw new Error(`Adresse refusée : ${v.raison}`);
      const { error } = await supabaseOffers.from('emails_verifies').upsert({ email, note: `validée pour ${g.nom}` });
      if (error) throw new Error(error.message);
      setVerifies((s) => new Set(s).add(email));
      setMessage({ type: 'ok', texte: `${email} validée. Vous pouvez envoyer les candidatures en attente.` });
    } catch (e: any) {
      setMessage({ type: 'err', texte: e.message });
    } finally { setEnCours(null); }
  };

  const envoyer = async (g: Groupe) => {
    setEnCours(g.company_id); setMessage(null);
    try {
      const r = await appeler({ mode: 'cv_attente', company_id: g.company_id, limite: 10 });
      const err = r.erreurs?.length ? ` Arrêt : ${r.erreurs[0]}` : '';
      setMessage({ type: r.erreurs?.length ? 'err' : 'ok',
        texte: `${g.nom} : ${r.traitees} candidature(s) envoyée(s), dont ${r.cv_joints} avec CV.${r.restantes ? ` Il en reste au moins ${r.restantes}.` : ''}${err}` });
      await charger();
    } catch (e: any) {
      setMessage({ type: 'err', texte: e.message });
    } finally { setEnCours(null); }
  };

  return (
    <div className="bg-white rounded-xl border border-gray-200 p-5 mb-6">
      <button type="button" onClick={() => setOuvert((o) => !o)} className="w-full flex items-center justify-between text-start">
        <div>
          <h3 className="font-bold text-gray-900">CV envoyés aux recruteurs</h3>
          <p className="text-sm text-gray-600 mt-0.5">
            30 derniers jours : <strong className="text-green-700">{totaux.cv_joint} avec CV</strong>,{' '}
            {totaux.sans_cv} sans CV (adresse non confirmée), {totaux.non_envoye} non envoyées.
            {groupes.length > 0 && <> <strong className="text-amber-700">{groupes.length} adresse(s) à vérifier.</strong></>}
          </p>
        </div>
        <span className="text-gray-400 text-sm">{ouvert ? 'Masquer' : 'Afficher'}</span>
      </button>

      {ouvert && (
        <div className="mt-4 space-y-3">
          <p className="text-xs text-gray-500">
            Le CV n'est joint que si l'adresse du recruteur est vérifiée : format correct, domaine qui reçoit du courrier,
            aucun rebond chez Brevo, et recruteur déjà connecté ou adresse validée ici. Sinon, la notification part sans CV
            (adresse non confirmée) ou ne part pas du tout (adresse invalide, rebond, identifiant technique).
          </p>
          {message && (
            <div className={`text-sm rounded-lg p-3 ${message.type === 'ok' ? 'bg-green-50 text-green-800' : 'bg-red-50 text-red-800'}`}>{message.texte}</div>
          )}
          {groupes.length === 0 && <p className="text-sm text-gray-500">Aucune adresse à vérifier.</p>}
          {groupes.map((g) => {
            const adresse = g.destinataire ?? '';
            const dejaVerifiee = Boolean(g.destinataire && verifies.has(g.destinataire.toLowerCase()));
            return (
              <div key={g.company_id} className="border border-gray-100 rounded-lg p-3">
                <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                  <span className="font-semibold text-gray-900">{g.nom}</span>
                  <span className="text-xs text-gray-500">
                    {g.nonEnvoyes} non envoyée(s), {g.sansCv} sans CV, {g.cvJoints} avec CV
                  </span>
                </div>
                <p className="text-sm text-amber-800 mt-1">{g.dernier.raison || '—'}</p>
                <div className="flex flex-wrap items-center gap-2 mt-2">
                  <span className="flex-1 min-w-[220px] text-sm text-gray-700 break-all">
                    {adresse || <em className="text-gray-400">aucune adresse réelle connue : renseignez-la dans l'onglet Prospection</em>}
                  </span>
                  {dejaVerifiee ? (
                    <span className="text-xs font-semibold text-green-700 bg-green-50 rounded px-2 py-1">Adresse validée</span>
                  ) : (
                    <button type="button" disabled={!adresse || enCours === g.company_id} onClick={() => valider(g)}
                      className="px-3 py-1.5 rounded-lg text-sm font-semibold bg-blue-600 text-white disabled:opacity-50">
                      Valider cette adresse
                    </button>
                  )}
                  {dejaVerifiee && g.nonEnvoyes > 0 && (
                    <button type="button" disabled={enCours === g.company_id} onClick={() => envoyer(g)}
                      className="px-3 py-1.5 rounded-lg text-sm font-semibold bg-green-600 text-white disabled:opacity-50">
                      Envoyer les candidatures en attente (30 j, lot de 10)
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
