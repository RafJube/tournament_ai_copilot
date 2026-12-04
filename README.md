# Tournament AI Copilot

> Moins de gestion, plus de sport.

Application web multisport pour organiser un tournoi : l'organisateur décrit le format voulu en langage libre, **l'IA propose** plusieurs formats, **le code (déterministe) vérifie**, **l'humain valide**. Poules, plusieurs tours et élimination directe sont ensuite planifiés d'un coup, puis ajustés en direct (scores, retards, forfaits, terrains indisponibles) sans IA. Les joueurs suivent le tournoi sur une page publique et posent leurs questions à un chatbot en lecture seule.

L'IA n'écrit jamais en base de données ; aucune règle de sport n'est codée en dur (elles vivent en base).

## Liens

| | |
|---|---|
| **Application en ligne** | https://tournament-ai-copilot.vercel.app/ |
| **Présentation (soutenance)** | [PowerPoint](docs/soutenance/Tournament-AI-Copilot-soutenance.pptx) · [version en ligne](https://claude.ai/artifact/LPdKNxxPqLZhnwHZN9o8zb) (privée, à partager) · [sources](docs/soutenance/) |
| **PRD** | [Notion (référence)](https://app.notion.com/p/42be2b5e424181d49594e7d6c6fd3705) · [copie PDF](docs/PRD-Tournament-AI-Copilot.pdf) |
| **Architecture et décisions** | [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) |
| **Vision, fonctionnalités, prompt maître** | [docs/VISION-ET-PROMPT-MAITRE.md](docs/VISION-ET-PROMPT-MAITRE.md) |
| **Workflows n8n** | [format](docs/n8n-format.md) · [chat](docs/n8n-chat.md) · [API](docs/n8n-api.md) |

## Stack

Next.js 16 · TypeScript · Tailwind · shadcn/ui · Supabase (PostgreSQL, Auth, RLS, Realtime) · Vercel · n8n Cloud (modèle IA appelé depuis n8n) · Vitest et tests SQL.

## Démarrage

```bash
cp .env.example .env.local        # puis renseigner Supabase (et n8n si besoin)
npm install
npm run dev                       # http://localhost:3001
```

Base : appliquer `supabase/migrations/*.sql` dans l'ordre, puis `supabase/seed_disciplines.sql` ; données de démonstration : `supabase/seed_demo_tournaments.sql` (9 tournois ; le compte propriétaire doit exister, voir [l'architecture](docs/ARCHITECTURE.md)).

Tests : `npx vitest run` (moteur et application) et `bash supabase/tests/run.sh` (règles d'accès et seed, sur une base éphémère).

## Organisation du dépôt

`src/` application et moteur métier (`src/domain`) · `supabase/` migrations, seeds, tests SQL · `workflows/` exports n8n · `scripts/` générateurs · `docs/` toute la documentation. `CLAUDE.md` et `AGENTS.md` (instructions pour les agents IA) restent à la racine.
