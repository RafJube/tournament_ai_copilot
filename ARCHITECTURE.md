# ARCHITECTURE.md — Tournament AI Copilot

Architecture validée le 2026-12-02. Référence fonctionnelle : `README.md`.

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
- `supabase/seed_accounts.sql` : **dev uniquement**, à jouer une fois (3 comptes de démo).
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
