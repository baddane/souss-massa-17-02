import { promises as dns } from 'node:dns';
import { sendBrevoEmail, estAdresseTechnique } from './_brevo.js';
import { corpsMessage, texteMessage } from './_gabarit.js';

// Notification « Nouvelle candidature » au recruteur, avec le CV JOINT quand
// — et seulement quand — l'adresse du recruteur est verifiee.
//
// Decision de l'exploitant (16/12/2026) : « oui pour l'envoi des CV, mais il
// faut que l'e-mail du recruteur soit correct ». Le CV contient le nom, les
// coordonnees et le parcours du candidat : l'envoyer a une adresse erronee le
// remettrait a un inconnu. D'ou une verification qui ECHOUE FERME — tout
// doute (DNS injoignable, API Brevo en panne) vaut refus.
//
// Une adresse est verifiee si elle passe les quatre controles :
//   1. format valide, et ce n'est pas un identifiant technique ;
//   2. son domaine a un serveur de messagerie (enregistrement MX) ;
//   3. aucun rebond, blocage ni plainte connus chez Brevo ;
//   4. une preuve qu'elle appartient bien au recruteur : il s'est deja
//      connecte a son compte (il a donc recu son mot de passe a cette
//      adresse), OU l'admin l'a validee (table `emails_verifies`).
//
// Le consentement du candidat est celui de sa candidature : il a postule a
// CETTE offre, et le formulaire annonce « Votre CV sera envoyé directement au
// recruteur ». Le CV ne part donc qu'au proprietaire de l'offre, jamais
// ailleurs.

export const SUPABASE_URL = 'https://tqrhxhoqqktnhttzmoqt.supabase.co';
const SITE_URL = 'https://www.soussmassa-rh.com';
const EMAIL_RE = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*\.[a-z]{2,}$/i;
/** Au-dela, le CV n'est pas joint (limites Brevo, boites des recruteurs). */
const TAILLE_MAX_CV = 5 * 1024 * 1024;

type Sb = Record<string, string>;

// Le pied du gabarit commun invite a repondre « stop ». Ici la reponse va au
// CANDIDAT (replyTo) : le pied doit dire pourquoi le recruteur recoit ce
// message, pas l'inviter a ecrire « stop » a un candidat.
const STOP = 'Pour ne plus être contacté, répondez « stop ».';
const PIED = 'Vous recevez ce message car vous avez publié cette offre sur SoussMassa-RH.';

export interface Verification {
  ok: boolean;
  preuve?: 'connexion' | 'admin';
  raison?: string;
  // `bloquant` : l'adresse ne doit recevoir AUCUN e-mail (rebond assure ou
  // deja constate). Sinon, une notification sans CV reste possible.
  bloquant?: boolean;
}

// Meme regle que slugify() de components/SEO.tsx et outreach_slug() en SQL
// (api/ ne peut pas importer les fichiers du front).
function slugify(text: string): string {
  return String(text || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');
}

async function avecDelai<T>(p: Promise<T>, ms: number): Promise<T> {
  let t: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([p, new Promise<T>((_, rej) => { t = setTimeout(() => rej(new Error('délai dépassé')), ms); })]);
  } finally { if (t) clearTimeout(t); }
}

/** Le domaine recoit-il du courrier ? */
async function domaineRecoit(domaine: string): Promise<{ ok: boolean; raison?: string }> {
  try {
    const mx = await avecDelai(dns.resolveMx(domaine), 4000);
    if (mx.some((m) => m.exchange && m.exchange !== '.')) return { ok: true };
    return { ok: false, raison: `le domaine ${domaine} n'accepte pas de courrier (MX nul)` };
  } catch (e: any) {
    if (e?.code === 'ENOTFOUND' || e?.code === 'ENODATA' || e?.code === 'NXDOMAIN') {
      return { ok: false, raison: `le domaine ${domaine} n'a pas de serveur de messagerie (aucun MX)` };
    }
    return { ok: false, raison: `vérification du domaine ${domaine} impossible (${e?.code || e?.message || 'DNS'})` };
  }
}

