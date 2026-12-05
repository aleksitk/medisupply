/**
 * Simulate a delivery for an order (mock courier + cold-chain sensor + nurse photo).
 *   npm run deliver -- <orderId> [--sensor normal|spike|breach|severe|forged] [--photo path/to/photo.jpg]
 * Policy service must be running.
 */
import "dotenv/config";
import { deliver } from "../services/courier/src/deliver.ts";
import type { SensorProfile } from "../services/courier/src/sensor.ts";

const args = process.argv.slice(2);
const orderId = args.find((a) => !a.startsWith("--") && !["normal", "breach", "forged"].includes(a) && args[args.indexOf(a) - 1] !== "--photo");
const opt = (name: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};
if (!orderId) {
  console.error("Usage: npm run deliver -- <orderId> [--sensor normal|spike|breach|severe|forged] [--photo path]");
  process.exit(1);
}

const result = (await deliver({
  orderId,
  sensorProfile: (opt("sensor") as SensorProfile | undefined) ?? "normal",
  photoPath: opt("photo"),
}).catch((err: Error) => {
  console.error(`\n❌ ${err.message}`);
  process.exit(1);
})) as {
  status: string;
  settlement: { hold: boolean; releaseTetri: number; refundTetri: number; reasons: string[] };
  coldChain: { breachMinutes: number; maxTemperatureC: number | null; signaturesValid: boolean } | null;
  vision: { lines: Array<{ sku: string; countedPacks: number; expiryDate: string | null; productMatches: boolean; packagingDamaged: boolean; notes: string }> } | null;
  explorer: { settle: string | null };
};

console.log(`\n📦 ${orderId} → ${result.status}`);
if (result.coldChain) {
  console.log(
    `🌡️  cold chain: signatures ${result.coldChain.signaturesValid ? "valid" : "INVALID"}, max ${result.coldChain.maxTemperatureC ?? "—"}°C, out of range ${result.coldChain.breachMinutes} min`,
  );
}
for (const l of result.vision?.lines ?? []) {
  console.log(`👁️  ${l.sku}: ${l.countedPacks} packs, expiry ${l.expiryDate ?? "?"}, match ${l.productMatches}, damaged ${l.packagingDamaged} — ${l.notes}`);
}
if (!result.vision) console.log("👁️  no photo check");
console.log(
  result.settlement.hold
    ? "⏸️  escrow HELD for human review"
    : `💸 release ${result.settlement.releaseTetri / 100} ₾ → supplier, refund ${result.settlement.refundTetri / 100} ₾ → clinic`,
);
for (const r of result.settlement.reasons) console.log(`   • ${r}`);
if (result.explorer?.settle) console.log(`🔗 ${result.explorer.settle}`);
