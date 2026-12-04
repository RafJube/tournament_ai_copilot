# Tournament AI Copilot — Vision, fonctionnalités et prompt maître

> Ce document reprend l'ancien README.md (vision, stack, fonctionnalités, prompt maître). Le `README.md` à la racine n'en est plus qu'une synthèse.

> Moins de gestion, plus de sport.

## 1. Pitch

Les organisateurs de tournois sportifs perdent du temps à gérer les inscriptions, l’affectation des terrains, les retards, les désistements et les demandes des participants. **Tournament AI Copilot** est une application web légère qui centralise et automatise ces tâches. L’IA propose des ajustements du planning en cas d’imprévu et informe les participants via un chatbot connecté aux données actualisées du tournoi.

La solution est conçue pour plusieurs disciplines sportives. Le volleyball peut servir de premier cas de validation, sans imposer ses règles aux autres sports. Les formats, durées, règles de classement et contraintes de jeu doivent être configurables par discipline et tournoi. Le POC ne couvre qu’un format simple ; la prise en charge complète de chaque sport sera validée progressivement.

## 2. Stack technique

| Composant | Technologie | Responsabilité |
|---|---|---|
| Développement assisté par IA | Claude Code ou Codex | Génération du code, migrations, tests et corrections |
| Framework full-stack | Next.js / React | Interfaces web, API et logique métier |
| Langages | TypeScript, SQL | Application et base de données |
| Interface graphique | Tailwind CSS / shadcn/ui | Design responsive, mobile first |
| Versionnement | GitHub | Code source et suivi des modifications |
| Hébergement web | Vercel | Déploiement du frontend et des API |
| Base de données | Supabase / PostgreSQL | Stockage des données métier |
| Authentification | Supabase Auth | Connexion et identification des utilisateurs |
| Autorisations | RBAC et Supabase RLS | Rôles et isolation des données |
| Temps réel | Supabase Realtime | Actualisation des informations du tournoi |
| Automatisation | n8n | Workflows, notifications et orchestration IA |
| Chat | n8n Chat Trigger + @n8n/chat | Widget conversationnel intégré au site |
| IA opérationnelle | OpenAI API ou Claude API | Compréhension des questions et propositions d’ajustement |

Claude Code ou Codex est utilisé pendant le développement. Le modèle IA appelé par n8n intervient pendant l’utilisation de l’application. Ces deux couches sont indépendantes. v0, Lovable et Vercel AI SDK ne sont pas nécessaires dans cette architecture.

### Architecture

```mermaid
flowchart TD
    DEV[Claude Code ou Codex] --> GH[GitHub]
    GH --> WEB[Vercel - Next.js / TypeScript]
    U[Administrateurs / Organisateurs / Inscrits] --> WEB
    WEB <--> DB[Supabase - PostgreSQL / Auth / Realtime]
    WEB <-->|API / webhook sécurisé| N8N[n8n - Workflows et chat]
    N8N <-->|API métier sécurisée| WEB
    N8N <--> AI[OpenAI API ou Claude API]
    N8N --> NOTIF[Service de notifications]
```

n8n est hébergé séparément, sur n8n Cloud ou un serveur persistant. Le fournisseur IA et le service de notifications restent à choisir. Les clés API restent côté serveur.

## 3. Profils utilisateurs

| Profil | Droits principaux |
|---|---|
| Administrateur | Gérer la plateforme, les organisateurs et les tournois |
| Organisateur | Configurer ses tournois, gérer les inscriptions, les terrains, les matchs et les incidents |
| Inscrit / responsable d’équipe | Inscrire et gérer son équipe selon ses droits, consulter le planning et utiliser le chat |
| Visiteur (optionnel) | Consulter les informations publiques via un lien ou QR code |

Un même compte peut avoir des rôles différents selon le tournoi. Les autorisations sont contrôlées côté serveur et dans PostgreSQL via RLS, pas uniquement dans l’interface.

## 4. Description des fonctionnalités

### F01 — Création et configuration des tournois

L’organisateur crée un tournoi, définit sa discipline sportive, sa date, son lieu, son format, sa capacité, ses terrains, la durée des matchs et les règles applicables. Un tableau de bord présente l’état du tournoi.