/** Rebond, blocage, adresse invalide ou plainte deja connus chez Brevo. */
async function incidentBrevo(email: string): Promise<{ incident: string | null; erreur?: string }> {
  const key = process.env.BREVO_API_KEY;
  if (!key) return { incident: null, erreur: 'clé Brevo absente' };
  const h = { 'api-key': key, accept: 'application/json' };
  try {
    // Evenements des 90 derniers jours (limite de l'API).
    for (const [event, libelle] of [
      ['hardBounces', 'rebond définitif'], ['invalid', 'adresse invalide'],
      ['blocked', 'adresse bloquée'], ['spam', 'plainte pour spam'],
    ] as const) {
      const r = await avecDelai(fetch(
        `https://api.brevo.com/v3/smtp/statistics/events?limit=1&days=90&event=${event}&email=${encodeURIComponent(email)}`,
        { headers: h },
      ), 5000);
      if (!r.ok) return { incident: null, erreur: `Brevo ${r.status}` };
      const j: any = await r.json().catch(() => ({}));
      if (Array.isArray(j?.events) && j.events.length) return { incident: `${libelle} chez Brevo` };
    }
    // Liste de blocage transactionnelle, au-dela des 90 jours.
    for (let offset = 0; offset < 1000; offset += 100) {
      const r = await avecDelai(fetch(`https://api.brevo.com/v3/smtp/blockedContacts?limit=100&offset=${offset}`, { headers: h }), 5000);
      if (!r.ok) return { incident: null, erreur: `Brevo ${r.status}` };
      const j: any = await r.json().catch(() => ({}));
      const liste: any[] = Array.isArray(j?.contacts) ? j.contacts : [];
      const trouve = liste.find((c) => String(c?.email || '').toLowerCase() === email);
      if (trouve) return { incident: `adresse bloquée chez Brevo (${trouve?.reason?.message || trouve?.reason?.code || 'rebond'})` };
      if (liste.length < 100) break;
    }
    return { incident: null };
  } catch (e: any) {
    return { incident: null, erreur: String(e?.message || e) };
  }
}

async function valideeParAdmin(sb: Sb, email: string): Promise<boolean> {
  const r = await fetch(`${SUPABASE_URL}/rest/v1/emails_verifies?select=email&email=eq.${encodeURIComponent(email)}`, { headers: sb });
  if (!r.ok) return false; // table absente = pas de validation
  const j = await r.json();
  return Array.isArray(j) && j.length > 0;
}

/** Le recruteur s'est-il deja connecte, avec CETTE adresse comme login ? */
async function connecteAvec(sb: Sb, companyId: string, email: string): Promise<boolean> {
  const r = await fetch(`${SUPABASE_URL}/auth/v1/admin/users/${encodeURIComponent(companyId)}`, { headers: sb });
  if (!r.ok) return false;
  const u: any = await r.json().catch(() => ({}));
  return Boolean(u?.last_sign_in_at) && String(u?.email || '').trim().toLowerCase() === email;
}

export async function verifierAdresse(
  sb: Sb, brut: string, opts: { companyId?: string; adminSeulement?: boolean } = {},
): Promise<Verification> {
  const email = String(brut || '').trim().toLowerCase();
  if (!EMAIL_RE.test(email)) return { ok: false, raison: 'adresse au format invalide', bloquant: true };
  if (estAdresseTechnique(email)) return { ok: false, raison: 'identifiant technique, pas d\'adresse réelle', bloquant: true };

  const dom = await domaineRecoit(email.split('@')[1]);
  if (!dom.ok) return { ok: false, raison: dom.raison!, bloquant: !/impossible/.test(dom.raison || '') };

  const b = await incidentBrevo(email);
  if (b.incident) return { ok: false, raison: b.incident, bloquant: true };
  if (b.erreur) return { ok: false, raison: `historique Brevo illisible (${b.erreur})`, bloquant: false };

  if (await valideeParAdmin(sb, email)) return { ok: true, preuve: 'admin' };
  if (!opts.adminSeulement && opts.companyId && await connecteAvec(sb, opts.companyId, email)) {
    return { ok: true, preuve: 'connexion' };
  }
  return {
    ok: false, bloquant: false,
    raison: 'adresse non confirmée (le recruteur ne s\'est jamais connecté et l\'admin ne l\'a pas validée)',
  };
}

