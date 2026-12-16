import React, { useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import SEO from '../components/SEO';
import {
  cvthequePubliqueService, PAGE, type EntreeIndex, type ProfilPublic,
} from '../src/services/cvthequePubliqueService';

// CVtheque PUBLIQUE — hub /cvtheque, listes /cvtheque/metier/:slug et
// /cvtheque/ville/:slug.
//
// Profils ANONYMISES uniquement, et seulement ceux des candidats qui ont donne
// un accord distinct pour cette publication (migration 039). Ni nom, ni
// e-mail, ni telephone, ni CV : un recruteur interesse passe par le
// formulaire de mise en relation, ou par son espace entreprise pour l'acces
// complet.
//
// Contenu en francais, comme les autres pages destinees aux recruteurs
// (Recruter, CVthequeGratuite) ; les libelles de metier viennent de la base.

const SITE_URL = 'https://www.soussmassa-rh.com';

const moisFr = (iso: string) =>
  new Date(iso).toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' });

export const CarteProfil: React.FC<{ p: ProfilPublic }> = ({ p }) => (
  <Link to={`/cvtheque/profil/${p.code}`}
    className="block bg-white rounded-2xl border border-gray-200 p-5 hover:border-blue-400 hover:shadow-sm transition">
    <div className="flex items-start justify-between gap-3">
      <div className="min-w-0">
        <p className="text-xs font-semibold text-blue-700 uppercase tracking-wide">{p.metier_label}</p>
        <h3 className="mt-1 font-bold text-gray-900 truncate">{p.intitule || p.metier_label}</h3>
      </div>
      <span className="shrink-0 text-xs text-gray-400 font-mono">#{p.code}</span>
    </div>
    <p className="mt-2 text-sm text-gray-600">
      {[p.ville, p.niveau, p.experience_years != null ? `${p.experience_years} an${Number(p.experience_years) > 1 ? 's' : ''} d'expérience` : null]
        .filter(Boolean).join(' · ') || 'Région Souss-Massa'}
    </p>
    {p.competences.length > 0 && (
      <div className="mt-3 flex flex-wrap gap-1.5">
        {p.competences.slice(0, 6).map((c) => (
          <span key={c} className="text-xs bg-gray-100 text-gray-700 rounded-full px-2.5 py-1">{c}</span>
        ))}
      </div>
    )}
    <p className="mt-3 text-xs text-gray-400">Inscrit en {moisFr(p.inscrit_le)}</p>
  </Link>
);

const CvthequePublique: React.FC<{ mode: 'hub' | 'metier' | 'ville' }> = ({ mode }) => {
  const { slug = '' } = useParams();
  const [index, setIndex] = useState<EntreeIndex[] | null>(null);
  const [profils, setProfils] = useState<ProfilPublic[] | null>(null);
  const [page, setPage] = useState(0);
  const [erreur, setErreur] = useState(false);

  useEffect(() => { setPage(0); }, [mode, slug]);

  useEffect(() => {
    cvthequePubliqueService.index().then(setIndex, () => setErreur(true));
  }, []);

  useEffect(() => {
    setProfils(null);
    cvthequePubliqueService.liste({
      metier: mode === 'metier' ? slug : undefined,
      ville: mode === 'ville' ? slug : undefined,
      page,
    }).then(setProfils, () => setErreur(true));
  }, [mode, slug, page]);

  const metiers = useMemo(() => (index || []).filter((e) => e.kind === 'metier'), [index]);
  const villes = useMemo(() => (index || []).filter((e) => e.kind === 'ville'), [index]);
  const total = (index || []).find((e) => e.kind === 'total')?.n || 0;
  const courant = mode === 'metier' ? metiers.find((m) => m.slug === slug)
    : mode === 'ville' ? villes.find((v) => v.slug === slug) : undefined;

  const titre = mode === 'metier' && courant ? `CV ${courant.label} — profils de candidats à Agadir et Souss-Massa`
    : mode === 'ville' && courant ? `CV de candidats à ${courant.label} — CVthèque gratuite`
    : 'CVthèque gratuite Souss-Massa : profils de candidats en accès libre';
  const h1 = mode === 'metier' && courant ? `Profils ${courant.label}`
    : mode === 'ville' && courant ? `Candidats à ${courant.label}`
    : 'CVthèque en accès libre';
  const n = courant ? courant.n : total;
  const description = mode === 'hub'
    ? `${total || 'Des'} profils de candidats de la région Souss-Massa (Agadir, Inezgane, Taroudant…) consultables gratuitement, par métier et par ville. Contact du candidat sur demande.`
    : `${n} profil${n > 1 ? 's' : ''} ${mode === 'metier' ? `en ${courant?.label || ''}` : `à ${courant?.label || ''}`} : métier, niveau d'études, expérience et compétences. Consultation gratuite, mise en relation par e-mail.`;
  const canonical = `${SITE_URL}/cvtheque${mode === 'hub' ? '' : `/${mode}/${slug}`}`;
  // Page liste sans aucun profil (ou slug inconnu) : noindex, pour ne pas
  // produire de « soft 404 ». Le pre-rendu renvoie d'ailleurs un vrai 404.
  const vide = index !== null && mode !== 'hub' && !courant;

  const visibles = (profils || []).slice(0, PAGE);
  const suivante = (profils || []).length > PAGE;

  return (
    <>
      <SEO
        title={titre}
        description={description}
        canonical={canonical}
        noindex={vide}
        jsonLd={visibles.length ? {
          '@context': 'https://schema.org',
          '@type': 'ItemList',
          name: h1,
          numberOfItems: n,
          itemListElement: visibles.map((p, i) => ({
            '@type': 'ListItem', position: i + 1, url: `${SITE_URL}/cvtheque/profil/${p.code}`,
            name: p.intitule || p.metier_label,
          })),
        } : undefined}
      />

      <div className="min-h-screen bg-gray-50">
        <section className="bg-gradient-to-br from-blue-700 to-blue-900 text-white">
          <div className="max-w-6xl mx-auto px-4 py-10 sm:py-14">
            <nav className="text-sm text-blue-200 mb-3">
              <Link to="/cvtheque" className="hover:text-white">CVthèque</Link>
              {courant && <> <span className="mx-1">›</span> {courant.label}</>}
            </nav>
            <h1 className="text-3xl sm:text-4xl font-extrabold">{h1}</h1>
            <p className="mt-3 text-blue-100 max-w-3xl leading-relaxed">
              {n > 0 ? `${n} profil${n > 1 ? 's' : ''} anonymisé${n > 1 ? 's' : ''} ` : 'Des profils anonymisés '}
              de candidats de la région Souss-Massa, consultables sans inscription. Les coordonnées ne sont
              jamais affichées : demandez une mise en relation, le candidat vous répond s'il est intéressé.
            </p>
            <div className="mt-5 flex flex-wrap gap-3">
              <Link to="/inscription-entreprise" className="px-5 py-2.5 rounded-xl bg-white text-blue-800 font-bold text-sm hover:bg-blue-50">
                Accès recruteur complet (CV téléchargeables)
              </Link>
              <Link to="/deposer-mon-cv" className="px-5 py-2.5 rounded-xl border border-white/40 font-semibold text-sm hover:bg-white/10">
                Je suis candidat : déposer mon CV
              </Link>
            </div>
          </div>
        </section>

        <div className="max-w-6xl mx-auto px-4 py-8 grid lg:grid-cols-4 gap-8">
          <aside className="lg:col-span-1 space-y-6">
            {metiers.length > 0 && (
              <div>
                <h2 className="text-sm font-bold text-gray-900 mb-2">Par métier</h2>
                <ul className="space-y-1 text-sm">
                  {metiers.map((m) => (
                    <li key={m.slug}>
                      <Link to={`/cvtheque/metier/${m.slug}`}
                        className={`flex justify-between rounded-lg px-2 py-1 hover:bg-white ${mode === 'metier' && m.slug === slug ? 'bg-white font-semibold text-blue-700' : 'text-gray-700'}`}>
                        <span>{m.label}</span><span className="text-gray-400">{m.n}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {villes.length > 0 && (
              <div>
                <h2 className="text-sm font-bold text-gray-900 mb-2">Par ville</h2>
                <ul className="space-y-1 text-sm">
                  {villes.map((v) => (
                    <li key={v.slug}>
                      <Link to={`/cvtheque/ville/${v.slug}`}
                        className={`flex justify-between rounded-lg px-2 py-1 hover:bg-white ${mode === 'ville' && v.slug === slug ? 'bg-white font-semibold text-blue-700' : 'text-gray-700'}`}>
                        <span>{v.label}</span><span className="text-gray-400">{v.n}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </aside>

          <main className="lg:col-span-3">
            {erreur && <p className="text-red-600">La CVthèque est momentanément indisponible. Réessayez dans un instant.</p>}
            {!erreur && profils === null && <p className="text-gray-500">Chargement des profils…</p>}
            {!erreur && profils !== null && visibles.length === 0 && (
              <div className="bg-white rounded-2xl border border-gray-200 p-8 text-center">
                <p className="font-bold text-gray-900">Aucun profil publié ici pour le moment.</p>
                <p className="mt-2 text-gray-600 text-sm leading-relaxed">
                  Les profils n'apparaissent qu'avec l'accord explicite de chaque candidat. Les recruteurs inscrits
                  accèdent à l'ensemble de la CVthèque régionale depuis leur espace, gratuitement.
                </p>
                <Link to="/cvtheque-gratuite" className="inline-block mt-4 text-blue-700 font-semibold text-sm hover:underline">
                  Découvrir l'accès recruteur →
                </Link>
              </div>
            )}
            <div className="grid sm:grid-cols-2 gap-4">
              {visibles.map((p) => <CarteProfil key={p.code} p={p} />)}
            </div>
            {(page > 0 || suivante) && (
              <div className="mt-6 flex justify-between">
                <button disabled={page === 0} onClick={() => setPage(page - 1)}
                  className="px-4 py-2 rounded-xl border border-gray-300 text-sm font-semibold disabled:opacity-40">← Précédents</button>
                <button disabled={!suivante} onClick={() => setPage(page + 1)}
                  className="px-4 py-2 rounded-xl border border-gray-300 text-sm font-semibold disabled:opacity-40">Suivants →</button>
              </div>
            )}

            <section className="mt-10 bg-white rounded-2xl border border-gray-200 p-6 text-sm text-gray-600 leading-relaxed">
              <h2 className="font-bold text-gray-900 text-base mb-2">Une CVthèque libre, respectueuse des candidats</h2>
              <p>
                Chaque profil publié ici l'est avec l'accord explicite du candidat, distinct de son accord pour la
                CVthèque réservée aux recruteurs. Seuls apparaissent le métier, la ville, le niveau d'études,
                l'expérience, les compétences et les langues. Le nom, les coordonnées et le CV ne sont jamais
                publiés (loi 09-08 relative à la protection des données personnelles). Un candidat peut retirer
                son profil à tout moment depuis le lien reçu par e-mail ou en écrivant à contact@soussmassa-rh.com.
              </p>
            </section>
          </main>
        </div>
      </div>
    </>
  );
};

export default CvthequePublique;
