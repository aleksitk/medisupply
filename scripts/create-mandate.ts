/**
 * The clinic (guardian) signs the Intent Mandate with its Solana key.
 * Run: npm run mandate:create
 */
import fs from "node:fs";
import { IntentMandate, gelToTetri, signBody, type IntentMandateBody } from "@medisupply/shared";
import { loadKeypair } from "@medisupply/solana";
import { INTENT_MANDATE_FILE } from "../services/policy/src/context.ts";

const now = new Date();
const body: IntentMandateBody = {
  id: `intent-${now.toISOString().slice(0, 10)}`,
  clinicId: "clinic-001",
  monthlyBudgetTetri: gelToTetri(8_000),
  autoApproveLimitTetri: gelToTetri(1_500),
  allowedCategories: ["gloves", "gowns", "masks", "bandages", "iv_supplies", "disinfectants", "lab_reagents"],
  supplierAllowlist: ["supplier-a", "supplier-b", "supplier-c"],
  anomalyMultiplier: 1.5,
  validFrom: now.toISOString(),
  expiresAt: new Date(now.getTime() + 30 * 86_400_000).toISOString(),
};

const clinic = loadKeypair("clinic");
const mandate = IntentMandate.parse({ body, guardian: signBody(body, clinic.secretKey) });
fs.writeFileSync(INTENT_MANDATE_FILE, JSON.stringify(mandate, null, 2));

console.log(`Intent Mandate signed by clinic ${clinic.publicKey.toBase58()}`);
console.log(`  budget ${body.monthlyBudgetTetri / 100} GEL/month, auto-approve ≤ ${body.autoApproveLimitTetri / 100} GEL`);
console.log(`  saved to ${INTENT_MANDATE_FILE}`);
