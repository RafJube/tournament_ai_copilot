// Fake n8n Chat Trigger for LOCAL tests of the chat widget (no n8n, no AI key needed).
// Usage:  node scripts/mock-chat-trigger.mjs [port]      (default port 3119)
// Then set NEXT_PUBLIC_N8N_CHAT_URL=http://localhost:3119/webhook/test/chat in .env.local and restart `npm run dev`.
// It prints every request the widget sends and answers with a fixed message. DEV ONLY: no data, no secrets.
import http from "node:http";

const port = Number(process.argv[2] ?? 3119);

http
  .createServer((req, res) => {
    const cors = {
      "Access-Control-Allow-Origin": req.headers.origin ?? "*",
      "Access-Control-Allow-Headers": "*",
      "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
    };
    if (req.method === "OPTIONS") {
      res.writeHead(204, cors);
      return res.end();
    }
    let raw = "";
    req.on("data", (chunk) => (raw += chunk));
    req.on("end", () => {
      let body = null;
      try {
        body = raw ? JSON.parse(raw) : null;
      } catch {
        // not JSON: ignore
      }
      console.log(new Date().toISOString(), req.method, req.url, JSON.stringify(body));
      res.writeHead(200, { ...cors, "Content-Type": "application/json" });
      res.end(JSON.stringify({ output: "Réponse simulée (faux Chat Trigger local). Aucun modèle IA n'est appelé." }));
    });
  })
  .listen(port, () => console.log(`Mock chat trigger listening on http://localhost:${port}/webhook/test/chat`));
