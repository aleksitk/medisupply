/**
 * Delivery verification — deterministic rules over two kinds of evidence:
 *   1. cold-chain: signed sensor readings (only the registered sensor key counts)
 *   2. vision:     structured result of checking the receiving nurse's photo
 * AI produces evidence; these rules (not the AI) decide where the money goes.
 */
import { parseGs1, verifyBody, type ColdChainRange, type DespatchAdvice, type Product, type SensorLog } from "@medisupply/shared";
import type { PolicyOrder } from "./store.ts";
import type { VisionResult } from "./vision.ts";

export const MIN_SHELF_LIFE_DAYS = 180;

/** Default excursion budget when the product has no manufacturer data. The doctor can tune these per product. */
export const DEFAULT_EXCURSION = { okMinutes: 15, reviewMinutes: 60, belowMinC: 2, aboveMaxC: 4 };

export type ExcursionLimits = { minC: number; maxC: number; okMinutes: number; reviewMinutes: number; hardMinC: number; hardMaxC: number };

export function excursionLimits(range: ColdChainRange): ExcursionLimits {
  return {
    minC: range.minC,
    maxC: range.maxC,
    okMinutes: range.okMinutes ?? DEFAULT_EXCURSION.okMinutes,
    reviewMinutes: range.reviewMinutes ?? DEFAULT_EXCURSION.reviewMinutes,
    hardMinC: range.hardMinC ?? range.minC - DEFAULT_EXCURSION.belowMinC,
    hardMaxC: range.hardMaxC ?? range.maxC + DEFAULT_EXCURSION.aboveMaxC,
  };
}

/** Several cold products in one order → the strictest limits of all of them apply. */
export function strictestRange(ranges: ColdChainRange[]): ColdChainRange {
  const l = ranges.map(excursionLimits);
  return {
    minC: Math.max(...l.map((x) => x.minC)),
    maxC: Math.min(...l.map((x) => x.maxC)),
    okMinutes: Math.min(...l.map((x) => x.okMinutes)),
    reviewMinutes: Math.min(...l.map((x) => x.reviewMinutes)),
    hardMinC: Math.max(...l.map((x) => x.hardMinC)),
    hardMaxC: Math.min(...l.map((x) => x.hardMaxC)),
  };
}

/**
 * ok      — never outside the range, or only briefly (≤ okMinutes)             → pay
 * review  — outside the range okMinutes…reviewMinutes, never beyond hard limits  → hold, a human decides
 * reject  — longer than reviewMinutes, or any reading beyond hard limits         → refund the cold products
 * invalid — no log or not signed by the registered sensor                        → hold
 */
export type ColdChainZone = "ok" | "review" | "reject" | "invalid";

export type ColdChainCheck = {
  required: true;
  readings: number;
  signaturesValid: boolean;
  breachMinutes: number;
  maxTemperatureC: number | null;
  minTemperatureC: number | null;
  range: ExcursionLimits;
  zone: ColdChainZone;
  problems: string[];
  notes: string[];
};

