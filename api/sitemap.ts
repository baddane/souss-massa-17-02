import { lireTout } from './_lireTout.js';

export const config = { runtime: 'edge' };

const SUPABASE_URL = 'https://tqrhxhoqqktnhttzmoqt.supabase.co';
const SUPABASE_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InRxcmh4aG9xcWt0bmh0dHptb3F0Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzA5MzgwNDcsImV4cCI6MjA4NjUxNDA0N30.hkxJ6XW6CGkAnAaXYabr049eiiEnOYpuinMoHf-TkfM';
const SITE_URL = 'https://www.soussmassa-rh.com';

function toISODate(raw: string | null | undefined): string | null {
  if (!raw) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    const d = new Date(raw);
    return isNaN(d.getTime()) ? null : raw;
  }
  if (/^\d{4}-\d{2}-\d{2}T/.test(raw)) {
    const d = new Date(raw);
    return isNaN(d.getTime()) ? null : d.toISOString().split('T')[0];
  }
  if (/^\d{2}\/\d{2}\/\d{4}$/.test(raw)) {
    const [dd, mm, yyyy] = raw.split('/');
    const d = new Date(`${yyyy}-${mm}-${dd}`);
    return isNaN(d.getTime()) ? null : `${yyyy}-${mm}-${dd}`;
  }
  const d = new Date(raw);
  return isNaN(d.getTime()) ? null : d.toISOString().split('T')[0];
}

