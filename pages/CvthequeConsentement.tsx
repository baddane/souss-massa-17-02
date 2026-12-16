import React, { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import SEO from '../components/SEO';
import { useT } from '../src/i18n/LanguageContext';
import { cvthequePubliqueService, type Consentement } from '../src/services/cvthequePubliqueService';

// /cvtheque/consentement?t=<jeton>
//
// Page atteinte depuis l'e-mail de demande d'accord. Le jeton est secret et
// n'a ete envoye qu'a l'adresse du candidat : l'ouvrir prouve qu'on controle
// cette adresse. La page montre EXACTEMENT ce qui serait publie avant de
// demander le choix, et permet de revenir dessus a tout moment.
// Trilingue : elle s'adresse aux candidats.

const UUID_RE = /^[0-9a-f-]{36}$/i;

const CvthequeConsentement: React.FC = () => {
  const { t } = useT();
  const [params] = useSearchParams();
  const token = params.get('t') || '';
  const [etat, setEtat] = useState<Consentement | null>(null);
  const [envoi, setEnvoi] = useState(false);
  const [erreur, setErreur] = useState(false);

  useEffect(() => {
    if (!UUID_RE.test(token)) { setEtat({ statut: 'invalide' }); return; }
    cvthequePubliqueService.consentement(token, null).then(setEtat, () => setErreur(true));
  }, [token]);

  const choisir = async (choix: boolean) => {
    setEnvoi(true);
    try { setEtat(await cvthequePubliqueService.consentement(token, choix)); }
    catch { setErreur(true); }
    finally { setEnvoi(false); }
  };

  const a = etat?.apercu;
  return (
    <>
      <SEO title={t('cvpub.c.title')} noindex />
      <div className="min-h-screen bg-gray-50 py-10 px-4">
        <div className="max-w-xl mx-auto bg-white rounded-2xl border border-gray-200 p-6 sm:p-8">
          <h1 className="text-2xl font-extrabold text-gray-900">{t('cvpub.c.title')}</h1>

          {erreur && <p className="mt-4 text-red-600">{t('cvpub.c.error')}</p>}
          {!erreur && !etat && <p className="mt-4 text-gray-500">…</p>}
          {etat?.statut === 'invalide' && <p className="mt-4 text-gray-700">{t('cvpub.c.invalid')}</p>}
          {etat?.statut === 'masque' && <p className="mt-4 text-gray-700">{t('cvpub.c.hidden')}</p>}

          {(etat?.statut === 'publie' || etat?.statut === 'non_publie') && (
            <>
              <p className="mt-3 text-gray-600 leading-relaxed">{t('cvpub.c.intro')}</p>

              <div className="mt-5 rounded-xl border border-gray-200 bg-gray-50 p-4 text-sm">
                <p className="text-xs font-semibold text-gray-500 uppercase">{t('cvpub.c.preview')} · #{etat.code}</p>
                <p className="mt-2 font-bold text-gray-900">{a?.intitule || a?.metier_label}</p>
                <p className="text-gray-600">{[a?.ville, a?.niveau, a?.experience_years != null ? `${a.experience_years} ${t('cvpub.c.years')}` : null].filter(Boolean).join(' · ')}</p>
                {!!a?.competences?.length && <p className="mt-1 text-gray-600">{a.competences.join(', ')}</p>}
                {!!a?.langues?.length && <p className="text-gray-600">{a.langues.join(', ')}</p>}
                <p className="mt-2 text-xs text-gray-500">{t('cvpub.c.never')}</p>
              </div>

              <p className={`mt-5 font-semibold ${etat.statut === 'publie' ? 'text-green-700' : 'text-gray-700'}`}>
                {etat.statut === 'publie' ? t('cvpub.c.isPublic') : t('cvpub.c.isPrivate')}
              </p>

              <div className="mt-4 flex flex-wrap gap-3">
                {etat.statut === 'non_publie' ? (
                  <button disabled={envoi} onClick={() => choisir(true)}
                    className="px-5 py-2.5 rounded-xl bg-blue-700 text-white font-bold text-sm hover:bg-blue-800 disabled:opacity-50">
                    {t('cvpub.c.yes')}
                  </button>
                ) : (
                  <>
                    <Link to={`/cvtheque/profil/${etat.code}`} className="px-5 py-2.5 rounded-xl bg-blue-700 text-white font-bold text-sm">
                      {t('cvpub.c.see')}
                    </Link>
                    <button disabled={envoi} onClick={() => choisir(false)}
                      className="px-5 py-2.5 rounded-xl border border-gray-300 text-gray-700 font-semibold text-sm disabled:opacity-50">
                      {t('cvpub.c.no')}
                    </button>
                  </>
                )}
              </div>
              <p className="mt-5 text-xs text-gray-500">{t('cvpub.c.footer')}</p>
            </>
          )}
        </div>
      </div>
    </>
  );
};

export default CvthequeConsentement;
