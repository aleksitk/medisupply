/**
 * Agent HTTP server for the web UI.
 *   POST /chat            → Server-Sent Events: tool calls, results and messages as they happen
 *   GET  /inventory       → shelf stock (smart-shelf simulation)
 *   POST /inventory/:item/take {qty} → nurse takes items from the shelf
 * Run: npm run agent:server   (port 4002)
 */
import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import express from "express";
import cors from "cors";
import { REPO_ROOT } from "@medisupply/suppliers/src/catalog.ts";
import { ProcurementAgent } from "./agent.ts";
import { loadInventory, loadNorms } from "./forecast.ts";

const app = express();
app.use(cors());
app.use(express.json());

/** One agent (with its conversation history) per browser session. */
const sessions = new Map<string, ProcurementAgent>();

app.post("/chat", async (req, res) => {
  const { sessionId, message } = req.body as { sessionId?: string; message?: string };
  if (!sessionId || !message?.trim()) return res.status(400).json({ error: "sessionId and message are required" });

  res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
  const send = (event: unknown) => res.write(`data: ${JSON.stringify(event)}\n\n`);
  const heartbeat = setInterval(() => res.write(": keep-alive\n\n"), 15_000);

  try {
    let agent = sessions.get(sessionId);
    if (!agent) {
      agent = new ProcurementAgent();
      sessions.set(sessionId, agent);
    }
    await agent.ask(message, send);
    send({ type: "done" });
  } catch (err) {
    send({ type: "error", text: friendlyError(err) });
  } finally {
    clearInterval(heartbeat);
    res.end();
  }
});

app.post("/chat/reset", async (req, res) => {
  const { sessionId } = req.body as { sessionId?: string };
  const agent = sessionId ? sessions.get(sessionId) : undefined;
  if (agent) await agent.close();
  if (sessionId) sessions.delete(sessionId);
  res.json({ ok: true });
});

const INVENTORY_FILE = path.join(REPO_ROOT, "data", "inventory.json");

app.get("/inventory", (_req, res) => {
  const stock = loadInventory();
  res.json(
    loadNorms().map((n) => ({
      itemKey: n.itemKey,
      nameKa: n.nameKa,
      unit: n.unit,
      onHand: stock[n.itemKey] ?? 0,
      perMonthAverage: n.perMonthAverage,
      daysLeft: Math.floor((stock[n.itemKey] ?? 0) / (n.perMonthAverage / 30)),
    })),
  );
});

app.post("/inventory/:itemKey/take", (req, res) => {
  const qty = Math.max(1, Number((req.body as { qty?: number }).qty ?? 1));
  const file = JSON.parse(fs.readFileSync(INVENTORY_FILE, "utf8")) as { items: Array<{ itemKey: string; onHandUnits: number }> };
  const item = file.items.find((i) => i.itemKey === req.params.itemKey);
  if (!item) return res.status(404).json({ error: "Unknown item" });
  item.onHandUnits = Math.max(0, item.onHandUnits - qty);
  fs.writeFileSync(INVENTORY_FILE, JSON.stringify(file, null, 2));
  res.json({ itemKey: item.itemKey, onHand: item.onHandUnits });
});

const port = Number(process.env.AGENT_PORT ?? 4002);
app.listen(port, () => console.log(`Agent server on http://localhost:${port}`));

/** Turn raw Gemini/HTTP errors into one sentence the nurse can act on (details stay in the server log). */
function friendlyError(err: unknown): string {
  const message = err instanceof Error ? err.message : String(err);
  console.error("  ✗ agent error:", message);
  if (/DEADLINE_EXCEEDED|504|timed? ?out|abort/i.test(message)) return "Gemini დროულად ვერ პასუხობს (ორჯერ ვცადე, სარეზერვო მოდელითაც). სცადე ხელახლა ერთ წუთში.";
  if (/429|RESOURCE_EXHAUSTED|quota/i.test(message)) return "Gemini-ის ლიმიტი ამოიწურა. სცადე ერთ წუთში.";
  if (/503|UNAVAILABLE|overloaded/i.test(message)) return "Gemini ახლა გადატვირთულია. სცადე ხელახლა ერთ წუთში.";
  if (/API key|PERMISSION_DENIED|401|403/i.test(message)) return "Gemini-ის გასაღები არ მუშაობს. შეამოწმე GEMINI_API_KEY .env-ში.";
  return `აგენტმა ვერ დაასრულა: ${message.slice(0, 200)}`;
}
