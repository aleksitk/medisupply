import fs from "node:fs";
import path from "node:path";
import { PublicKey } from "@solana/web3.js";
import { IntentMandate, type Category, type Product } from "@medisupply/shared";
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

/** Typical monthly consumption per category, from the clinic's real figures. */
export function loadMonthlyUsage(): Partial<Record<Category, number>> {
  const clinic = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "data", "clinic.json"), "utf8"));
  const usage: Partial<Record<Category, number>> = {};
  const gloves = clinic?.consumption?.gloves;
  if (gloves?.perMonthMin && gloves?.perMonthMax) usage.gloves = Math.round((gloves.perMonthMin + gloves.perMonthMax) / 2);
  return usage;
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
