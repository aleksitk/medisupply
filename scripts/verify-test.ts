/**
 * Offline tests for delivery verification rules (no Solana, no LLM).
 * Run: npm run verify:test
 */
import nacl from "tweetnacl";
import bs58 from "bs58";
import { encodeGs1, signBody, type DespatchAdvice, type SensorLog } from "@medisupply/shared";
import { checkColdChain, checkReceiving, computeSettlement } from "../services/policy/src/verify.ts";
import { loadProducts } from "../services/policy/src/context.ts";
import type { PolicyOrder } from "../services/policy/src/store.ts";
import type { VisionResult } from "../services/policy/src/vision.ts";

const products = loadProducts();
const sensor = nacl.sign.keyPair();
const forger = nacl.sign.keyPair();
const sensorReg = { sensorId: "sensor-truck-01", publicKey: bs58.encode(sensor.publicKey) };
const RANGE = { minC: 2, maxC: 8 };

function order(lines: Array<[string, number]>): PolicyOrder {
  const cartLines = lines.map(([sku, q]) => ({ sku, quantityPacks: q, unitPriceTetri: products[sku]!.priceTetri, lineTotalTetri: products[sku]!.priceTetri * q }));
  const total = cartLines.reduce((s, l) => s + l.lineTotalTetri, 0);
  return {
    id: "ord-test", status: "delivered", justification: "", amountTetri: total, escrowAccount: "x", supplierOrderId: null,
    refundedTetri: 0, releasedTetri: 0, txs: { lock: null, settle: null }, approvedBy: null, createdAt: "", updatedAt: "",
    evaluation: { decision: "allow", reasons: [], findings: [] },
    cart: { body: { id: "c", supplierId: "supplier-b", supplierWallet: "w", lines: cartLines, totalTetri: total, requiresColdChain: true, deliverBy: "", createdAt: "", expiresAt: "" }, supplier: { publicKey: "", signature: "" } },
  } as PolicyOrder;
}

function log(temps: number[], key = sensor): SensorLog {
  const start = Date.parse("2026-12-05T08:00:00Z");
  return {
    orderId: "ord-test",
    sensorId: sensorReg.sensorId,
    readings: temps.map((t, i) => {
      const body = { sensorId: sensorReg.sensorId, orderId: "ord-test", timestamp: new Date(start + i * 300_000).toISOString(), temperatureC: t };
      return { body, signature: signBody(body, key.secretKey).signature };
    }),
  };
}

const okTemps = Array.from({ length: 25 }, (_, i) => 4 + (i % 3));
const breachTemps = okTemps.map((t, i) => (i >= 10 && i < 18 ? 10.5 : t)); // 40 min at 10.5 °C → review
const spikeTemps = okTemps.map((t, i) => (i >= 10 && i < 12 ? 9.5 : t)); // 10 min → ok
const longTemps = okTemps.map((t, i) => (i >= 5 && i < 20 ? 10.5 : t)); // 75 min → reject
const hotTemps = okTemps.map((t, i) => (i === 12 ? 13 : t)); // one reading above 12 °C → reject
const frozenTemps = okTemps.map((t, i) => (i === 12 ? -1 : t)); // freezing → reject
const vis = (lines: VisionResult["lines"]): VisionResult => ({ lines, overallNotes: "" });
const good = (sku: string, n: number) => ({ sku, countedPacks: n, productMatches: true, packagingDamaged: false, expiryDate: "2028-06-30", notes: "" });

const o = order([["B-GLV-STR-75", 2], ["B-RGT-GLU", 3]]); // 196 ₾ gloves + 960 ₾ reagent
const now = new Date("2026-12-06T10:00:00Z");

// ---- receiving: waybill + scans (gloves 2 packs + reagent 3 kits)
const packsOf = (sku: string, n: number, serial0: number, expiry = "2028-06-30") =>
  Array.from({ length: n }, (_, i) => ({ sku, gtin: products[sku]!.gtin!, lot: "24K1187", expiry, serial: String(serial0 + i) }));