export function checkColdChain(
  log: SensorLog | null,
  rangeIn: ColdChainRange,
  sensor: { sensorId: string; publicKey: string },
  orderId: string,
): ColdChainCheck {
  const range = excursionLimits(rangeIn);
  const result: ColdChainCheck = {
    required: true,
    readings: log?.readings.length ?? 0,
    signaturesValid: false,
    breachMinutes: 0,
    maxTemperatureC: null,
    minTemperatureC: null,
    range,
    zone: "invalid",
    problems: [],
    notes: [],
  };
  if (!log || log.readings.length < 2) {
    result.problems.push(`No sensor log for a ${range.minC}–${range.maxC}°C shipment`);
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
  const temps = sorted.map((r) => r.body.temperatureC);
  result.maxTemperatureC = Math.max(...temps);
  result.minTemperatureC = Math.min(...temps);
  for (let i = 0; i < sorted.length - 1; i++) {
    const t = sorted[i]!.body.temperatureC;
    if (t < range.minC || t > range.maxC) {
      result.breachMinutes += (Date.parse(sorted[i + 1]!.body.timestamp) - Date.parse(sorted[i]!.body.timestamp)) / 60_000;
    }
  }

  const span = `${range.minC}–${range.maxC}°C`;
  if (result.maxTemperatureC > range.hardMaxC || result.minTemperatureC < range.hardMinC) {
    result.zone = "reject";
    result.problems.push(
      result.maxTemperatureC > range.hardMaxC
        ? `Reached ${result.maxTemperatureC}°C — above the hard limit ${range.hardMaxC}°C`
        : `Dropped to ${result.minTemperatureC}°C — below the hard limit ${range.hardMinC}°C (freezing risk)`,
    );
  } else if (result.breachMinutes > range.reviewMinutes) {
    result.zone = "reject";
    result.problems.push(`Outside ${span} for ${result.breachMinutes} min — more than ${range.reviewMinutes} min allowed`);
  } else if (result.breachMinutes > range.okMinutes) {
    result.zone = "review";
    result.problems.push(
      `Outside ${span} for ${result.breachMinutes} min (max ${result.maxTemperatureC}°C) — between ${range.okMinutes} and ${range.reviewMinutes} min, a pharmacist/doctor must decide`,
    );
  } else {
    result.zone = "ok";
    if (result.breachMinutes > 0) result.notes.push(`Short excursion: ${result.breachMinutes} min outside ${span} (≤ ${range.okMinutes} min tolerated)`);
  }
  return result;
}

/* ------------------------------------------------------------------ receiving (scan vs waybill vs cart) */

export type ReceivingLine = {
  sku: string;
  expectedPacks: number; // ordered (signed cart)
  declaredPacks: number | null; // on the supplier's waybill (null = no waybill)
  scannedPacks: number; // read at the door with this product's GTIN
  acceptedPacks: number; // scanned, on the waybill, enough shelf life
  shortExpiryPacks: number;
  notOnWaybillPacks: number;
};

export type ReceivingCheck = {
  adviceId: string | null;
  waybillNumber: string | null;
  lines: ReceivingLine[];
  unexpected: Array<{ gtin: string; code: string }>;
  duplicates: number;
  unreadable: number;
  problems: string[];
  notes: string[];
};

/**
 * Compare what was ordered (cart), what the supplier declared (signed waybill) and what was scanned.
 * The GTIN says which product and pack size; the serial makes each pack countable only once.
 */
export function checkReceiving(
  order: PolicyOrder,
  products: Record<string, Product>,
  advice: DespatchAdvice | null,
  scans: string[],
  now = new Date(),
): ReceivingCheck {
  const lines = order.cart.body.lines;
  const skuByGtin = new Map(lines.map((l) => [products[l.sku]?.gtin ?? "", l.sku]));
  const onWaybill = new Set((advice?.body.packs ?? []).map((p) => `${p.gtin}|${p.serial}`));
  const seen = new Set<string>();
  const out: ReceivingCheck = {
    adviceId: advice?.body.id ?? null,
    waybillNumber: advice?.body.waybillNumber ?? null,
    lines: lines.map((l) => ({
      sku: l.sku,
      expectedPacks: l.quantityPacks,
      declaredPacks: advice ? advice.body.packs.filter((p) => p.sku === l.sku).length : null,
      scannedPacks: 0,
      acceptedPacks: 0,
      shortExpiryPacks: 0,
      notOnWaybillPacks: 0,
    })),
    unexpected: [],
    duplicates: 0,
    unreadable: 0,
    problems: [],
    notes: [],
  };

  for (const code of scans) {
    const d = parseGs1(code);
    if (!d) {
      out.unreadable++;
      continue;
    }
    const key = `${d.gtin}|${d.serial ?? code}`;
    if (seen.has(key)) {
      out.duplicates++;
      continue;
    }
    seen.add(key);
    const sku = skuByGtin.get(d.gtin);
    if (!sku) {
      out.unexpected.push({ gtin: d.gtin, code });
      continue;
    }
    const line = out.lines.find((l) => l.sku === sku)!;
    line.scannedPacks++;
    if (advice && !onWaybill.has(key)) {
      line.notOnWaybillPacks++;
      continue;
    }
    const expiry = d.expiry ?? advice?.body.packs.find((p) => `${p.gtin}|${p.serial}` === key)?.expiry ?? null;
    if (expiry && (Date.parse(expiry) - now.getTime()) / 86_400_000 < MIN_SHELF_LIFE_DAYS) {
      line.shortExpiryPacks++;
      continue;
    }
    line.acceptedPacks++;
  }

  for (const l of out.lines) {
    if (l.declaredPacks !== null && l.declaredPacks < l.expectedPacks)
      out.problems.push(`${l.sku}: waybill declares ${l.declaredPacks} of ${l.expectedPacks} ordered packs`);
    const missing = l.expectedPacks - Math.min(l.scannedPacks, l.expectedPacks);
    if (missing > 0) out.problems.push(`${l.sku}: ${missing} of ${l.expectedPacks} packs not received`);
    if (l.shortExpiryPacks) out.problems.push(`${l.sku}: ${l.shortExpiryPacks} pack(s) expire in < ${MIN_SHELF_LIFE_DAYS} days`);
    if (l.notOnWaybillPacks) out.problems.push(`${l.sku}: ${l.notOnWaybillPacks} pack(s) not on the supplier's signed waybill`);
    if (l.scannedPacks > l.expectedPacks) out.notes.push(`${l.sku}: ${l.scannedPacks - l.expectedPacks} extra pack(s) received — not paid, return to supplier`);
  }
  if (out.unexpected.length) out.problems.push(`${out.unexpected.length} pack(s) of a product that was not ordered — not paid, return to supplier`);
  if (out.duplicates) out.notes.push(`${out.duplicates} duplicate scan(s) ignored`);
  if (out.unreadable) out.notes.push(`${out.unreadable} code(s) could not be read`);
  if (!advice) out.notes.push("No supplier waybill — matched by GTIN only");
  return out;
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
  receiving: ReceivingCheck | null = null,
): Settlement {
  const reasons: string[] = [];
  const lines = order.cart.body.lines;

  // Missing or untrusted evidence → do not pay, do not refund: hold for a human.
  if (coldChain && coldChain.zone === "invalid") {
    return { hold: true, releaseTetri: 0, refundTetri: 0, reasons: [...coldChain.problems, "Escrow held — human review needed"] };
  }
  // A moderate excursion is a clinical judgement, not a rule: hold and let a pharmacist/doctor decide.
  if (coldChain && coldChain.zone === "review") {
    return { hold: true, releaseTetri: 0, refundTetri: 0, reasons: [...coldChain.problems, "Escrow held — clinical review needed"] };
  }
  const refundBySku: Record<string, number> = {};
  const refund = (sku: string, tetri: number, why: string) => {
    refundBySku[sku] = Math.max(refundBySku[sku] ?? 0, tetri);
    reasons.push(why);
  };

  // Cold-chain breach backed by signed sensor data is sufficient evidence on its own.
  const breached = (sku: string) => !!coldChain && !!products[sku]?.coldChain && coldChain.zone === "reject";
  // With scanned packs the count/product/expiry is known; a photo then only documents damage.
  const needsPhoto = !receiving && lines.some((l) => !breached(l.sku));
  if (needsPhoto && !vision) {
    return { hold: true, releaseTetri: 0, refundTetri: 0, reasons: ["No usable delivery photo check — escrow held for human review"] };
  }

  for (const line of lines) {
    if (breached(line.sku)) {
      refund(line.sku, line.lineTotalTetri, `${line.sku}: cold-chain breach — ${coldChain!.problems.join("; ")} — product unusable, full refund`);
      continue;
    }
    if (receiving) {
      const r = receiving.lines.find((l) => l.sku === line.sku)!;
      const notAccepted = line.quantityPacks - Math.min(r.acceptedPacks, line.quantityPacks);
      const damaged = vision?.lines.find((l) => l.sku === line.sku)?.packagingDamaged;
      if (damaged) {
        refund(line.sku, line.lineTotalTetri, `${line.sku}: damaged packaging on the delivery photo — sterility not guaranteed`);
      } else if (notAccepted > 0) {
        const why = [
          r.expectedPacks - Math.min(r.scannedPacks, r.expectedPacks) > 0 && `${r.expectedPacks - Math.min(r.scannedPacks, r.expectedPacks)} not received`,
          r.shortExpiryPacks > 0 && `${r.shortExpiryPacks} short expiry`,
          r.notOnWaybillPacks > 0 && `${r.notOnWaybillPacks} not on waybill`,
        ]
          .filter(Boolean)
          .join(", ");
        refund(line.sku, notAccepted * line.unitPriceTetri, `${line.sku}: ${notAccepted} of ${line.quantityPacks} packs not accepted (${why})`);
      }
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
  if (!reasons.length)
    reasons.push(
      "Delivery verified: products, quantity, " + (receiving ? "lot/expiry (scanned)" : "packaging, expiry") + (coldChain ? " and cold chain" : "") + " OK",
    );
  if (coldChain?.notes.length) reasons.push(...coldChain.notes);
  if (receiving) {
    reasons.push(...receiving.notes);
    if (receiving.unexpected.length) reasons.push(`${receiving.unexpected.length} pack(s) of a product that was not ordered — not paid, return to supplier`);
  }
  return { hold: false, releaseTetri: order.amountTetri - refundTetri, refundTetri, reasons };
}
