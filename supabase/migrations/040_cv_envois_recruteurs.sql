-- Envoi du CV dans l'e-mail de candidature au recruteur (16/12/2026).
--
-- Decision de l'exploitant : le CV part joint a l'e-mail « Nouvelle
-- candidature », mais UNIQUEMENT vers une adresse verifiee. Une adresse
-- erronee ne produit pas qu'un rebond : elle remet le CV d'un candidat
-- (nom, coordonnees, parcours) a un inconnu.
--
-- Deux tables, toutes deux reservees a l'admin :
--
-- 1. `emails_verifies` : adresses validees a la main par l'admin. C'est l'une
--    des deux preuves acceptees (l'autre : le recruteur s'est deja connecte a
--    son compte, donc il a recu son mot de passe a cette adresse). C'est aussi
--    la SEULE voie pour une entreprise dont le login est technique
--    (@comptes.soussmassa-rh.com) : on lui ecrit alors a l'adresse de
--    prospection, a condition qu'elle figure ici.
--
-- 2. `cv_envois` : journal, une ligne par candidature, avec le resultat
--    (CV joint, notification sans CV, ou rien envoye) et la raison. C'est ce
--    que l'admin lit dans l'onglet Entreprises pour savoir quelles adresses
--    bloquent l'envoi des CV.
create table if not exists public.emails_verifies (
  email       text primary key check (email = lower(btrim(email))),
  verifie_le  timestamptz not null default now(),
  note        text
);
alter table public.emails_verifies enable row level security;
drop policy if exists emails_verifies_admin_all on public.emails_verifies;
create policy emails_verifies_admin_all on public.emails_verifies
  for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

create table if not exists public.cv_envois (
  candidature_id uuid primary key references public.candidatures(id) on delete cascade,
  company_id     uuid,
  nom_entreprise text,
  destinataire   text,
  resultat       text not null check (resultat in ('cv_joint', 'sans_cv', 'non_envoye')),
  raison         text,
  updated_at     timestamptz not null default now()
);
create index if not exists cv_envois_company_idx on public.cv_envois (company_id, updated_at desc);
alter table public.cv_envois enable row level security;
drop policy if exists cv_envois_admin_all on public.cv_envois;
create policy cv_envois_admin_all on public.cv_envois
  for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- Aucun acces anonyme (les ecritures viennent de api/notify-application en
-- service_role, qui contourne la RLS).
revoke all on public.emails_verifies from anon;
revoke all on public.cv_envois from anon;