export default async function handler() {
  try {
    // Lecture paginee : au-dela de 1 000 offres, une requete simple tronque
    // le sitemap sans le dire.
    const offers: any[] = await lireTout(
      `${SUPABASE_URL}/rest/v1/job_offers?select=slug,date_offre,ville,raison_sociale&statut=eq.active&order=date_offre.desc,id.asc`,
      { 'apikey': SUPABASE_KEY, 'Authorization': `Bearer ${SUPABASE_KEY}` },
    ).catch(() => []);

    const obsRes = await fetch(
      `${SUPABASE_URL}/rest/v1/observatoire_articles?select=slug,date_publi&statut=eq.publie&order=date_publi.desc`,
      { headers: { 'apikey': SUPABASE_KEY, 'Authorization': `Bearer ${SUPABASE_KEY}` } }
    );
    const obsArticles = obsRes.ok ? await obsRes.json() : [];

    const today = new Date().toISOString().split('T')[0];

    const staticPages = [
      { url: '/', priority: '1.0', changefreq: 'daily' },
      { url: '/offres', priority: '0.9', changefreq: 'daily' },
      { url: '/recruter', priority: '0.8', changefreq: 'monthly' },
      { url: '/cvtheque-gratuite', priority: '0.8', changefreq: 'weekly' },
      { url: '/cabinet-recrutement-agadir', priority: '0.7', changefreq: 'monthly' },
      { url: '/observatoire', priority: '0.8', changefreq: 'daily' },
      { url: '/outils', priority: '0.8', changefreq: 'weekly' },
      { url: '/outils/cv', priority: '0.8', changefreq: 'monthly' },
      { url: '/outils/lettre-motivation', priority: '0.7', changefreq: 'monthly' },
      { url: '/outils/salaire-net', priority: '0.8', changefreq: 'monthly' },
      { url: '/outils/analyse-cv', priority: '0.7', changefreq: 'monthly' },
      { url: '/outils/projet-professionnel', priority: '0.7', changefreq: 'monthly' },
      // '/inscription-candidat' retire tant que les inscriptions candidat sont
      // fermees (`INSCRIPTION_CANDIDAT_OUVERTE` dans src/config/features.ts) :
      // la page redirige, l'indexer enverrait Google sur une redirection.
      // `api/` est resolu a l'execution et ne peut pas importer `src/`, d'ou
      // cette ligne a rebasculer a la main lors de la reouverture.
      // Page d'acquisition principale cote candidat : c'est elle qui doit
      // capter « deposer CV Agadir », requete bien plus volumineuse qu'un
      // intitule de poste. D'ou une priorite alignee sur /offres.
      { url: '/deposer-mon-cv', priority: '0.9', changefreq: 'weekly' },
      { url: '/contact', priority: '0.5', changefreq: 'monthly' },
    ];

    const sectorPages = [
      'informatique', 'commercial', 'administratif', 'industrie',
      'sante', 'enseignement', 'tourisme', 'construction',
    ].map(s => ({ url: `/offres?sector=${s}`, priority: '0.7', changefreq: 'daily' }));

    const slugifyCo = (t: string) => String(t || '').toLowerCase().normalize('NFD')
      .replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');

    // Pages ville indexables /offres/:ville (villes reellement presentes dans les offres)
    const cities = Array.from(
      new Set((offers as any[]).map(o => o.ville).filter(Boolean))
    ).sort();
    const cityPages = cities.map(c => ({
      url: `/offres/${slugifyCo(c)}`,
      priority: '0.7',
      changefreq: 'daily',
    }));

    const recruiterPages = [
      'agadir', 'inezgane', 'ait-melloul', 'taroudant', 'tiznit', 'oulad-teima', 'biougra',
    ].map(s => ({ url: `/recruter/${s}`, priority: '0.7', changefreq: 'monthly' }));

    const companySlugs = Array.from(new Set(
      (offers as any[]).map(o => o.raison_sociale)
        .filter((n: string) => n && n.trim().length >= 3 && !/confidentiel/i.test(n))
        .map(slugifyCo).filter(Boolean)
    ));
    const companyPages = companySlugs.map(s => ({ url: `/recrutement/${s}`, priority: '0.6', changefreq: 'weekly' }));

    // CVtheque publique : hub + listes metier/ville ayant au moins un profil
    // publie. Les fiches individuelles sont en noindex et restent hors sitemap.
    const cvIndexRes = await fetch(`${SUPABASE_URL}/rest/v1/rpc/cvtheque_public_index`, {
      headers: { 'apikey': SUPABASE_KEY, 'Authorization': `Bearer ${SUPABASE_KEY}` },
    }).catch(() => null);
    const cvIndex: any[] = cvIndexRes && cvIndexRes.ok ? await cvIndexRes.json().catch(() => []) : [];
    const cvthequePages = Array.isArray(cvIndex) && cvIndex.length ? [
      { url: '/cvtheque', priority: '0.8', changefreq: 'daily' },
      ...cvIndex.filter((e) => (e.kind === 'metier' || e.kind === 'ville') && Number(e.n) > 0)
        .map((e) => ({ url: `/cvtheque/${e.kind}/${encodeURIComponent(e.slug)}`, priority: '0.6', changefreq: 'weekly' })),
    ] : [];

    const allPages = [...staticPages, ...sectorPages, ...cityPages, ...recruiterPages, ...companyPages, ...cvthequePages];

    const urls = allPages
      .map(p => `  <url>
    <loc>${SITE_URL}${p.url}</loc>
    <lastmod>${today}</lastmod>
    <changefreq>${p.changefreq}</changefreq>
    <priority>${p.priority}</priority>
  </url>`)
      .concat(
        (offers as any[]).map(o => `  <url>
    <loc>${SITE_URL}/emploi/${o.slug}</loc>
    <lastmod>${toISODate(o.date_offre) || today}</lastmod>
    <changefreq>weekly</changefreq>
    <priority>0.8</priority>
  </url>`)
      )
      .concat(
        (obsArticles as any[]).map(a => `  <url>
    <loc>${SITE_URL}/observatoire/${a.slug}</loc>
    <lastmod>${toISODate(a.date_publi) || today}</lastmod>
    <changefreq>monthly</changefreq>
    <priority>0.7</priority>
  </url>`)
      )
      .join('\n');

    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls}
</urlset>`;

    return new Response(xml, {
      status: 200,
      headers: {
        'Content-Type': 'application/xml',
        'Cache-Control': 'public, s-maxage=21600, stale-while-revalidate=86400',
      },
    });
  } catch {
    const today = new Date().toISOString().split('T')[0];
    const fallback = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url><loc>${SITE_URL}/</loc><lastmod>${today}</lastmod><priority>1.0</priority></url>
  <url><loc>${SITE_URL}/offres</loc><lastmod>${today}</lastmod><priority>0.9</priority></url>
</urlset>`;
    return new Response(fallback, {
      status: 200,
      headers: { 'Content-Type': 'application/xml' },
    });
  }
}
