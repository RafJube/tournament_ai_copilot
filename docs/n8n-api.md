# API n8n (lecture seule)

Routes appelées par n8n (workflow WF04, chatbot joueur). Elles ne renvoient que des **données publiques** : tournois publics et équipes acceptées (noms uniquement). Jamais d'e-mail, d'identifiant d'utilisateur ni d'équipe en attente.

## Sécurité
- Authentification : en-tête `Authorization: Bearer <N8N_API_KEY>`. Comparaison en temps constant.
- Fermée par défaut : si `N8N_API_KEY` est absente ou fait moins de 32 caractères, toutes les routes répondent `503`.
- Réponses `Cache-Control: no-store`. Méthodes autres que GET : `405`.
- L'API lit la base avec la clé **anon** sans session : la RLS lui donne exactement ce qu'un visiteur anonyme voit. n8n n'a **pas** la clé `service_role` et ne parle jamais directement à Supabase.
- Pas de limitation de débit intégrée : à ajouter côté Vercel (Firewall / rate limit) avant la mise en production.

## Configuration (à faire à la main)
1. Générer un secret : `openssl rand -hex 32`
2. Vercel et `.env.local` : `N8N_API_KEY=<secret>` (jamais préfixé `NEXT_PUBLIC_`).
3. n8n : créer un credential « Header Auth » (nom `Authorization`, valeur `Bearer <secret>`) et l'utiliser dans les nœuds HTTP Request.

## Routes
Paramètre commun : `lang=fr|en` (défaut `fr`) pour les dates affichées.

| Route | Réponse |
|---|---|
| `GET /api/n8n/tournaments` | Liste des tournois publics (slug, nom, date, lieu) |
| `GET /api/n8n/tournaments/{slug}/schedule` | Matchs publiés ; `?team=<nom>` filtre par équipe (sans accent ni casse) |
| `GET /api/n8n/tournaments/{slug}/teams` | Équipes acceptées par poule (noms) |

Codes : `200`, `400` (slug ou paramètre invalide), `401` (clé absente ou incorrecte, sans distinction), `404` (tournoi inconnu ou non public), `503` (API non configurée).

## Règles pour l'agent IA
- Les heures sont **déjà formatées** dans le fuseau du lieu (`startTime`, `endTime`, `timezone`). Ne rien convertir ni calculer.
- Avec `?team=`, `matchedTeams` vide signifie « équipe absente du planning publié » : répondre qu'on ne sait pas, ne rien deviner.
- Le planning n'a pas d'historique : l'API ne permet **pas** de dire si « le planning a changé ». L'agent doit l'indiquer honnêtement et renvoyer vers la page du tournoi.
- Données privées (« mon prochain match » pour une personne précise) : hors périmètre du POC (D4), il faut une identité vérifiée côté serveur.

## Exemple
```bash
curl -H "Authorization: Bearer $N8N_API_KEY" \
  "https://tournament-ai-copilot.vercel.app/api/n8n/tournaments/le-hackathon-du-filet/schedule?team=ace&lang=fr"
```


## Résultat du tournoi (chat)
`GET /api/n8n/tournaments/{slug}/schedule` renvoie, en plus des matchs, un bloc `outcome` : `champion` (vainqueur du tableau principal, `null` tant que la finale n'est pas jouée), `runnerUp`, `consolationChampion`, `leaderOfPools` (tournoi terminé sans phase finale), `ranking` (rang, équipe, parcours) ; et par match : `round`, `stage`, `phase`, `winner`. Le workflow WF04 s'en sert pour répondre à « qui a gagné ? ».
