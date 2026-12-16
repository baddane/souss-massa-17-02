import React, { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { toast } from 'react-toastify';
import SEO from '../components/SEO';
import { cvthequePubliqueService, type ProfilPublic } from '../src/services/cvthequePubliqueService';

// Fiche d'un profil anonymise : /cvtheque/profil/:code
//
// NOINDEX volontaire : les pages listes (metier, ville) portent deja tout le
// contenu indexable. Indexer chaque fiche multiplierait des pages tres minces
// et rendrait chaque profil individuellement retrouvable — on garde ce degre
// de discretion en plus de l'anonymisation.
//
// Le contact passe par un formulaire qui arrive dans la messagerie de l'admin :
// le candidat n'est jamais expose directement, et c'est lui qui repond.

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const VIDE = { nom: '', entreprise: '', email: '', message: '' };

const CvthequeProfil: React.FC = () => {
  const { code = '' } = useParams();
  const [p, setP] = useState<ProfilPublic | null | undefined>(undefined);
  const [form, setForm] = useState(VIDE);
  const [envoi, setEnvoi] = useState(false);
  const [fait, setFait] = useState(false);

  useEffect(() => {
    cvthequePubliqueService.profil(code).then(setP, () => setP(null));
  }, [code]);

  const maj = (k: keyof typeof VIDE) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
    setForm((f) => ({ ...f, [k]: e.target.value }));

  const envoyer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.nom.trim() || !form.message.trim()) { toast.error('Indiquez votre nom et votre message.'); return; }
    if (!EMAIL_RE.test(form.email.trim())) { toast.error('Adresse e-mail invalide.'); return; }
    setEnvoi(true);
    try {
      await cvthequePubliqueService.contacter(code.toUpperCase(), {
        nom: form.nom.trim(), entreprise: form.entreprise.trim(),
        email: form.email.trim(), message: form.message.trim().slice(0, 3000),
      });
      setFait(true);
    } catch {
      toast.error("L'envoi a échoué. Réessayez ou écrivez à contact@soussmassa-rh.com.");
    } finally {
      setEnvoi(false);
    }
  };

  const champ = 'w-full px-4 py-2.5 border border-gray-200 rounded-xl text-gray-900 focus:ring-2 focus:ring-blue-500 focus:border-transparent';

  if (p === undefined) return <div className="min-h-screen bg-gray-50 p-10 text-center text-gray-500">Chargement…</div>;

  if (p === null) {
    return (
      <div className="min-h-screen bg-gray-50 px-4 py-16 text-center">
        <SEO title="Profil introuvable" noindex />
        <h1 className="text-2xl font-bold text-gray-900">Ce profil n'est plus publié</h1>
        <p className="mt-2 text-gray-600">Le candidat l'a peut-être retiré. D'autres profils vous attendent.</p>
        <Link to="/cvtheque" className="inline-block mt-5 px-5 py-2.5 rounded-xl bg-blue-700 text-white font-bold text-sm">Voir la CVthèque</Link>
      </div>
    );
  }

  const titre = p.intitule || p.metier_label;
  return (
    <>
      <SEO
        title={`${titre}${p.ville ? ` — ${p.ville}` : ''} (profil #${p.code})`}
        description={`Profil anonymisé : ${titre}${p.ville ? ` à ${p.ville}` : ''}. Compétences, niveau d'études et expérience. Mise en relation gratuite par e-mail.`}
        canonical={`https://www.soussmassa-rh.com/cvtheque/profil/${p.code}`}
        noindex
      />
      <div className="min-h-screen bg-gray-50 py-8 px-4">
        <div className="max-w-3xl mx-auto">
          <nav className="text-sm text-gray-500 mb-4">
            <Link to="/cvtheque" className="hover:text-blue-700">CVthèque</Link> <span className="mx-1">›</span>
            <Link to={`/cvtheque/metier/${p.metier}`} className="hover:text-blue-700">{p.metier_label}</Link>
          </nav>

          <div className="bg-white rounded-2xl border border-gray-200 p-6 sm:p-8">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-xs font-semibold text-blue-700 uppercase tracking-wide">{p.metier_label}</p>
                <h1 className="mt-1 text-2xl font-extrabold text-gray-900">{titre}</h1>
              </div>
              <span className="text-sm text-gray-400 font-mono">#{p.code}</span>
            </div>

            <dl className="mt-6 grid sm:grid-cols-3 gap-4 text-sm">
              <div><dt className="text-gray-500">Ville</dt><dd className="font-semibold text-gray-900">
                {p.ville_slug ? <Link to={`/cvtheque/ville/${p.ville_slug}`} className="hover:text-blue-700">{p.ville}</Link> : 'Souss-Massa'}
              </dd></div>
              <div><dt className="text-gray-500">Niveau d'études</dt><dd className="font-semibold text-gray-900">{p.niveau || 'Non précisé'}</dd></div>
              <div><dt className="text-gray-500">Expérience</dt><dd className="font-semibold text-gray-900">
                {p.experience_years != null ? `${p.experience_years} an${Number(p.experience_years) > 1 ? 's' : ''}` : 'Non précisée'}
              </dd></div>
            </dl>

            {p.competences.length > 0 && (
              <div className="mt-6">
                <h2 className="text-sm font-bold text-gray-900 mb-2">Compétences</h2>
                <div className="flex flex-wrap gap-1.5">
                  {p.competences.map((c) => <span key={c} className="text-sm bg-gray-100 text-gray-700 rounded-full px-3 py-1">{c}</span>)}
                </div>
              </div>
            )}
            {p.langues.length > 0 && (
              <div className="mt-4">
                <h2 className="text-sm font-bold text-gray-900 mb-2">Langues</h2>
                <p className="text-sm text-gray-700">{p.langues.join(', ')}</p>
              </div>
            )}
            <p className="mt-6 text-xs text-gray-400">
              Profil publié avec l'accord du candidat. Nom, coordonnées et CV ne sont pas affichés.
            </p>
          </div>

          <div className="mt-6 bg-white rounded-2xl border border-gray-200 p-6 sm:p-8">
            <h2 className="text-lg font-bold text-gray-900">Contacter ce candidat</h2>
            {fait ? (
              <p className="mt-3 text-green-700">
                Votre demande est transmise. Si le profil est intéressé, le candidat vous répondra directement par e-mail.
              </p>
            ) : (
              <form onSubmit={envoyer} className="mt-4 space-y-4">
                <p className="text-sm text-gray-600">
                  Votre message est transmis au candidat par SoussMassa-RH, sans lui communiquer d'autres données que
                  celles que vous saisissez. Vous recevrez sa réponse par e-mail.
                </p>
                <div className="grid sm:grid-cols-2 gap-4">
                  <input className={champ} placeholder="Votre nom" value={form.nom} onChange={maj('nom')} autoComplete="name" />
                  <input className={champ} placeholder="Entreprise" value={form.entreprise} onChange={maj('entreprise')} autoComplete="organization" />
                </div>
                <input className={champ} type="email" placeholder="Votre e-mail" value={form.email} onChange={maj('email')} autoComplete="email" />
                <textarea className={champ} rows={5} placeholder="Poste proposé, ville, type de contrat…" value={form.message} onChange={maj('message')} />
                <button type="submit" disabled={envoi}
                  className="w-full py-3 rounded-xl bg-blue-700 text-white font-bold hover:bg-blue-800 disabled:opacity-50">
                  {envoi ? 'Envoi…' : 'Envoyer ma demande'}
                </button>
              </form>
            )}
            <p className="mt-4 text-xs text-gray-500">
              Recruteur régulier ? <Link to="/inscription-entreprise" className="text-blue-700 font-semibold">Créez votre compte entreprise gratuit</Link> pour
              télécharger directement les CV de la CVthèque régionale.
            </p>
          </div>
        </div>
      </div>
    </>
  );
};

export default CvthequeProfil;