### F02 — Inscription des équipes

Le responsable d’équipe complète un formulaire en ligne. L’organisateur consulte les inscriptions, valide ou refuse les demandes et suit les places disponibles. Une liste d’attente peut être ajoutée. n8n automatise les confirmations et notifications.

### F03 — Gestion des terrains et du planning

L’organisateur configure les terrains, affecte les matchs et consulte les créneaux disponibles. Le moteur métier vérifie les chevauchements de matchs, les conflits d’équipes et l’indisponibilité des terrains. Les participants consultent le planning actualisé.

### F04 — Gestion des retards

L’organisateur signale un retard sur un match ou un terrain. L’application recalcule les horaires concernés selon les règles définies. En cas de conflit, l’IA peut proposer des alternatives. Après vérification et validation humaine, le planning est actualisé et n8n informe les équipes concernées.

### F05 — Gestion des désistements

Un responsable d’équipe déclare un forfait ou l’organisateur le saisit. L’application identifie les matchs impactés et les créneaux libérés. L’IA peut suggérer une réorganisation ou un remplacement par une équipe en liste d’attente. Toute modification est vérifiée et validée avant publication.

### F06 — Chatbot d’information des joueurs

Le widget natif `@n8n/chat` est intégré au site. Le joueur pose ses questions en langage naturel, par exemple : « À quelle heure est mon prochain match ? », « Sur quel terrain joue-t-on ? » ou « Le planning a-t-il changé ? ».

Le Chat Trigger déclenche un agent IA n8n qui consulte les données autorisées du tournoi via une API métier sécurisée, puis formule une réponse. Le chatbot joueur est en lecture seule et ne doit jamais inventer une information manquante. Les informations privées nécessitent une identité vérifiée côté serveur ; les métadonnées envoyées par le navigateur ne suffisent pas à établir les droits.

### F07 — Copilote IA organisateur

L’organisateur décrit un imprévu en langage naturel. L’IA identifie les contraintes et propose une solution. Le moteur TypeScript vérifie la faisabilité de la proposition avant validation humaine. L’IA ne modifie pas directement la base de données.

### F08 — Notifications et suivi du tournoi

n8n orchestre les confirmations d’inscription, les rappels, les changements d’horaires et les notifications de forfait. L’application affiche les informations actualisées. Les canaux externes (e-mail, SMS, etc.) seront choisis ultérieurement.

### F09 — Résultats et classements (évolution)

Saisie des scores, calcul déterministe des classements selon le règlement et publication des résultats aux participants. Le chatbot peut ensuite répondre aux questions sur ces données.

## 5. Workflows n8n

| Workflow | Déclencheur | Traitement |
|---|---|---|
| WF01 — Inscription | Nouvelle inscription | Confirmation et notification |
| WF02 — Retard | Incident déclaré | Analyse des impacts, proposition si nécessaire, validation, publication et notification |
| WF03 — Désistement | Forfait déclaré | Analyse des matchs concernés, proposition, validation et notification |
| WF04 — Chat joueur | Chat Trigger | Consultation des données autorisées et réponse IA |
| WF05 — Rappels | Déclencheur planifié | Envoi des informations avant le tournoi |

Les workflows utilisent des appels authentifiés et limités aux permissions nécessaires. Les modifications de planning passent par une API métier qui vérifie les contraintes et l’état courant des données avant enregistrement.

## 6. État actuel (v0.7, 04/12/2026)

Le POC a largement dépassé son périmètre initial. En place et testés (voir le PRD et `docs/ARCHITECTURE.md`) :

