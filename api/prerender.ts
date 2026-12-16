import { lireTout } from './_lireTout.js';

export const config = { runtime: 'edge' };

// Pre-rendu des balises <head> pour les pages profondes du SPA.
//
// PROBLEME RESOLU : le site est une application React rendue dans le navigateur.
// Le HTML servi par Vercel est toujours le meme `index.html` — meme <title>,
// meme description, et surtout meme `<link rel="canonical">` pointant vers la
// page d'accueil. Les 440+ offres et les articles de l'Observatoire etaient donc
// tous annonces a Google comme etant la page d'accueil, et les robots sociaux
// (Facebook, LinkedIn, WhatsApp, Twitter), qui n'executent AUCUN JavaScript,
// ne voyaient jamais le titre reel de l'offre partagee.
//
// PRINCIPE : cette fonction sert le MEME index.html que d'habitude — meme
// bundle, meme CSS, meme application — en remplacant uniquement les balises du
// <head> et en ajoutant le JSON-LD. Le <body> n'est pas touche : aucun risque
// de decalage visuel, React se comporte exactement comme avant. Un bloc
// <noscript> porte le contenu textuel pour les robots qui n'executent pas JS.
//
// SECURITE DE REPLI : a la moindre anomalie (Supabase injoignable, index.html
// illisible), on renvoie l'index.html d'origine tel quel. Le pire cas est donc
// le comportement actuel, jamais une page cassee.

const SUPABASE_URL = 'https://tqrhxhoqqktnhttzmoqt.supabase.co';
const SUPABASE_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InRxcmh4aG9xcWt0bmh0dHptb3F0Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzA5MzgwNDcsImV4cCI6MjA4NjUxNDA0N30.hkxJ6XW6CGkAnAaXYabr049eiiEnOYpuinMoHf-TkfM';
const SITE_URL = 'https://www.soussmassa-rh.com';
const SITE_NAME = 'SoussMassa-RH';

interface Meta {
  title: string;
  description: string;
  canonical: string;
  type: string;
  jsonLd?: Record<string, unknown>;
  body?: string;
  found: boolean;
  degraded?: boolean;   // Supabase n'a pas repondu : on ne conclut pas a un 404
}

const esc = (s: unknown) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string
  ));

// Coupe proprement a la limite d'un mot (les meta descriptions tronquees en
// plein mot sont reecrites par Google).
function clamp(text: string, max: number): string {
  const flat = String(text || '').replace(/\s+/g, ' ').trim();
  if (flat.length <= max) return flat;
  const cut = flat.slice(0, max - 1);
  const lastSpace = cut.lastIndexOf(' ');
  return (lastSpace > max * 0.6 ? cut.slice(0, lastSpace) : cut).trimEnd() + '…';
}

const CONTRACT_SCHEMA: Record<string, string> = {
  CDI: 'FULL_TIME',
  CDD: 'TEMPORARY',
  Stage: 'INTERN',
  Alternance: 'INTERN',
  Freelance: 'CONTRACTOR',
};

