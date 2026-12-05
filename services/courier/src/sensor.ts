/**
 * Simulated cold-chain sensor (mock hardware). It signs every reading with its own
 * ed25519 key. Only the PUBLIC key is shared with the policy service (keys/sensor.pub.json).
 */
import fs from "node:fs";
import path from "node:path";
import { SensorLog, signBody, type SensorReading, type SensorReadingBody } from "@medisupply/shared";
import { KEYS_DIR, loadOrCreateKeypair } from "@medisupply/solana";

export const SENSOR_ID = "sensor-truck-01";
export const SENSOR_PUB_FILE = path.join(KEYS_DIR, "sensor.pub.json");

export type SensorProfile = "normal" | "spike" | "breach" | "severe" | "forged";

function sensorKey() {
  const { keypair } = loadOrCreateKeypair("sensor");
  fs.writeFileSync(SENSOR_PUB_FILE, JSON.stringify({ sensorId: SENSOR_ID, publicKey: keypair.publicKey.toBase58() }, null, 2));
  return keypair;
}

/**
 * Readings every 5 minutes over a 2-hour trip.
 *  normal — 3.5–6.0 °C
 *  spike  — door opened at a stop: 10 minutes at ~9.5 °C           → tolerated
 *  breach — door left open: 40 minutes at 10–11.2 °C               → clinical review
 *  severe — cooling failed: 75 minutes, climbing to ~14 °C         → refused
 *  forged — normal-looking values, but signed by a key that is not the registered sensor
 */
export function makeSensorLog(orderId: string, profile: SensorProfile, startAt = new Date()): SensorLog {
  const key = sensorKey();
  const forger = profile === "forged" ? loadOrCreateKeypair("supplier-c").keypair : null;
  const readings: SensorReading[] = [];
  const steps = 24;
  for (let i = 0; i <= steps; i++) {
    const normal = 4 + Math.sin(i / 3) * 1.5;
    let base = normal;
    if (profile === "spike" && i >= 10 && i < 12) base = 9.3 + (i - 10) * 0.3;
    if (profile === "breach" && i >= 10 && i < 18) base = 10 + (i % 3) * 0.6;
    if (profile === "severe" && i >= 8 && i < 23) base = Math.min(14.2, 9 + (i - 8) * 0.6);
    const body: SensorReadingBody = {
      sensorId: SENSOR_ID,
      orderId,
      timestamp: new Date(startAt.getTime() + i * 5 * 60_000).toISOString(),
      temperatureC: Math.round(base * 10) / 10,
    };
    readings.push({ body, signature: signBody(body, (forger ?? key).secretKey).signature });
  }
  return SensorLog.parse({ orderId, sensorId: SENSOR_ID, readings });
}
