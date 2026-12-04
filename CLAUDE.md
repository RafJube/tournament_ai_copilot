# CLAUDE.md — Consignes pour l'IA
- Répondre toujours en français par défaut.
- Ne divulguer aucune clé des fichiers .env*, ni aucun mot de passe.

## Le projet
**Tournament AI Copilot** — SaaS multisport d'organisation de tournois (« Moins de gestion, plus de sport »). Toute la documentation est dans `docs/` : `ARCHITECTURE.md` (décisions, étape par étape), `VISION-ET-PROMPT-MAITRE.md` (vision, fonctionnalités), `n8n-*.md` (workflows), le PRD (Notion, copie PDF : `PRD-Tournament-AI-Copilot.pdf`) et la présentation (`soutenance/`). `README.md` n'est qu'une synthèse avec les liens. `CLAUDE.md` et `AGENTS.md` restent à la racine (les outils les cherchent là).
- Stack : Next.js 16 (Cache Components), TypeScript, Tailwind, shadcn/ui, Supabase (PostgreSQL, Auth, RLS, fonctions SQL, Realtime), Vercel, n8n Cloud (workflow WF05 des propositions de format, chat WF04), modèle IA appelé depuis n8n.
- **Next.js n'est pas celui que tu connais** : lire `node_modules/next/dist/docs/` avant d'écrire du code (voir `AGENTS.md`). Les lectures de session / cookies / `searchParams` se font sous `<Suspense>`.

## Principes non négociables
- **L'IA ne fait que proposer** : elle n'écrit jamais en base. Du code déterministe (`src/domain/`, TypeScript pur) valide et calcule ; l'humain valide.
- **Aucune logique propre à un sport dans le code** : les règles de chaque sport vivent en base (`disciplines.default_rules`, `rule_limits`).
- **Le souhait de l'organisateur (texte libre) prime sur les champs du formulaire** (équipes, dates, tours, durée) ; les limites du sport, les terrains et la pause minimale ne sont jamais dépassés. Les champs sont corrigés quand l'organisateur choisit un format ; le nombre d'équipes ne descend jamais sous les équipes acceptées.
- Les droits sont appliqués **en base (RLS)**, pas seulement dans l'interface. Les écritures multiples passent par des fonctions SQL transactionnelles (tout ou rien).

## Commandes
- `npm run dev` (port 3001 en local), `npm run build`, `npx tsc --noEmit`, `npx eslint src`, `npx vitest run`.
- Tests SQL sur une base PostgreSQL éphémère : `bash supabase/tests/run.sh` (migrations + seeds + règles d'accès + seed de démo).
- Seed de démonstration (9 tournois) : `npm run seed:demo` réécrit `supabase/seed_demo_tournaments.sql` à partir du moteur ; ne pas l'éditer à la main. Un test vérifie qu'il est à jour.
- Workflow n8n : modifier `workflows/wf05-prepare.js` / `wf05-parse.js`, puis `node scripts/build-wf05.mjs` (régénère le JSON à réimporter).

## Façon de travailler
- Petites étapes testées ; ne jamais affirmer qu'une chose marche sans l'avoir testée ; signaler les étapes manuelles (migrations à appliquer sur Supabase **avant** de déployer, nœuds n8n à recoller).
- Code, noms de variables et de tables en anglais ; textes de l'interface en français et en anglais (`src/lib/i18n/fr.ts` et `en.ts` : mêmes clés, **dans le même ordre**, un test le vérifie).
- Migrations numérotées (`supabase/migrations/00NN_*.sql`, la dernière : voir le dossier) ; tout changement de règle d'accès a son test dans `supabase/tests/rls.test.sql`.
- Sur cette machine : `cp -f` est un alias interactif (utiliser `/bin/cp -f`) ; `sed -i` demande un suffixe de sauvegarde sur macOS.
- Ne pas committer sans demande. Tenir `docs/ARCHITECTURE.md` à jour à chaque étape, et le PRD (Notion) à chaque version.