async function sbGet(path: string): Promise<any[] | null> {
  try {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
      headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}` },
    });
    if (!res.ok) return null;
    const rows = await res.json();
    return Array.isArray(rows) ? rows : null;
  } catch {
    return null;
  }
}

// --- Offre d'emploi -------------------------------------------------------
async function offerMeta(slug: string): Promise<Meta> {
  const rows = await sbGet(
    `job_offers?select=*&statut=eq.active&slug=eq.${encodeURIComponent(slug)}&limit=1`,
  );
  if (rows === null) return { ...emptyMeta(), degraded: true };
  const o = rows[0];
  if (!o) return emptyMeta();

  const title = `${o.emploi_metier} - ${o.ville}`;
  const description = o.meta_description
    ? clamp(o.meta_description, 158)
    : clamp(
        `${o.emploi_metier} à ${o.ville} - ${o.type_contrat} chez ${o.raison_sociale}. ` +
        `${o.nbre_postes > 1 ? `${o.nbre_postes} postes à pourvoir. ` : ''}Postulez en ligne sur ${SITE_NAME}.`,
        158,
      );

  // JobPosting complet : `validThrough` et `identifier` manquaient, et Google
  // for Jobs deprecie les offres sans date de fin explicite.
  const posted = String(o.date_offre || '').slice(0, 10);
  const through = validThrough(posted);
  const jsonLd: Record<string, unknown> = {
    '@context': 'https://schema.org',
    '@type': 'JobPosting',
    title,
    description: o.full_description || o.meta_description || o.emploi_metier,
    datePosted: posted,
    validThrough: through,
    identifier: { '@type': 'PropertyValue', name: o.raison_sociale, value: o.ref_offre },
    hiringOrganization: { '@type': 'Organization', name: o.raison_sociale },
    jobLocation: {
      '@type': 'Place',
      address: {
        '@type': 'PostalAddress',
        addressLocality: o.ville,
        addressRegion: 'Souss-Massa',
        addressCountry: 'MA',
      },
    },
    employmentType: CONTRACT_SCHEMA[o.type_contrat] || 'OTHER',
    totalJobOpenings: o.nbre_postes || 1,
    directApply: true,
    url: `${SITE_URL}/emploi/${o.slug}`,
  };
  if (Array.isArray(o.required_skills) && o.required_skills.length) {
    jsonLd.skills = o.required_skills.join(', ');
  }

  const body = `
    <h1>${esc(title)}</h1>
    <p><strong>${esc(o.raison_sociale)}</strong> — ${esc(o.ville)} — ${esc(o.type_contrat)}
       — ${esc(o.nbre_postes || 1)} poste(s) — publiée le ${esc(posted)}</p>
    <div>${esc(o.full_description || o.meta_description || '').replace(/\n/g, '<br />')}</div>
    ${Array.isArray(o.required_skills) && o.required_skills.length
      ? `<p>Compétences : ${o.required_skills.map(esc).join(', ')}</p>` : ''}
    ${o.suggested_salary_range ? `<p>Rémunération indicative : ${esc(o.suggested_salary_range)}</p>` : ''}
    <p><a href="${SITE_URL}/offres">Toutes les offres d'emploi Souss-Massa</a></p>`;

  return {
    title: `${title} | ${SITE_NAME}`,
    description,
    canonical: `${SITE_URL}/emploi/${o.slug}`,
    type: 'article',
    jsonLd,
    body,
    found: true,
  };
}

// Google for Jobs exige une date de fin credible. 60 jours apres publication
// correspond a la duree de vie reelle des offres ANAPEC reprises ici.
function validThrough(posted: string): string {
  const d = new Date(posted);
  if (isNaN(d.getTime())) {
    const fallback = new Date();
    fallback.setDate(fallback.getDate() + 60);
    return fallback.toISOString().slice(0, 10);
  }
  d.setDate(d.getDate() + 60);
  return d.toISOString().slice(0, 10);
}

// --- Article Observatoire -------------------------------------------------
async function articleMeta(slug: string): Promise<Meta> {
  const rows = await sbGet(
    `observatoire_articles?select=*&statut=eq.publie&slug=eq.${encodeURIComponent(slug)}&limit=1`,
  );
  if (rows === null) return { ...emptyMeta(), degraded: true };
  const a = rows[0];
  if (!a) return emptyMeta();

  const description = clamp(a.meta_description || a.chapo || a.titre, 158);
  return {
    title: `${a.titre} | ${SITE_NAME}`,
    description,
    canonical: `${SITE_URL}/observatoire/${a.slug}`,
    type: 'article',
    jsonLd: {
      '@context': 'https://schema.org',
      '@type': 'NewsArticle',
      headline: a.titre,
      description,
      datePublished: String(a.date_publi || '').slice(0, 10),
      dateModified: String(a.date_publi || '').slice(0, 10),
      // Pas de signature personnelle : l'auteur declare est l'Observatoire.
      // `NewsArticle` exige un `author`, on ne peut pas simplement l'omettre.
      author: {
        '@type': 'Organization',
        name: 'Observatoire de l’emploi Souss-Massa',
        url: `${SITE_URL}/observatoire`,
      },
      publisher: { '@type': 'Organization', name: SITE_NAME, url: SITE_URL },
      mainEntityOfPage: { '@type': 'WebPage', '@id': `${SITE_URL}/observatoire/${a.slug}` },
      inLanguage: 'fr',
    },
    body: `<h1>${esc(a.titre)}</h1><p>${esc(a.chapo || '')}</p>`,
    found: true,
  };
}

