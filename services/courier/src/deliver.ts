/**
 * Mock courier: "delivers" an order — sends the delivery callback to the policy service
 * with the signed sensor log (if the cart is cold-chain) and the receiving nurse's photo.
 */
import fs from "node:fs";
import path from "node:path";
import { makeSensorLog, type SensorProfile } from "./sensor.ts";

const POLICY_URL = process.env.POLICY_URL ?? "http://localhost:4001";

export type DeliveryInput = {
  orderId: string;
  sensorProfile?: SensorProfile;
  /** path to a photo file, or an already-encoded image */
  photoPath?: string;
  photo?: { base64: string; mimeType: string };
  /** GS1 codes scanned off the arriving packs */
  scans?: string[];
};

const MIME: Record<string, string> = { ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp" };

export async function deliver(input: DeliveryInput) {
  const orderRes = await fetch(`${POLICY_URL}/orders/${input.orderId}`).catch(() => {
    throw new Error(`Policy service is not reachable at ${POLICY_URL} — is it running?`);
  });
  if (!orderRes.ok) throw new Error(`Order ${input.orderId} not found at policy service`);
  const order = (await orderRes.json()) as { cart: { body: { requiresColdChain: boolean } } };

  let photo = input.photo ?? null;
  if (!photo && input.photoPath) {
    if (!fs.existsSync(input.photoPath)) throw new Error(`Photo not found: ${input.photoPath}`);
    const ext = path.extname(input.photoPath).toLowerCase();
    photo = { base64: fs.readFileSync(input.photoPath).toString("base64"), mimeType: MIME[ext] ?? "image/jpeg" };
  }

  const sensorLog = order.cart.body.requiresColdChain
    ? makeSensorLog(input.orderId, input.sensorProfile ?? "normal", new Date(Date.now() - 2 * 3_600_000))
    : null;

  const res = await fetch(`${POLICY_URL}/orders/${input.orderId}/delivery`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ sensorLog, photo, scans: input.scans ?? null }),
  });
  const body = await res.json();
  if (!res.ok) throw new Error((body as { error?: string }).error ?? `policy returned ${res.status}`);
  return body;
}
