// Génère workflows/wf05-format-proposals.json à partir des fichiers de code lisibles (une seule source de vérité).
// Usage : node scripts/build-wf05.mjs
import { readFileSync, writeFileSync } from "node:fs";

const code = (file) => readFileSync(new URL(`../workflows/${file}`, import.meta.url), "utf8");
const note = `## WF05 — 3 propositions de format (IA)
Webhook (secret) → Prepare (valide l'entrée) → AI Agent → Parse → réponse JSON à l'application.

**À configurer après import**
1. Credential **Header Auth** « Tournament webhook secret » : nom d'en-tête \`X-Webhook-Secret\`, valeur = un secret de 32 caractères minimum (le même que \`N8N_WEBHOOK_SECRET\` côté site). → nœud *Format webhook*.
2. Credential **Anthropic** → nœud *Anthropic Chat Model*. Fixer une limite de dépense chez le fournisseur.
3. **Activer** le workflow, copier l'URL de **production** du webhook dans \`N8N_FORMAT_WEBHOOK_URL\` (site).

L'IA ne fait que proposer : l'application valide chaque proposition (schéma strict, limites du sport, faisabilité) et l'organisateur choisit. Aucun secret ni donnée personnelle dans ce fichier.`;

const workflow = {
  name: "WF05 - Propositions de format (IA)",
  nodes: [
    { parameters: { content: note, height: 400, width: 520 }, name: "Notes", type: "n8n-nodes-base.stickyNote", typeVersion: 1, position: [-200, -40] },
    {
      parameters: { httpMethod: "POST", path: "format-proposals", authentication: "headerAuth", responseMode: "lastNode", options: {} },
      name: "Format webhook",
      type: "n8n-nodes-base.webhook",
      typeVersion: 2,
      position: [400, 200],
      webhookId: "5f0c7e3a-6b1d-4c53-9a1e-2d8f4b7c9e10",
      credentials: { httpHeaderAuth: { id: "", name: "Tournament webhook secret" } },
    },
    { parameters: { mode: "runOnceForAllItems", jsCode: code("wf05-prepare.js") }, name: "Prepare", type: "n8n-nodes-base.code", typeVersion: 2, position: [640, 200] },
    {
      parameters: { promptType: "define", text: "={{ $json.chatInput }}", options: { systemMessage: "={{ $json.systemMessage }}", enableStreaming: false } },
      name: "AI Agent",
      type: "@n8n/n8n-nodes-langchain.agent",
      typeVersion: 3.1,
      position: [880, 200],
    },
    {
      parameters: { model: { __rl: true, mode: "id", value: "claude-sonnet-5-5" }, options: { maxTokensToSample: 6000 } },
      name: "Anthropic Chat Model",
      type: "@n8n/n8n-nodes-langchain.lmChatAnthropic",
      typeVersion: 1.6,
      position: [800, 440],
      credentials: { anthropicApi: { id: "", name: "Anthropic account" } },
    },
    { parameters: { mode: "runOnceForAllItems", jsCode: code("wf05-parse.js") }, name: "Parse", type: "n8n-nodes-base.code", typeVersion: 2, position: [1160, 200] },
  ],
  connections: {
    "Format webhook": { main: [[{ node: "Prepare", type: "main", index: 0 }]] },
    Prepare: { main: [[{ node: "AI Agent", type: "main", index: 0 }]] },
    "AI Agent": { main: [[{ node: "Parse", type: "main", index: 0 }]] },
    "Anthropic Chat Model": { ai_languageModel: [[{ node: "AI Agent", type: "ai_languageModel", index: 0 }]] },
  },
  active: false,
  settings: { executionOrder: "v1" },
  pinData: {},
  meta: { templateCredsSetupCompleted: false },
  tags: [],
};

writeFileSync(new URL("../workflows/wf05-format-proposals.json", import.meta.url), JSON.stringify(workflow, null, 2) + "\n");
console.log("workflows/wf05-format-proposals.json written");
