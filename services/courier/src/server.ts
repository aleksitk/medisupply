/**
 * Mock courier + sensor HTTP server for the web UI simulator.
 *   POST /deliveries { orderId, sensorProfile, photo? } → delivery callback to the policy service
 * Run: npm run courier   (port 4004)
 */
import "dotenv/config";
import express from "express";
import cors from "cors";
import { z } from "zod";
import { deliver } from "./deliver.ts";
import { makeShipment } from "./dispatch.ts";
import { SUPPLIER_IDS } from "@medisupply/suppliers/src/catalog.ts";

const POLICY_URL = process.env.POLICY_URL ?? "http://localhost:4001";

const app = express();
app.use(cors());
app.use(express.json({ limit: "15mb" }));

app.post("/deliveries", async (req, res) => {
  try {
    const input = z
      .object({
        orderId: z.string(),
        sensorProfile: z.enum(["normal", "spike", "breach", "severe", "forged"]).default("normal"),
        photo: z.object({ base64: z.string(), mimeType: z.string() }).nullable().optional(),
        scans: z.array(z.string()).nullable().optional(),
      })
      .parse(req.body);
    res.json(
      await deliver({ orderId: input.orderId, sensorProfile: input.sensorProfile, photo: input.photo ?? undefined, scans: input.scans ?? undefined }),
    );
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

/**
 * Mock supplier despatch: the supplier sends its signed Despatch Advice (waybill + lot/expiry per pack)
 * to the clinic, and we return the GS1 codes printed on the packs that physically arrive.
 */
app.post("/dispatch", async (req, res) => {
  try {
    const { orderId, scenario } = z
      .object({ orderId: z.string(), scenario: z.enum(["complete", "missing", "short_expiry", "wrong_item"]).default("complete") })
      .parse(req.body);
    const orderRes = await fetch(`${POLICY_URL}/orders/${orderId}`);
    if (!orderRes.ok) throw new Error(`Order ${orderId} not found`);
    const order = (await orderRes.json()) as { cart: { body: { supplierId: string; lines: Array<{ sku: string; quantityPacks: number }> } } };
    const supplierId = order.cart.body.supplierId as (typeof SUPPLIER_IDS)[number];
    const { advice, physical } = makeShipment(orderId, supplierId, order.cart.body.lines, scenario);
    const r = await fetch(`${POLICY_URL}/orders/${orderId}/despatch-advice`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ advice }),
    });
    const body = (await r.json()) as { error?: string };
    if (!r.ok) throw new Error(body.error ?? `policy returned ${r.status}`);
    res.json({ advice, physical, policy: body });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

const port = Number(process.env.COURIER_PORT ?? 4004);
app.listen(port, () => console.log(`Courier simulator on http://localhost:${port}`));
