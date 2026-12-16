import { useEffect, useState } from 'react';
import { supabaseOffers } from '../src/services/supabase';
import { useConfirm } from '../src/hooks/useConfirm';

// Admin > CVtheque : pilotage de la CVtheque PUBLIQUE (migration 039).
//
// Affiche ou en est la collecte des accords et envoie, par lots courts, la
// demande d'accord aux candidats deja inscrits. Rien n'est publie par cet
// envoi : chaque candidat choisit lui-meme sur la page du lien recu.

interface Stats { publies: number; sollicites: number; eligibles: number }

const ADRESSE_TECHNIQUE = '%@comptes.soussmassa-rh.com';

async function compter(filtre: (q: any) => any): Promise<number> {
  const { count } = await filtre(supabaseOffers.from('cvtheque').select('id', { count: 'exact', head: true }));
  return count || 0;
}

export default function CvthequePubliquePanel() {
  const confirmer = useConfirm();
  const [stats, setStats] = useState<Stats | null>(null);
  const [absente, setAbsente] = useState(false);
  const [envoi, setEnvoi] = useState(false);
  const [rapport, setRapport] = useState<string>('');
  const [code, setCode] = useState('');
  const [trouve, setTrouve] = useState<string>('');

  // Une demande de contact cite le code public : l'admin retrouve ici a qui
  // la transmettre (lecture admin, RLS `cvtheque_admin_all`).
  const chercher = async () => {
    const c = code.trim().replace(/^#/, '').toUpperCase();
    if (!c) return;
    const { data } = await supabaseOffers.from('cvtheque')
      .select('nom_complet,email,public_web').eq('public_code', c).maybeSingle();
    setTrouve(data ? `${data.nom_complet || '—'} · ${data.email || 'sans e-mail'}${data.public_web ? '' : ' (non publié)'}` : 'Aucun profil avec ce code.');
  };

  const charger = async () => {
    // Avant la migration 039, la colonne `public_web` n'existe pas : on le dit
    // au lieu d'afficher des zeros trompeurs.
    const test = await supabaseOffers.from('cvtheque').select('public_web', { head: true, count: 'exact' }).limit(1);
    if (test.error) { setAbsente(true); return; }
    const [publies, sollicites, eligibles] = await Promise.all([
      compter((q) => q.eq('public_web', true)),
      compter((q) => q.not('consent_demande_le', 'is', null)),
      compter((q) => q.eq('visible_recruteurs', true).eq('public_web', false).is('consent_demande_le', null)
        .not('email', 'is', null).not('email', 'ilike', ADRESSE_TECHNIQUE)),
    ]);
    setStats({ publies, sollicites, eligibles });
  };

  useEffect(() => { charger(); }, []);

  const envoyer = async (limite: number) => {
    if (!(await confirmer({
      message: `Envoyer la demande d'accord à ${limite} candidat(s) ? Chacun ne la reçoit qu'une fois. Regardez les rebonds dans Brevo avant le lot suivant.`,
    }))) return;
    setEnvoi(true); setRapport('');
    try {
      const { data: { session } } = await supabaseOffers.auth.getSession();
      const r = await fetch('/api/send-outbox', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session?.access_token || ''}` },
        body: JSON.stringify({ mode: 'consentement', limite }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) setRapport(`Échec : ${j.error || r.status}`);
      else setRapport(`${j.envoyes} envoyé(s)${j.echecs?.length ? `, ${j.echecs.length} échec(s) : ${j.echecs.map((e: any) => e.email).join(', ')}` : ''}. Reste ${j.restantes} candidat(s) à solliciter.`);
    } catch (e: any) {
      setRapport(`Échec : ${e?.message || e}`);
    } finally {
      setEnvoi(false); charger();
    }
  };

  return (
    <div className="bg-white p-5 rounded-xl border border-gray-200 mb-6">
      <div className="flex flex-col lg:flex-row lg:items-center gap-4">
        <div className="flex-1">
          <h3 className="font-bold text-gray-900">CVthèque publique <a href="/cvtheque" target="_blank" rel="noreferrer" className="text-sm font-normal text-blue-700 hover:underline">/cvtheque ↗</a></h3>
          {absente ? (
            <p className="text-xs text-amber-700 mt-1">Migration 039 non appliquée : collez le SQL dans l'éditeur Supabase pour activer la CVthèque publique.</p>
          ) : stats ? (
            <p className="text-xs text-gray-500 mt-1">
              <strong className="text-gray-900">{stats.publies}</strong> profil(s) publié(s) (anonymisés, avec accord) ·
              {' '}<strong className="text-gray-900">{stats.sollicites}</strong> candidat(s) déjà sollicité(s) ·
              {' '}<strong className="text-gray-900">{stats.eligibles}</strong> à solliciter.
              Les demandes de contact des recruteurs arrivent dans l'onglet Messages (« CVthèque publique — profil … »).
            </p>
          ) : <p className="text-xs text-gray-400 mt-1">Chargement…</p>}
        </div>
        {!absente && (
          <div className="flex gap-2">
            {[10, 25].map((n) => (
              <button key={n} onClick={() => envoyer(n)} disabled={envoi || !stats?.eligibles}
                className="px-4 py-2.5 rounded-lg text-sm font-bold bg-blue-700 text-white hover:bg-blue-800 disabled:opacity-50 whitespace-nowrap">
                {envoi ? 'Envoi…' : `Demander l'accord (${n})`}
              </button>
            ))}
          </div>
        )}
      </div>
      {rapport && <p className="mt-3 text-sm text-gray-700">{rapport}</p>}
      {!absente && (
        <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
          <input value={code} onChange={(e) => setCode(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && chercher()}
            placeholder="Code d'un profil (ex. 7F3K2A9B)" className="px-3 py-1.5 border border-gray-300 rounded-lg font-mono" />
          <button onClick={chercher} className="px-3 py-1.5 rounded-lg border border-gray-300 font-semibold">Retrouver le candidat</button>
          {trouve && <span className="text-gray-700">{trouve}</span>}
        </div>
      )}
    </div>
  );
}
