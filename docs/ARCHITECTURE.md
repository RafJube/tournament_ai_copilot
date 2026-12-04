# ARCHITECTURE.md — Tournament AI Copilot

Architecture validée le 2026-12-02. Référence fonctionnelle : `VISION-ET-PROMPT-MAITRE.md` (même dossier) et le PRD (`PRD-Tournament-AI-Copilot.pdf`, référence : Notion).

## Principes
- Supabase = source de vérité. RLS = dernier garde-fou ; le serveur Next.js revérifie les rôles ; l'UI n'est jamais une barrière.
- Moteur déterministe pur dans `src/domain` (conflits, horaires, classements), sans dépendance à Supabase ni à l'IA.
- Multisport : `disciplines.default_rules` + `tournaments.rules` (jsonb validé par Zod). Aucune règle de volleyball codée en dur.
- n8n n'accède jamais à la base : il appelle `/api/n8n/*` (secret partagé), en lecture seule dans le POC.
- L'IA propose, ne modifie jamais la base. Toute modification IA : validation organisateur + revérification serveur.
- Fonctionnement manuel garanti si n8n ou l'IA sont indisponibles.

## Décisions validées
| # | Décision |
|---|---|
| D1 | n8n Cloud pour le POC |
| D2 | Fournisseur IA interchangeable dans n8n (choix à confirmer) |
| D3 | Notifications : e-mail uniquement |
| D4 | Chat : données publiques uniquement dans le POC |
| **D5 (modifiée)** | **Nombre de poules configurable par tournoi (`rules.pool_count`). Round-robin dans chaque poule. L'affectation équipes→poules est manuelle ou par répartition simple dans le POC ; la recherche de la meilleure combinaison par l'IA viendra plus tard (proposition validée par l'organisateur, vérifiée par le moteur).** |
| D6 | Planning : seed SQL + saisie manuelle |
| D7 | Inscrit = responsable d'équipe |
| D8 | Admin = rôle plateforme, écran minimal |
| D9 | Interface en français, textes isolés |
| D10 | Vitest (moteur) + tests SQL de la RLS |

## Impact de D5 sur le modèle
- `tournaments.rules` contient `pool_count` (entier ≥ 1) en plus de la durée des matchs, pauses, règles de score et points de classement.
- Nouvelle table `pools` (`id`, `tournament_id`, `name`, `position`) ; `teams.pool_id` nullable (null = non affectée).
- Les matchs référencent `pool_id` ; les matchs de poule sont des paires d'équipes de la même poule.
- Le moteur expose `assignPools(teams, poolCount)` (répartition déterministe) ; l'IA ne fera que proposer une autre affectation, jamais l'appliquer.

## Stack
Next.js 16 (App Router), React 19, TypeScript, Tailwind 4, shadcn/ui, Supabase (`@supabase/ssr`), Zod, Vitest, `@n8n/chat`.

Dépendances justifiées : `@supabase/ssr` (auth serveur), `zod` (validation des entrées et des règles), `vitest` (tests du moteur), `clsx` + `tailwind-merge` (utilitaire `cn` de shadcn), `server-only` (empêche d'importer du code serveur côté navigateur).

## Configurations manuelles (à venir)
- Supabase : créer le projet (région UE), récupérer URL et clés.
- Vercel : variables d'environnement de `.env.example`.
- n8n : credentials IA et SMTP, import des JSON de `workflows/`.

## Base de données (étape 2)
- `supabase/migrations/0001_core.sql` : tables, contraintes (pas de chevauchement de matchs par terrain, FK composites anti-fuite entre tournois, `pool_count` validé).
- `supabase/migrations/0002_rls.sql` : fonctions de rôle, trigger `teams_guard` (droits de modification, tournoi ouvert, capacité), grants minimaux, politiques RLS.
- `supabase/migrations/0003_views.sql` : vue `public_teams` (sans e-mail ni manager) et Realtime sur `matches`.
- `supabase/migrations/0004_realtime_matches.sql` : `replica identity full` sur `matches` (les suppressions atteignent aussi le filtre Realtime).
- `supabase/seed_accounts.sql` : **dev uniquement**, à jouer une fois (3 comptes de démo). **Le mot de passe n'est plus dans le fichier** (dépôt public) : avant de le jouer, exécuter dans la même session `select set_config('seed.demo_password', '<votre mot de passe, 12 caractères minimum>', false);`. Ne jamais le jouer sur la base de production.
- `supabase/seed_tournament.sql` : **dev uniquement**, re-jouable (remplace le tournoi de démo : 16 équipes en 4 poules de 4, 4 terrains, 24 matchs, capacité 20). Ne touche pas aux comptes.
- Tests : `supabase/tests/run.sh` (PostgreSQL jetable local, sans Supabase). Ils ne remplacent pas un test sur un vrai projet Supabase.
- Reporté : tables `incidents`, `proposals`, `notifications_log` (itération 2).

## Authentification (étape 3)
- `src/proxy.ts` (ex-middleware, renommé en Next 16) rafraîchit la session et redirige les chemins `/dashboard`, `/organizer`, `/admin` vers `/login?next=…`. C'est un confort, pas la sécurité.
- Sécurité réelle : `src/lib/auth/guards.ts` (`requireUser`, `requireAdmin`, `requireTournamentRole`) revérifie côté serveur via `auth.getUser()` et les fonctions SQL `is_platform_admin` / `is_tournament_organizer`. Rôle manquant = 404. La RLS reste le dernier garde-fou.
- `safeNextPath` bloque les redirections ouvertes (testé).
- Cache Components est actif : toute lecture de `cookies()` / `searchParams` doit être sous `<Suspense>`.
- Piège shadcn : son CLI réécrit `import { cn } from "cn"` (paquet tiers) ; le remplacer par `@/lib/utils` et retirer le paquet `cn`.

## Moteur de domaine (étape 4) — `src/domain`
TypeScript pur, sans Supabase ni IA ; testé (`npm test`).
- `rules.ts` : `resolveRules(defaultsDiscipline, reglesTournoi)` fusionne et valide (Zod). Aucune règle de sport en dur.
- `pools.ts` : `assignPools(teamIds, poolCount)` répartition déterministe (D5).
- `roundRobin.ts` : rondes par la méthode du cercle (nombre impair géré).
- `schedule.ts` : `generateSchedule` planning de base sans conflit (créneaux durée + pause, terrains disponibles).
- `conflicts.ts` : `detectConflicts` et `findConflictsForCandidate` (chevauchement terrain, équipe sur deux terrains, terrain indisponible, horaires invalides). Intervalles semi-ouverts, comme `tstzrange` en SQL.
- `findConflictsForCandidate` est le point d'entrée prévu pour la revérification serveur avant toute écriture, y compris pour une proposition IA.

## Inscriptions (étape 6)
- Responsable d'équipe : `/t/[slug]/register` (connexion requise, protégé aussi dans le proxy) → insertion `teams` en `pending` ; identité = session serveur, jamais le formulaire. Tournoi non `open` → refus par `teams_guard`.
- Organisateur : `/organizer/[id]/teams` → accepter / refuser / liste d'attente / remettre en attente. L'action serveur revérifie le rôle (`requireTournamentRole`), puis RLS et `teams_guard` (capacité) revérifient en base.
- Tableau de bord : « Mes équipes » (statut), accès à la gestion des inscriptions pour les organisateurs ; l'admin voit tous les tournois.
- Les équipes acceptées apparaissent sur la page publique (vue `public_teams`, sans e-mail). Les affecter à une poule : étape 7.
- Point d'accroche prévu pour WF01 (e-mail de confirmation) : après l'insertion dans `registerTeam`.

## Langue et thème (en-tête)
- Langues : français (référence) et anglais. Dictionnaires `src/lib/i18n/fr.ts` et `en.ts` ; le type `Messages` force les mêmes clés (test `i18n.test.ts`). Ajouter une langue = un fichier + l'ajouter à `LOCALES`.
- Choix mémorisé dans le cookie `locale` (action serveur `setLocale`, valeur validée) ; sans choix, langue du navigateur (`Accept-Language`), sinon français.
- Côté serveur : `const { t, locale } = await getI18n()` (lit le cookie : doit être sous `<Suspense>`, fourni par le layout racine). Les composants client reçoivent leurs textes en props.
- Dates : `formatDate/formatTimeRange(…, locale)`, fuseau du lieu Europe/Paris.
- Thème clair/sombre : bouton sans dépendance ; choix dans `localStorage`, sinon préférence système ; un script inline dans `<head>` applique la classe `dark` avant l'affichage (pas de flash).
- Limites connues : `<html lang>` est corrigé côté client après chargement ; les métadonnées (titre/description de l'onglet) restent en français ; les messages venant de Supabase Auth ne sont pas traduits.

## Terrains, poules, planning (étape 7)
- Navigation organisateur : Inscriptions · Terrains · Poules · Planning (`/organizer/[id]/…`). Toutes les actions revérifient le rôle (`requireTournamentRole`), puis la RLS.
- Terrains : ajout, disponible / indisponible, suppression (les matchs gardent leur existence, sans terrain).
- Poules (D5) : `rules.pool_count` configurable (1 à 26). « Créer les poules et répartir » recrée les poules (`Poule A`, `B`…) et répartit les équipes acceptées avec `assignPools` (ordre d'inscription) ; une équipe peut être déplacée à la main. Verrouillé tant qu'un planning existe.
- Planning : `generateSchedule` (round-robin par poule sur les terrains disponibles, à partir de `starts_at`), puis re-vérification par `detectConflicts` avant écriture. Modification d'un match (terrain, début) contrôlée par `findConflictsForCandidate`, puis par la contrainte d'exclusion SQL. Annuler / rétablir un match. Les conflits existants s'affichent en tête de page.
- Heures saisies = heure du lieu (Europe/Paris) : `src/lib/time.ts` (testé, dont changement d'heure).
- Limite connue : « Regénérer » supprime puis insère (deux requêtes, pas une transaction) ; à rendre atomique avec une fonction SQL plus tard.
- Pas encore d'écran pour changer le statut du tournoi (brouillon / ouvert / en cours) : il se change en SQL.
- Piège Zod 4 : `z.string().uuid()` refuse les identifiants du seed (`00000000-…-00000000b001`, sans bits de version) alors que Postgres les accepte. On utilise `z.guid()` partout (test de non-régression dans `schemas.test.ts`).
- Étape 7 testée de bout en bout dans le navigateur (compte administrateur) : terrains, verrouillage des poules, 3 puis 2 poules, génération, conflits (même terrain, terrain indisponible), annulation / rétablissement.

## Temps réel (étape 8)
- La page publique `/t/[slug]` s'abonne (composant client `LiveRefresh`) aux changements de `matches` du tournoi via Supabase Realtime ; à chaque changement, la page serveur est rafraîchie (`router.refresh()`, regroupé sur 400 ms). Le navigateur ne fait que lire ; la RLS décide de ce qu'il reçoit.
- Pastille « En direct » quand l'abonnement est actif. Secours : rafraîchissement au retour sur l'onglet.
- Non temps réel pour l'instant : équipes acceptées et poules (la table `teams` n'est pas publique) ; elles se mettent à jour au rechargement.
- Testé : deux onglets, modification d'un match côté organisateur → visible côté public sans rechargement. Suppression de planning : dépend de la migration 0004 sur le projet Supabase.

## API n8n (étape 9)
- Routes `GET /api/n8n/tournaments`, `…/{slug}/schedule?team=`, `…/{slug}/teams` (détail et règles pour l'agent IA : `docs/n8n-api.md`).
- Secret partagé `N8N_API_KEY` (Bearer, comparaison en temps constant, fermé par défaut si absent ou < 32 caractères → 503).
- Lecture avec la clé anon sans session (`createPublicClient`) : la RLS limite aux données publiques ; la clé `service_role` n'est jamais utilisée.
- Réponses pré-formatées dans le fuseau du lieu ; filtre d'équipe tolérant aux accents ; équipe inconnue signalée explicitement (`matchedTeams: []`).
- Testé : 401 sans clé / mauvaise clé / mauvais schéma, 200, 404, 400, 405, 503 sans configuration, aucune fuite d'e-mail ou d'identifiant. Pas de limitation de débit encore (à ajouter côté Vercel).
- Le planning n'a pas de date de modification : « le planning a-t-il changé ? » n'est pas répondable (à traiter avec un `updated_at` plus tard).

## Chatbot (étape 10)
- Widget natif `@n8n/chat` dans `ChatWidget` (composant client isolé), affiché sur `/t/[slug]` si `NEXT_PUBLIC_N8N_CHAT_URL` est défini (variable figée au build). Textes fr/en, thème suivi, un seul widget conservé même quand la page se rafraîchit en direct.
- Workflow `workflows/wf04-player-chat.json` : Chat Trigger → *Prepare* (validation) → API `/api/n8n` (planning + équipes) → *Build context* → agent Anthropic sans outil. Lecture seule, données publiques uniquement, repli explicite si l'API est en panne. Configuration et sécurité : `docs/n8n-chat.md`.
- Décision : données injectées dans le prompt à chaque message plutôt que des outils HTTP appelés par le modèle (moins de pièces mobiles, plus déterministe, le POC est petit). À revoir si les données deviennent volumineuses ou si plusieurs tournois par conversation.
- Dépendance justifiée : `@n8n/chat` (imposée par le cahier des charges). **Licence Sustainable Use** : voir `docs/n8n-chat.md` avant toute commercialisation.
- Correctif transversal : `createClient()` (Supabase serveur) attend `connection()` avant de créer le client, ce qui supprime l'erreur « unstable value Date.now() » des préchargements (Cache Components).
- Non testé : exécution dans une vraie instance n8n avec un vrai modèle (aucun accès dans cette session).

## Création de tournoi par un organisateur (étape 11)
- Ordre du PRD Notion : « Inscription organisateur et création de tournoi ». Tout compte connecté peut créer un tournoi et en devient organisateur ; il n'y a **pas** de rôle « organisateur » global (le rôle reste par tournoi, dans `tournament_members`). L'entrée « Organiser un tournoi » (accueil, tableau de bord) mène à `/organizer/new` ; un visiteur sans compte passe par connexion ou inscription, puis revient au formulaire (`?next=`, protégé contre les redirections ouvertes).
- Migration `0005_organizer_create.sql` : politique d'insertion ouverte (`created_by = auth.uid()`), trigger `tournaments_guard` (un non-admin ne crée qu'un **brouillon privé**, quota), trigger qui donne le rôle organisateur au créateur, trigger `fields_guard` (50 terrains max), limites de taille (nom, lieu, capacité ≤ 1000, règles ≤ 4000 octets), colonne `format_description` (entrée de la future étape IA « 3 propositions de format »).
- **Quota : 5 tournois par compte, tous statuts confondus** (le PRD disait « brouillons ») : compter seulement les tournois actifs permettrait de libérer le quota en passant un tournoi à « terminé ». L'admin n'a pas de quota. Constante `c_max_tournaments` dans la migration.
- Propriété, sport et adresse (`created_by`, `discipline_id`, `slug`) sont **immuables** pour les utilisateurs de l'API (droits de colonnes) : sinon un organisateur pourrait mettre `created_by` sur un autre compte et épuiser le quota de celui-ci.
- Piège RLS : l'insertion se fait **sans `RETURNING`**, avec un identifiant généré côté serveur, car le créateur n'est visible par la RLS qu'une fois le trigger d'adhésion exécuté.
- Adresse publique : slug généré à partir du nom + suffixe aléatoire (collision relancée 3 fois), 60 caractères max (limite du workflow n8n).
- Règles initiales `{format: round_robin, pool_count: 1, break_minutes}` ; les règles du sport (`disciplines.default_rules`) sont fusionnées par `resolveRules`. Les sports se gèrent en SQL (`supabase/seed_disciplines.sql`, valeurs **indicatives**).
- Écran minimal « Tournoi » (`/organizer/[id]/settings`) : statut et visibilité. Il lève la limite « pas d'écran de statut » : sans lui, un brouillon créé ne pourrait pas être publié.
- Les anciens tests SQL T2g et T4c affirmaient « seul l'admin crée un tournoi » ; ils vérifient maintenant qu'un créateur ne peut pas publier à la création. Nouveau bloc T5 (création, quota, immuabilité, isolation, admin). Test de mutation fait : quota désactivé et contrôle brouillon retiré sont bien détectés.
- À appliquer sur le projet Supabase : `0005_organizer_create.sql` puis `seed_disciplines.sql` (SQL Editor).
- Non testé de bout en bout dans le navigateur : cela exige la migration sur le vrai projet Supabase.
- Libellés de rôle sur « Mon espace » : « Mes tournois » liste maintenant tous les tournois de l'utilisateur avec ses rôles (Organisateur, Responsable d'équipe ; les deux si c'est le cas), le bouton « Gérer les inscriptions » restant réservé aux organisateurs et à l'admin. Logique pure dans `src/lib/organizer/roles.ts` (testée). Vu dans le navigateur : badge « Organisateur ». Le badge « Responsable d'équipe » n'est vérifié que par les tests unitaires. Le message après création dit « Tournoi créé » (non revu dans le navigateur).

## Modification d'un tournoi en brouillon (étape 11 bis)
- Règle demandée : **tant que le tournoi est en brouillon, tous ses paramètres sont modifiables** (sport, nom, date, lieu, capacité, temps entre matchs, description). L'onglet « Tournoi » affiche le formulaire en brouillon et un résumé en lecture seule sinon (« repassez-le en brouillon pour changer »). Repasser un tournoi publié en brouillon rouvre la modification : c'est volontaire, mais des équipes déjà inscrites restent en place.
- Migration `0006_draft_edit.sql` : droit de colonne sur `discipline_id` + trigger `tournaments_guard_update` : le sport n'est modifiable qu'en brouillon (admin exempté) ; la **capacité ne peut jamais descendre sous le nombre d'équipes acceptées** (pour tous). Tests SQL T6 + test de mutation (verrou du sport et contrôle de capacité retirés tour à tour : détectés).
- Seul le temps entre matchs est modifié dans `rules` (le nombre de poules et le reste sont conservés). Le nombre de terrains se gère sur l'onglet « Terrains » (ajout / suppression), avec un lien depuis le formulaire : pas de doublon qui supprimerait des terrains en silence.
- Limite connue : un planning déjà généré n'est pas recalculé après un changement de date, de sport ou de temps entre matchs ; le formulaire l'indique, l'organisateur doit le régénérer. L'adresse publique (slug) ne change jamais.
- À appliquer sur Supabase : `0006_draft_edit.sql`. Sans elle, l'enregistrement du formulaire échoue (le formulaire envoie aussi le sport).

## Règles générales par sport et écran admin (étape 12)
- Ordre du PRD : « Règles générales par sport et écran d'administration minimal ». Un sport = **valeurs par défaut** (`disciplines.default_rules`, existant) + **limites autorisées** (`disciplines.rule_limits`, nouveau) : par réglage un min et/ou un max, la clé étant un chemin dans les règles (`match_duration_minutes`, `scoring.sets_to_win`…). Aucun sport n'est codé en dur.
- Migration `0007_sport_rule_limits.sql` : colonne `rule_limits`, contraintes (objets JSON, 4000 octets, nom, durée de match obligatoire), droit de colonne : seuls `name`, `default_rules`, `rule_limits` sont modifiables (le `slug`, identifiant stable, ne change jamais). Écriture réservée à l'admin de plateforme (politique de 0002). Piège trouvé par un test : un `check` dont l'expression vaut NULL **passe** en SQL ; la contrainte de durée utilise `coalesce(..., false)`.
- Moteur pur `src/domain/sportLimits.ts` : `ruleLimitsSchema`, `checkWithinLimits(règles, limites)` (renvoie les violations) et `validateSportRules` (ce que l'admin peut enregistrer : valeurs par défaut valides pour le moteur de planning, limites bien formées, valeurs par défaut dans leurs propres limites). Il servira aussi à valider les propositions de format de l'IA : c'est le code, pas le modèle, qui décide de ce qui est permis.
- Écran `/admin/sports` (admin uniquement, 404 sinon) : liste, modification (nom, valeurs par défaut, limites) et ajout d'un sport. Édition en **JSON brut** : volontairement minimal. Pas de suppression (un sport utilisé par un tournoi ne peut pas disparaître). Lien « Gérer les sports » sur « Mon espace » pour l'admin.
- Valeurs de `seed_disciplines.sql` : **indicatives**, choisies par moi, pas des règlements fédéraux. Les limites ne sont posées que si le sport n'en a pas encore (relancer le fichier n'écrase pas les modifications de l'admin). Un test lit ce fichier et vérifie que chaque sport est valide.
- **Pas encore appliquées** aux formulaires de création et de modification de tournoi : les limites ne servent pour l'instant qu'à l'écran admin et au futur appel IA.
- À appliquer sur Supabase : `0007_sport_rule_limits.sql`, puis `seed_disciplines.sql` (pour poser les limites).
- **Administrateur : mêmes droits que l'organisateur, sur tous les tournois.** Un organisateur ne modifie les paramètres que d'un tournoi en brouillon ; l'administrateur les modifie à **tout statut** (`canEditTournament`, vérifié à la fois sur l'écran et dans l'action serveur ; en base, `tournaments_guard_update` exempte déjà l'admin pour le sport). Il crée sans quota. Reste vrai pour tous, admin compris : la capacité ne descend pas sous les équipes acceptées, et `slug` / `created_by` ne changent jamais. Tests SQL T8.
- Testé dans le navigateur (compte administrateur, vrai projet Supabase) : liste des 5 sports avec leurs limites, ajout d'un sport, modification valide, refus affichés sur la bonne carte (JSON cassé, valeurs hors limites, durée de match absente, identifiant en double), création d'un tournoi puis modification de **tous** ses paramètres, sport compris, après publication. Limite d'ergonomie : après un refus, le formulaire se recharge avec les valeurs enregistrées, donc le texte tapé est perdu.

## Décision de conception : couches de règles pour les propositions de format IA (à construire)
Décidé avec le produit : **le format souhaité par l'organisateur (description libre) passe avant les valeurs par défaut du sport**, dans les limites et la faisabilité.
1. **Limites du sport** (`rule_limits`, admin) : jamais dépassées. Contrainte, pas valeur.
2. **Contraintes dures du formulaire** (capacité, terrains, date, temps minimum entre matchs) : chaque proposition doit tenir dedans (calcul de faisabilité). Contrainte, pas valeur.
3. **Format souhaité** (`tournaments.format_description`) : prioritaire sur les défauts. Le code ne lit jamais le texte : l'IA l'interprète en réglages structurés, que l'organisateur voit (« ce que j'ai compris »), validés par schéma et limites avant usage.
4. **Valeurs par défaut du sport** (`default_rules`) : comblent ce que l'organisateur n'a pas précisé.
- Conflits : souhait hors limites → ramené à la valeur permise la plus proche, avec avertissement ; souhait irréalisable → proposition adaptée ou écartée, raison affichée ; texte vide ou ambigu → défauts, rien d'inventé.
- Trois propositions : la 1re la plus fidèle au souhait dans les limites ; les deux autres des alternatives qui s'en écartent de façon explicite (à confirmer).
- La description est une donnée non fiable (injection de prompt) : jamais une instruction ; la sortie du modèle est toujours validée par le code, qui décide.
- Trou connu à fermer d'abord : les limites ne s'appliquent pas encore aux saisies du formulaire (temps entre matchs, nombre de poules).

## Propositions de format par l'IA (étape 13) — construit, pas encore testé avec un vrai modèle
- Détail et mise en place : `docs/n8n-format.md`. Workflow `workflows/wf05-format-proposals.json` (généré par `scripts/build-wf05.mjs` à partir de `wf05-prepare.js` et `wf05-parse.js`) : webhook protégé par secret → *Prepare* (validation stricte, prompt) → AI Agent (Anthropic, sans outil) → *Parse*.
- **Le code décide, l'IA propose** (`src/domain/formatProposals.ts`) : schéma strict (liste fermée de réglages, aucune clé inconnue, le type de comptage appartient au sport) ; valeurs hors limites **ramenées à la plus proche permise** avec ajustement affiché ; pause minimale de l'organisateur = plancher ; nombre de poules plafonné à `capacité / 2` ; durée et nombre de matchs calculés par le **vrai générateur de planning** ; propositions identiques après ajustement dédoublonnées.
- Pipeline applicatif `src/lib/formats/pipeline.ts` : requête sans donnée personnelle, appel du webhook (fermé si URL ou secret < 32 caractères, secret en en-tête seulement, délai 60 s), résultat validé stocké, fusion des règles au choix (`scoring` fusionné sur un niveau).
- Base `0008_format_proposals.sql` : table `format_proposal_requests` (organisateurs du tournoi uniquement), **quota de 5 demandes par compte et par 24 h** compté **avant** l'appel (les échecs comptent), admin exempté. La configuration manquante est détectée avant l'insertion : aucun essai consommé.
- Écran « Format IA » (`/organizer/[id]/format`) : description actuelle, bouton de génération, « ce que j'ai compris » (uniquement ce que l'IA a extrait), cartes de propositions (fidélité au souhait, écarts, ajustements, nombre de matchs, durée estimée), choix en un clic **re-vérifié** contre l'état courant du tournoi. Réservé au brouillon (admin : tout statut).
- Limites : choisir un format ne recalcule ni poules ni planning ; pas de durée maximale saisie (durée estimée seulement) ; round-robin par poules uniquement ; qualité réelle des propositions non observée.
- Tests : 199 unitaires, SQL T9 (+ mutations : quota et lecture ouverte détectés), `scripts/test-wf05.mjs` (26 vérifications du code des nœuds, entrées hostiles comprises).
- À faire côté utilisateur : migration 0008 ; WF05 importé, credentials, activé ; `N8N_FORMAT_WEBHOOK_URL` et `N8N_WEBHOOK_SECRET` dans `.env.local` et Vercel.

## En-tête : utilisateur connecté et sa fonction
- L'en-tête (`SiteHeader`) affiche, quand quelqu'un est connecté, son **nom affiché** et ses **fonctions** : Administrateur (rôle de plateforme), puis Organisateur et/ou Responsable d'équipe s'il l'est dans au moins un tournoi (chacune une fois). Logique pure `summarizeFunctions` (`src/lib/organizer/roles.ts`, testée). Visiteur anonyme : rien de changé.
- **Affichage seulement** : aucun contrôle d'accès ne s'appuie sur l'en-tête (pages, actions serveur et RLS revérifient). La session est lue avec `getClaims()` (vérification locale du jeton, sans appel réseau à Auth à chaque page) ; deux petites requêtes (profil, rôles) sont ajoutées à chaque page connectée.
- « Nom complet » = le **nom affiché** saisi à l'inscription : l'application ne stocke ni prénom ni nom séparés, et il n'existe pas d'écran de modification du profil. Fonction = rôle(s) réel(s) ; il n'y a pas de titre libre (« Directeur sportif »…).
- Testé dans le navigateur (compte administrateur) en ordinateur et en mobile (deux lignes, sans débordement) ; visiteur anonyme vérifié. Non vérifié : anglais, compte multi-rôles.

## Appliquer le format choisi aux poules et au planning (étape 14)
- Après le choix d'un format, un indicateur (`FormatSyncNotice`) compare le format aux poules et au planning réels et signale les écarts (nombre de poules, durée des matchs, pause, planning absent). Il apparaît sur les onglets **Poules**, **Planning** et **Format IA**, et reste silencieux quand tout est en phase ou qu'aucun format n'a été choisi. Logique pure `src/domain/formatSync.ts` (testée) : `effectivePoolCount`, `inferScheduleTiming`, `compareFormatWithPlanning`.
- Bouton **« Appliquer ce format aux poules et au planning »** (action `applyFormat`, onglet Format IA) : vérifie **tout avant de supprimer quoi que ce soit** (règles valides, terrain disponible, au moins 2 équipes acceptées, aucun match en cours ou terminé), exige une **confirmation explicite côté serveur** quand des poules ou des matchs existent (testé : la contourner dans le navigateur est refusée), puis recrée les poules, répartit les équipes acceptées et régénère le planning. Réservé au brouillon (admin : tout statut).
- Le nombre de poules est **plafonné** à `équipes acceptées / 2` (2 équipes minimum par poule) ; les règles du tournoi gardent le nombre voulu par le format, seules les poules créées sont plafonnées, et l'indicateur l'explique. Réappliquer quand d'autres équipes sont acceptées.
- Refactoring : la création des poules et la génération du planning sont dans `src/lib/organizer/planning.ts` (`rebuildPools`, `rebuildSchedule`), réutilisées par les onglets Poules et Planning (comportement inchangé) et par le nouveau bouton.
- Non atomique : si une écriture échoue en cours de route (erreur de base), poules et planning peuvent être incomplets ; les vérifications préalables couvrent les causes prévisibles. Même limite que « Regénérer » (déjà connue).
- La durée estimée d'une proposition est calculée pour la **capacité maximale**, pas pour les équipes déjà acceptées ; chaque carte l'indique.

### Premier essai avec le vrai modèle
- Le modèle a d'abord renvoyé un JSON valide **sans** `interpreted.rules` : refusé par le schéma strict. Cette partie est informative : une **omission** est maintenant tolérée (vide), une clé inconnue ou une valeur invalide reste refusée. Le prompt du WF05 précise désormais que `interpreted` contient toujours `rules` et `notes` (amélioration facultative : le code tolère l'omission).
- Pour comprendre ce genre de refus, l'administrateur voit le **chemin du champ fautif et le type d'erreur** (jamais le contenu ni un secret). Testé avec le vrai modèle sur un tournoi de handball : 3 propositions cohérentes (le souhait de l'organisateur est respecté, la pause est relevée au minimum du tournoi et signalée).
- Invalidation après choix ou application d'un format : `revalidatePath("/organizer/<id>", "layout")` invalide **tous** les onglets du tournoi (avant, seul l'onglet Format IA l'était). Mesure **de précaution** : en local (mode développement), la navigation sans rechargement affichait déjà les bonnes valeurs avec l'ancien code, donc le défaut signalé n'a **pas** été reproduit ; l'effet en production (cache de navigation) n'a pas été observé. Le champ « Nombre de poules » est clé sur sa valeur pour suivre la donnée enregistrée.
- Rappel : « Choisir ce format » ne modifie que les **règles** ; les poules et le planning ne changent qu'avec « Appliquer ce format aux poules et au planning ».
- **Défaut réel trouvé et corrigé : « équipes sans poule » à l'écran alors que les données étaient bonnes.** Après « Appliquer ce format », l'onglet Poules affichait « Sans poule » pour toutes les équipes alors que le planning existait ; un rechargement complet montrait les bonnes poules. Cause : la liste déroulante de chaque équipe est un `<select>` non contrôlé (`defaultValue`) ; les poules étant recréées avec de **nouveaux identifiants**, la valeur sélectionnée n'existait plus et le navigateur retombait sur la première option. Correctif : le `<select>` est reconstruit quand l'affectation de l'équipe ou la liste des poules change (clé). Reproduit avant correction, vérifié après (même scénario). Ma première hypothèse (cache de navigation) était **fausse** ; l'invalidation de tous les onglets reste en place par précaution.
- À retenir : tout champ non contrôlé dont la valeur dépend de données qui peuvent être recréées côté serveur doit recevoir une clé liée à ces données.
- Autre limite constatée : une équipe acceptée **après** la création des poules reste « Sans poule » et n'est pas dans le planning, sans avertissement dédié (l'indicateur de format ne le signale pas non plus). À traiter : alerte « N équipes acceptées sans poule ».

## Glisser-déposer des poules et du planning (étape 15) — **en cours**
- **Bibliothèque : `@dnd-kit` (core 6.3.1, sortable 10.0.0, utilities 3.2.2, licence MIT, compatible React 19)**, ajoutée aux dépendances, versions figées. Choisie parce que le glisser-déposer natif du navigateur ne fonctionne pas au toucher (priorité mobile) et que dnd-kit gère aussi le clavier et les annonces pour lecteurs d'écran. `npm audit` signale 15 vulnérabilités **déjà présentes** (venues de `@n8n/chat` et de `zod < 4.6.6`), aucune ne vient de dnd-kit ; à traiter à part (mise à jour de `zod`).
- **Migration `0009_layout_and_swap.sql`** : colonne `teams.pool_position` (ordre dans la poule, protégée contre les responsables d'équipe dans `teams_guard`), fonction `save_teams_layout()` (poule et position de toutes les équipes en **une transaction**, tout ou rien : refus si un match existe, si une équipe n'est pas une équipe acceptée du tournoi, si la poule appartient à un autre tournoi) et `swap_matches()` (deux matchs échangent terrain et heure en une transaction ; refus si un match n'est pas « prévu », si une équipe jouerait deux fois en même temps ; la contrainte d'exclusion des terrains joue aussi). Les deux s'exécutent avec les droits de l'appelant (RLS et triggers s'appliquent). Tests SQL T10 : cas normaux, atomicité, refus (organisateur étranger, responsable d'équipe, visiteur anonyme, match annulé, chevauchement d'équipe).
- **Ordre = ordre de tête de série dans la poule** : il pilote l'ordre des rencontres du prochain planning (`loadPlanning` trie par position ; `rebuildPools` range les équipes dans l'ordre).
- Page **Poules** : une carte par poule + « Sans poule », équipes déplaçables par une **poignée** (le reste de la carte fait défiler la page au doigt), au clavier (Espace, flèches, Espace / Échap) avec annonces en français et anglais. Enregistrement immédiat et atomique ; en cas de refus du serveur, la disposition précédente est rétablie. Verrouillée tant qu'un planning existe (comme avant). Logique pure testée : `src/domain/poolsLayout.ts`.
- **Incident provoqué puis corrigé** : en ajoutant `pool_position` à la lecture des équipes, un site dont la base n'avait pas encore la migration affichait **0 équipe** (l'erreur était avalée) ; la création des poules aurait pu supprimer des poules sans y rattacher les équipes. Corrections : `loadPlanning` **lève une erreur** si une lecture échoue (plus de liste vide silencieuse), avec une tolérance transitoire pour la seule colonne manquante ; `rebuildPools` retombe sur l'ancienne affectation si la fonction n'existe pas. **Règle : appliquer la migration AVANT de déployer.**
- Synthèse du format retenu (carte « Format du tournoi » sur Poules et Planning, `src/domain/formatSummary.ts`) ; « Ce que j'ai compris » distingue « rien compris » de « interprétation non détaillée par l'IA » (le modèle l'omet souvent tant que le nœud *Prepare* n'est pas mis à jour dans n8n).
- **Pas encore fait** : glisser-déposer du **planning** (échange de matchs) : la base est prête (`swap_matches`), restent la logique d'évaluation côté application et la grille terrains × créneaux. **Non testé dans le navigateur** : le tableau des poules (session du navigateur intégré expirée pendant le test).
- **Défaut corrigé : cible du dépôt mal détectée.** La détection `closestCorners` (carte la plus proche des coins de l'équipe déplacée) faisait atterrir une équipe dans une autre poule quand on la déposait sur une zone vide ou éloignée (constaté : dépôt sur « Sans poule » → équipe dans la poule B). Remplacée par `pointerWithin` (ce qui est **sous le curseur**), avec repli sur `closestCorners` pour le clavier qui n'a pas de curseur. Vérifié à la souris dans le navigateur : poule → autre poule, changement d'ordre, dépôt dans une zone **vide** (poule vide, « Sans poule »), tout enregistré après rechargement.
- « Sans poule » n'est plus une carte au même niveau que les poules (elle ressemblait à une poule supplémentaire) : c'est un **bandeau en pointillés sous les poules**.
- Les erreurs d'enregistrement sont visibles (message **au-dessus** du tableau) et la disposition précédente est rétablie, y compris si l'appel serveur lui-même échoue.
- Piège de test : la fenêtre du navigateur intégré change de taille ; le repère des clics n'est pas celui de la page (800 px de large dans le repère, 981 px dans la page, facteur 0,8155). Un glissement « sans effet » vient parfois de coordonnées fausses, pas du code.
- Limite : le message « Disposition enregistrée » disparaît car le tableau est reconstruit quand les données du serveur changent ; la nouvelle disposition, elle, reste affichée.

## Planning : glisser-déposer dans la vue détaillée, horaires recalculés (étape 16)
- **Décision produit** : pas de grille terrains × créneaux (essayée puis retirée : elle ne plaisait pas). Le glisser-déposer est dans la **vue détaillée** (la liste des matchs avec leurs formulaires terrain / heure / annulation, conservés). Chaque match a une poignée ⋮⋮ ; on le déplace dans la liste ; **l'ordre de la liste devient l'ordre chronologique et tous les horaires sont recalculés automatiquement**.
- Moteur pur `src/domain/reschedule.ts` (`rescheduleInOrder`, testé, 12 tests, deux mutations détectées) : chaque match prend le **premier créneau** où un terrain est libre et où ses deux équipes ne jouent pas, **jamais avant le match précédent de la liste** ; un match en cours ou terminé **ne bouge pas** et bloque son terrain et ses équipes ; un match annulé ne prend aucun créneau ; chaque match garde sa durée ; le rythme (durée + pause) est repris du planning existant (sinon des règles). Le terrain d'un match peut changer : il est recalculé aussi.
- Action `reorderSchedule` : relit les données, recalcule avec le moteur, **revérifie** les conflits avec `detectConflicts`, n'envoie que ce qui change, puis appelle la fonction de base `apply_schedule` ; réponses typées (conflit, aucun créneau, match non déplaçable, migration absente…).
- **Migration `0010_apply_schedule.sql`** : `apply_schedule()` écrit le nouveau planning **en une transaction** (les matchs déplacés quittent d'abord leur terrain, ce qui permet de les permuter sans heurter la contrainte d'exclusion), refuse si un élément n'est pas un match « prévu » du tournoi (tout est annulé), revérifie qu'aucune équipe ne joue deux fois en même temps. S'exécute avec les droits de l'appelant. Tests SQL T11 + 2 mutations détectées (contrôle d'équipe, tout-ou-rien).
- `swap_matches()` (migration 0009) n'est **plus utilisée** depuis le retrait de la grille ; elle reste en base (inoffensive, testée) et pourra être supprimée par une migration ultérieure.
- **Testé dans le navigateur** : la liste triable s'affiche, le glissement est détecté (rang 1 → rang 3), l'application répond « Recalcul des horaires… » puis, **sans la migration 0010**, refuse proprement avec un message explicite et revient à l'ordre précédent sans rien écrire. **Non testé** : le recalcul complet de bout en bout (il exige la migration 0010 sur le projet Supabase).
- Incident de méthode : `cp -f` est un alias interactif sur cette machine : il n'a **pas** restauré un fichier après un test de mutation, qui est resté muté pendant un temps. Toujours utiliser `/bin/cp -f` et revérifier avec `diff`.

## Poules : contrôle de version et verrouillage
- Chaque enregistrement de la disposition des poules envoie la **version** de la disposition que l'écran croit être celle du serveur (`layoutVersion`) ; le serveur **refuse** (`stale`) si elle ne correspond plus, au lieu d'écraser une disposition plus récente (cas rencontré : deux déplacements rapprochés, dont le premier a été perdu). Un seul enregistrement à la fois côté écran. **Le chemin « stale » n'a pas été vu dans le navigateur** (le tournoi de test était verrouillé par un planning) ; seule la fonction de version est testée.
- Quand un planning existe, un **bandeau** « Poules verrouillées » explique pourquoi et propose « Supprimer le planning et déverrouiller les poules » (confirmation obligatoire côté serveur, jamais de suppression d'un match en cours ou terminé). Bandeau vu à l'écran ; **le bouton n'a pas été cliqué**.
- Les poignées désactivées ont le curseur « interdit » ; le menu « Déplacer vers… » par équipe permet de déplacer sans glisser.
- **Vérifié de bout en bout (migration 0010 appliquée)** sur un tournoi de test de 6 matchs, 2 terrains : déplacer le 1er match au 3e rang recalcule tous les horaires, c'est enregistré (rechargement) et sans conflit d'équipe ni de terrain ; un second déplacement fonctionne aussi. **Effet à connaître** : comme chaque match ne peut pas commencer avant celui qui le précède dans la liste, un ordre défavorable **allonge** le planning (1 h 50 → 3 h 10 sur le premier essai, 2 h 30 après le second). Une option « compacter » (laisser un match remonter dans un créneau libre) rendrait le planning plus court mais l'ordre de la liste ne serait plus strictement chronologique : non faite, à décider.
- Le message « Horaires recalculés. » disparaît presque aussitôt, la liste étant relue et reconstruite après l'enregistrement.
- **« Demande invalide » : cause rendue visible.** Ce message recouvrait plusieurs situations sans les nommer. `reorderSchedule` renvoie maintenant une **raison technique** (`detail`, un code, jamais une donnée) affichée entre crochets, et une liste **périmée** (un identifiant de match qui n'existe plus parce que le planning a été régénéré entre-temps, `unknown_match`) a son propre message et recharge la liste. La cause du message vu par l'utilisateur n'a **pas** été reproduite : l'hypothèse « liste périmée » est la plus plausible mais non confirmée.

## Matchs commencés ou finis : figés partout (étape 17)
- Règle produit : **on ne peut pas modifier un match en cours ou terminé.** Contrôle fait avec le code pour trois trous trouvés à la relecture : (1) le formulaire terrain / heure d'un match ne vérifiait pas son statut ; (2) « Annuler le match » pouvait annuler un match fini et « Rétablir » remettait **n'importe quel** match à « prévu », même terminé ; (3) la base n'avait aucune protection.
- Actions : `updateMatchAction` et `setMatchCancelledAction` refusent (`matchStarted`) ; seul un match « prévu » peut être annulé, seul un match « annulé » rétabli. Une seule définition : `isStartedMatch` (`src/domain/types.ts`), utilisée partout (plus de copies écrites à la main).
- Écran : pour un match en cours ou terminé, le statut s'affiche et le formulaire (terrain, heure, enregistrer, annuler) est désactivé ; sa poignée de glisser-déposer l'est déjà.
- **Base : migration `0011_started_matches_frozen.sql`**, trigger `matches_guard_started` : une fois « en cours » ou « terminé », un match ne peut plus changer d'équipe, de poule, de terrain, d'heure de début ou de fin ; seuls les **scores** et le passage « en cours → terminé » restent possibles ; pas de retour en arrière ni d'annulation. L'administrateur est concerné aussi. **Pas concernés** : l'accès direct à la base (maintenance, `auth.uid()` nul) et la suppression d'un tournoi entier (ses matchs sont supprimés, pas modifiés). Effet de bord voulu : supprimer un terrain ou une poule utilisé par un match commencé ou fini est refusé. Tests SQL T12 (+ 2 mutations détectées avec un message explicite).
- Non testé dans le navigateur : il n'existe pas encore d'écran pour passer un match « en cours » ou « terminé » (saisie des scores à venir) ; l'état figé s'observe en passant un match de test à « terminé » par SQL.

## Seed de démonstration : 9 tournois (refait le 04/12/2026)
- Fichier `supabase/seed_demo_tournaments.sql` (dev / démo uniquement, **généré** : `npm run seed:demo` réécrit le fichier à partir de `src/lib/demoSeed/generate.ts`, qui utilise le moteur lui-même (répartition en poules, planning, tours suivants et sources) : ce qui est stocké est exactement ce que l'application calculerait. Un test (`seedDemo.test.ts`) vérifie que le fichier versionné est celui du générateur).
- **Relançable** : il remplace ses 9 tournois (`...b201` à `...b209`) et les 5 anciens (`...b101` à `...b105`), rien d'autre. **Propriétaire** : le compte `7ad43a69-302b-4dd2-af68-380ce4d44a49` (constante `c_owner`) ; il doit exister (le seed ne crée jamais de compte ni de mot de passe), sinon il s'arrête avec un message clair.
- 3 statuts × 3 formats, un sport par nombre de tours : **1 tour** volleyball (8 équipes, 2 poules de 4, points de chaque manche), **2 tours** basket 3x3 (16 équipes, 4 poules de 4, puis tableau de 8), **3 tours** football à 5 (16 équipes, 4 poules de 4, puis 2 poules de 4 pour les 8 qualifiés, puis tableau de 4).
  - **Terminés** (`b201` à `b203`) : tout est joué, dans le passé.
  - **En cours** (`b204` à `b206`) : ce qui est passé est terminé, un créneau est **en cours** (il a commencé 7 minutes avant le chargement), le reste est à venir ; les tours suivants sont planifiés dès le départ, leurs équipes « à déterminer » (ou déjà remplies quand le tour précédent est fini).
  - **Inscriptions ouvertes** (`b207` à `b209`) : équipes acceptées (moins que la capacité : pratique pour essayer les équipes vides), en attente et en liste d'attente ; ni poules ni planning.
- Chaque tournoi a ses 3 propositions IA, la première choisie (ses réglages sont les règles du tournoi). Les résultats suivent la force des équipes (pas de surprise), donc tous les classements sont sans ambiguïté.
- Tests : `supabase/tests/seed_demo.test.sql` (étape à part dans `run.sh`, qui crée le compte propriétaire dans la base éphémère) : 9 tournois, 3 par statut, 1/2/3 tours, plan complet, tours qui se suivent, sources des équipes inconnues, aucune équipe qui joue deux fois en même temps, scores qui suivent les statuts, horloge, volley avec points des manches, visibilité.

## Suppression d'un tournoi (migration 0028)
- Zone « Supprimer le tournoi » dans Tournoi et format › Configuration, avec alerte et saisie du nom exact (revérifié côté serveur). Un **administrateur** supprime n'importe quel tournoi ; un **organisateur** seulement un **brouillon** (politique RLS `tournaments_delete`). La suppression emporte équipes, poules, matchs, terrains et propositions (cascade).

## Classement des poules et vue publique (étape 19, première moitié)
- Ordre du PRD : « Saisie des scores, classement des poules et départages configurables ». Cette étape fait le **classement** et son affichage public ; la **saisie des scores** par l'organisateur reste à faire (aujourd'hui les scores viennent du seed de démonstration ou de SQL).
- Moteur pur `src/domain/standings.ts` (`computeStandings`, 13 tests, 3 mutations détectées) : points par victoire / nul / défaite et **ordre des départages pris dans les règles du sport** (`disciplines.default_rules.standings`, éventuellement complétées par le tournoi) ; rien n'est codé par sport. Seuls les matchs **terminés**, avec les deux scores, entre deux équipes de la poule comptent. Le score stocké est ce que le sport compte : buts ou points (sports « score »), manches gagnées (sports « sets »).
- Départages : liste ordonnée dans la **définition du sport** (voir « Définition d'un sport » ci-dessous). Un départage que le sport ne peut pas calculer est refusé à l'enregistrement du sport (écran admin) ; par prudence le moteur l'ignorerait quand même. Équipes encore égales après tout : **même rang** (1, 1, 3) et signe « = », classées par nom pour un affichage stable.
- Face-à-face : mode `standings.head_to_head` du sport, `mini_table` (défaut : points entre les équipes à égalité, puis les critères suivants calculés sur ces seuls matchs) ou `points` (seulement les points pris entre elles, puis critères généraux).
- Page publique `/t/<adresse>` : section **Classement** (un tableau par poule) dès qu'un match est terminé, au-dessus du planning ; mise à jour en direct par le temps réel déjà en place ; tableau resserré pour tenir sur 375 px (la colonne des points reste visible). `getPublicTournament` renvoie en plus les identifiants des équipes de chaque match et la façon de calculer le classement ; **l'API n8n du chatbot n'expose pas ces champs** (inchangée).
- Vérifié dans le navigateur sur les données de démonstration : tournoi terminé (classement de 2 poules ; un cas où le **face-à-face prime sur l'écart de score**, confirmé par le score du match direct), tournoi en cours (seuls les matchs terminés comptent), rendu mobile.

## Définition d'un sport : ce qui est enregistré et comment départager (étape 19, suite)

Tout est dans `disciplines.default_rules` (pas de logique par sport dans le code) ; le vocabulaire est dans `src/domain/sportDefinition.ts`.
- `scoring.type` : `score` (buts ou points du match) ou `sets` (le score du match = manches gagnées).
- `scoring.track_set_points: true` : les points de chaque manche sont aussi enregistrés (`matches.set_scores`, ex. `[[25,20],[18,25],[15,12]]`, équipe A en premier). Nécessaire aux départages à points d'un sport à manches.
- `standings.tiebreakers` : parmi `head_to_head`, `wins`, `goal_difference`, `goals_for`, `point_difference`, `points_for`, `point_ratio` (sports à score, ou à manches avec `track_set_points`), `set_difference`, `sets_for`, `set_ratio` (sports à manches).
- `standings.head_to_head` : `mini_table` (défaut) ou `points`.
- `validateSportRules` refuse (erreur `tiebreakersUnsupported` à l'écran admin) un départage inconnu ou incalculable avec ce que le sport enregistre.
- Moteur : si un match comptabilisé n'a pas son détail de manches, les départages à points sont sautés pour toute la poule (jamais de valeur devinée). Quotients : `a / 0` = infini (aucune manche perdue = devant).
- Base : migration `0012_set_scores.sql` (colonne `set_scores` + contrôle `set_scores_valid` : manches bien formées, aucune égalité, manches gagnées = `score_a` / `score_b`). La page publique lit la colonne si elle existe (repli avant la migration).
- Seed : volley et badminton déclarent `track_set_points` et gardent leurs départages ; 5ᵉ tournoi de démonstration (volley terminé, points de chaque manche).
- Pas encore fait : la **saisie** des scores et des manches par l'organisateur (prochaine étape du PRD).

## Saisie des scores par l'organisateur (étape 20)

- Écran `/organizer/[id]/scores` (onglet « Scores ») : matchs en cours, puis à jouer, puis terminés. Actions : **Démarrer** (scheduled → in_progress, 0-0), **Enregistrer le score en cours**, **Terminer le match** (→ done), **Corriger le résultat** (match déjà terminé, le score reste modifiable : le trigger n'interdit que équipes, poule, terrain et horaires).
- Validation par la définition du sport (`src/domain/scoreEntry.ts`, aucun sport dans le code) : sport à score → entiers ≥ 0, match nul accepté seulement si `standings.draw > 0` ; sport à manches → `sets_to_win` (2 par défaut) ; avec `track_set_points` on saisit les points de chaque manche et les manches gagnées en sont **déduites** (elles ne peuvent pas diverger). Pour terminer, le résultat doit être complet ; en direct, il peut être partiel. Non contrôlé volontairement : les points nécessaires pour gagner une manche (règles trop variables).
- Refusé : tournoi en brouillon, match annulé. Droits : organisateur ou admin (RLS `matches_write`). La base garde la cohérence (`matches_set_scores_valid`).
- Vérifié dans le navigateur : refus d'un nul au basket, fin de match, démarrage, correction d'un match de volley avec manches (refus d'une manche à égalité). Pas encore : saisie par QR code / arbitre, temps réel côté public.

## Vue publique : liste filtrée, page à onglets, habillage (étape 21)

- **Accueil** (`/`) : bandeau marine, filtres (nom sans accent ni casse, sport, lieu) en formulaire GET (marche sans JavaScript, filtres dans l'URL), tournois groupés **Terminés, En cours, À venir** (puis Brouillons pour ceux qui y ont droit), cartes avec sport, statut, date, lieu, avancement. Logique pure et testée : `src/lib/tournaments/listing.ts`.
- **Page d'un tournoi** (`/t/[slug]?tab=…`) : bandeau marine avec progression des matchs, onglets inspirés du POC : Matchs (par heure, filtre équipe, masquer les joués, détail des manches), Classement, Phase finale (vide : pas encore construite), Équipes, Mon équipe (choix d'une équipe sans compte, prochain match en grand). Onglet par défaut selon l'état : en cours → Matchs, terminé → Classement, à venir → Équipes. L'onglet vit dans l'URL (partageable, sans JavaScript).
- **Habillage global** : polices Barlow / Barlow Condensed, palette marine + orange terrain + jaune, clair et sombre (`globals.css`), en-tête avec filet orange : toutes les pages (connexion, tableau de bord, organisateur) en héritent.
- Pas encore : arbitrage dans « Mon équipe » (pas de rôle arbitre), phase finale, QR code, mode écran.

## Terrain indisponible, format figé, pastille de succès (étape 22)

- **Terrain indisponible** : un match en cours ou terminé n'est jamais touché et n'est plus signalé en conflit (`detectConflicts` ne signale `field_unavailable` que pour un match « à jouer »). Les matchs à jouer posés sur ce terrain se déplacent d'un clic (« Déplacer vers les terrains disponibles », page Planning, avec rappel sur la page Terrains) : `relocateOffFields` (domaine, pur) garde l'horaire si un autre terrain est libre, sinon prend le premier créneau suivant libre pour le terrain et les équipes, jamais plus tôt ; écriture atomique par `apply_schedule`.
- **Glisser-déposer du planning** : pastille verte « Match mis à jour » qui disparaît seule après 5 s. Elle vit dans le composant parent : la liste, reconstruite par le rafraîchissement, ne la perd plus.
- **Format IA** : tournoi en cours ou terminé → plus de génération, de choix ni d'application (refus aussi côté serveur, administrateur compris : `isFormatLocked`) ; la page n'affiche que la proposition retenue.

- **Pastilles de succès** (planning et poules) : composant partagé `StatusToast`, fixé en bas de l'écran (visible même en bas d'une longue liste), vert, disparaît après 5 s ; le texte donne le nombre réel de modifications, accordé : « 1 match mis à jour » / « 3 matchs mis à jour », « 1 équipe mise à jour » / « 2 équipes mises à jour ». Le message vit dans un composant parent sans clé pour survivre à la reconstruction de la liste après rafraîchissement.

## Heure de fin souhaitée (étape 23)

- Colonne optionnelle `tournaments.ends_at` (migration `0013_desired_end_time.sql`, contrainte `ends_at > starts_at`). C'est un **souhait**, pas une règle de la base. Saisie à la création et dans les paramètres (date et heure du lieu, comme le début) ; l'écran et les actions fonctionnent aussi avant la migration (`loadEndsAt` tolère l'absence de la colonne).
- **Calcul IA** : la demande envoyée à n8n contient `timeBudgetMinutes` (fin − début, `null` sans souhait) ; le prompt du nœud *Prepare* (`workflows/wf05-prepare.js`, workflow régénéré) le présente comme un budget de temps, sans que l'IA affirme une durée. **Le code décide** : la durée réelle de chaque proposition est calculée par le vrai générateur de planning ; `feasibility.overrunMinutes` > 0 = dépasse ; les propositions qui tiennent sont listées en premier, les autres restent proposées avec un avertissement (« Dépasse l'horaire souhaité de … »).
- Aussi : avertissement sur la page Planning si le dernier match finit après la fin souhaitée ; la page publique affiche l'horaire début – fin.
- **À faire côté n8n** (sinon l'IA ignore le budget, la vérification par le code marche quand même) : recopier le code du nœud *Prepare* depuis `workflows/wf05-prepare.js` (ou réimporter `wf05-format-proposals.json`).

## Les équipes : statuts figés après le début, forfait (étape 24)

- L'onglet « Inscriptions » s'appelle **Les équipes**.
- Dès que le tournoi est **en cours ou terminé** : plus de changement de statut (accepter, refuser, liste d'attente, remettre en attente), pour tout le monde, administrateur compris (écran masqué, action serveur et trigger `teams_guard`, erreur `tournament_started`).
- Seule possibilité, tournoi **en cours** : le **forfait** d'une équipe pour le reste du tournoi (case de confirmation, irréversible). Fonction SQL `forfeit_team(équipe, score du vainqueur)` en une transaction (migration `0014_team_forfeit.sql`) : `teams.forfeited_at` est posé, l'équipe **reste « acceptée » et dans sa poule** (elle garde donc son rang et ses défaites au classement), et tous ses matchs « à jouer » ou « en cours » passent à « terminé », perdus par elle (0), l'adversaire recevant le score de forfait du sport (`matches.forfeit_team_id` mémorise le forfait). Les matchs déjà joués ne bougent pas ; le résultat d'un match forfait est définitif (saisie de score refusée, trigger `matches_guard_started`).
- **Score de forfait**, tiré de la définition du sport (`forfeitWinnerScore`) : sport à manches → manches nécessaires pour gagner (2-0) ; sport à score → `scoring.points_to_win` s'il existe (21 au basket 3x3), sinon 3 (3-0).
- Classement : un match forfait compte comme joué et perdu ; il n'ajoute aucun point dans les manches et ne rend pas incomplets les détails de la poule (les départages à points continuent de marcher). Affichage : « Forfait de … » sur le match, « (forfait) » à côté de l'équipe au classement, pastille « Forfait » sur l'écran des équipes.
- Avant la migration, l'écran fonctionne (statuts figés) et le forfait répond « migration 0014 à appliquer ».

## Classement général du tournoi (étape 25)

- Option de l'organisateur, à la création et dans les paramètres : « Afficher un classement général du tournoi » (`tournaments.show_overall_ranking`, migration `0015_overall_ranking.sql`, désactivé par défaut). Avant la migration, l'écran fonctionne ; cocher l'option répond « migrations 0013 et 0015 à appliquer ».
- Page publique, onglet Classement : si l'option est cochée, un tableau « Classement général » (toutes les équipes, avec leur poule) s'affiche au-dessus des tableaux de poules.
- Règle de classement (`computeOverallRanking`, domaine pur) : les équipes d'autres poules ne se sont jamais rencontrées et les poules peuvent avoir des tailles différentes, donc l'ordre est : rang dans la poule (tous les 1ers avant les 2es…), puis points par match joué, puis écart par match, puis score pour par match ; égalité parfaite = même rang (1, 1, 3). Les forfaits comptent comme des défaites.

- **Correction (classement général)** : l'ordre est **défini par le sport**, `standings.overall_ranking` dans `default_rules`, liste de critères parmi `points`, `difference`, `score_for`, `wins`, `pool_rank`, `points_per_match` ; **par défaut : points, puis différence**. Le rang dans la poule et les points par match ne sont plus prioritaires (ils restent disponibles si un sport les demande). La colonne « Pts/match » est retirée du tableau ; la légende affiche les critères réellement utilisés. L'écran admin refuse une liste vide ou un critère inconnu (`overallInvalid`). `seed_disciplines.sql` déclare l'ordre pour les 5 sports (mise à jour idempotente des bases existantes).

- **Critères du classement général par sport** : en plus de `difference`, un sport peut demander `set_difference` (sports à manches), `goal_difference` (sports à score) et `point_difference` (points marqués dans les matchs : points des manches si le sport les enregistre avec `track_set_points`, sinon écart de score). L'écran admin refuse un critère que le sport ne peut pas calculer. Volley et badminton : **points, puis différence de sets, puis différence de points des manches** (`seed_disciplines.sql`, appliqué seulement si le sport a encore l'ancien défaut). Si les points des manches manquent pour une équipe de la poule, ce critère est sauté pour tous (jamais deviné). `StandingRow.pointDifference` fournit la valeur (null si inconnue).

## Replanification sans IA : retard d'un match, regénération des matchs restants (étape 26)

- **Retard** : il concerne un match **en cours** qui déborde. Sur ce match, un champ « Retard (min) » + « Décaler la suite » repousse sa **fin** (la base l'autorise désormais pour un match en cours, jamais plus tôt : migration `0016_running_match_delay.sql`, fonction `delay_running_match`, une transaction). Les matchs à venir sont décalés **naturellement** (`absorbDelay`, domaine pur) : ceux que le débordement ne gêne pas ne bougent pas ; un match gêné (même terrain ou une de ses équipes encore occupée) garde son terrain et prend le premier départ ultérieur où le terrain et ses deux équipes sont libres, et peut à son tour gêner les suivants. Rien ne passe avant l'heure prévue ; terminés et annulés intacts. Pastille « En retard » sur un match en cours qui a dépassé son heure de fin.
- **Regénération des matchs restants** : quand des matchs ont commencé, le bouton devient « Regénérer les matchs restants » (au lieu de « Regénérer » qui était refusé). `rescheduleInOrder` avec l'option `notBefore = maintenant` replace les matchs à jouer, dans leur ordre actuel, sur les terrains disponibles, autour des matchs en cours ou terminés. Rien n'est placé avant l'heure actuelle : un retard est donc absorbé. **Aucune IA nécessaire** pour cela.
- **Méthode de placement** (retard comme regénération) : gloutonne, créneau par créneau, premier terrain libre ; compacte mais non optimale (pas d'équilibrage des terrains ni du repos des équipes). C'est là qu'un solveur ou l'IA, avec validation par le code, pourrait proposer mieux (étape suivante possible).

## Retards visibles, annulables, heure de fin partout (étape 27)

- Migration `0017_delay_tracking.sql` : `matches.planned_starts_at / planned_ends_at` (créneau d'origine d'un match touché par un retard, première valeur conservée) et `matches.finished_at` (moment réel de fin). `delay_running_match` les enregistre ; `cancel_delay(match, items)` remet la fin d'origine du match en cours et les matchs repoussés à leur créneau d'origine dans la mesure où d'autres matchs encore en retard le permettent (`restoreDelay`, domaine pur). La fin d'un match en cours peut revenir jusqu'à sa fin prévue, jamais avant.
- **Étiquette de retard** `+N min` (`matchDelayMinutes`) : match en cours = fin repoussée ; match à venir = départ repoussé. Écran Planning (avec bouton « Annuler le retard » sur le match en cours en retard) et cartes de match publiques.
- **Heure de fin partout** : « fin estimée HH:MM » pour un match à venir ou en cours (fin prévue, repoussée par un éventuel retard) ; « terminé à HH:MM » (moment réel, `finished_at`, posé quand l'organisateur termine le match) ; « fin HH:MM » pour un match terminé avant la migration (heure prévue). Planning organisateur et page publique.
- Avant la migration, tout fonctionne : étiquettes et annulation n'apparaissent pas, les heures de fin s'affichent d'après l'horaire prévu.

- **Correction (redistribution entre terrains)** : le retard et son annulation utilisent le même algorithme déterministe (`relayout`, domaine pur). Les matchs en cours ou terminés sont fixes (le match en retard avec sa nouvelle fin) ; chaque match à venir, dans l'ordre chronologique de son départ de base (jamais plus tôt), prend le premier moment où **un terrain disponible est libre et ses deux équipes aussi**, en préférant son terrain actuel, sinon le premier terrain libre : un retard sur un terrain répartit donc les matchs sur les autres terrains au lieu de les faire attendre ; un match non gêné ne bouge pas. L'annulation relance le même calcul depuis les créneaux d'origine (`planned_starts_at`), sur tous les terrains disponibles, ce qui ramène les matchs aussi tôt que prévu même après un glisser-déposer. Aucune IA : l'IA ne servirait qu'à optimiser selon des préférences floues (équilibre, repos des équipes), toujours vérifiée par ce code.

- **Planning : cartes de match** : les champs manuels « Terrain / Début / Enregistrer » sont supprimés (le glisser-déposer, le retard et la régénération décident des horaires et des terrains ; `updateMatchAction` retirée). Chaque carte a un panneau d'horaire façon tableau d'affichage (date courte, heure de début en grand, `→` heure de fin, « fin estimée » tant que le match n'est pas terminé) — orange pour un match en cours, marine pour un match à venir, gris pour un match terminé — puis le terrain et la poule en pastilles, les équipes, le résultat des matchs terminés. La poignée de glisser-déposer n'apparaît que pour un match déplaçable (à venir) ; un espace vide garde l'alignement.
- **Même habillage pour les cartes des poules, des équipes et des scores** : poules (en-tête marine avec le nom et le nombre d'équipes, carte d'équipe avec son rang sur un panneau marine, plus de poignée ni de menu quand les poules sont verrouillées), équipes de l'organisateur (initiale sur un panneau coloré selon le statut : marine acceptée, orange en attente, jaune liste d'attente, gris refusée, rouge forfait), scores (même panneau d'horaire que le planning, noms en police d'affichage, gros champs de score), liste publique des équipes (en-tête marine, lignes numérotées).

## Forfait : planning recalculé, forfait annulable (étape 28)

- **Un match perdu par forfait n'est jamais joué : il ne prend plus ni terrain ni équipes** (`Match.forfeited` dans le domaine ; migration `0018_forfeit_frees_slots.sql` : la contrainte d'exclusion des terrains et les contrôles « une équipe ne joue pas deux fois à la fois » de `apply_schedule`, `delay_running_match` et `cancel_delay` ignorent les matchs forfaits). Sans cela, le créneau d'un match forfait restait occupé et aucun autre match ne pouvait le reprendre.
- **Après un forfait**, le planning est recalculé tout de suite : `planRegeneration` (`src/lib/organizer/regenerate.ts`, le même calcul que « Regénérer les matchs restants » : à partir de maintenant, sur les terrains disponibles, autour des matchs en cours ou terminés) puis `apply_schedule`. Si ce recalcul échoue, le forfait reste enregistré et un message renvoie vers « Regénérer les matchs restants » de l'onglet Planning.
- **Annuler un forfait** (tournoi en cours) : bouton « Annuler le forfait » sur l'équipe. `cancel_forfeit(équipe, items)` (migration `0019_cancel_forfeit.sql`, une transaction) : l'équipe rejoue, ses matchs perdus par forfait redeviennent « à jouer » (scores effacés) et sont placés par le même recalcul (`planRegeneration` avec `restoreMatchIds`). Seule cette fonction peut défaire un forfait (drapeau de transaction `app.cancel_forfeit` lu par `teams_guard` et `matches_guard_started`).

- **Correction (forfait et gain de temps)** : `planRegeneration` remet chaque match à jouer à la durée normale du sport (une durée étirée par un ancien retard bloquait un terrain pendant des heures et repoussait tous les matchs sur l'autre terrain), renvoie la fin du dernier match avant et après, et sert aussi au bouton « Regénérer les matchs restants ». Après un forfait, le message indique le nombre de matchs déplacés et le temps gagné (« Fin estimée avancée de N min »), ou la raison précise d'un échec du recalcul. Migration `0020_reset_delay_reference.sql` : `apply_schedule` et `cancel_forfeit` effacent le créneau d'origine (`planned_*`) des matchs qu'ils déplacent, pour qu'un match replacé par un recalcul ne soit plus étiqueté « En retard » ; seuls les retards saisis via « Décaler la suite » gardent leur référence.

- **Correction (terrain libéré par un forfait en cours de match)** : la regénération des matchs restants et le recalcul après forfait (`compactRemaining`, domaine pur) ne replacent plus les matchs sur la grille des créneaux : chaque match à jouer prend le **premier moment, à partir de maintenant (arrondi à la minute suivante), où un terrain disponible et ses deux équipes sont libres**, la pause du sport étant respectée après chaque match (terrain et équipes). Un terrain libéré tout de suite (match en cours perdu par forfait) est donc utilisé tout de suite, au lieu d'attendre le prochain créneau de la grille. Le retard et l'annulation du retard respectent aussi la pause.

- **Démarrer un match depuis le Planning** : un bouton « Démarrer le match » apparaît sur la carte d'un match à jouer quand il est le **prochain de son terrain** et que le précédent du terrain est terminé (`canStartMatch`, domaine pur : rien en cours sur le terrain, les matchs annulés ou forfaits ne comptent pas comme précédent, aucune de ses deux équipes n'est en train de jouer). Il utilise la même action que l'onglet Scores (`saveResultAction`, champ `from=schedule`) et revient sur la carte du Planning. Absent pour un tournoi en brouillon.

- **Couleurs des poules** : l'en-tête d'une poule, le rang des équipes dans l'onglet Poules et l'en-tête de la liste publique des équipes utilisent exactement la couleur des étiquettes « Poule » (fond doux, texte foncé), une seule couleur par poule partout (`src/lib/poolColors.ts`).

- **Génération du planning atomique** : `replace_schedule(tournoi, matchs)` (migration `0021_replace_schedule.sql`) supprime les anciens matchs et insère les nouveaux dans **une seule transaction** (tout ou rien, refusé si un match est en cours ou terminé), au lieu de deux appels successifs qu'une interruption pouvait laisser à mi-chemin. `rebuildSchedule` l'utilise (repli sur l'ancienne écriture en deux temps tant que la migration n'est pas appliquée). Il reste non atomique : « Appliquer un format » (suppression puis recréation des poules et du planning, plusieurs étapes).

## Vue « Les matchs » (fusion Planning + Scores)

Planning et Scores étaient deux écrans sur les mêmes matchs. Ils sont fusionnés dans `/organizer/[id]/schedule` (onglet « Les matchs ») : une carte par match avec horaire, terrain, poule, drag & drop, démarrer, saisie du score en direct / terminer, correction d'un match terminé (repliée), retard, annulation. `/organizer/[id]/scores` redirige vers cette page. `saveResultAction` (`scores/actions.ts`) revient toujours sur la page fusionnée (`?saved=<matchId>` ou `?error=<clé>&m=<matchId>`) ; le formulaire de score est le composant `components/organizer/score-form.tsx`.

## « Appliquer un format » atomique (migration 0022)

`applyFormat` enchaînait trois écritures (supprimer les matchs, recréer les poules et affecter les équipes, régénérer le planning) : un échec au milieu laissait un tournoi à moitié transformé. Désormais `applyFormatPlan` (`src/lib/organizer/planning.ts`) calcule tout en mémoire (répartition des équipes, matchs, contrôle de conflits) AVANT toute écriture, puis appelle la fonction SQL `apply_format(tournoi, poules, matchs)` qui écrit le tout dans une seule transaction (tout ou rien). Elle s'exécute avec les droits de l'appelant (RLS, garde des équipes et contrainte d'exclusion de terrain restent actifs) et refuse un tournoi dont un match est en cours ou terminé. Tant que la migration n'est pas appliquée, l'ancien enchaînement sert de repli. Tests SQL : T23.

## Onglets organisateur : sous-onglets et carte du format choisi

La navigation organisateur a 4 onglets (**Les équipes**, **Terrains et poules**, **Les matchs**, **Tournoi et format**) dans un bandeau navy pleine largeur (`organizer-nav.tsx`). Les onglets qui portent deux écrans ont deux **sous-onglets** : Terrains | Poules (routes `/fields`, `/pools`) et Tournoi | Format IA (routes `/settings`, `/format`). Une route n'affiche qu'UNE section (`src/components/organizer/sections/`, assemblées par `group-page.tsx`) ; les actions redirigent vers la route de leur section.

Quand un format de l'IA a été choisi, la carte « Format choisi » (`chosen-format.tsx` → `format-summary.tsx` → `format-illustration.tsx`) est affichée tout en haut de CHAQUE onglet : poules dessinées, rythme d'un match, chiffres clés, étapes « Choisi / Appliqué » et encadré « Ce qui diffère » (écarts avec la proposition choisie et avec les poules / le planning existants). Sans format choisi, elle n'apparaît pas.

## Tours (migrations 0023 et 0024)

Un tournoi se joue en 1 à 4 **tours**. Le tour 1 est toujours en poules. Chaque tour suivant est soit des **poules**, soit une **élimination directe** (quarts, demis, finale), qui ne peut être que le dernier tour.

**Réglages** (`rules.rounds`, onglet Configuration, composant `rounds-fields.tsx`) : `count` (nombre de tours, 1 par défaut) puis `list[i]` = tour i+1 : `type`, `pools` (tours 2+ en poules), `qualifiers` (équipes qualifiées par poule vers le tour suivant), `brackets` (1 tableau, ou 2 avec consolation). `null` = « Je ne sais pas » : laissé à l'IA ; tant qu'elle n'a pas décidé, un seul tour de poules. Lecture et validation : `src/domain/rounds.ts` (`effectiveRounds`, `validateRounds`), `src/lib/tournaments/roundsForm.ts`.

**Qualification** (`rounds.ts`, `knockout.ts`, purs et testés) : les N premiers de chaque poule passent ; tête de série = rang dans la poule d'abord, puis ordre des poules. Poules du tour suivant : têtes de série distribuées dans l'ordre. Tableau : placement standard (1 et 2 ne se rencontrent qu'en finale), les meilleures têtes de série sont exemptées si le nombre d'équipes n'est pas une puissance de 2 ; avec 2 tableaux, tous les autres vont au tableau de consolation. Pas de match pour la 3e place.

**Tout le planning dès le départ (migration 0025)** : « Générer le planning » (ou « Appliquer un format ») crée TOUS les tours d'un coup, avec heures et terrains (`buildLaterRounds`, `src/domain/plan.ts`) : les tours se suivent, chacun commence après la fin du précédent et sa pause. Un match d'un tour suivant n'a pas encore ses équipes : `team_a` / `team_b` sont NULL et `source_a` / `source_b` disent d'où viendra chaque équipe (`{"k":"rank","tour":1,"pool":0,"rank":2}` = le 2e de la poule 0 du tour 1 ; `{"k":"winner","tour":2,"bracket":1,"round":0,"slot":1}` = le vainqueur de ce match). Les poules des tours 2+ sont créées avec le planning (`pools.tour`). La base le fait en une transaction (`replace_plan`, `apply_format` étendu).

**Remplissage des équipes** (`resolveReferences`, `src/lib/organizer/rounds.ts`) : après un score terminé, un forfait ou un match annulé, le code calcule les classements des poules terminées et les vainqueurs des matchs décidés, et remplit les équipes des matchs pas encore démarrés (`resolve_references`). C'est idempotent : une correction de score reprend ou change l'équipe tant que le match n'a pas démarré. Un match dont une équipe est inconnue ne peut ni démarrer ni recevoir de score (`isUnknownTeam`, `canStartMatch`).

**Affichage** : tant qu'une équipe n'est pas connue, on affiche sa provenance (« 1er Poule A », « Vainqueur Demi-finales 1 », `src/lib/sourceLabel.ts`), en italique : listes de matchs organisateur et public, onglet Terrains et poules (`rounds-detail.tsx`), arbre public (`bracket.tsx`). Avant que le planning soit généré, `projectRounds` projette les tours suivants depuis le plan.

**Données** : `pools.tour`, `matches.tour` (1 par défaut) ; `matches.stage` (`pool` / `knockout`), `bracket`, `round_no`, `slot` pour l'élimination directe (pas de poule) ; un match terminé d'élimination directe a un vainqueur (contrainte SQL, saisie sans nul). Les équipes d'une poule d'un tour 2+ se déduisent de ses matchs.

**IA** : `rounds` fait partie des règles que les propositions peuvent fixer (`proposalRulesSchema`). Ce que l'organisateur a fixé gagne toujours (`applyFixedRounds`) ; seuls les champs « Je ne sais pas » sont ceux de l'IA ; les tours incohérents sont refusés ; la durée et le nombre de matchs estimés comptent tous les tours. Le prompt du workflow n8n WF05 (`workflows/wf05-prepare.js`) explique les tours à l'IA.

**Dépendances entre matchs** : un match d'un tour suivant ne commence jamais avant la fin des matchs dont dépendent ses équipes (une source « vainqueur » pointe un match, une source « rang » pointe tous les matchs de sa poule ; `Match.after`, calculé par `withDependencies` dans `src/lib/organizer/load.ts`). Tous les moteurs de replanification le respectent (`src/domain/reschedule.ts`) : « Regénérer les matchs restants », retard / annulation de retard, forfait (`relayout` place les dépendances avant leurs dépendants), terrain indisponible (les dépendants d'un match déplacé sont repoussés), glisser-déposer (refusé avec le message « dependency » si l'ordre est incohérent). Un ordre incohérent déjà présent est signalé dans les conflits (`detectConflicts`, type `dependency`).

**Affichage par tour** : le planning organisateur a un onglet par tour (`tours-tabs.tsx`, tous les tours rendus par le serveur, un lien `#match-…` ouvre le bon tour) ; côté public, l'onglet Matchs propose « Tous les matchs » ou « Par tour et par poule » (`?view=rounds`).

**Élimination directe : le tableau s'adapte au nombre d'équipes (`size`)** : pour un tour d'élimination directe, `rounds.list[i].size` donne le nombre d'équipes avec lesquelles le tableau COMMENCE, une puissance de 2 : 2 = finale, 4 = 1/2, 8 = 1/4, 16 = 1/8, 32 = 1/16. Les équipes sont les meilleures du tour précédent, rang par rang (tous les 1ers, puis tous les 2es…) ; quand le dernier rang n'est qu'en partie nécessaire, on complète avec les MEILLEURS de ce rang tous groupes confondus (« les 2 meilleurs 3es », source `{"k":"best","tour":1,"rank":3,"nth":1}`, départagés par les critères de classement général du sport). Le reste va au tableau de consolation. Le tableau est donc toujours complet (pas d'exemptés) quand les équipes sont assez nombreuses ; sans `size`, ancien comportement : `qualifiers` équipes par poule (avec exemptés si besoin). `size` est un champ comme les autres : « Je ne sais pas » le laisse à l'IA, qui le choisit selon le nombre d'équipes et de poules (jamais plus que la capacité, ajusté sinon).

**La description prime sur les champs** : si le texte « Format souhaité » dit autre chose que les champs déjà remplis (date et heure de début ou de fin, nombre d'équipes, nombre et type des tours…), c'est la description qui l'emporte. Le modèle d'IA la lit dans `interpreted` (`tournament` : `starts_at`, `ends_at` en heure locale du lieu, `capacity` ; `rules` : tours, poules…) ; `applyWishPriority` (`src/lib/formats/pipeline.ts`, pur et testé) remplace alors les champs contredits dans la demande : les propositions sont calculées avec ces valeurs (capacité, temps disponible, tours), puis, quand l'organisateur choisit une proposition, `chooseProposal` écrit ces valeurs dans les champs et affiche lesquels ont été corrigés. Garde-fous : une fin qui n'est pas après le début, ou une date illisible, est ignorée ; le nombre d'équipes n'est jamais ramené sous les équipes déjà acceptées (message « non modifié »). Un planning déjà généré n'est pas recalculé (à regénérer).


## Équipes vides (migration 0026)
Quand un tournoi n'a pas toutes ses équipes, « Appliquer ce format » propose : poules et planning pour les **équipes inscrites seulement**, ou **complétés avec des équipes vides** jusqu'au nombre d'équipes voulu (capacité) : le nombre qui manque est calculé (`missingTeamCount`), les noms continuent la numérotation (« Équipe 12 », « Équipe 13 »…, `placeholderNames`). Ce sont de vraies lignes `teams` (`is_placeholder`, statut accepté) créées **dans la même transaction** que le plan par `apply_format(…, p_new_teams)` ; elles ne comptent pas dans le quota d'inscriptions (`teams_guard`) et chaque nouvelle application les remplace. **Remplacement** (migration 0027, `replace_placeholder`) : sur l'onglet Équipes, une équipe inscrite qui n'est dans aucune poule peut « prendre la place » d'une équipe vide : elle est acceptée, reprend la poule, la position et les matchs, l'équipe vide disparaît (une transaction ; refusé si un match de l'équipe vide a commencé).


## Admin : onglets, configuration, logo, mot de passe oublié (migration 0029)
- L'onglet **Admin** du tableau de bord a des sous-onglets (`/dashboard?tab=admin&sub=…`) : **Tournois**, **Sports**, **Config** (`SportsSection`, `ConfigSection`). Les anciennes adresses `/admin/sports` et `/admin/config` redirigent vers eux.
- `platform_settings` (une seule ligne, lecture publique, écriture réservée à l'administrateur par RLS) : `brand_color` (défaut #0D1C2D, appliquée via une balise `<style>` du layout aux variables `--navy`/`--primary`, thème clair), `ai_proposal_count` (1 à 5, défaut 3, envoyé à n8n dans `proposalCount`, le prompt du nœud Prepare demande ce nombre), `ai_daily_limit` (demandes à l'IA par compte et par 24 h, 1 à 100, défaut 5, lu par `format_requests_guard()` ; migration 0030 qui lève aussi la limite du choix à 5 propositions), `logo_data`/`logo_version` (logo en data URL ≤ 200 Ko, type vérifié sur les octets, servi par `/logo?v=…`, sinon `public/logo.svg`). Lecture en cache (`loadPlatformSettings`, tag `platform-settings`, invalidé à l'enregistrement).
- Mot de passe oublié : `/forgot-password` (même réponse que le compte existe ou non) → lien e-mail → `/auth/callback?next=/reset-password` → `/reset-password`. **À autoriser côté Supabase** : l'URL `<site>/auth/callback` dans Authentication › URL Configuration › Redirect URLs.


## Qui peut modifier la configuration d'un tournoi
- **Organisateur** : en **brouillon** et en **inscriptions ouvertes** (`canEditTournament`, `src/lib/tournaments/schemas.ts`) ; figée une fois le tournoi **en cours** ou **terminé** (seuls le nom et l'affichage du classement général restent modifiables). **Administrateur** : à tout statut.
- Une fois les inscriptions ouvertes, le **sport** reste verrouillé pour l'organisateur (champ désactivé + trigger `tournaments_guard_update`, migration 0006) et un avertissement rappelle que des équipes peuvent être inscrites ; la capacité ne descend jamais sous les équipes acceptées. Le format IA (propositions, application) suit la même règle.