const asn = (packs: ReturnType<typeof packsOf>): DespatchAdvice => ({
  body: { id: "asn-t", orderId: "ord-test", supplierId: "supplier-b", waybillNumber: "0123456789", shippedAt: "2026-12-06T06:00:00Z", packs },
  supplier: { publicKey: "", signature: "" },
});
const fullPacks = [...packsOf("B-GLV-STR-75", 2, 100), ...packsOf("B-RGT-GLU", 3, 200)];
const codes = (ps: ReturnType<typeof packsOf>) => ps.map((p) => encodeGs1(p));
const okCold = () => checkColdChain(log(okTemps), RANGE, sensorReg, "ord-test");
const recv = (a: DespatchAdvice | null, scans: string[]) => checkReceiving(o, products, a, scans, now);
const shortPacks = [...packsOf("B-GLV-STR-75", 2, 100), ...packsOf("B-RGT-GLU", 2, 200), ...packsOf("B-RGT-GLU", 1, 300, "2027-02-01")];
const otherGtin = products["B-GWN-STR"]!.gtin!;

const cases: Array<[string, () => ReturnType<typeof computeSettlement>, (s: ReturnType<typeof computeSettlement>) => boolean]> = [
  ["All OK → full release", () => computeSettlement(o, products, checkColdChain(log(okTemps), RANGE, sensorReg, "ord-test"), vis([good("B-GLV-STR-75", 2), good("B-RGT-GLU", 3)]), now), (s) => !s.hold && s.refundTetri === 0 && s.releaseTetri === o.amountTetri],
  ["Moderate excursion 40 min (15–60) → held for clinical review", () => computeSettlement(o, products, checkColdChain(log(breachTemps), RANGE, sensorReg, "ord-test"), vis([good("B-GLV-STR-75", 2), good("B-RGT-GLU", 3)]), now), (s) => s.hold],
  ["Short spike 10 min → tolerated, full release with a note", () => computeSettlement(o, products, checkColdChain(log(spikeTemps), RANGE, sensorReg, "ord-test"), vis([good("B-GLV-STR-75", 2), good("B-RGT-GLU", 3)]), now), (s) => !s.hold && s.refundTetri === 0 && s.reasons.some((r) => r.startsWith("მოკლე გადახრა"))],
  ["Long excursion 75 min → reagent refunded, gloves paid", () => computeSettlement(o, products, checkColdChain(log(longTemps), RANGE, sensorReg, "ord-test"), vis([good("B-GLV-STR-75", 2), good("B-RGT-GLU", 3)]), now), (s) => s.refundTetri === 96000 && s.releaseTetri === 19600],
  ["One reading at 13 °C (> 12 °C hard limit) → reagent refunded", () => computeSettlement(o, products, checkColdChain(log(hotTemps), RANGE, sensorReg, "ord-test"), vis([good("B-GLV-STR-75", 2), good("B-RGT-GLU", 3)]), now), (s) => s.refundTetri === 96000],
  ["Freezing −1 °C → reagent refunded", () => computeSettlement(o, products, checkColdChain(log(frozenTemps), RANGE, sensorReg, "ord-test"), vis([good("B-GLV-STR-75", 2), good("B-RGT-GLU", 3)]), now), (s) => s.refundTetri === 96000],
  ["Product with its own budget (okMinutes 60) → 40 min tolerated", () => computeSettlement(o, products, checkColdChain(log(breachTemps), { ...RANGE, okMinutes: 60, reviewMinutes: 120 }, sensorReg, "ord-test"), vis([good("B-GLV-STR-75", 2), good("B-RGT-GLU", 3)]), now), (s) => !s.hold && s.refundTetri === 0],
  ["Forged sensor log → escrow held", () => computeSettlement(o, products, checkColdChain(log(okTemps, forger), RANGE, sensorReg, "ord-test"), vis([good("B-GLV-STR-75", 2), good("B-RGT-GLU", 3)]), now), (s) => s.hold],
  ["No sensor log at all → held", () => computeSettlement(o, products, checkColdChain(null, RANGE, sensorReg, "ord-test"), vis([good("B-GLV-STR-75", 2), good("B-RGT-GLU", 3)]), now), (s) => s.hold],
  ["Long excursion on a reagent-only order, no photo → full refund (sensor evidence suffices)", () => computeSettlement(order([["B-RGT-GLU", 3]]), products, checkColdChain(log(longTemps), RANGE, sensorReg, "ord-test"), null, now), (s) => !s.hold && s.refundTetri === 96000 && s.releaseTetri === 0],
  ["Long excursion on mixed order, no photo → held (gloves unverified)", () => computeSettlement(o, products, checkColdChain(log(longTemps), RANGE, sensorReg, "ord-test"), null, now), (s) => s.hold],
  ["No photo → held", () => computeSettlement(o, products, checkColdChain(log(okTemps), RANGE, sensorReg, "ord-test"), null, now), (s) => s.hold],
  ["1 of 2 glove boxes missing → partial refund 98 ₾", () => computeSettlement(o, products, checkColdChain(log(okTemps), RANGE, sensorReg, "ord-test"), vis([good("B-GLV-STR-75", 1), good("B-RGT-GLU", 3)]), now), (s) => s.refundTetri === 9800],
  ["Expiring reagent (3 months) → reagent refunded", () => computeSettlement(o, products, checkColdChain(log(okTemps), RANGE, sensorReg, "ord-test"), vis([good("B-GLV-STR-75", 2), { ...good("B-RGT-GLU", 3), expiryDate: "2027-03-01" }]), now), (s) => s.refundTetri === 96000],
  ["Damaged sterile glove box → gloves refunded", () => computeSettlement(o, products, checkColdChain(log(okTemps), RANGE, sensorReg, "ord-test"), vis([{ ...good("B-GLV-STR-75", 2), packagingDamaged: true }, good("B-RGT-GLU", 3)]), now), (s) => s.refundTetri === 19600],
  ["Scans match waybill and cart → full release, no photo needed", () => computeSettlement(o, products, okCold(), null, now, recv(asn(fullPacks), codes(fullPacks))), (s) => !s.hold && s.refundTetri === 0],
  ["One reagent kit not received → refund 320 ₾", () => computeSettlement(o, products, okCold(), null, now, recv(asn(fullPacks), codes(fullPacks).slice(0, 4))), (s) => s.refundTetri === 32000],
  ["One kit expires in < 180 days → refund 320 ₾", () => computeSettlement(o, products, okCold(), null, now, recv(asn(shortPacks), codes(shortPacks))), (s) => s.refundTetri === 32000],
  ["Wrong product instead of a glove box → refund 98 ₾, item flagged", () => computeSettlement(o, products, okCold(), null, now, recv(asn(fullPacks), [encodeGs1({ gtin: otherGtin, expiry: "2028-01-01", lot: "X1", serial: "9" }), ...codes(fullPacks).slice(1)])), (s) => s.refundTetri === 9800 && s.reasons.some((r) => r.includes("შეუკვეთავი"))],
  ["Pack with a serial not on the signed waybill → not accepted", () => computeSettlement(o, products, okCold(), null, now, recv(asn(fullPacks), [...codes(fullPacks).slice(0, 4), encodeGs1({ ...fullPacks[4]!, serial: "666" })])), (s) => s.refundTetri === 32000 && s.reasons.some((r) => r.includes("ზედნადებში არ არის"))],
  ["Same pack scanned twice → counted once", () => computeSettlement(o, products, okCold(), null, now, recv(asn(fullPacks), [...codes(fullPacks).slice(0, 4), codes(fullPacks)[3]!])), (s) => s.refundTetri === 32000 && s.reasons.some((r) => r.includes("განმეორებითი"))],
  ["No waybill → matched by GTIN only, full release", () => computeSettlement(o, products, okCold(), null, now, recv(null, codes(fullPacks))), (s) => !s.hold && s.refundTetri === 0],
  ["Scans OK but photo shows damaged glove box → gloves refunded", () => computeSettlement(o, products, okCold(), vis([{ ...good("B-GLV-STR-75", 2), packagingDamaged: true }, good("B-RGT-GLU", 3)]), now, recv(asn(fullPacks), codes(fullPacks))), (s) => s.refundTetri === 19600],
];

let failed = 0;
for (const [name, run, ok] of cases) {
  const s = run();
  const pass = ok(s);
  if (!pass) failed++;
  console.log(`${pass ? "✓" : "✗"} ${name} → ${s.hold ? "HOLD" : `release ${s.releaseTetri / 100} ₾, refund ${s.refundTetri / 100} ₾`}`);
  console.log(`    ${s.reasons.join(" | ")}`);
}
console.log(failed ? `\n${failed} FAILED` : `\nAll ${cases.length} passed`);
process.exit(failed ? 1 : 0);
