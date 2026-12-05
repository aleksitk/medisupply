import { z } from "zod";
import { Category, Tetri } from "./domain.ts";

/**
 * AP2-style mandates (Agent Payments Protocol, imitated):
 *   Intent Mandate  — signed by the clinic (guardian): what the agent may buy.
 *   Cart Mandate    — signed by the supplier: the exact cart and price.
 *   Payment Mandate — created by the policy service after both are checked.
 */

const Signature = z.object({
  /** base58 ed25519 public key of the signer */
  publicKey: z.string(),
  /** base58 signature over the canonical JSON of the mandate body */
  signature: z.string(),
});
export type Signature = z.infer<typeof Signature>;

export const IntentMandateBody = z.object({
  id: z.string(),
  clinicId: z.string(),
  monthlyBudgetTetri: Tetri,
  /** Orders at or below this total are auto-approved; above it need a human. */
  autoApproveLimitTetri: Tetri,
  allowedCategories: z.array(Category).min(1),
  /** Supplier ids the agent may buy from */
  supplierAllowlist: z.array(z.string()).min(1),
  /** An order above (historical monthly average × this) needs a human. */
  anomalyMultiplier: z.number().positive().default(1.5),
  validFrom: z.string().datetime(),
  expiresAt: z.string().datetime(),
});
export type IntentMandateBody = z.infer<typeof IntentMandateBody>;

export const IntentMandate = z.object({
  body: IntentMandateBody,
  guardian: Signature,
});
export type IntentMandate = z.infer<typeof IntentMandate>;

export const CartLine = z.object({
  sku: z.string(),
  quantityPacks: z.number().int().positive(),
  unitPriceTetri: Tetri,
  lineTotalTetri: Tetri,
});
export type CartLine = z.infer<typeof CartLine>;

export const CartMandateBody = z.object({
  id: z.string(),
  supplierId: z.string(),
  /** Where released funds go. The firewall checks it matches the registered wallet. */
  supplierWallet: z.string(),
  lines: z.array(CartLine).min(1),
  totalTetri: Tetri,
  requiresColdChain: z.boolean(),
  deliverBy: z.string().datetime(),
  createdAt: z.string().datetime(),
  expiresAt: z.string().datetime(),
});
export type CartMandateBody = z.infer<typeof CartMandateBody>;

export const CartMandate = z.object({
  body: CartMandateBody,
  supplier: Signature,
});
export type CartMandate = z.infer<typeof CartMandate>;

export const PaymentRail = z.enum(["solana_escrow", "tbc_sandbox"]);
export type PaymentRail = z.infer<typeof PaymentRail>;

export const PaymentMandate = z.object({
  id: z.string(),
  intentMandateId: z.string(),
  cartMandateId: z.string(),
  orderId: z.string(),
  amountTetri: Tetri,
  rail: PaymentRail,
  /** Agent's justification shown to the human approver */
  justification: z.string(),
  createdAt: z.string().datetime(),
});
export type PaymentMandate = z.infer<typeof PaymentMandate>;
