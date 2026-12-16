-- ============================================================
-- CVthèque PUBLIQUE : profils anonymisés, consultables par tous et indexables
--
-- Décision de l'exploitant (16/12/2026) : rendre la CVthèque consultable
-- librement et visible des moteurs de recherche, le passage au payant étant
-- envisagé dans un ou deux ans.
--
-- CADRE JURIDIQUE (loi 09-08, CNDP) — les trois règles qui structurent tout :
--
-- 1. CONSENTEMENT DISTINCT ET EXPLICITE. Le consentement déjà recueilli
--    (`visible_recruteurs`) porte sur une consultation par des entreprises
--    INSCRITES ET VALIDÉES. Une publication sur Internet, indexée par Google,
--    est une autre finalité : elle exige un nouvel accord. D'où une colonne
--    séparée, `public_web`, à FALSE par défaut. Aucune fiche existante n'est
--    publiée par cette migration.
-- 2. PSEUDONYMISATION. Le public ne voit JAMAIS : nom, e-mail, téléphone,
--    quartier, texte du CV, résumé d'expérience, diplôme détaillé (nom
--    d'école + année = ré-identification), fichier. Il voit : un métier, une
--    ville, un niveau d'études, des années d'expérience, des compétences et
--    des langues issues de dictionnaires, et le mois d'inscription.
-- 3. LA TABLE RESTE FERMÉE. `cvtheque` n'a toujours AUCUNE policy pour
--    `anon`. Tout passe par des fonctions SECURITY DEFINER qui choisissent
--    les colonnes renvoyées : un appelant ne peut pas demander `telephone`,
--    même en forgeant sa requête.
--
-- Le consentement est PROUVÉ : date (`public_le`) et canal
-- (`public_source` : lien e-mail, dépôt spontané, candidature).
-- ============================================================

-- 1) Colonnes --------------------------------------------------------------
alter table public.cvtheque add column if not exists public_web boolean not null default false;
alter table public.cvtheque add column if not exists public_le timestamptz;
alter table public.cvtheque add column if not exists public_source text;
-- Identifiant public court : jamais l'uuid, jamais dérivé d'une donnée perso.
alter table public.cvtheque add column if not exists public_code text;
-- Jeton secret envoyé UNIQUEMENT à l'adresse du candidat : cliquer le lien
-- prouve qu'on contrôle cette adresse. Aucune autre voie anonyme ne publie
-- une fiche existante.
alter table public.cvtheque add column if not exists consent_token uuid default gen_random_uuid();
alter table public.cvtheque add column if not exists consent_demande_le timestamptz;

update public.cvtheque set consent_token = gen_random_uuid() where consent_token is null;
update public.cvtheque
   set public_code = upper(substr(md5(gen_random_uuid()::text), 1, 8))
 where public_code is null;
alter table public.cvtheque alter column public_code
  set default upper(substr(md5(gen_random_uuid()::text), 1, 8));

create unique index if not exists cvtheque_public_code_uq on public.cvtheque (public_code);
create unique index if not exists cvtheque_consent_token_uq on public.cvtheque (consent_token);
create index if not exists cvtheque_public_web_idx on public.cvtheque (public_web) where public_web;

alter table public.candidatures add column if not exists consent_public boolean not null default false;

-- 2) Un retrait de la CVthèque retire AUSSI la publication ----------------
-- Quel que soit le chemin (espace candidat via `candidats_sync_cvtheque`,
-- refus à la candidature, admin), `visible_recruteurs = false` entraîne
-- `public_web = false`. Et une publication exige une fiche consentante.
create or replace function public.cvtheque_garde_publication()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if coalesce(new.visible_recruteurs, false) is false then
    new.public_web := false;
  end if;
  if new.public_web and (tg_op = 'INSERT' or not coalesce(old.public_web, false)) then
    new.public_le := coalesce(new.public_le, now());
  end if;
  return new;
end;
$$;
revoke execute on function public.cvtheque_garde_publication() from public, anon, authenticated;

drop trigger if exists cvtheque_garde_publication on public.cvtheque;
create trigger cvtheque_garde_publication
  before insert or update on public.cvtheque
  for each row execute function public.cvtheque_garde_publication();

