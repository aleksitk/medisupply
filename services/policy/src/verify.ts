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
    result.problems.push(`${range.minC}–${range.maxC}°C ტვირთს სენსორის ჩანაწერი არ აქვს`);
    return result;
  }
  const bad = log.readings.filter(
    (r) => r.body.sensorId !== sensor.sensorId || r.body.orderId !== orderId || !verifyBody(r.body, sensor.publicKey, r.signature),
  );
  result.signaturesValid = bad.length === 0;
  if (bad.length) {
    result.problems.push(`${bad.length}/${log.readings.length} ჩანაწერი რეგისტრირებული სენსორით არ არის ხელმოწერილი — მტკიცებულებად არ მიიღება`);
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
        ? `ტემპერატურამ ${result.maxTemperatureC}°C-ს მიაღწია — ზღვარი ${range.hardMaxC}°C-ია`
        : `ტემპერატურა ${result.minTemperatureC}°C-მდე დაეცა — ზღვარი ${range.hardMinC}°C-ია (გაყინვის რისკი)`,
    );
  } else if (result.breachMinutes > range.reviewMinutes) {
    result.zone = "reject";
    result.problems.push(`${result.breachMinutes} წუთი ${span}-ს გარეთ — დასაშვებია მაქსიმუმ ${range.reviewMinutes} წუთი`);
  } else if (result.breachMinutes > range.okMinutes) {
    result.zone = "review";
    result.problems.push(
      `${result.breachMinutes} წუთი ${span}-ს გარეთ (მაქს. ${result.maxTemperatureC}°C) — ${range.okMinutes}–${range.reviewMinutes} წუთის შუალედშია, ექიმმა ან ფარმაცევტმა უნდა გადაწყვიტოს`,
    );
  } else {
    result.zone = "ok";
    if (result.breachMinutes > 0) result.notes.push(`მოკლე გადახრა: ${result.breachMinutes} წუთი ${span}-ს გარეთ (დასაშვებია ${range.okMinutes} წუთამდე)`);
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
      out.problems.push(`${l.sku}: ზედნადებში ${l.declaredPacks} შეფუთვაა, შეკვეთილი იყო ${l.expectedPacks}`);
    const missing = l.expectedPacks - Math.min(l.scannedPacks, l.expectedPacks);
    if (missing > 0) out.problems.push(`${l.sku}: ${l.expectedPacks}-დან ${missing} შეფუთვა არ ჩამოვიდა`);
    if (l.shortExpiryPacks) out.problems.push(`${l.sku}: ${l.shortExpiryPacks} შეფუთვას ვადა ${MIN_SHELF_LIFE_DAYS} დღეზე ადრე გასდის`);
    if (l.notOnWaybillPacks) out.problems.push(`${l.sku}: ${l.notOnWaybillPacks} შეფუთვა მომწოდებლის ხელმოწერილ ზედნადებში არ არის`);
    if (l.scannedPacks > l.expectedPacks) out.notes.push(`${l.sku}: ${l.scannedPacks - l.expectedPacks} ზედმეტი შეფუთვა — არ გადაიხდება, უბრუნდება მომწოდებელს`);
  }
  if (out.unexpected.length) out.problems.push(`${out.unexpected.length} შეფუთვა შეუკვეთავი პროდუქტია — არ გადაიხდება, უბრუნდება მომწოდებელს`);
  if (out.duplicates) out.notes.push(`${out.duplicates} განმეორებითი სკანირება გამოტოვდა`);
  if (out.unreadable) out.notes.push(`${out.unreadable} კოდი ვერ წაიკითხა`);
  if (!advice) out.notes.push("მომწოდებლის ზედნადები არ არის — შედარდა მხოლოდ GTIN-ით");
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
    return { hold: true, releaseTetri: 0, refundTetri: 0, reasons: [...coldChain.problems, "თანხა შეჩერებულია — საჭიროა ადამიანის განხილვა"] };
  }
  // A moderate excursion is a clinical judgement, not a rule: hold and let a pharmacist/doctor decide.
  if (coldChain && coldChain.zone === "review") {
    return { hold: true, releaseTetri: 0, refundTetri: 0, reasons: [...coldChain.problems, "თანხა შეჩერებულია — საჭიროა ექიმის ან ფარმაცევტის შეფასება"] };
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
    return { hold: true, releaseTetri: 0, refundTetri: 0, reasons: ["მიწოდების ფოტო ვერ შემოწმდა — თანხა შეჩერებულია ადამიანის განხილვამდე"] };
  }

  for (const line of lines) {
    if (breached(line.sku)) {
      refund(line.sku, line.lineTotalTetri, `${line.sku}: ცივი ჯაჭვი დაირღვა — ${coldChain!.problems.join("; ")} — პროდუქტი გამოუსადეგარია, თანხა სრულად ბრუნდება`);
      continue;
    }
    if (receiving) {
      const r = receiving.lines.find((l) => l.sku === line.sku)!;
      const notAccepted = line.quantityPacks - Math.min(r.acceptedPacks, line.quantityPacks);
      const damaged = vision?.lines.find((l) => l.sku === line.sku)?.packagingDamaged;
      if (damaged) {
        refund(line.sku, line.lineTotalTetri, `${line.sku}: ფოტოზე შეფუთვა დაზიანებულია — სტერილობა გარანტირებული არ არის`);
      } else if (notAccepted > 0) {
        const why = [
          r.expectedPacks - Math.min(r.scannedPacks, r.expectedPacks) > 0 && `${r.expectedPacks - Math.min(r.scannedPacks, r.expectedPacks)} არ ჩამოვიდა`,
          r.shortExpiryPacks > 0 && `${r.shortExpiryPacks} მოკლე ვადით`,
          r.notOnWaybillPacks > 0 && `${r.notOnWaybillPacks} ზედნადებში არ არის`,
        ]
          .filter(Boolean)
          .join(", ");
        refund(line.sku, notAccepted * line.unitPriceTetri, `${line.sku}: ${line.quantityPacks}-დან ${notAccepted} შეფუთვა არ მიიღეს (${why})`);
      }
      continue;
    }
    if (!vision) continue;
    const seen = vision.lines.find((l) => l.sku === line.sku);
    if (!seen) {
      refund(line.sku, line.lineTotalTetri, `${line.sku}: მიწოდების ფოტოზე არ ჩანს`);
      continue;
    }
    if (!seen.productMatches) {
      refund(line.sku, line.lineTotalTetri, `${line.sku}: სხვა პროდუქტი ან ზომა ჩამოვიდა (${seen.notes || "ფოტო არ ემთხვევა"})`);
      continue;
    }
    if (seen.packagingDamaged) {
      refund(line.sku, line.lineTotalTetri, `${line.sku}: შეფუთვა დაზიანებულია — სტერილობა გარანტირებული არ არის`);
      continue;
    }
    if (seen.expiryDate) {
      const daysLeft = (Date.parse(seen.expiryDate) - now.getTime()) / 86_400_000;
      if (daysLeft < MIN_SHELF_LIFE_DAYS) {
        refund(line.sku, line.lineTotalTetri, `${line.sku}: ვადა ${seen.expiryDate}-ზე გასდის (${MIN_SHELF_LIFE_DAYS} დღეზე ნაკლები)`);
        continue;
      }
    }
    if (seen.countedPacks < line.quantityPacks) {
      const missing = line.quantityPacks - seen.countedPacks;
      refund(line.sku, missing * line.unitPriceTetri, `${line.sku}: ${line.quantityPacks}-დან ${missing} შეფუთვა აკლია`);
    }
  }

  const refundTetri = Math.min(order.amountTetri, Object.values(refundBySku).reduce((a, b) => a + b, 0));
  if (!reasons.length)
    reasons.push(
      "მიწოდება შემოწმდა: პროდუქტი, რაოდენობა, " + (receiving ? "სერია და ვადა (სკანირებით)" : "შეფუთვა და ვადა") + (coldChain ? " და ცივი ჯაჭვი" : "") + " — წესრიგშია",
    );
  if (coldChain?.notes.length) reasons.push(...coldChain.notes);
  if (receiving) {
    reasons.push(...receiving.notes);
    if (receiving.unexpected.length) reasons.push(`${receiving.unexpected.length} შეფუთვა შეუკვეთავი პროდუქტია — არ გადაიხდება, უბრუნდება მომწოდებელს`);
  }
  return { hold: false, releaseTetri: order.amountTetri - refundTetri, refundTetri, reasons };
}
