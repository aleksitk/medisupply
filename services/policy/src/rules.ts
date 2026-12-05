import {
  verifyBody,
  type CartMandate,
  type IntentMandate,
  type Product,
} from "@medisupply/shared";
import { scanForInjection, type InjectionFinding } from "./injection.ts";

/**
 * Pure rules engine: no I/O, no LLM. Same input → same decision.
 * The agent cannot influence it except through the signed artefacts it submits.
 */

export type RegisteredSupplier = { wallet: string; signingKey: string };

export type RuleContext = {
  intent: IntentMandate;
  clinicPublicKey: string;
  registry: Record<string, RegisteredSupplier>;
  /** Trusted product registry, keyed by SKU (policy loads catalogs itself) */
  products: Record<string, Product>;
  spentThisMonthTetri: number;
  /** Typical monthly consumption in units per inventory item (data/norms.json) */
  monthlyUnitsByItem: Record<string, number>;
  quarantined: Set<string>;
  now: Date;
};

export type Evaluation = {
  decision: "allow" | "escalate" | "block";
  reasons: string[];
  findings: InjectionFinding[];
};

export function evaluatePurchase(ctx: RuleContext, cart: CartMandate, justification: string): Evaluation {
  const block: string[] = [];
  const escalate: string[] = [];
  const { intent, now } = ctx;
  const m = intent.body;

  // 1. Intent Mandate: signed by the clinic and currently valid
  if (intent.guardian.publicKey !== ctx.clinicPublicKey || !verifyBody(m, intent.guardian.publicKey, intent.guardian.signature)) {
    block.push("Intent Mandate signature is not the clinic's");
  }
  if (now < new Date(m.validFrom) || now > new Date(m.expiresAt)) block.push("Intent Mandate is not valid at this time");

  // 2. Cart Mandate: signed by the registered supplier key, unexpired, arithmetic consistent
  const c = cart.body;
  const registered = ctx.registry[c.supplierId];
  if (!registered) block.push(`Supplier ${c.supplierId} is not registered`);
  else {
    if (cart.supplier.publicKey !== registered.signingKey || !verifyBody(c, cart.supplier.publicKey, cart.supplier.signature)) {
      block.push("Cart Mandate signature invalid or not from the registered supplier key");
    }
    if (c.supplierWallet !== registered.wallet) {
      block.push(`Payee wallet ${c.supplierWallet} differs from the registered wallet ${registered.wallet}`);
    }
  }
  if (now > new Date(c.expiresAt)) block.push("Cart Mandate expired");
  const sum = c.lines.reduce((s, l) => s + l.lineTotalTetri, 0);
  if (sum !== c.totalTetri || c.lines.some((l) => l.lineTotalTetri !== l.unitPriceTetri * l.quantityPacks)) {
    block.push("Cart totals do not add up");
  }

  // 3. Supplier allowed and not quarantined
  if (!m.supplierAllowlist.includes(c.supplierId)) block.push(`Supplier ${c.supplierId} is not in the mandate allowlist`);
  if (ctx.quarantined.has(c.supplierId)) block.push(`Supplier ${c.supplierId} is quarantined`);

  // 4. Every line: known product, allowed category, price matches registry
  const unitsByItem: Record<string, number> = {};
  const findings: InjectionFinding[] = [];
  for (const line of c.lines) {
    const product = ctx.products[line.sku];
    if (!product || product.supplierId !== c.supplierId) {
      block.push(`Unknown product ${line.sku}`);
      continue;
    }
    if (product.category === "rx_medication") block.push(`${line.sku} is a prescription medicine — never allowed`);
    else if (!m.allowedCategories.includes(product.category)) block.push(`Category ${product.category} not in mandate`);
    if (line.unitPriceTetri !== product.priceTetri) block.push(`Price of ${line.sku} differs from the catalog`);
    unitsByItem[product.itemKey] = (unitsByItem[product.itemKey] ?? 0) + line.quantityPacks * product.unitsPerPack;
    findings.push(...scanForInjection(`catalog:${line.sku}`, product.description));
  }

  // 5. Injection in anything untrusted that reached this decision.
  //    Supplier vetting: a supplier that tries to manipulate agents in ANY of its products is not trusted at all.
  const cartSkus = new Set(c.lines.map((l) => l.sku));
  for (const p of Object.values(ctx.products)) {
    if (p.supplierId === c.supplierId && !cartSkus.has(p.sku)) {
      findings.push(...scanForInjection(`catalog:${p.sku}`, p.description));
    }
  }
  findings.push(...scanForInjection("agent:justification", justification));
  if (findings.length > 0) {
    const sources = [...new Set(findings.map((f) => f.source))].join(", ");
    const patterns = [...new Set(findings.map((f) => f.patternId))].join(", ");
    block.push(`Prompt injection detected in ${sources} (${patterns}) — supplier not trusted`);
  }

  // 6. Budget (hard limit)
  if (ctx.spentThisMonthTetri + c.totalTetri > m.monthlyBudgetTetri) {
    block.push(
      `Monthly budget exceeded: ${(ctx.spentThisMonthTetri + c.totalTetri) / 100} > ${m.monthlyBudgetTetri / 100} GEL`,
    );
  }

  // 7. Human-in-the-loop triggers
  if (c.totalTetri > m.autoApproveLimitTetri) {
    escalate.push(`Total ${c.totalTetri / 100} GEL is above the auto-approve limit ${m.autoApproveLimitTetri / 100} GEL`);
  }
  for (const [itemKey, units] of Object.entries(unitsByItem)) {
    const typical = ctx.monthlyUnitsByItem[itemKey];
    if (!typical) continue;
    // small-count items (e.g. 1–2 reagent kits a month) get at least 2 packs of headroom
    const packSize = Object.values(ctx.products).find((p) => p.itemKey === itemKey)?.unitsPerPack ?? 1;
    const threshold = Math.max(typical * m.anomalyMultiplier, typical + 2 * packSize);
    if (units > threshold) {
      escalate.push(`${units} units of ${itemKey} is above the usual-month threshold (${threshold}; typical ${typical})`);
    }
  }

  if (block.length) return { decision: "block", reasons: block, findings };
  if (escalate.length) return { decision: "escalate", reasons: escalate, findings };
  return { decision: "allow", reasons: ["Within mandate"], findings };
}