-- 3) Métier normalisé (une seule définition, lue par le site ET le sitemap) -
-- Les intitulés sont libres et trilingues (« Hotel receptionist », « موظف(ة)
-- استقبال », « Chargée d'accueil à Taroudant »). Les regrouper par famille
-- donne des pages listes assez fournies pour être utiles — une page par
-- intitulé exact produirait des centaines de pages vides. L'ORDRE compte :
-- « technicien de laboratoire » doit tomber en laboratoire avant technique.
create or replace function public.cvtheque_metier(p_poste text)
returns text
language sql
immutable
set search_path = public
as $$
  select case
    when p ~* '(laborat|labo\M|qualit|quality|مختبر|جودة)' then 'laboratoire-qualite'
    when p ~* '(t[ée]l[ée]conseil|call cent|centre d.appel|customer (service|advisor)|service client|relation client|client[èe]le|consill?er client|confirmat|op[ée]rateur de parking|الزبناء|الطلبيات)' then 'centre-appels'
    when p ~* '(compta|comptab|accountant|financ|factur|audit|tr[ée]sor|محاسب|مالي)' then 'comptabilite-finance'
    when p ~* '(d[ée]velopp|developer|informati|it techn|\mit\M|web|r[ée]seau|data|syst[eè]me d.information|\msi\M|digital)' then 'informatique'
    when p ~* '(infirm|nursing|soignant|oncolog|m[ée]dic|medical|pharmac|clinique|sant[ée]|nurse|ممرض|صيدل)' then 'sante'
    when p ~* '(cuisin|p[âa]tiss|pastry|chef de partie|cook|plong|dishwash|boulang|حلواني|طباخ|مطبخ)' then 'cuisine-patisserie'
    when p ~* '(serveu|waiter|chef de rang|commis de rang|commis de bar|bar commis|barman|barmaid|restaurant|f&b|ma[îi]tre d|نادل|مطعم)' then 'restauration-service'
    when p ~* '(r[ée]cept|recept|acc?ueil|مضيف|h[ôo]te|h[ôo]tesse|night audit|front office|billetterie|admission|concierge|استقبال)' then 'accueil-reception'
    when p ~* '(m[ée]nage|chambre|gouvernant|housekeep|cleaning|nettoyage|valet|مدبرة|نظافة)' then 'menage-hebergement'
    when p ~* '(vend|vente|sales|أمين صندوق|enqu[êe]teur|commercial|caiss|cashier|account manager|conseiller client|rayon|portefeuille|retail|merchandis|بائع|مبيعات|تجاري)' then 'commerce-vente'
    when p ~* '(livr|chauffeu|driver|delivery|coursier|logisti|magasin|manutention|warehouse|pr[ée]parateur de commande|pompiste|transport|cariste|achat|approvision|supply|stock|courier|مخزن|ساعي|موزّع|موزع|سائق|الشحن|لوجستيك)' then 'transport-logistique'
    when p ~* '(enseign|teacher|formateur|professeur|animat|entertain|أستاذ|مدرس)' then 'enseignement-animation'
    when p ~* '(s[ée]curit[ée]|security|surveillance|gardien|vigile|أمن)' then 'securite'
    when p ~* '(dessinat|m[ée]treur|g[ée]olog|menuisi|btp|chantier|b[âa]timent|plomb|ma[çc]on|conducteur de travaux|g[ée]om[eè]tre|architect)' then 'btp-construction'
    when p ~* '(maintenance|صيانة|jardini|technicien|technician|m[ée]cani|mechanic|[ée]lectri|frigor|ميكانيكي|تقني|كهرب)' then 'technique-maintenance'
    when p ~* '(op[ée]rat|production|usine|conditionnement|aquac|agric|semence|p[ée]pini|ing[ée]nieur|engineer|الإنتاج|إنتاج)' then 'production-industrie'
    when p ~* '(coach|nageur|natation|pool|spa\M|esth[ée]tic|coiff|fitness|sport|tourism|guest experience)' then 'tourisme-loisirs'
    when p ~* '(manager|responsable|directeur|directrice|chef d.agence|superviseur|leader|head\M|مسير)' then 'encadrement-management'
    when p ~* '(administr|secr[ée]t|assistant|direction|\mrh\M|ressources humaines|gestion|back office|polyvalent|employ|إداري|مساعد)' then 'administration-rh'
    else 'autres-metiers'
  end
  from (select coalesce(p_poste, '') as p) s;
$$;

create or replace function public.cvtheque_metier_label(p_slug text)
returns text
language sql
immutable
set search_path = public
as $$
  select case p_slug
    when 'laboratoire-qualite'     then 'Laboratoire et qualité'
    when 'centre-appels'           then 'Centre d''appels et service client'
    when 'comptabilite-finance'    then 'Comptabilité et finance'
    when 'informatique'            then 'Informatique et digital'
    when 'sante'                   then 'Santé'
    when 'cuisine-patisserie'      then 'Cuisine et pâtisserie'
    when 'restauration-service'    then 'Restauration et service en salle'
    when 'accueil-reception'       then 'Accueil et réception'
    when 'menage-hebergement'      then 'Ménage et hébergement'
    when 'commerce-vente'          then 'Commerce et vente'
    when 'transport-logistique'    then 'Transport et logistique'
    when 'enseignement-animation'  then 'Enseignement et animation'
    when 'securite'                then 'Sécurité et surveillance'
    when 'btp-construction'        then 'BTP et construction'
    when 'technique-maintenance'   then 'Technique et maintenance'
    when 'production-industrie'    then 'Production et industrie'
    when 'tourisme-loisirs'        then 'Tourisme, loisirs et bien-être'
    when 'encadrement-management'  then 'Encadrement et management'
    when 'administration-rh'       then 'Administration et RH'
    else 'Autres métiers'
  end;
$$;

-- Texte libre passé au public : on retire tout ce qui ressemble à une adresse
-- e-mail, un numéro (6 chiffres et plus, espaces compris) ou une URL. Un
-- intitulé saisi à la main peut contenir n'importe quoi.
create or replace function public.cvtheque_texte_public(p text, p_max int default 90)
returns text
language sql
immutable
set search_path = public
as $$
  select nullif(btrim(left(
    regexp_replace(regexp_replace(
      regexp_replace(
        regexp_replace(coalesce(p, ''), '[^[:space:]]+@[^[:space:]]+', '', 'g'),
        '(https?://|www\.)[^[:space:]]+', '', 'gi'),
      '\+?[0-9][0-9 .\-]{5,}[0-9]', '', 'g'),
      '\s+', ' ', 'g'),
    p_max)), '');
$$;

-- Ville publique : seulement si elle ressemble à un nom de ville (pas une
-- adresse saisie dans le mauvais champ).
create or replace function public.cvtheque_ville_publique(p text)
returns text
language sql
immutable
set search_path = public
as $$
  select case
    when btrim(coalesce(p, '')) = '' then null
    when p ~ '[0-9@]' or length(btrim(p)) > 40 then null
    else initcap(btrim(p))
  end;
$$;

-- 4) Lecture publique (les SEULES voies anonymes) --------------------------
create or replace function public.cvtheque_publics(
  p_metier text default null,
  p_ville  text default null,
  p_limit  int  default 60,
  p_offset int  default 0
)
returns table (
  code text, metier text, metier_label text, intitule text,
  ville text, ville_slug text, niveau text, experience_years numeric,
  competences text[], langues text[], inscrit_le date
)
language sql
stable
security definer
set search_path = public
as $$
  select c.public_code,
         public.cvtheque_metier(c.poste),
         public.cvtheque_metier_label(public.cvtheque_metier(c.poste)),
         public.cvtheque_texte_public(c.poste),
         public.cvtheque_ville_publique(c.ville),
         nullif(public.outreach_slug(public.cvtheque_ville_publique(c.ville)), ''),
         nullif(btrim(coalesce(c.niveau_etudes, '')), ''),
         case when c.experience_years between 0 and 45 then c.experience_years end,
         coalesce(c.competences[1:12], '{}'),
         coalesce(c.langues[1:6], '{}'),
         date_trunc('month', c.created_at)::date
  from public.cvtheque c
  where c.public_web and c.visible_recruteurs
    and (p_metier is null or public.cvtheque_metier(c.poste) = p_metier)
    and (p_ville  is null or public.outreach_slug(public.cvtheque_ville_publique(c.ville)) = p_ville)
  order by c.created_at desc, c.public_code
  limit least(greatest(coalesce(p_limit, 60), 1), 200)
  offset greatest(coalesce(p_offset, 0), 0);
