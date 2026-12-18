import type { IncomingMessage, ServerResponse } from 'http';
import { sendBrevoEmail } from './_brevo.js';
import { corpsMessage, texteMessage } from './_gabarit.js';
import { envoyerEnAttente, verifierAdresse } from './_cvRecruteur.js';

// Envoi d'un message de la file « Messages préparés » (table `outbox`).
//
// - Reserve a l'admin : jeton de session + `is_admin()`, sinon relais ouvert.
// - Le destinataire, l'objet et le texte sont LUS EN BASE : le client n'envoie
//   que l'identifiant de la ligne. On ne peut pas detourner l'endpoint vers
//   une autre adresse.
// - La ligne est RESERVEE avant l'envoi (a_envoyer -> envoi_en_cours, en une
//   seule requete conditionnelle) : deux clics ou deux onglets ne produisent
//   jamais deux e-mails. Si Brevo refuse, la ligne retourne dans la file avec
//   l'erreur.
const SUPABASE_URL = 'https://tqrhxhoqqktnhttzmoqt.supabase.co';

function parseBody(req: IncomingMessage): Promise<any> {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', (c: Buffer) => { body += c.toString(); });
    req.on('end', () => { try { resolve(JSON.parse(body || '{}')); } catch { reject(new Error('Invalid JSON')); } });
    req.on('error', reject);
  });
}

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  const json = (status: number, obj: unknown) => {
    res.statusCode = status;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify(obj));
  };
  if (req.method !== 'POST') return json(405, { error: 'Method not allowed' });

  const serviceRole = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!serviceRole) return json(500, { error: "SUPABASE_SERVICE_ROLE_KEY manquant dans les variables d'environnement Vercel" });
  const sb = { apikey: serviceRole, Authorization: `Bearer ${serviceRole}`, 'Content-Type': 'application/json' };

  try {
    const token = String(req.headers['authorization'] || '').replace(/^Bearer\s+/i, '');
    if (!token) return json(401, { error: 'Authentification requise' });
    const adm = await fetch(`${SUPABASE_URL}/rest/v1/rpc/is_admin`, {
      method: 'POST',
      headers: { apikey: serviceRole, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: '{}',
    });
    if (!(adm.ok && (await adm.json()) === true)) return json(403, { error: 'Réservé à l’administrateur' });

    const body = await parseBody(req);
    if (body.mode === 'consentement') return json(200, await demandesConsentement(sb, Number(body.limite) || 10));
    // CV des candidatures restees en attente d'une adresse verifiee
    // (api/_cvRecruteur.ts). Mode du meme endpoint : pas de nouvelle fonction.
    if (body.mode === 'cv_attente') {
      const companyId = String(body.company_id || '');
      if (!/^[0-9a-f-]{36}$/i.test(companyId)) return json(400, { error: 'company_id requis' });
      return json(200, await envoyerEnAttente(sb, companyId, Number(body.limite) || 10));
    }
    // Controle d'une adresse AVANT de la valider (format, MX, rebonds Brevo) :
    // l'admin ne doit pas pouvoir valider une adresse qui rebondit.
    if (body.mode === 'verifier_adresse') {
      const v = await verifierAdresse(sb, String(body.email || ''), { adminSeulement: true });
      // « non confirmée » est justement ce que la validation admin va lever.
      const techniqueOk = !v.ok && /non confirmée/.test(v.raison || '');
      return json(200, v.ok || techniqueOk ? { ok: true } : { ok: false, raison: v.raison });
    }
    const id = String(body.id || '');
    if (!/^[0-9a-f-]{36}$/i.test(id)) return json(400, { error: 'id requis' });

    // Reservation : ne passe que si la ligne est encore « a_envoyer ».
    const r = await fetch(`${SUPABASE_URL}/rest/v1/outbox?id=eq.${id}&statut=eq.a_envoyer`, {
      method: 'PATCH', headers: { ...sb, Prefer: 'return=representation' },
      body: JSON.stringify({ statut: 'envoi_en_cours', erreur: null }),
    });
    const [ligne] = r.ok ? await r.json() : [];
    if (!ligne) return json(409, { error: 'Message déjà envoyé, abandonné ou en cours d’envoi.' });

    const maj = (patch: Record<string, unknown>) => fetch(`${SUPABASE_URL}/rest/v1/outbox?id=eq.${id}`, {
      method: 'PATCH', headers: { ...sb, Prefer: 'return=minimal' }, body: JSON.stringify(patch),
    });

    try {
      await sendBrevoEmail({
        to: ligne.to_email,
        toName: ligne.to_name || undefined,
        subject: ligne.subject,
        html: corpsMessage(ligne.body),
        text: texteMessage(ligne.body),
        replyTo: 'contact@soussmassa-rh.com',
        tags: ['outbox'],
      });
    } catch (e: any) {
      const erreur = String(e?.message || e).slice(0, 300);
      await maj({ statut: 'a_envoyer', erreur });
      return json(502, { error: erreur });
    }
    await maj({ statut: 'envoye', sent_at: new Date().toISOString() });
    return json(200, { ok: true, id, to: ligne.to_email });
  } catch (e: any) {
    return json(500, { error: String(e?.message || e) });
  }
}

