/**
 * Demand forecast — deterministic arithmetic in code, NOT by the LLM.
 * The LLM only explains the result to the nurse in Georgian.
 *
 *   expected  = perOperation × plannedOperations
 *   target    = expected × (1 + buffer%)          buffer covers damaged packs / unplanned use;
 *                                                  default from clinic.json, the nurse can change it (all items or per item)
 *   toOrder   = max(0, target − onHand)
 *   urgent    = onHand < safetyStockDays of usage
 */
import fs from "node:fs";
import path from "node:path";
import { REPO_ROOT } from "@medisupply/suppliers/src/catalog.ts";

type NormItem = {
  itemKey: string;
  category: string;
  unit: string;
  nameKa: string;
  perMonthMin: number;
  perMonthMax: number;
  perMonthAverage: number;
  perOperation: number;
  source: string;
};

const readJson = <T>(...p: string[]) => JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "data", ...p), "utf8")) as T;

export function loadClinic() {
  return readJson<{
    name: string;
    staffCount: number;
    operations: { perMonthMin: number; perMonthMax: number; perMonthAverage: number; plannedNextMonth: number };
    policy: { safetyStockDays: number; bufferPercent: number };
  }>("clinic.json");
}

export const loadNorms = () => readJson<{ items: NormItem[] }>("norms.json").items;

export function loadInventory(): Record<string, number> {
  const inv = readJson<{ items: Array<{ itemKey: string; onHandUnits: number }> }>("inventory.json");
  return Object.fromEntries(inv.items.map((i) => [i.itemKey, i.onHandUnits]));
}

export type ForecastLine = {
  itemKey: string;
  nameKa: string;
  unit: string;
  perOperation: number;
  perMonthMin: number;
  perMonthMax: number;
  onHand: number;
  expectedUse: number;
  target: number;
  bufferPercent: number;
  toOrder: number;
  daysOfStockLeft: number;
  urgent: boolean;
  dataSource: string;
};

/** Reserve limits: below 0 makes no sense, above 50% is no longer a reserve but a different plan. */
export const MIN_BUFFER = 0;
export const MAX_BUFFER = 50;
export const clampBuffer = (v: number) => Math.min(MAX_BUFFER, Math.max(MIN_BUFFER, Math.round(v)));

export type BufferSettings = { all?: number; byItem: Record<string, number> };

export function forecastDemand(args: { plannedOperations?: number; itemKeys?: string[]; buffers?: BufferSettings } = {}) {
  const clinic = loadClinic();
  const planned = args.plannedOperations ?? clinic.operations.plannedNextMonth;
  const inventory = loadInventory();
  const defaultBuffer = args.buffers?.all ?? clinic.policy.bufferPercent;

  const lines: ForecastLine[] = loadNorms()
    .filter((n) => !args.itemKeys?.length || args.itemKeys.includes(n.itemKey))
    .map((n) => {
      const onHand = inventory[n.itemKey] ?? 0;
      const expectedUse = Math.ceil(n.perOperation * planned);
      const bufferPercent = args.buffers?.byItem[n.itemKey] ?? defaultBuffer;
      const target = Math.ceil(expectedUse * (1 + bufferPercent / 100));
      const dailyUse = n.perMonthAverage / 30;
      const daysOfStockLeft = dailyUse > 0 ? Math.floor(onHand / dailyUse) : Infinity;
      return {
        itemKey: n.itemKey,
        nameKa: n.nameKa,
        unit: n.unit,
        perOperation: n.perOperation,
        perMonthMin: n.perMonthMin,
        perMonthMax: n.perMonthMax,
        onHand,
        expectedUse,
        target,
        bufferPercent,
        toOrder: Math.max(0, target - onHand),
        daysOfStockLeft,
        urgent: daysOfStockLeft < clinic.policy.safetyStockDays,
        dataSource: n.source,
      };
    });

  return {
    plannedOperations: planned,
    typicalOperations: clinic.operations.perMonthAverage,
    bufferPercent: defaultBuffer,
    clinicDefaultBufferPercent: clinic.policy.bufferPercent,
    safetyStockDays: clinic.policy.safetyStockDays,
    lines,
  };
}