$$;

create or replace function public.cvtheque_public_profil(p_code text)
returns table (
  code text, metier text, metier_label text, intitule text,
  ville text, ville_slug text, niveau text, experience_years numeric,
  competences text[], langues text[], inscrit_le date
)
language sql
stable
security definer
set search_path = public
as $$
  select c.public_code,
         public.cvtheque_metier(c.poste),
         public.cvtheque_metier_label(public.cvtheque_metier(c.poste)),
         public.cvtheque_texte_public(c.poste),
         public.cvtheque_ville_publique(c.ville),
         nullif(public.outreach_slug(public.cvtheque_ville_publique(c.ville)), ''),
         nullif(btrim(coalesce(c.niveau_etudes, '')), ''),
         case when c.experience_years between 0 and 45 then c.experience_years end,
         coalesce(c.competences[1:12], '{}'),
         coalesce(c.langues[1:6], '{}'),
         date_trunc('month', c.created_at)::date
  from public.cvtheque c
  where c.public_web and c.visible_recruteurs
    and c.public_code = upper(btrim(coalesce(p_code, '')))
  limit 1;
$$;

-- Comptes par métier et par ville : alimente le hub, les liens et le sitemap.
create or replace function public.cvtheque_public_index()
returns table (kind text, slug text, label text, n bigint)
language sql
stable
security definer
set search_path = public
as $$
  with p as (
    select public.cvtheque_metier(poste) as metier,
           public.cvtheque_ville_publique(ville) as ville
    from public.cvtheque
    where public_web and visible_recruteurs
  )
  select 'metier', metier, public.cvtheque_metier_label(metier), count(*) from p group by metier
  union all
  select 'ville', public.outreach_slug(ville), min(ville), count(*) from p where ville is not null
    group by public.outreach_slug(ville)
  union all
  select 'total', 'total', 'total', count(*) from p
  order by 1, 4 desc;