- Comptes et rôles (administrateur, organisateur, responsable d'équipe, visiteur), mot de passe oublié, RLS en base.
- Création de tournoi, suppression d'un brouillon, règles par sport (écran admin), **configuration de la plateforme** (couleur, logo, nombre de propositions de l'IA, quota d'appels IA par compte).
- **3 propositions de format par l'IA** (workflow n8n WF05) vérifiées par le code, avec priorité du souhait sur les champs ; **plusieurs tours** (poules, puis poules, puis élimination directe adaptée au nombre d'équipes), planning complet généré d'un coup, équipes des tours suivants remplies au fil des résultats.
- Poules et planning en glisser-déposer, **équipes vides** pour planifier avant la fin des inscriptions, scores en direct, classements, forfaits, retards, terrains indisponibles et replanification sans IA (ordre des tours respecté).
- Vue publique (matchs, classements, tableau, QR code), chatbot n8n en lecture seule, interface en français et en anglais, clair et sombre.
- Seed de démonstration : 9 tournois (3 terminés, 3 en cours, 3 inscriptions ouvertes ; 1, 2 et 3 tours).

Reste à faire : saisie des scores par QR code sur chaque terrain, arbitrages, e-mail de confirmation, export des résultats, limitation de débit.

## Démarrage

```bash
cp .env.example .env.local        # puis renseigner Supabase (et n8n si besoin)
npm install
npm run dev                       # http://localhost:3001
```

Base : appliquer `supabase/migrations/*.sql` dans l'ordre, puis `seed_disciplines.sql` ; données de démo : `seed_demo_tournaments.sql` (le compte propriétaire doit exister). Tests : `npx vitest run` et `bash supabase/tests/run.sh`. Détails : `CLAUDE.md`, `docs/ARCHITECTURE.md`, `docs/`.

## 7. Principes et points à valider

- Interface mobile first, adaptée à l’utilisation sur les sites sportifs.
- Supabase constitue la source de vérité des données du tournoi.
- Les règles de planning, les contrôles de conflits et les classements reposent sur des algorithmes déterministes ; l’IA comprend, explique et propose.
- Validation humaine avant toute modification proposée par l’IA.
- Protection des données personnelles, isolation des tournois et vérification des permissions, y compris dans le chat.
- Prévoir une gestion manuelle des incidents en cas d’indisponibilité de l’IA ou de n8n.
- Vérifier les conditions de licence de n8n pour l’exploitation commerciale du SaaS, ainsi que les coûts et conditions des services retenus.

Ce document décrit la vision, l'architecture et l'état du produit. Les décisions détaillées sont dans `docs/ARCHITECTURE.md`, le PRD fait référence pour le produit.

## 8. Prompt maître pour Claude Code, Codex ou un autre agent de développement

Copier le prompt suivant dans l’agent de programmation, en lui donnant accès au dépôt et à ce document.

