/**
 * Delivery verification — deterministic rules over two kinds of evidence:
 *   1. cold-chain: signed sensor readings (only the registered sensor key counts)
 *   2. vision:     structured result of checking the receiving nurse's photo
 * AI produces evidence; these rules (not the AI) decide where the money goes.
 */
import { verifyBody, type ColdChainRange, type Product, type SensorLog } from "@medisupply/shared";
import type { PolicyOrder } from "./store.ts";
import type { VisionResult } from "./vision.ts";

export const BREACH_TOLERANCE_MINUTES = 15;
export const MIN_SHELF_LIFE_DAYS = 180;

export type ColdChainCheck = {
  required: true;
  readings: number;
  signaturesValid: boolean;
  breachMinutes: number;
  maxTemperatureC: number | null;
  range: ColdChainRange;
  problems: string[];
};

export function checkColdChain(
  log: SensorLog | null,
  range: ColdChainRange,
  sensor: { sensorId: string; publicKey: string },
  orderId: string,
): ColdChainCheck {
  const result: ColdChainCheck = {
    required: true,
    readings: log?.readings.length ?? 0,
    signaturesValid: false,
    breachMinutes: 0,
    maxTemperatureC: null,
    range,
    problems: [],
  };
  if (!log || log.readings.length < 2) {
    result.problems.push("No sensor log for a 2–8°C shipment");
    return result;
  }
  const bad = log.readings.filter(
    (r) => r.body.sensorId !== sensor.sensorId || r.body.orderId !== orderId || !verifyBody(r.body, sensor.publicKey, r.signature),
  );
  result.signaturesValid = bad.length === 0;
  if (bad.length) {
    result.problems.push(`${bad.length}/${log.readings.length} sensor readings are not signed by the registered sensor — rejected as evidence`);
    return result;
  }

  const sorted = [...log.readings].sort((a, b) => a.body.timestamp.localeCompare(b.body.timestamp));
  result.maxTemperatureC = Math.max(...sorted.map((r) => r.body.temperatureC));
  for (let i = 0; i < sorted.length - 1; i++) {
    const t = sorted[i]!.body.temperatureC;
    if (t < range.minC || t > range.maxC) {
      result.breachMinutes += (Date.parse(sorted[i + 1]!.body.timestamp) - Date.parse(sorted[i]!.body.timestamp)) / 60_000;
    }
  }
  if (result.breachMinutes > BREACH_TOLERANCE_MINUTES) {
    result.problems.push(
      `Temperature outside ${range.minC}–${range.maxC}°C for ${result.breachMinutes} min (max ${result.maxTemperatureC}°C, tolerance ${BREACH_TOLERANCE_MINUTES} min)`,
    );
  }
  return result;
}

export type Settlement = {
  hold: boolean;
  releaseTetri: number;
  refundTetri: number;
  reasons: string[];
};

export function computeSettlement(
  order: PolicyOrder,
  products: Record<string, Product>,
  coldChain: ColdChainCheck | null,
  vision: VisionResult | null,
  now = new Date(),
): Settlement {
  const reasons: string[] = [];
  const lines = order.cart.body.lines;

  // Missing or untrusted evidence → do not pay, do not refund: hold for a human.
  if (coldChain && !coldChain.signaturesValid) {
    return { hold: true, releaseTetri: 0, refundTetri: 0, reasons: [...coldChain.problems, "Escrow held — human review needed"] };
  }
  const refundBySku: Record<string, number> = {};
  const refund = (sku: string, tetri: number, why: string) => {
    refundBySku[sku] = Math.max(refundBySku[sku] ?? 0, tetri);
    reasons.push(why);
  };

  // Cold-chain breach backed by signed sensor data is sufficient evidence on its own.
  const breached = (sku: string) =>
    !!coldChain && !!products[sku]?.coldChain && coldChain.breachMinutes > BREACH_TOLERANCE_MINUTES;
  const needsPhoto = lines.some((l) => !breached(l.sku));
  if (needsPhoto && !vision) {
    return { hold: true, releaseTetri: 0, refundTetri: 0, reasons: ["No usable delivery photo check — escrow held for human review"] };
  }

  for (const line of lines) {
    if (breached(line.sku)) {
      refund(line.sku, line.lineTotalTetri, `${line.sku}: cold-chain breach (${coldChain!.breachMinutes} min, max ${coldChain!.maxTemperatureC}°C) — product unusable, full refund`);
      continue;
    }
    if (!vision) continue;
    const seen = vision.lines.find((l) => l.sku === line.sku);
    if (!seen) {
      refund(line.sku, line.lineTotalTetri, `${line.sku}: not visible in the delivery photo`);
      continue;
    }
    if (!seen.productMatches) {
      refund(line.sku, line.lineTotalTetri, `${line.sku}: wrong product/size delivered (${seen.notes || "vision mismatch"})`);
      continue;
    }
    if (seen.packagingDamaged) {
      refund(line.sku, line.lineTotalTetri, `${line.sku}: damaged packaging — sterility not guaranteed`);
      continue;
    }
    if (seen.expiryDate) {
      const daysLeft = (Date.parse(seen.expiryDate) - now.getTime()) / 86_400_000;
      if (daysLeft < MIN_SHELF_LIFE_DAYS) {
        refund(line.sku, line.lineTotalTetri, `${line.sku}: expires ${seen.expiryDate} (< ${MIN_SHELF_LIFE_DAYS} days shelf life)`);
        continue;
      }
    }
    if (seen.countedPacks < line.quantityPacks) {
      const missing = line.quantityPacks - seen.countedPacks;
      refund(line.sku, missing * line.unitPriceTetri, `${line.sku}: ${missing} of ${line.quantityPacks} packs missing`);
    }
  }

  const refundTetri = Math.min(order.amountTetri, Object.values(refundBySku).reduce((a, b) => a + b, 0));
  if (!reasons.length) reasons.push("Delivery verified: products, quantity, packaging, expiry" + (coldChain ? " and cold chain" : "") + " OK");
  return { hold: false, releaseTetri: order.amountTetri - refundTetri, refundTetri, reasons };
}