$$;

-- 5) Consentement par lien e-mail ------------------------------------------
-- p_choix NULL : simple lecture (aperçu exact de ce qui serait publié).
-- p_choix TRUE / FALSE : publier / retirer. Renvoie un JSON, jamais le nom,
-- l'e-mail ni le téléphone : le lien peut être transféré.
create or replace function public.cvtheque_consentement(p_token uuid, p_choix boolean default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v public.cvtheque%rowtype;
begin
  select * into v from public.cvtheque where consent_token = p_token;
  if not found then
    return jsonb_build_object('statut', 'invalide');
  end if;

  if p_choix is true then
    -- Un candidat qui s'est retiré de la CVthèque n'y revient que depuis son
    -- espace (règle du projet) : le lien ne peut pas l'y remettre.
    if not coalesce(v.visible_recruteurs, false) then
      return jsonb_build_object('statut', 'masque');
    end if;
    update public.cvtheque
       set public_web = true, public_le = now(), public_source = 'lien_email'
     where id = v.id;
    v.public_web := true;
  elsif p_choix is false then
    update public.cvtheque
       set public_web = false, public_le = now(), public_source = 'lien_email_retrait'
     where id = v.id;
    v.public_web := false;
  end if;

  return jsonb_build_object(
    'statut', case when not coalesce(v.visible_recruteurs, false) then 'masque'
                   when v.public_web then 'publie' else 'non_publie' end,
    'code', v.public_code,
    'apercu', jsonb_build_object(
      'metier_label', public.cvtheque_metier_label(public.cvtheque_metier(v.poste)),
      'intitule', public.cvtheque_texte_public(v.poste),
      'ville', public.cvtheque_ville_publique(v.ville),
      'niveau', nullif(btrim(coalesce(v.niveau_etudes, '')), ''),
      'experience_years', case when v.experience_years between 0 and 45 then v.experience_years end,
      'competences', coalesce(v.competences[1:12], '{}'),
      'langues', coalesce(v.langues[1:6], '{}')
    )
  );
end;
$$;

-- 6) Dépôt spontané : case « publier mon profil anonymisé » ----------------
-- Même fonction que la 036, plus `p_public`. On SUPPRIME l'ancienne signature :
-- deux surcharges dont l'une a un paramètre par défaut rendraient l'appel
-- ambigu pour PostgREST.
drop function if exists public.deposer_cv(text,text,text,text,text,text,text,text,text,text,text[],text[],text[],text);

create or replace function public.deposer_cv(
  p_nom         text,
  p_email       text,
  p_telephone   text,
  p_ville       text,
  p_poste       text,
  p_file_path   text,
  p_file_name   text  default null,
  p_file_type   text  default null,
  p_diplome     text  default null,
  p_niveau      text  default null,
  p_competences text[] default '{}',
  p_langues     text[] default '{}',
  p_keywords    text[] default '{}',
  p_raw_text    text  default null,
  p_public      boolean default false
)
returns text
language plpgsql
security definer
set search_path = public, storage
as $$
declare
  v_id uuid;