async function journaliser(sb: Sb, ligne: Record<string, unknown>) {
  // Best effort : table absente (migration 040 non appliquee) = rien de journalise.
  await fetch(`${SUPABASE_URL}/rest/v1/cv_envois?on_conflict=candidature_id`, {
    method: 'POST',
    headers: { ...sb, Prefer: 'resolution=merge-duplicates,return=minimal' },
    body: JSON.stringify({ ...ligne, updated_at: new Date().toISOString() }),
  }).catch(() => undefined);
}

async function telechargerCv(sb: Sb, chemin: string): Promise<{ contenu: string } | { raison: string }> {
  const url = `${SUPABASE_URL}/storage/v1/object/cvs/${chemin.split('/').map(encodeURIComponent).join('/')}`;
  const r = await fetch(url, { headers: { apikey: sb.apikey, Authorization: sb.Authorization } });
  if (!r.ok) return { raison: `CV introuvable dans le stockage (${r.status})` };
  const buf = Buffer.from(await r.arrayBuffer());
  if (buf.length > TAILLE_MAX_CV) return { raison: 'CV trop lourd pour être joint (plus de 5 Mo)' };
  return { contenu: buf.toString('base64') };
}

export type Resultat = {
  ok: true;
  resultat?: 'cv_joint' | 'sans_cv' | 'non_envoye';
  raison?: string;
  skipped?: string;
  alreadyNotified?: boolean;
};

/**
 * Previent le proprietaire de l'offre qu'une candidature est arrivee, CV joint
 * si son adresse est verifiee. Idempotent : `notified_company` est pose avant
 * l'envoi, et seulement quand un e-mail part — une candidature restee sans
 * e-mail (adresse a confirmer) pourra partir plus tard, une fois l'adresse
 * validee par l'admin.
 */
