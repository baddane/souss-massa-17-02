import { supabaseOffers } from './supabase';

// CVtheque PUBLIQUE : profils anonymises, consultables sans compte.
//
// Toutes les lectures passent par des fonctions SECURITY DEFINER (migration
// 039) qui choisissent elles-memes les colonnes renvoyees : la table
// `cvtheque` n'a AUCUNE policy pour `anon`. Ce service ne peut donc pas, meme
// par erreur, recuperer un nom, un e-mail ou un telephone.

export interface ProfilPublic {
  code: string;
  metier: string;
  metier_label: string;
  intitule: string | null;
  ville: string | null;
  ville_slug: string | null;
  niveau: string | null;
  experience_years: number | null;
  competences: string[];
  langues: string[];
  inscrit_le: string;
}

export interface EntreeIndex {
  kind: 'metier' | 'ville' | 'total';
  slug: string;
  label: string;
  n: number;
}

export interface Consentement {
  statut: 'invalide' | 'masque' | 'publie' | 'non_publie';
  code?: string;
  apercu?: Partial<ProfilPublic>;
}

export const PAGE = 30;

export const cvthequePubliqueService = {
  async index(): Promise<EntreeIndex[]> {
    const { data, error } = await supabaseOffers.rpc('cvtheque_public_index');
    if (error) throw error;
    return (data || []) as EntreeIndex[];
  },

  async liste(f: { metier?: string; ville?: string; page?: number }): Promise<ProfilPublic[]> {
    const { data, error } = await supabaseOffers.rpc('cvtheque_publics', {
      p_metier: f.metier || null,
      p_ville: f.ville || null,
      p_limit: PAGE + 1,                 // un de plus : savoir s'il existe une page suivante
      p_offset: (f.page || 0) * PAGE,
    });
    if (error) throw error;
    return (data || []) as ProfilPublic[];
  },

  async profil(code: string): Promise<ProfilPublic | null> {
    const { data, error } = await supabaseOffers.rpc('cvtheque_public_profil', { p_code: code });
    if (error) throw error;
    return ((data || [])[0] as ProfilPublic) || null;
  },

  async consentement(token: string, choix: boolean | null): Promise<Consentement> {
    const { data, error } = await supabaseOffers.rpc('cvtheque_consentement', {
      p_token: token,
      p_choix: choix,
    });
    if (error) throw error;
    return data as Consentement;
  },

  /**
   * Demande de mise en relation. Elle arrive dans la messagerie de l'admin
   * (table `messages`, ecriture anonyme deja ouverte pour le formulaire de
   * contact), qui la transmet au candidat. Les coordonnees du candidat ne
   * sont jamais donnees au demandeur : c'est le candidat qui repond s'il le
   * souhaite.
   */
  async contacter(code: string, d: { nom: string; entreprise: string; email: string; message: string }) {
    const { error } = await supabaseOffers.from('messages').insert({
      sender_name: d.entreprise ? `${d.nom} (${d.entreprise})` : d.nom,
      sender_email: d.email,
      subject: `CVthèque publique — profil ${code}`,
      body: `Demande de mise en relation avec le profil ${code}\n`
        + `https://www.soussmassa-rh.com/cvtheque/profil/${code}\n\n`
        + `Entreprise : ${d.entreprise || '—'}\n\n${d.message}`,
    });
    if (error) throw error;
  },
};