begin
  if coalesce(p_file_path, '') !~ '^spontane/[^/]+$' then
    raise exception 'chemin de depot invalide';
  end if;
  if coalesce(btrim(p_nom), '') = '' then
    raise exception 'nom requis';
  end if;
  if btrim(coalesce(p_email, '')) !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' then
    raise exception 'adresse e-mail invalide';
  end if;

  insert into public.cvtheque (
    source, bucket, visible_recruteurs, notes, candidat_id,
    public_web, public_source,
    file_path, file_name, file_type,
    nom_complet, email, telephone, ville, poste,
    diplome, niveau_etudes, competences, langues, keywords, raw_text)
  values (
    'spontane', 'cvs', true, null, null,
    -- Ne vaut que pour une fiche NOUVELLE : un doublon est abandonné par le
    -- garde-fou anti-doublon, la fiche existante n'est jamais publiée par un
    -- formulaire anonyme (on pourrait sinon publier le profil d'un tiers).
    coalesce(p_public, false), case when p_public then 'depot_spontane' end,
    p_file_path, left(coalesce(p_file_name, ''), 200), left(coalesce(p_file_type, ''), 100),
    left(btrim(p_nom), 120), lower(btrim(p_email)), left(btrim(coalesce(p_telephone, '')), 30),
    left(btrim(coalesce(p_ville, '')), 80), left(btrim(coalesce(p_poste, '')), 120),
    left(coalesce(p_diplome, ''), 300), left(coalesce(p_niveau, ''), 80),
    coalesce(p_competences, '{}'), coalesce(p_langues, '{}'), coalesce(p_keywords, '{}'),
    left(coalesce(p_raw_text, ''), 20000))
  returning id into v_id;

  return case when v_id is null then 'doublon' else 'cree' end;
end;
$$;

-- 7) Candidature : même règle, fiche nouvelle seulement ----------------------
create or replace function public.sync_candidature_to_cvtheque()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.candidate_email is not null and new.candidate_email <> '' and new.cv_path is not null then
    begin
      insert into public.cvtheque (nom_complet, email, telephone, poste, file_path, file_name,
                                   bucket, source, visible_recruteurs, public_web, public_source)
      select new.candidate_name, new.candidate_email, new.candidate_phone, new.job_title,
             new.cv_path, new.cv_filename, 'cvs', 'candidature', coalesce(new.consent_cvtheque, true),
             coalesce(new.consent_cvtheque, true) and coalesce(new.consent_public, false),
             case when coalesce(new.consent_cvtheque, true) and coalesce(new.consent_public, false)
                  then 'candidature' end
      where not exists (
        select 1 from public.cvtheque c
        where c.source = 'candidature' and lower(c.email) = lower(new.candidate_email)
      );

      -- Un REFUS s'applique partout ; un accord ne re-expose jamais une fiche
      -- existante (le trigger `cvtheque_garde_publication` retire aussi la
      -- publication).
      if new.consent_cvtheque is false then
        update public.cvtheque
           set visible_recruteurs = false
         where lower(email) = lower(new.candidate_email);
      end if;
    exception when others then
      null;
    end;
  end if;
  return new;
end;
$$;

-- 8) Droits ------------------------------------------------------------------
-- Sur une fonction NOUVELLE, Supabase pose des GRANT nominatifs à anon et
-- authenticated (cf. 027) : révoquer aux trois, puis n'accorder que le voulu.
revoke all on function public.cvtheque_metier(text) from public, anon, authenticated;
revoke all on function public.cvtheque_metier_label(text) from public, anon, authenticated;
revoke all on function public.cvtheque_texte_public(text, int) from public, anon, authenticated;
revoke all on function public.cvtheque_ville_publique(text) from public, anon, authenticated;
revoke all on function public.sync_candidature_to_cvtheque() from public, anon, authenticated;

revoke all on function public.cvtheque_publics(text, text, int, int) from public, anon, authenticated;
revoke all on function public.cvtheque_public_profil(text) from public, anon, authenticated;
revoke all on function public.cvtheque_public_index() from public, anon, authenticated;
revoke all on function public.cvtheque_consentement(uuid, boolean) from public, anon, authenticated;
revoke all on function public.deposer_cv(text,text,text,text,text,text,text,text,text,text,text[],text[],text[],text,boolean) from public, anon, authenticated;

grant execute on function public.cvtheque_publics(text, text, int, int) to anon, authenticated;
grant execute on function public.cvtheque_public_profil(text) to anon, authenticated;
grant execute on function public.cvtheque_public_index() to anon, authenticated;
grant execute on function public.cvtheque_consentement(uuid, boolean) to anon, authenticated;
grant execute on function public.deposer_cv(text,text,text,text,text,text,text,text,text,text,text[],text[],text[],text,boolean) to anon, authenticated;

-- Contrôle après application (doit renvoyer 0 fiche publiée et 0 policy anon) :
--   select count(*) filter (where public_web) from public.cvtheque;
--   select policyname, roles from pg_policies where tablename = 'cvtheque';
