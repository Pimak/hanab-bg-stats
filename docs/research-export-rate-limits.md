# Export complet d'un joueur : limites et faisabilité

## Sources primaires

- [Hanabi Live — documentation des endpoints JSON](https://github.com/Hanabi-Live/hanabi-live/blob/main/docs/features.md#json-endpoints)
- [Cloudflare Workers — limites de plateforme](https://developers.cloudflare.com/workers/platform/limits/)
- [Cloudflare Workers — Rate Limiting API](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/)

## Constats sur le dépôt

- `/history` appelle `/api/v1/history/:username?limit=100` et ne récupère qu'une page.
- Pour chaque partie, `getHanabGame` appelle `/export/:gameId`, puis rappelle l'historique avec `start`, `end` et `limit=1` afin de retrouver le résumé.
- Une sélection de `N` parties consomme donc `1 + 2N` requêtes sortantes vers Hanab Live. Pour 100 parties : 201.
- Le navigateur limite la sélection à 100 parties et traite les appels par lots de 5, mais cela ne constitue pas une limite de débit globale.

## Limites documentées

La documentation GitHub de Hanabi Live mentionne `/api/v1/history-full/:username`, mais un test direct le 28 novembre 2026 sur un compte public (`vEnhance`) renvoie `404`. Cette route doit donc être considérée comme dépréciée/retirée. L'endpoint paginé `/api/v1/history/:username?limit=...&offset=...` fonctionne. La documentation indique une limite de `10000` pour `limit`, mais aucune valeur publique de rate limit HTTP n'est indiquée pour l'API d'export ou l'API d'historique. Il faut donc considérer la limite Hanab comme inconnue et appliquer une cadence conservatrice, traiter les `429` et respecter `Retry-After` s'il est fourni.

Sur Cloudflare Workers :

- Free : 50 sous-requêtes par invocation et 100 000 requêtes entrantes par jour.
- Paid : 10 000 sous-requêtes par invocation par défaut, configurable plus haut.
- Une invocation ne peut avoir que 6 connexions qui attendent simultanément les en-têtes ; une concurrence élevée est donc contre-productive.
- La durée d'une requête HTTP n'a pas de limite dure tant que le client reste connecté, mais une requête longue reste fragile en cas de déconnexion ou d'interruption d'exécution.
- Cache API : 512 MB par objet ; 50 appels par requête sur Free et 1 000 sur Paid.

Les limites Workers intégrées sont approximatives, locales à une région Cloudflare et éventuellement dépassables. Cloudflare recommande un Durable Object pour imposer strictement une limite globale destinée à protéger un quota d'API amont.

## Déduction pour ce projet

La bonne réduction immédiate est de parcourir l'historique paginé avec `limit` élevé et `offset`, d'indexer les résumés par `gameId`, puis de ne faire qu'un appel `/export/:gameId` par partie. Le coût devient `P + N` (`P` pages d'historique), au lieu de `1 + 2N`.

Pour un vrai export sans plafond arbitraire, il vaut mieux conserver le modèle de lots pilotés par le navigateur : lots de 20 à 40 parties, concurrence amont de 2 à 4, reprise possible et progression visible. Une invocation unique qui boucle sur des milliers de replays risque de dépasser le plafond Free de sous-requêtes, de consommer trop de mémoire et de produire un téléchargement fragile.

Il faut également ajouter un rate limit côté Worker sur les routes `/history`, `/export/data/*` et `/share`, limiter la taille du POST et valider les objets reçus. Pour protéger Hanab Live contre plusieurs utilisateurs simultanés, un simple Rate Limiting binding ne fournit pas une limite mondiale stricte ; un Durable Object partagé serait l'option stricte, mais probablement disproportionnée pour un faible trafic.

## Estimation

- Bouton et parcours UI : faible, environ quelques heures.
- Pagination de l'historique, indexation et export par lots : difficulté moyenne, environ 1 à 2 jours avec tests de reprise et de 429.
- Export réellement illimité et robuste à grande échelle : difficulté élevée, avec job asynchrone, stockage temporaire durable, expiration, reprise et limiteur global.

Pour le lien QR, R2 offrirait une meilleure cohérence mais nécessite l'activation d'un abonnement. Le projet utilise donc Workers KV sur le plan Free : 1 000 écritures/jour, 100 000 lectures/jour et expiration TTL. Cela évite tout coût d'usage supplémentaire, au prix de la cohérence éventuelle de KV.

