/**
 * Mock supplier despatch: builds the signed Despatch Advice (what the supplier declares it shipped)
 * and the GS1 codes printed on the physical packs that arrive at the clinic.
 *
 * In reality the advice comes from the supplier's system (rs.ge e-waybill + lot/expiry data) and the
 * codes are scanned off the boxes. The scenario lets the demo show what happens when reality differs.
 */
import { randomUUID } from "node:crypto";
import { DespatchAdvice, encodeGs1, signBody, type DespatchAdviceBody, type ShippedPack } from "@medisupply/shared";
import { loadKeypair } from "@medisupply/solana";
import { loadCatalog, type SupplierId } from "@medisupply/suppliers/src/catalog.ts";

export type ShipmentScenario =
  | "complete" //    everything as ordered
  | "missing" //     one pack listed on the waybill never arrives
  | "short_expiry" // one pack from an old lot that expires in ~2 months
  | "wrong_item"; // one pack is a different product (e.g. another glove size)

type CartLine = { sku: string; quantityPacks: number };

const addDays = (d: number) => new Date(Date.now() + d * 86_400_000).toISOString().slice(0, 10);

export function makeShipment(orderId: string, supplierId: SupplierId, lines: CartLine[], scenario: ShipmentScenario) {
  const { products } = loadCatalog(supplierId);
  const bySku = new Map(products.map((p) => [p.sku, p]));
  const lot = `${new Date().getFullYear() % 100}K${String(Math.floor(1000 + Math.random() * 9000))}`;
  let serial = Math.floor(100000 + Math.random() * 800000);

  const packs: ShippedPack[] = [];
  for (const line of lines) {
    const p = bySku.get(line.sku);
    if (!p?.gtin) throw new Error(`No GTIN for ${line.sku} in the ${supplierId} catalog`);
    for (let i = 0; i < line.quantityPacks; i++) {
      packs.push({ sku: p.sku, gtin: p.gtin, lot, expiry: p.expiryDate, serial: String(serial++) });
    }
  }
  if (scenario === "short_expiry" && packs[0]) packs[0] = { ...packs[0], lot: "OLD0042", expiry: addDays(60) };

  const body: DespatchAdviceBody = {
    id: `asn-${randomUUID().slice(0, 8)}`,
    orderId,
    supplierId,
    waybillNumber: `0${Math.floor(100000000 + Math.random() * 899999999)}`, // looks like an rs.ge waybill no. (mock)
    shippedAt: new Date(Date.now() - 2 * 3_600_000).toISOString(),
    packs,
  };
  const advice = DespatchAdvice.parse({ body, supplier: signBody(body, loadKeypair(supplierId).secretKey) });

  // what physically arrives
  let physical = packs.map((p) => encodeGs1(p));
  if (scenario === "missing") physical = physical.slice(1);
  if (scenario === "wrong_item") {
    const other = products.find((p) => p.gtin && !lines.some((l) => l.sku === p.sku) && p.itemKey !== "none");
    if (other?.gtin && packs[0]) physical[0] = encodeGs1({ gtin: other.gtin, expiry: other.expiryDate, lot: "X" + lot, serial: String(serial++) });
  }
  return { advice, physical };
}
