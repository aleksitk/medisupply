import fs from "node:fs";
import path from "node:path";
import { PublicKey } from "@solana/web3.js";
import { IntentMandate, SupplierPayout, type Product } from "@medisupply/shared";
import { getConnection, loadDevnetConfig, loadKeypair, type EscrowContext } from "@medisupply/solana";
import { SUPPLIER_IDS, loadCatalog } from "@medisupply/suppliers/src/catalog.ts";
import { REPO_ROOT, runtimeFile } from "./paths.ts";
import type { RegisteredSupplier } from "./rules.ts";

export const INTENT_MANDATE_FILE = runtimeFile("intent-mandate.json");

export function loadIntentMandate(): IntentMandate {
  if (!fs.existsSync(INTENT_MANDATE_FILE)) {
    throw new Error(`No Intent Mandate at ${INTENT_MANDATE_FILE}. Run: npm run mandate:create`);
  }
  return IntentMandate.parse(JSON.parse(fs.readFileSync(INTENT_MANDATE_FILE, "utf8")));
}

/** Registered suppliers: their Solana key is both payee wallet and Cart Mandate signing key. */
export function loadRegistry(): Record<string, RegisteredSupplier> {
  const config = loadDevnetConfig();
  return Object.fromEntries(
    Object.entries(config.suppliers).map(([id, pk]) => [id, { wallet: pk, signingKey: pk }]),
  );
}

export function loadProducts(): Record<string, Product> {
  const all: Record<string, Product> = {};
  for (const id of SUPPLIER_IDS) for (const p of loadCatalog(id).products) all[p.sku] = p;
  return all;
}

/** Typical monthly consumption per inventory item (data/norms.json). */
export function loadMonthlyUsage(): Record<string, number> {
  const norms = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "data", "norms.json"), "utf8")) as {
    items: Array<{ itemKey: string; perMonthAverage: number }>;
  };
  return Object.fromEntries(norms.items.map((i) => [i.itemKey, i.perMonthAverage]));
}

export function loadEscrowContext(): EscrowContext {
  const config = loadDevnetConfig();
  return {
    connection: getConnection(),
    policy: loadKeypair("policy"),
    mint: new PublicKey(config.mint),
    clinic: new PublicKey(config.clinic),
  };
}

/** Each supplier's payout profile from its onboarding data (data/suppliers/*.json). */
export function loadPayouts(): Record<string, SupplierPayout> {
  const out: Record<string, SupplierPayout> = {};
  for (const f of fs.readdirSync(path.join(REPO_ROOT, "data", "suppliers")).filter((x) => x.endsWith(".json"))) {
    const s = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "data", "suppliers", f), "utf8")) as { supplier: { id: string; payout?: unknown } };
    const parsed = SupplierPayout.safeParse(s.supplier.payout);
    if (parsed.success) out[s.supplier.id] = parsed.data;
  }
  return out;
}
