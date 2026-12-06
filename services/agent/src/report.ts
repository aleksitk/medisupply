/**
 * Order report — built in CODE from the signed cart, the supplier offers and the forecast.
 * The LLM never writes these numbers; the UI and the human approver see exactly this.
 */
import type { CartMandate } from "@medisupply/shared";
import type { ForecastLine } from "./forecast.ts";

export type OfferInfo = {
  itemKey: string;
  supplierName: string;
  nameKa: string;
  pack: string;
  unitsPerPack: number;
  expiryDate: string;
  deliveryDays: number;
  needsColdChain: boolean;
};

export type ReportLine = {
  sku: string;
  nameKa: string;
  pack: string;
  unitsPerPack: number;
  quantityPacks: number;
  totalUnits: number;
  unit: string;
  packPriceGel: number;
  unitPriceGel: number;
  lineTotalGel: number;
  expiryDate: string;
  shelfLifeMonths: number;
  deliveryDays: number;
  coldChain: boolean;
  /** How the quantity was derived (null if the item had no forecast) */
  calc: {
    itemKey: string;
    perOperation: number;
    perMonthMin: number;
    perMonthMax: number;
    dataSource: string;
    plannedOperations: number;
    expectedUse: number;
    bufferPercent: number;
    target: number;
    onHand: number;
    toOrder: number;
    packsNeeded: number;
    surplusUnits: number;
    /** ordered packs minus packs the forecast needs (≠ 0 means the agent deviated) */
    deviationPacks: number;
  } | null;
};

export type OrderReport = {
  supplierId: string;
  supplierName: string;
  totalGel: number;
  requiresColdChain: boolean;
  deliverBy: string;
  lines: ReportLine[];
};

const gel = (tetri: number) => Math.round(tetri) / 100;

export function buildReport(
  cart: CartMandate,
  offers: Map<string, OfferInfo>,
  forecast: { plannedOperations: number; bufferPercent: number; lines: Map<string, ForecastLine> } | null,
  now = new Date(),
): OrderReport {
  const lines = cart.body.lines.map((l): ReportLine => {
    const o = offers.get(l.sku);
    const unitsPerPack = o?.unitsPerPack ?? 1;
    const totalUnits = l.quantityPacks * unitsPerPack;
    const f = o ? forecast?.lines.get(o.itemKey) : undefined;
    const expiry = o ? new Date(o.expiryDate) : null;
    const shelfLifeMonths = expiry ? Math.floor((expiry.getTime() - now.getTime()) / (30.44 * 86_400_000)) : 0;
    const packsNeeded = f ? Math.ceil(f.toOrder / unitsPerPack) : 0;
    return {
      sku: l.sku,
      nameKa: o?.nameKa ?? l.sku,
      pack: o?.pack ?? "",
      unitsPerPack,
      quantityPacks: l.quantityPacks,
      totalUnits,
      unit: f?.unit ?? "unit",
      packPriceGel: gel(l.unitPriceTetri),
      unitPriceGel: Math.round((l.unitPriceTetri / unitsPerPack)) / 100,
      lineTotalGel: gel(l.lineTotalTetri),
      expiryDate: o?.expiryDate ?? "",
      shelfLifeMonths,
      deliveryDays: o?.deliveryDays ?? 0,
      coldChain: o?.needsColdChain ?? false,
      calc:
        f && forecast
          ? {
              itemKey: f.itemKey,
              perOperation: f.perOperation,
              perMonthMin: f.perMonthMin,
              perMonthMax: f.perMonthMax,
              dataSource: f.dataSource,
              plannedOperations: forecast.plannedOperations,
              expectedUse: f.expectedUse,
              bufferPercent: f.bufferPercent ?? forecast.bufferPercent,
              target: f.target,
              onHand: f.onHand,
              toOrder: f.toOrder,
              packsNeeded,
              surplusUnits: totalUnits - f.toOrder,
              deviationPacks: l.quantityPacks - packsNeeded,
            }
          : null,
    };
  });
  const first = cart.body.lines[0] && offers.get(cart.body.lines[0].sku);
  return {
    supplierId: cart.body.supplierId,
    supplierName: (first?.supplierName ?? cart.body.supplierId).replace(/\s*\(fictional\)/i, ""),
    totalGel: gel(cart.body.totalTetri),
    requiresColdChain: cart.body.requiresColdChain,
    deliverBy: cart.body.deliverBy,
    lines,
  };
}
