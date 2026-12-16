/**
 * Minimal MCP endpoint for the Walrus docs — TEST SCAFFOLD.
 *
 * Replaces the Kapa-hosted MCP (sui.mcp.kapa.ai) that the server-card used to
 * advertise. Speaks MCP's JSON-RPC over Streamable HTTP (a single POST with a
 * JSON response), with two tools over the same build-time index as /api/ask:
 *   - search_docs {query}  -> matching passages with their URLs
 *   - get_document {url}    -> the indexed text of one page
 *
 * This is a stand-in for the real pipeline in the private @sui-docs/assistant.
 * It takes no auth: it only reads already-public docs, like the docs site.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const PROTOCOL = "2024-11-05";
const SERVER = { name: "walrus-docs", version: "0.1.0" };

interface Passage { id: string; url: string; title: string; text: string; }

// Read the build-time index from the function bundle (vercel.json includeFiles),
// not over HTTP, so it works behind Vercel's deployment protection.
function loadIndex(): Passage[] {
  for (const p of [
    join(process.cwd(), "static", "assistant-index.json"),
    join(process.cwd(), "assistant-index.json"),
  ]) {
    try { if (existsSync(p)) return JSON.parse(readFileSync(p, "utf8")); } catch { /* try next */ }
  }
  return [];
}
const INDEX: Passage[] = loadIndex();

const tokenize = (s: string) => (s.toLowerCase().match(/[a-z0-9]{2,}/g) || []);

function search(passages: Passage[], query: string, k = 8): Passage[] {
  const q = new Set(tokenize(query));
  if (!q.size) return [];
  return passages
    .map((p) => {
      const toks = tokenize(p.text + " " + p.title);
      let hits = 0;
      for (const t of toks) if (q.has(t)) hits++;
      return { p, score: hits / Math.sqrt(toks.length || 1) };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, k)
    .map((x) => x.p);
}

const TOOLS = [
  {
    name: "search_docs",
    description: "Search the Walrus documentation and return matching passages with their source URLs.",
    inputSchema: { type: "object", properties: { query: { type: "string", description: "What to search for" } }, required: ["query"] },
  },
  {
    name: "get_document",
    description: "Return the indexed text of one Walrus documentation page by its exact URL (from search results).",
    inputSchema: { type: "object", properties: { url: { type: "string", description: "A docs.wal.app URL path" } }, required: ["url"] },
  },
];

const text = (s: string) => ({ content: [{ type: "text", text: s }] });

async function callTool(name: string, args: any) {
  const passages = INDEX;
  if (name === "search_docs") {
    const hits = search(passages, String(args?.query || ""));
    if (!hits.length) return text("No matching passages in the Walrus docs.");
    return text(hits.map((p) => `# ${p.title}\n${p.url}\n${p.text}`).join("\n\n---\n\n"));
  }
  if (name === "get_document") {
    const url = String(args?.url || "");
    const parts = passages.filter((p) => p.url === url).map((p) => p.text);
    if (!parts.length) return { ...text(`No indexed page has the URL ${url}. Use a URL from search_docs results.`), isError: true };
    return text(`# ${url}\n\n${parts.join("\n\n")}`);
  }
  return { ...text(`Unknown tool: ${name}`), isError: true };
}

async function handleRpc(msg: any) {
  const { id, method, params } = msg || {};
  const ok = (result: any) => ({ jsonrpc: "2.0", id, result });
  const err = (code: number, message: string) => ({ jsonrpc: "2.0", id, error: { code, message } });
  switch (method) {
    case "initialize":
      return ok({ protocolVersion: PROTOCOL, capabilities: { tools: {} }, serverInfo: SERVER });
    case "tools/list":
      return ok({ tools: TOOLS });
    case "tools/call":
      try { return ok(await callTool(params?.name, params?.arguments)); }
      catch (e: any) { return err(-32603, String(e?.message || e)); }
    case "ping":
      return ok({});
    default:
      return err(-32601, `Method not found: ${method}`);
  }
}

export default async function handler(req: any, res: any) {
  if (req.method === "GET") return res.status(200).json({ server: SERVER, protocol: PROTOCOL, transport: "streamable-http" });
  if (req.method !== "POST") return res.status(405).json({ error: "POST only" });

  const body = req.body;
  const batch = Array.isArray(body) ? body : [body];
  const responses = [];
  for (const msg of batch) {
    if (msg && msg.id === undefined) continue; // a notification (e.g. notifications/initialized): no reply
    responses.push(await handleRpc(msg));
  }
  if (!responses.length) return res.status(202).end();
  return res.status(200).json(Array.isArray(body) ? responses : responses[0]);
}
