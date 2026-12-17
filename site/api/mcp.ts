/**
 * MCP endpoint for the Walrus docs, backed by the @mystenlabs/docs-assistant
 * BM25 retriever over the build-time index. Speaks MCP's JSON-RPC over
 * Streamable HTTP, with two tools:
 *   - search_docs {query}  -> matching passages with their URLs
 *   - get_document {url}    -> the indexed text of one page
 * No auth: it only reads already-public docs. Replaces the Kapa-hosted MCP.
 */
import type { Passage } from "@mystenlabs/docs-assistant/index/chunk";
import type { Bm25Retriever } from "@mystenlabs/docs-assistant/index/retrieve";
import indexPassages from "../src/walrus-index.json";

const PROTOCOL = "2024-11-05";
const SERVER = { name: "walrus-docs", version: "0.2.0" };

// docs-assistant is ESM-only; this CommonJS-bundled function loads it via
// dynamic import() (a static import would throw ERR_REQUIRE_ESM).
let IDX: Promise<{ passages: Passage[]; bm25: Bm25Retriever }> | null = null;
function index() {
  if (!IDX) {
    IDX = (async () => {
      const { Bm25Retriever } = await import("@mystenlabs/docs-assistant/index/retrieve");
      const passages = indexPassages as unknown as Passage[];
      return { passages, bm25: new Bm25Retriever(passages) };
    })();
  }
  return IDX;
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
    inputSchema: { type: "object", properties: { url: { type: "string", description: "A docs.wal.app URL" } }, required: ["url"] },
  },
];

const text = (s: string) => ({ content: [{ type: "text", text: s }] });

async function callTool(name: string, args: any) {
  const { passages, bm25 } = await index();
  if (name === "search_docs") {
    const hits = await bm25.search(String(args?.query || ""), 8);
    if (!hits.length) return text("No matching passages in the Walrus docs.");
    return text(hits.map((h) => `# ${h.passage.title}\n${h.passage.url}\n${h.passage.text}`).join("\n\n---\n\n"));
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
    case "initialize": return ok({ protocolVersion: PROTOCOL, capabilities: { tools: {} }, serverInfo: SERVER });
    case "tools/list": return ok({ tools: TOOLS });
    case "tools/call":
      try { return ok(await callTool(params?.name, params?.arguments)); }
      catch (e: any) { return err(-32603, String(e?.message || e)); }
    case "ping": return ok({});
    default: return err(-32601, `Method not found: ${method}`);
  }
}

export default async function handler(req: any, res: any) {
  if (req.method === "GET") return res.status(200).json({ server: SERVER, protocol: PROTOCOL, transport: "streamable-http" });
  if (req.method !== "POST") return res.status(405).json({ error: "POST only" });
  const body = req.body;
  const batch = Array.isArray(body) ? body : [body];
  const responses = [];
  for (const msg of batch) {
    if (msg && msg.id === undefined) continue; // a notification: no reply
    responses.push(await handleRpc(msg));
  }
  if (!responses.length) return res.status(202).end();
  return res.status(200).json(Array.isArray(body) ? responses : responses[0]);
}