export async function notifierCandidature(sb: Sb, id: string): Promise<Resultat> {
  const candRes = await fetch(
    `${SUPABASE_URL}/rest/v1/candidatures?select=id,job_ref,job_title,candidate_name,candidate_email,cv_path,cv_filename,notified_company&id=eq.${encodeURIComponent(id)}`,
    { headers: sb },
  );
  const cands = candRes.ok ? await candRes.json() : [];
  if (!Array.isArray(cands) || cands.length === 0) throw Object.assign(new Error('Candidature introuvable'), { status: 404 });
  const cand = cands[0];
  if (cand.notified_company) return { ok: true, alreadyNotified: true };

  const offRes = await fetch(
    `${SUPABASE_URL}/rest/v1/job_offers?select=company_id&ref_offre=eq.${encodeURIComponent(cand.job_ref)}`,
    { headers: sb },
  );
  const offers = offRes.ok ? await offRes.json() : [];
  const companyId = Array.isArray(offers) && offers.length ? offers[0].company_id : null;
  if (!companyId) return { ok: true, skipped: 'offre sans entreprise rattachee' };

  const compRes = await fetch(
    `${SUPABASE_URL}/rest/v1/comptes_entreprise?select=email,nom_entreprise,statut&id=eq.${encodeURIComponent(companyId)}`,
    { headers: sb },
  );
  const comps = compRes.ok ? await compRes.json() : [];
  if (!Array.isArray(comps) || comps.length === 0) return { ok: true, skipped: 'entreprise introuvable' };
  const { email: login, nom_entreprise: nom, statut } = comps[0];
  if (statut !== 'valide') return { ok: true, skipped: 'entreprise non validee' };

  // Destinataire : le login s'il est reel. Sinon (identifiant technique),
  // l'adresse de prospection de l'entreprise, mais seulement si l'admin l'a
  // validee : rien ne relie cette adresse au compte, hors son jugement.
  let destinataire = String(login || '').trim().toLowerCase();
  let verif: Verification;
  if (estAdresseTechnique(destinataire)) {
    const t = await fetch(
      `${SUPABASE_URL}/rest/v1/outreach_targets?select=email&slug=eq.${encodeURIComponent(slugify(nom))}`,
      { headers: sb },
    );
    const cibles = t.ok ? await t.json() : [];
    const adr = Array.isArray(cibles) && cibles.length === 1 ? String(cibles[0].email || '').trim().toLowerCase() : '';
    if (!adr) {
      await journaliser(sb, { candidature_id: id, company_id: companyId, nom_entreprise: nom, destinataire: null,
        resultat: 'non_envoye', raison: 'aucune adresse réelle connue (identifiant technique)' });
      return { ok: true, resultat: 'non_envoye', raison: 'aucune adresse réelle connue' };
    }
    destinataire = adr;
    const v = await verifierAdresse(sb, adr, { adminSeulement: true });
    // Sans validation admin, on n'ecrit pas du tout a une adresse de prospection.
    verif = v.ok ? v : { ok: false, raison: v.raison, bloquant: true };
  } else {
    verif = await verifierAdresse(sb, destinataire, { companyId });
  }

  if (!verif.ok && verif.bloquant) {
    await journaliser(sb, { candidature_id: id, company_id: companyId, nom_entreprise: nom, destinataire,
      resultat: 'non_envoye', raison: verif.raison });
    return { ok: true, resultat: 'non_envoye', raison: verif.raison };
  }

  // Le CV, seulement vers une adresse verifiee.
  let piece: { name: string; content: string } | null = null;
  let raisonSansCv = verif.ok ? '' : (verif.raison || '');
  if (verif.ok) {
    if (!cand.cv_path) raisonSansCv = 'candidature sans CV stocké';
    else {
      const dl = await telechargerCv(sb, cand.cv_path);
      if ('contenu' in dl) {
        const nomFichier = String(cand.cv_filename || cand.cv_path.split('/').pop() || 'cv.pdf').replace(/[\r\n"]/g, '');
        piece = { name: nomFichier, content: dl.contenu };
      } else raisonSansCv = dl.raison;
    }
  }

  // Drapeau AVANT l'envoi : au pire un e-mail perdu, jamais duplique.
  const flag = await fetch(`${SUPABASE_URL}/rest/v1/candidatures?id=eq.${encodeURIComponent(id)}&notified_company=is.false`, {
    method: 'PATCH',
    headers: { ...sb, Prefer: 'return=representation' },
    body: JSON.stringify({ notified_company: true }),
  });
  if (!flag.ok) throw new Error(`Marquage impossible (${flag.status})`);
  const marquees = await flag.json().catch(() => []);
  if (!Array.isArray(marquees) || marquees.length === 0) return { ok: true, alreadyNotified: true };

  const lignes = piece
    ? [
        `Bonjour${nom ? ` ${nom}` : ''},`,
        `${cand.candidate_name} vient de postuler à votre offre « ${cand.job_title} » sur SoussMassa-RH.`,
        `Son CV est joint à ce message. Pour lui répondre, il vous suffit de répondre à cet e-mail : votre réponse lui parviendra directement (${cand.candidate_email}).`,
        `Toutes vos candidatures restent consultables dans votre espace entreprise :\n${SITE_URL}/espace-entreprise`,
        'L\'équipe SoussMassa-RH',
      ]
    : [
        `Bonjour${nom ? ` ${nom}` : ''},`,
        `${cand.candidate_name} vient de postuler à votre offre « ${cand.job_title} » sur SoussMassa-RH.`,
        `Son CV et ses coordonnées vous attendent dans votre espace entreprise :\n${SITE_URL}/espace-entreprise`,
        'L\'équipe SoussMassa-RH',
      ];
  const texte = lignes.join('\n\n');

  try {
    await sendBrevoEmail({
      to: destinataire,
      toName: nom || undefined,
      subject: `Nouvelle candidature : ${cand.job_title}`,
      html: corpsMessage(texte).replace(STOP, PIED),
      text: texteMessage(texte).replace(STOP, PIED),
      // Le recruteur repond au candidat, pas a la plateforme.
      replyTo: piece && EMAIL_RE.test(String(cand.candidate_email || '').trim()) ? String(cand.candidate_email).trim() : undefined,
      attachments: piece ? [piece] : undefined,
      tags: [piece ? 'nouvelle-candidature-cv' : 'nouvelle-candidature'],
    });
  } catch (e: any) {
    // Rien n'est parti : on rend la candidature a la file pour un nouvel essai.
    await fetch(`${SUPABASE_URL}/rest/v1/candidatures?id=eq.${encodeURIComponent(id)}`, {
      method: 'PATCH', headers: { ...sb, Prefer: 'return=minimal' }, body: JSON.stringify({ notified_company: false }),
    });
    const raison = `envoi refusé par Brevo : ${String(e?.message || e).slice(0, 200)}`;
    await journaliser(sb, { candidature_id: id, company_id: companyId, nom_entreprise: nom, destinataire, resultat: 'non_envoye', raison });
    throw e;
  }

  const resultat = piece ? 'cv_joint' : 'sans_cv';
  const raison = piece ? `adresse vérifiée (${verif.ok && verif.preuve === 'admin' ? 'validée par l\'admin' : 'recruteur déjà connecté'})` : raisonSansCv;
  await journaliser(sb, { candidature_id: id, company_id: companyId, nom_entreprise: nom, destinataire, resultat, raison });
  return { ok: true, resultat, raison };
}

/**
 * Candidatures restees sans e-mail pour une entreprise (adresse validee
 * depuis par l'admin). Lot court, 30 derniers jours seulement : un CV vieux
 * de plusieurs mois n'interesse plus personne, et le candidat a pu trouver.
 */
export async function envoyerEnAttente(sb: Sb, companyId: string, limite = 10) {
  const n = Math.min(Math.max(Math.floor(limite), 1), 25);
  const offRes = await fetch(`${SUPABASE_URL}/rest/v1/job_offers?select=ref_offre&company_id=eq.${encodeURIComponent(companyId)}`, { headers: sb });
  const refs: string[] = offRes.ok ? (await offRes.json()).map((o: any) => o.ref_offre).filter(Boolean) : [];
  if (!refs.length) return { ok: true, traitees: 0, cv_joints: 0, restantes: 0, erreurs: [] as string[] };
  const depuis = new Date(Date.now() - 30 * 86400_000).toISOString();
  const liste = refs.map((r) => `"${r.replace(/"/g, '')}"`).join(',');
  const cRes = await fetch(
    `${SUPABASE_URL}/rest/v1/candidatures?select=id&notified_company=is.false&created_at=gte.${depuis}`
    + `&job_ref=in.(${encodeURIComponent(liste)})&order=created_at.asc&limit=${n + 1}`,
    { headers: sb },
  );
  if (!cRes.ok) throw new Error(`Lecture des candidatures : ${cRes.status}`);
  const ids: string[] = (await cRes.json()).map((c: any) => c.id);
  let traitees = 0; let cvJoints = 0; const erreurs: string[] = [];
  for (const id of ids.slice(0, n)) {
    try {
      const r = await notifierCandidature(sb, id);
      if (r.resultat === 'non_envoye') { erreurs.push(r.raison || 'non envoyé'); break; } // meme adresse : inutile d'insister
      traitees++;
      if (r.resultat === 'cv_joint') cvJoints++;
    } catch (e: any) { erreurs.push(String(e?.message || e)); break; }
  }
  return { ok: true, traitees, cv_joints: cvJoints, restantes: Math.max(ids.length - traitees, 0), erreurs };
}
