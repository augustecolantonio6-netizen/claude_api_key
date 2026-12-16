# claude-chat

Application web Next.js 16 en français : chat en streaming avec Anthropic et Google Gemini, historique de conversations conservé dans IndexedDB, recherche locale et scanner défensif de secrets limité à ce dépôt.

## Sécurité des identifiants

Les clés API et jetons d'accès sont des secrets personnels. Une clé ou un jeton publié dans un dépôt public doit être considéré comme exposé : il peut appartenir à un tiers et être révoqué à tout moment. **Ne copiez pas, n'utilisez pas et ne testez pas les identifiants découverts dans des dépôts publics.** Révoquez ou faites renouveler tout secret que vous avez vous-même exposé.

Le scanner intégré est un contrôle défensif du dépôt \`augustecolantonio6-netizen/claude_api_key\`, branche \`main\`. Il recherche quelques formats courants dans les fichiers texte de ce dépôt et ne retourne que le chemin, la ligne, la catégorie et une empreinte courte. Il ne fait pas de recherche globale sur GitHub, ne teste pas les clés auprès des fournisseurs et n'affiche jamais leur valeur. Il est limité à 80 fichiers, 128 Kio par fichier, 50 résultats et 45 secondes ; il ne remplace pas GitHub Secret Scanning ni une revue complète de l'historique Git.

Les clés Anthropic, Gemini et le jeton GitHub saisis dans l'interface sont conservés dans le \`localStorage\` du navigateur. Ils ne sont pas chiffrés et ne doivent pas être enregistrés sur un appareil partagé. Le jeton GitHub peut aussi être défini côté serveur dans \`GITHUB_TOKEN\`, ce qui est préférable pour le scanner.

## Prérequis

- Node.js 22 ou supérieur
- npm

## Développement local

\`\`\`bash
npm install
cp .env.example .env.local
npm run dev
\`\`\`

Ouvrez http://localhost:3000. Les variables de \`.env.local\` sont facultatives. Ne commitez jamais ce fichier.

## Vérifications

\`\`\`bash
npm run typecheck
npm test
npm run build
\`\`\`

Vitest exécute les tests unitaires et MSW simule les services distants. La CI GitHub exécute également l'installation, l'audit des dépendances de production, le typage, les tests et le build.

## Architecture

- \`app/api/chat/route.ts\` : relais SSE côté serveur vers Anthropic et Gemini. Le navigateur n'appelle pas directement les API des fournisseurs.
- \`app/api/provider-check/route.ts\` : revérification côté serveur d'une clé Anthropic enregistrée ; seul un booléen est retourné au navigateur.
- \`app/api/security-scan/route.ts\` : scanner défensif limité au dépôt configuré ; les valeurs de secrets ne sont jamais renvoyées.
- \`lib/store/threads.ts\` : persistance locale IndexedDB, suppression protégée contre les écritures concurrentes dans l'instance du navigateur et recherche plein texte.
- \`lib/store/settings.ts\` : paramètres et clés enregistrés dans le stockage local du navigateur.
- \`components/model-selector.tsx\` : sélecteur de modèles par fournisseur, utilisable au clavier.

## Variables d'environnement

| Variable | Usage |
|---|---|
| \`GITHUB_TOKEN\` | Facultative. Jeton GitHub serveur pour le scanner défensif. Préférer un jeton finement ciblé avec **Contents: read-only** pour ce seul dépôt. |
| \`ANTHROPIC_FALLBACK_URL\` | Facultative. URL de base alternative pour le relais et la vérification Anthropic ; laisser vide dans la configuration habituelle. |

Le jeton \`GITHUB_TOKEN\` défini côté serveur est prioritaire sur celui saisi dans l'interface. Le jeton local est transmis uniquement à la route same-origin \`/api/security-scan\`.

## Déploiement Vercel

1. Importez ce dépôt dans Vercel avec le preset **Next.js** et le dossier racine comme Root Directory.
2. Utilisez Node.js 22 ou supérieur.
3. Commande d'installation : \`npm install\`.
4. Commande de build : \`npm run build\`.
5. Ajoutez éventuellement \`GITHUB_TOKEN\` dans les variables d'environnement Vercel avec un accès **Contents: read-only** limité à ce dépôt.
6. Déployez. Aucun secret fournisseur n'est requis dans les variables Vercel : la clé personnelle saisie dans l'interface est envoyée au relais serveur par en-tête HTTPS.

## Limites opérationnelles

La limitation de débit actuelle est conservée en mémoire du processus. Elle n'est pas partagée entre plusieurs instances serverless ; pour une exposition publique à grande échelle, il faut la remplacer par un compteur partagé et une source d'adresse IP approuvée par la plateforme d'hébergement. IndexedDB est propre au navigateur et ne synchronise pas les conversations entre appareils.

La politique CSP de production n'autorise pas \`unsafe-eval\` et limite les connexions du navigateur à la même origine. Les appels vers Anthropic, Gemini et GitHub sont réalisés depuis les routes serveur.
