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