// --- Demande d'accord pour la CVtheque publique (migration 039) ------------
//
// Mode du MEME endpoint plutot qu'une nouvelle fonction : le plan Vercel
// limite le nombre de fonctions serverless.
//
// - Lot court (25 maximum, 10 par defaut), declenche a la main par l'admin :
//   on regarde les rebonds entre deux lots (reputation du domaine).
// - Cibles : fiches consentantes pour les recruteurs, non publiees, jamais
//   sollicitees, avec une vraie adresse (jamais @comptes.soussmassa-rh.com).
// - `consent_demande_le` est pose AVANT l'envoi : un double clic ou un rejeu
//   ne sollicite jamais deux fois la meme personne.
// - Le message ne publie rien : il renvoie vers une page ou le candidat voit
//   l'apercu exact et choisit. Sans reponse, rien ne change.
async function demandesConsentement(sb: Record<string, string>, limite: number) {
  const n = Math.min(Math.max(Math.floor(limite), 1), 25);
  const r = await fetch(
    `${SUPABASE_URL}/rest/v1/cvtheque?select=id,email,consent_token`
    + `&visible_recruteurs=is.true&public_web=is.false&consent_demande_le=is.null`
    + `&email=not.ilike.*%40comptes.soussmassa-rh.com&email=not.is.null`
    + `&order=created_at.desc&limit=${n}`,
    { headers: sb },
  );
  if (!r.ok) throw new Error(`Lecture CVthèque : ${r.status} ${(await r.text()).slice(0, 200)}`);
  const cibles: { id: string; email: string; consent_token: string }[] = (await r.json())
    .filter((c: any) => c.consent_token && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(c.email || '').trim()));
  if (!cibles.length) return { ok: true, envoyes: 0, echecs: [], restantes: 0 };

  await fetch(`${SUPABASE_URL}/rest/v1/cvtheque?id=in.(${cibles.map((c) => c.id).join(',')})`, {
    method: 'PATCH', headers: { ...sb, Prefer: 'return=minimal' },
    body: JSON.stringify({ consent_demande_le: new Date().toISOString() }),
  });

  let envoyes = 0;
  const echecs: { email: string; erreur: string }[] = [];
  for (const c of cibles) {
    const lien = `https://www.soussmassa-rh.com/cvtheque/consentement?t=${c.consent_token}`;
    const texte = [
      'Bonjour,',
      'Vous avez déposé votre CV sur SoussMassa-RH, le portail de l\'emploi de la région Souss-Massa. Il est aujourd\'hui consulté par les entreprises inscrites sur le site.',
      'Pour multiplier vos chances d\'être repéré, nous ouvrons une CVthèque en ligne consultable par tous les employeurs. Votre profil n\'y apparaîtra que si vous l\'acceptez, et sous une forme anonymisée : métier, ville, niveau d\'études, expérience, compétences et langues. Jamais votre nom, votre téléphone, votre e-mail ni votre CV. Un employeur intéressé vous écrira par notre intermédiaire, et vous restez libre de répondre.',
      `Voir l'aperçu de votre profil et choisir :\n${lien}`,
      'Sans réponse de votre part, rien ne change : votre profil reste non publié. Vous pourrez revenir sur votre choix à tout moment avec ce même lien.',
      'L\'équipe SoussMassa-RH',
    ].join('\n\n');
    try {
      await sendBrevoEmail({
        to: c.email.trim(),
        subject: 'Votre profil dans la CVthèque en ligne de SoussMassa-RH ?',
        html: corpsMessage(texte),
        text: texteMessage(texte),
        replyTo: 'contact@soussmassa-rh.com',
        tags: ['cvtheque-consentement'],
      });
      envoyes++;
    } catch (e: any) {
      echecs.push({ email: c.email, erreur: String(e?.message || e).slice(0, 200) });
    }
  }

  const reste = await fetch(
    `${SUPABASE_URL}/rest/v1/cvtheque?select=id&visible_recruteurs=is.true&public_web=is.false&consent_demande_le=is.null`
    + `&email=not.ilike.*%40comptes.soussmassa-rh.com&email=not.is.null`,
    { method: 'HEAD', headers: { ...sb, Prefer: 'count=exact' } },
  );
  const restantes = Number((reste.headers.get('content-range') || '').split('/')[1]) || 0;
  return { ok: true, envoyes, echecs, restantes };
}