// Identique a `slugify` de components/SEO.tsx : les URL /recrutement/{slug} sont
// construites cote client a partir de `raison_sociale`, il n'existe aucune
// colonne slug pour les entreprises. Les deux implementations doivent rester
// rigoureusement equivalentes, sinon la page pre-rendue ne correspond plus a
// celle que React affiche.
function slugifyCompany(text: string): string {
  return String(text || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '');
}

interface CompanyOffer {
  raison_sociale: string;
  ville: string;
  nbre_postes: number | null;
  emploi_metier: string;
  slug: string;
}

// Index des offres actives, mis en cache dans l'instance edge : la page
// entreprise a besoin de TOUTES les offres pour retrouver celle dont le nom
// slugifie correspond a l'URL demandee.
let offersCache: { rows: CompanyOffer[]; at: number } | null = null;
const OFFERS_TTL = 5 * 60 * 1000;

async function loadOffers(): Promise<CompanyOffer[] | null> {
  if (offersCache && Date.now() - offersCache.at < OFFERS_TTL) return offersCache.rows;
  // Pagine : au-dela de 1 000 offres actives, une page entreprise aurait
  // perdu une partie de ses offres.
  const rows = await lireTout(
    `${SUPABASE_URL}/rest/v1/job_offers?select=raison_sociale,ville,nbre_postes,emploi_metier,slug&statut=eq.active&order=id.asc`,
    { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}` },
  ).catch(() => null);
  if (rows === null) return offersCache?.rows || null;
  offersCache = { rows: rows as CompanyOffer[], at: Date.now() };
  return offersCache.rows;
}

// --- Page entreprise /recrutement/{slug} ----------------------------------
async function companyMeta(slug: string): Promise<Meta> {
  const all = await loadOffers();
  if (all === null) return { ...emptyMeta(), degraded: true };

  const offers = all.filter((o) => slugifyCompany(o.raison_sociale) === slug);
  if (offers.length === 0) return emptyMeta();

  const company = offers[0].raison_sociale;
  const cities = Array.from(new Set(offers.map((o) => o.ville).filter(Boolean)));
  const totalPostes = offers.reduce((s, o) => s + (Number(o.nbre_postes) || 1), 0);
  const cityLabel = cities.length === 1 ? cities[0] : 'Souss-Massa';
  const plurielO = offers.length > 1 ? 's' : '';
  const plurielP = totalPostes > 1 ? 's' : '';

  // Titre et description repris a l'identique de pages/CompanyJobs.tsx : le
  // robot social et le visiteur doivent lire la meme chose.
  const title = `Recrutement ${company} à ${cityLabel} — offres d'emploi`;
  const description = clamp(
    `${company} recrute à ${cityLabel} : ${offers.length} offre${plurielO} d'emploi ` +
    `(${totalPostes} poste${plurielP}) à pourvoir dans la région Souss-Massa. Postulez en ligne.`,
    158,
  );

  return {
    title: `${title} | ${SITE_NAME}`,
    description,
    canonical: `${SITE_URL}/recrutement/${slug}`,
    type: 'website',
    jsonLd: {
      '@context': 'https://schema.org',
      '@type': 'ItemList',
      name: `Offres d'emploi — ${company}`,
      numberOfItems: offers.length,
      itemListElement: offers.slice(0, 30).map((o, i) => ({
        '@type': 'ListItem',
        position: i + 1,
        url: `${SITE_URL}/emploi/${o.slug}`,
        name: o.emploi_metier,
      })),
    },
    body: `
      <h1>Recrutement ${esc(company)}</h1>
      <p>${esc(offers.length)} offre${plurielO} d'emploi · ${esc(totalPostes)} poste${plurielP}${
        cities.length ? ` · ${cities.map(esc).join(', ')}` : ''}</p>
      <ul>${offers.slice(0, 30).map((o) =>
        `<li><a href="${SITE_URL}/emploi/${encodeURIComponent(o.slug)}">${esc(o.emploi_metier)} — ${esc(o.ville)}</a></li>`,
      ).join('')}</ul>`,
    found: true,
  };
}

// --- Page ville /offres/{ville} -------------------------------------------
// Les villes sans aucune offre active (ou inconnues) renvoyaient un 200 avec un
// contenu vide (« Aucune offre… ») ou une redirection cote client : Google les
// classait en « soft 404 ». On renvoie desormais un vrai 404 pour ces URL, et
// des balises <head> correctes pour les villes qui ont des offres.
async function cityMeta(slug: string): Promise<Meta> {
  const all = await loadOffers();
  if (all === null) return { ...emptyMeta(), degraded: true };

  const offers = all.filter((o) => slugifyCompany(o.ville) === slug);
  if (offers.length === 0) return emptyMeta();   // ville vide/inconnue → 404

  const cityName = offers[0].ville;
  const totalPostes = offers.reduce((s, o) => s + (Number(o.nbre_postes) || 1), 0);
  const plurielO = offers.length > 1 ? 's' : '';
  const plurielP = totalPostes > 1 ? 's' : '';

  const title = `Emploi à ${cityName} : offres d'emploi et recrutement`;
  const description = clamp(
    `Toutes les offres d'emploi à ${cityName} (Souss-Massa) : ${offers.length} annonce${plurielO} ` +
    `(${totalPostes} poste${plurielP}) en CDI, CDD, stage et intérim. Jobs in ${cityName}. Postulez gratuitement en ligne.`,
    158,
  );

  return {
    title: `${title} | ${SITE_NAME}`,
    description,
    canonical: `${SITE_URL}/offres/${slug}`,
    type: 'website',
    jsonLd: {
      '@context': 'https://schema.org',
      '@type': 'ItemList',
      name: `Offres d'emploi à ${cityName}`,
      numberOfItems: offers.length,
      itemListElement: offers.slice(0, 30).map((o, i) => ({
        '@type': 'ListItem',
        position: i + 1,
        url: `${SITE_URL}/emploi/${o.slug}`,
        name: o.emploi_metier,
      })),
    },
    body: `
      <h1>Offres d'emploi à ${esc(cityName)}</h1>
      <p>${esc(offers.length)} offre${plurielO} d'emploi · ${esc(totalPostes)} poste${plurielP} à ${esc(cityName)}, région Souss-Massa.</p>
      <ul>${offers.slice(0, 30).map((o) =>
        `<li><a href="${SITE_URL}/emploi/${encodeURIComponent(o.slug)}">${esc(o.emploi_metier)} — ${esc(o.ville)}</a></li>`,
      ).join('')}</ul>`,
    found: true,
  };
}

// --- CVtheque publique /cvtheque[/metier|ville/{slug}] ----------------------
// Profils ANONYMISES, publies avec un accord distinct du candidat (migration
// 039). Les fonctions RPC ne renvoient ni nom, ni e-mail, ni telephone : ce
// pre-rendu ne peut donc rien exposer de plus que la page elle-meme.
async function cvthequeMeta(kind: 'hub' | 'metier' | 'ville', slug: string): Promise<Meta> {
  const index = await sbGet('rpc/cvtheque_public_index');
  if (index === null) return { ...emptyMeta(), degraded: true };

  const total = Number(index.find((e: any) => e.kind === 'total')?.n || 0);
  const entree = kind === 'hub' ? null : index.find((e: any) => e.kind === kind && e.slug === slug);
  if (kind !== 'hub' && !entree) return emptyMeta();     // metier/ville sans profil → 404

  const qs = kind === 'metier' ? `&p_metier=${encodeURIComponent(slug)}`
    : kind === 'ville' ? `&p_ville=${encodeURIComponent(slug)}` : '';
  const profils = (await sbGet(`rpc/cvtheque_publics?p_limit=40${qs}`)) || [];
  const n = entree ? Number(entree.n) : total;
  const pl = n > 1 ? 's' : '';

  const title = kind === 'metier' ? `CV ${entree.label} — profils de candidats à Agadir et Souss-Massa`
    : kind === 'ville' ? `CV de candidats à ${entree.label} — CVthèque gratuite`
    : 'CVthèque gratuite Souss-Massa : profils de candidats en accès libre';
  const h1 = kind === 'metier' ? `Profils ${entree.label}` : kind === 'ville' ? `Candidats à ${entree.label}` : 'CVthèque en accès libre';
  const description = clamp(kind === 'hub'
    ? `${total || 'Des'} profils de candidats de la région Souss-Massa (Agadir, Inezgane, Taroudant…) consultables gratuitement, par métier et par ville. Contact du candidat sur demande.`
    : `${n} profil${pl} ${kind === 'metier' ? `en ${entree.label}` : `à ${entree.label}`} : métier, niveau d'études, expérience et compétences. Consultation gratuite, mise en relation par e-mail.`, 158);
  const canonical = `${SITE_URL}/cvtheque${kind === 'hub' ? '' : `/${kind}/${slug}`}`;

  const liens = (k: string) => index.filter((e: any) => e.kind === k).map((e: any) =>
    `<li><a href="${SITE_URL}/cvtheque/${k}/${encodeURIComponent(e.slug)}">${esc(e.label)} (${esc(e.n)})</a></li>`).join('');

  return {
    title: `${title} | ${SITE_NAME}`,
    description,
    canonical,
    type: 'website',
    jsonLd: {
      '@context': 'https://schema.org',
      '@type': 'ItemList',
      name: h1,
      numberOfItems: n,
      itemListElement: profils.slice(0, 30).map((p: any, i: number) => ({
        '@type': 'ListItem',
        position: i + 1,
        url: `${SITE_URL}/cvtheque/profil/${p.code}`,
        name: p.intitule || p.metier_label,
      })),
    },
    body: `
      <h1>${esc(h1)}</h1>
      <p>${esc(n)} profil${pl} anonymisé${pl} de candidats de la région Souss-Massa, publiés avec leur accord. Coordonnées jamais affichées : mise en relation par e-mail.</p>
      <ul>${profils.slice(0, 40).map((p: any) =>
        `<li><a href="${SITE_URL}/cvtheque/profil/${esc(p.code)}">${esc(p.intitule || p.metier_label)}</a>` +
        ` — ${esc([p.ville, p.niveau, p.experience_years != null ? `${p.experience_years} an(s) d'expérience` : ''].filter(Boolean).join(', '))}` +
        `${p.competences?.length ? ` — ${esc(p.competences.slice(0, 8).join(', '))}` : ''}</li>`,
      ).join('')}</ul>
      <h2>Par métier</h2><ul>${liens('metier')}</ul>
      <h2>Par ville</h2><ul>${liens('ville')}</ul>`,
    found: true,
  };
}

function emptyMeta(): Meta {
  return { title: '', description: '', canonical: '', type: 'website', found: false };
}

// --- Injection dans le <head> --------------------------------------------
// On remplace les balises existantes plutot que d'en ajouter : deux <title> ou
// deux canonical dans la meme page, c'est un signal contradictoire pour Google.
function inject(html: string, meta: Meta): string {
  let out = html;

  out = out.replace(/<title>[\s\S]*?<\/title>/i, `<title>${esc(meta.title)}</title>`);
  out = out.replace(
    /<meta\s+name="description"[^>]*>/i,
    `<meta name="description" content="${esc(meta.description)}" />`,
  );
  out = out.replace(
    /<link\s+rel="canonical"[^>]*>/i,
    `<link rel="canonical" href="${esc(meta.canonical)}" />`,
  );
  out = out.replace(
    /<meta\s+property="og:title"[^>]*>/i,
    `<meta property="og:title" content="${esc(meta.title)}" />`,
  );
  out = out.replace(
    /<meta\s+property="og:description"[^>]*>/i,
    `<meta property="og:description" content="${esc(meta.description)}" />`,
  );
  out = out.replace(
    /<meta\s+property="og:url"[^>]*>/i,
    `<meta property="og:url" content="${esc(meta.canonical)}" />`,
  );
  out = out.replace(
    /<meta\s+property="og:type"[^>]*>/i,
    `<meta property="og:type" content="${esc(meta.type)}" />`,
  );
  out = out.replace(
    /<meta\s+name="twitter:title"[^>]*>/i,
    `<meta name="twitter:title" content="${esc(meta.title)}" />`,
  );
  out = out.replace(
    /<meta\s+name="twitter:description"[^>]*>/i,
    `<meta name="twitter:description" content="${esc(meta.description)}" />`,
  );

  if (meta.jsonLd) {
    // `</script>` a l'interieur d'une chaine JSON refermerait la balise.
    const ld = JSON.stringify(meta.jsonLd).replace(/</g, '\\u003c');
    out = out.replace('</head>', `    <script type="application/ld+json">${ld}</script>\n  </head>`);
  }

  // Contenu pour les robots qui n'executent pas JavaScript. Dans <noscript> :
  // strictement invisible pour un visiteur normal, donc aucun risque de
  // clignotement avant le montage de React.
  if (meta.body) {
    out = out.replace('<div id="root"></div>', `<div id="root"></div>\n    <noscript>${meta.body}</noscript>`);
  }

  return out;
}

// index.html est un fichier statique du deploiement : on le relit a la volee
// pour ne jamais coder en dur le nom hashe du bundle. Mise en cache dans
// l'instance edge pour eviter un aller-retour a chaque requete.
let shellCache: { html: string; at: number } | null = null;
const SHELL_TTL = 5 * 60 * 1000;

async function loadShell(origin: string): Promise<string | null> {
  if (shellCache && Date.now() - shellCache.at < SHELL_TTL) return shellCache.html;
  try {
    const res = await fetch(`${origin}/index.html`, { headers: { 'x-prerender': '1' } });
    if (!res.ok) return shellCache?.html || null;
    const html = await res.text();
    if (!html.includes('<div id="root">')) return shellCache?.html || null;
    shellCache = { html, at: Date.now() };
    return html;
  } catch {
    return shellCache?.html || null;
  }
}

export default async function handler(req: Request) {
  const url = new URL(req.url);
  // Le chemin d'origine est passe par la reecriture vercel.json (`?p=...`).
  const path = url.searchParams.get('p') || url.pathname;

  const shell = await loadShell(url.origin);
  if (!shell) {
    // Impossible de lire le shell : on laisse Vercel servir la page normalement.
    return Response.redirect(`${url.origin}/index.html`, 302);
  }

  // Cache CDN : une page reussie est gardee 24 h (revalidation en arriere-plan
  // pendant 7 jours). Avec 5 min, chaque passage d'un robot sur les ~500 offres
  // relancait la fonction : c'est ce qui a epuise le quota « Fluid Active CPU »
  // du plan gratuit Vercel (alerte du 09/12/2026). Chaque deploiement (import
  // d'offres) vide de toute facon le cache, et une offre nouvelle a une URL
  // nouvelle. Les replis (Supabase muet, erreur) restent en cache court pour
  // ne pas figer une page degradee.
  const send = (html: string, status = 200, long = false) =>
    new Response(html, {
      status,
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': long
          ? 'public, s-maxage=86400, stale-while-revalidate=604800'
          : 'public, s-maxage=300, stale-while-revalidate=3600',
      },
    });

  try {
    let meta: Meta | null = null;
    const offer = /^\/emploi\/([^/?#]+)/.exec(path);
    const article = /^\/observatoire\/([^/?#]+)/.exec(path);
    const company = /^\/recrutement\/([^/?#]+)/.exec(path);
    const city = /^\/offres\/([^/?#]+)/.exec(path);
    const cvList = /^\/cvtheque\/(metier|ville)\/([^/?#]+)/.exec(path);
    const cvHub = /^\/cvtheque\/?$/.test(path);

    if (offer) meta = await offerMeta(decodeURIComponent(offer[1]));
    else if (article) meta = await articleMeta(decodeURIComponent(article[1]));
    else if (company) meta = await companyMeta(decodeURIComponent(company[1]));
    else if (city) meta = await cityMeta(decodeURIComponent(city[1]));
    else if (cvList) meta = await cvthequeMeta(cvList[1] as 'metier' | 'ville', decodeURIComponent(cvList[2]));
    else if (cvHub) meta = await cvthequeMeta('hub', '');

    if (!meta || meta.degraded) return send(shell);        // Supabase muet : statu quo
    if (!meta.found) {
      // La ressource n'existe vraiment pas : un vrai 404 evite les « soft 404 »
      // dans la Search Console. Le SPA affiche sa page NotFound normalement.
      return send(shell.replace(
        /<meta\s+name="robots"[^>]*>/i,
        '<meta name="robots" content="noindex, follow" />',
      ), 404, true);
    }
    return send(inject(shell, meta), 200, true);
  } catch {
    return send(shell);
  }
}
