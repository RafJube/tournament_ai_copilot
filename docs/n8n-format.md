# Propositions de format par l'IA (WF05) — configuration et exploitation

Export : [`workflows/wf05-format-proposals.json`](../workflows/wf05-format-proposals.json) (sans secret). Le code des nœuds est lisible dans `workflows/wf05-prepare.js` et `workflows/wf05-parse.js` ; le JSON est généré par `node scripts/build-wf05.mjs`.

## Principe
```
Onglet « Format IA » (organisateur)
  → action serveur : rôle, brouillon, quota (base) → POST webhook n8n (en-tête X-Webhook-Secret)
  → WF05 : Prepare (valide) → AI Agent (Anthropic) → Parse (extrait le JSON)
  → l'application : schéma strict → limites du sport → faisabilité (vrai générateur de planning)
  → l'organisateur voit les propositions valides et choisit (re-vérification au clic)
```
- **L'IA ne fait que proposer.** Elle n'écrit jamais en base et ne décide de rien : c'est le code (`src/domain/formatProposals.ts`) qui valide.
- Priorités : limites du sport > contraintes du formulaire (capacité, terrains, pause minimale) > format souhaité (description) > valeurs par défaut du sport. Voir ARCHITECTURE.md.
- Données envoyées à n8n : nom du tournoi, capacité, nombre de terrains, pause minimale, règles et limites du sport, description libre, langue. **Aucune donnée personnelle** (ni identifiant, ni e-mail).

## Mise en place (à faire à la main)
1. **Secret** : générer une valeur de 32 caractères minimum (`openssl rand -hex 32`). Ne la collez jamais dans une conversation ou un fichier versionné.
2. **n8n** : *Import from file* → `wf05-format-proposals.json`.
3. **Credential Header Auth** « Tournament webhook secret » : nom d'en-tête `X-Webhook-Secret`, valeur = le secret → nœud *Format webhook*.
4. **Credential Anthropic** → nœud *Anthropic Chat Model* (modèle `claude-sonnet-5-5`, modifiable). Limite de dépense chez le fournisseur.
5. **Activer** le workflow ; copier l'**URL de production** du nœud *Format webhook* (pas l'URL de test).
6. **Site** (`.env.local` et Vercel) : `N8N_FORMAT_WEBHOOK_URL=<URL de production>` et `N8N_WEBHOOK_SECRET=<le secret>`. Ces variables sont **serveur uniquement** (pas de `NEXT_PUBLIC_`) : redémarrer `npm run dev` / redéployer après changement.
7. **Base** : appliquer `supabase/migrations/0008_format_proposals.sql`.

Sans l'étape 6, l'onglet explique que le service n'est pas configuré, **sans consommer** d'essai du quota.

## Garde-fous
| Risque | Parade |
|---|---|
| Quelqu'un appelle le webhook directement | Authentification par secret (en-tête) ; secret < 32 caractères = fonction fermée côté site |
| Coût IA | Demandes par compte et par 24 h **réglables** (Admin › Config, 5 par défaut, migration 0030), comptées en base **avant** l'appel (les échecs comptent) ; administrateur exempté ; limite de dépense chez le fournisseur |
| Description hostile (injection de prompt) | Texte traité comme donnée, délimité et neutralisé ; la sortie est validée par un schéma strict qui refuse toute clé inconnue |
| Valeurs hors limites | Ramenées à la valeur permise la plus proche, avec l'ajustement affiché |
| Format irréalisable | Proposition adaptée (poules plafonnées) ou écartée, avec compteur |
| Proposition périmée | Re-vérifiée au clic ; refusée si le tournoi a changé |

## Tester le workflow sans l'application
```bash
node scripts/test-wf05.mjs
```
Exécute le code des nœuds *Prepare* et *Parse* avec des entrées valides, invalides et hostiles (26 vérifications). Il n'appelle pas le modèle.

## Réglages de la plateforme (Admin › Config)
- **Nombre de propositions** demandées à l'IA (1 à 5, 3 par défaut) : envoyé dans `proposalCount`, le nœud *Prepare* l'insère dans le prompt (« Give exactly N proposals ») et dans le message utilisateur ; la limite de réponse du modèle est de 6000 jetons. **Après tout changement des fichiers `workflows/wf05-*.js`, relancer `node scripts/build-wf05.mjs` puis réimporter le JSON ou recoller les nœuds dans n8n.**
- **Quota d'appels IA** par compte et par 24 h (1 à 100, 5 par défaut).

## Ordre de priorité des entrées de l'IA
1. Limites du sport et contraintes (terrains, pause minimale) : absolues.
2. Souhait en texte libre : prime sur les champs du formulaire (équipes, dates, tours, durée).
3. Champs du formulaire : valeurs de départ.
4. Règles par défaut du sport.
Le *systemMessage* contient les consignes, l'ordre de priorité, la sécurité et les données (1, 3, 4) ; le souhait arrive à part, dans le message utilisateur, délimité et neutralisé. L'application revérifie ensuite chaque proposition : schéma strict (refus de toute la réponse), limites du sport et pause minimale (corrigées), faisabilité (signalée si trop long, écartée si impossible).

## Limites connues
- La qualité réelle des propositions (respect du JSON, fidélité au souhait) reste à observer sur de vrais tournois.
- Aucune durée maximale n'est saisie : la durée estimée est affichée, jamais refusée.
- Choisir un format met à jour les règles du tournoi **et corrige les champs d'après le souhait** ; « Appliquer ce format » recrée ensuite poules et planning en une transaction (tous les tours, avec les équipes des tours suivants à déterminer ; option : compléter avec des équipes vides).
- Les propositions couvrent les poules, plusieurs tours de poules et l'élimination directe adaptée au nombre d'équipes (tableau principal et consolante).