```text
# Mission — Développement de Tournament AI Copilot

## Rôle et contexte
Tu es un ingénieur logiciel senior, architecte full-stack spécialisé en SaaS, IA et automatisation métier. Tu m’accompagnes dans la conception et le développement de Tournament AI Copilot.

Les organisateurs de tournois sportifs perdent du temps à gérer les inscriptions, les terrains, les retards, les désistements et les demandes des participants. Tournament AI Copilot centralise et automatise ces tâches. L’IA propose des ajustements du planning en cas d’imprévu et informe les participants via un chatbot dédié.

Lis intégralement ce document (docs/VISION-ET-PROMPT-MAITRE.md) avant toute intervention. Ses sections fonctionnelles et son périmètre POC font référence.

## Stack technique imposée
- Next.js, TypeScript, Tailwind CSS et shadcn/ui.
- Supabase / PostgreSQL, Supabase Auth, RBAC, RLS et Realtime.
- Vercel pour le déploiement, GitHub pour le versionnement.
- n8n pour les workflows, hébergé séparément de Vercel.
- Widget natif @n8n/chat intégré au site.
- OpenAI API ou Anthropic API appelée depuis n8n.
- Ne pas utiliser Lovable, v0 ou Vercel AI SDK.

## Fonctionnalités cibles
Création et configuration des tournois, inscriptions des équipes, gestion des terrains, génération et consultation des plannings, retards, désistements, réorganisation des matchs, résultats et classements, notifications et chatbot connecté aux données réelles.

Prévoir quatre profils : administrateur, organisateur, inscrit et visiteur. Un utilisateur peut avoir des rôles différents selon les tournois. Isoler les données et permissions de chaque tournoi.

## Workflows et intelligence artificielle
n8n orchestre les confirmations d’inscription, le traitement des incidents, les propositions de réorganisation, les notifications et le chatbot. Documenter les workflows et fournir leurs exports JSON dans le dépôt, sans secrets.

L’IA comprend les demandes en langage naturel, interroge les données autorisées, analyse les imprévus, propose des ajustements et rédige des communications. Elle ne doit jamais inventer des informations. Les classements, contraintes et conflits sont vérifiés par des algorithmes déterministes. Toute modification importante proposée par l’IA nécessite la validation de l’organisateur et une nouvelle vérification côté serveur avant exécution.

## Contraintes
- Concevoir un socle multisport : discipline et règles configurables, sans logique spécifique au volleyball codée en dur. Limiter le POC à un format simple.
- Mobile first, architecture simple, modulaire et maintenable ; éviter la sur-ingénierie.
- Prévoir une évolution multi-tournois et multi-organisateurs.
- Respecter le RGPD et vérifier les conditions de licence de n8n.
- Ne jamais exposer les clés API côté client ; sécuriser les webhooks.
- Vérifier les permissions côté serveur et dans Supabase ; ne pas faire confiance aux rôles ou identifiants fournis par le navigateur.
- Limiter le chatbot aux données autorisées ; prévoir un fonctionnement manuel en cas de panne.
- Documenter les décisions techniques et justifier toute dépendance majeure.

## POC — objectif 48 heures
Respecter le périmètre de la section 6 de ce document (état actuel) : un tournoi fictif, trois profils (administrateur, organisateur, inscrit), inscription des équipes, terrains, planning simple et chatbot n8n en lecture seule sur les données publiques. Confirmation automatique d’inscription si le temps le permet. Reporter la réorganisation avancée et les notifications multicanales aux itérations suivantes.

## Méthodologie
Avant de coder, analyser le README, identifier les ambiguïtés et proposer une architecture, une arborescence, un modèle de données, les routes et écrans, les workflows et un plan priorisé. Attendre ma validation avant toute implémentation.

Après validation, travailler par petites étapes fonctionnelles et testables. Expliquer les choix, implémenter, exécuter les tests disponibles, corriger les erreurs, actualiser la documentation et signaler les configurations manuelles nécessaires dans Vercel, Supabase et n8n. Ne jamais prétendre qu’une fonctionnalité fonctionne si elle n’a pas été testée.

## Première demande
Présente-moi :
1. L’architecture technique détaillée.
2. L’arborescence du projet.
3. Le modèle de données Supabase et les permissions.
4. La liste des écrans et routes.
5. La liste des workflows n8n.
6. Le plan de développement sur deux jours, avec priorités.
7. Les risques techniques, dépendances et décisions à valider.

Ne commence pas encore à coder. Attends ma validation de l’architecture et du périmètre.
Communique en français ; utilise l’anglais pour le code, les variables, fonctions et tables.
```

## 9. Organisation documentaire

```text
tournament-ai-copilot/
├── README.md          # Synthèse du projet et liens (présentation, PRD)
├── CLAUDE.md          # Instructions permanentes pour Claude Code (doit rester à la racine)
├── AGENTS.md          # Instructions permanentes pour les agents / Next.js (doit rester à la racine)
├── .env.example       # Variables d’environnement sans secrets
├── docs/              # Toute la documentation
│   ├── ARCHITECTURE.md                 # Décisions d’architecture, étape par étape
│   ├── VISION-ET-PROMPT-MAITRE.md      # Ce document
│   ├── PRD-Tournament-AI-Copilot.pdf   # Copie PDF du PRD (référence : Notion)
│   ├── n8n-api.md, n8n-chat.md, n8n-format.md   # Workflows n8n
│   └── soutenance/    # Présentation (PowerPoint + sources de la version en ligne)
├── workflows/         # Exports JSON n8n
├── supabase/          # Migrations SQL, seeds et tests SQL
├── scripts/           # Génération du workflow n8n et du seed de démonstration
└── src/               # Code source
```

`CLAUDE.md` et `AGENTS.md` restent à la racine : les outils (Claude Code, Next.js) les cherchent à cet endroit.
