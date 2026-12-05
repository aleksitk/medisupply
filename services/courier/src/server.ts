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
      })
      .parse(req.body);
    res.json(await deliver({ orderId: input.orderId, sensorProfile: input.sensorProfile, photo: input.photo ?? undefined }));
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

const port = Number(process.env.COURIER_PORT ?? 4004);
app.listen(port, () => console.log(`Courier simulator on http://localhost:${port}`));
