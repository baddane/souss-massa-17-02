import type { IncomingMessage, ServerResponse } from 'http';
import { brevoConfigured, BREVO_MISSING_KEY } from './_brevo.js';
import { notifierCandidature } from './_cvRecruteur.js';

// Previent l'entreprise qu'une candidature vient d'arriver sur une de ses
// offres — avec le CV joint si son adresse est verifiee (voir _cvRecruteur.ts).
//
// Appele par le formulaire de candidature (visiteur anonyme) juste apres
// l'insertion. Il ne peut donc pas etre protege par une session — la protection
// repose sur trois verrous cote serveur :
//   1. l'id doit correspondre a une candidature REELLE (lue en service_role) ;
//   2. la candidature ne doit pas avoir deja ete notifiee — le drapeau
//      `notified_company` est pose avant l'envoi, ce qui rend l'appel idempotent
//      et bloque tout rejeu ;
//   3. le destinataire est l'entreprise proprietaire de l'offre, jamais une
//      adresse fournie par l'appelant, et le CV ne part que vers une adresse
//      verifiee.
// Aucun contenu de la requete n'influence le mail : seul l'identifiant est lu.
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
  if (!brevoConfigured()) return json(500, { error: BREVO_MISSING_KEY });

  const serviceRole = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!serviceRole) return json(500, { error: "SUPABASE_SERVICE_ROLE_KEY manquant dans les variables d'environnement Vercel" });
  const sb = { apikey: serviceRole, Authorization: `Bearer ${serviceRole}`, 'Content-Type': 'application/json' };

  try {
    const { id } = await parseBody(req);
    if (!id || typeof id !== 'string' || !/^[0-9a-f-]{36}$/i.test(id)) return json(400, { error: 'Identifiant requis' });
    // Le detail (raison, destinataire) reste dans le journal admin : l'appelant
    // est anonyme, il n'a pas a savoir si l'adresse d'une entreprise est valide.
    const r = await notifierCandidature(sb, id);
    return json(200, { ok: true, ...(r.alreadyNotified ? { alreadyNotified: true } : {}) });
  } catch (err: any) {
    console.error('notify-application error:', err);
    return json(err?.status === 404 ? 404 : 500, { error: err?.status === 404 ? 'Candidature introuvable' : 'Erreur interne' });
  }
}
