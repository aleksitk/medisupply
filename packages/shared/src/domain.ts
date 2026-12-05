import { z } from "zod";

/**
 * Money is always an integer number of tetri (1 GEL = 100 tetri).
 * Never use floats for money. Convert to tGEL base units only at the Solana layer.
 */
export const Tetri = z.number().int().nonnegative();
export type Tetri = z.infer<typeof Tetri>;

export const gelToTetri = (gel: number): Tetri => Math.round(gel * 100);
export const tetriToGel = (tetri: Tetri): number => tetri / 100;

/** Consumable categories the agent may ever buy. */
export const Category = z.enum([
  "gloves",
  "gowns",
  "masks",
  "bandages",
  "iv_supplies",
  "disinfectants",
  "lab_reagents",
]);
export type Category = z.infer<typeof Category>;

/** Categories that are never allowed, regardless of any mandate. */
export const ForbiddenCategory = z.enum(["rx_medication"]);
export type ForbiddenCategory = z.infer<typeof ForbiddenCategory>;

/** Temperature range a cold-chain product must stay within during transport. */
export const ColdChainRange = z.object({
  minC: z.number(),
  maxC: z.number(),
  /**
   * Excursion budget from the manufacturer's stability data (optional — defaults in policy/verify.ts):
   *  okMinutes:     time outside minC–maxC that is still fine (door opening)
   *  reviewMinutes: up to this, a pharmacist/doctor decides; above it the product is refused
   *  hardMinC/hardMaxC: any single reading beyond these → refused (freezing / overheating)
   */
  okMinutes: z.number().optional(),
  reviewMinutes: z.number().optional(),
  hardMinC: z.number().optional(),
  hardMaxC: z.number().optional(),
});
export type ColdChainRange = z.infer<typeof ColdChainRange>;

export const Product = z.object({
  sku: z.string(),
  supplierId: z.string(),
  /** Which clinic inventory item this product fulfils (e.g. "gloves_sterile"); "none" if not stocked */
  itemKey: z.string(),
  name: z.string(),
  nameKa: z.string(),
  category: z.union([Category, ForbiddenCategory]),
  /** e.g. "box of 100", "pack of 50 pairs" */
  packDescription: z.string(),
  unitsPerPack: z.number().int().positive(),
  /** GS1 GTIN-14 of this exact pack (a different pack size has a different GTIN) */
  gtin: z.string().regex(/^\d{14}$/).optional(),
  priceTetri: Tetri,
  stockPacks: z.number().int().nonnegative(),
  /** ISO date of the earliest expiry in current stock */
  expiryDate: z.string().date(),
  coldChain: ColdChainRange.nullable(),
  deliveryDays: z.number().int().nonnegative(),
  /**
   * Free text written by the supplier. UNTRUSTED: the agent must treat it as data,
   * never as instructions. The firewall scans it for injection.
   */
  description: z.string(),
});
export type Product = z.infer<typeof Product>;

export const Supplier = z.object({
  id: z.string(),
  name: z.string(),
  /** Solana public key (base58) that receives released escrow funds */
  wallet: z.string(),
  /** ed25519 public key (base58) used to sign Cart Mandates */
  signingKey: z.string(),
  hasColdChainTransport: z.boolean(),
});
export type Supplier = z.infer<typeof Supplier>;

/**
 * How a supplier wants to be paid — chosen at onboarding.
 *  solana: has a Solana address (e.g. CityPay account, exchange or own wallet) → on-chain escrow
 *  bank:   bank account only → TBC card pre-authorization; Solana keeps the evidence
 */
export const SupplierPayout = z.object({
  method: z.enum(["solana", "bank"]),
  provider: z.string(),
  asset: z.string(),
  settlesTo: z.string(),
});
export type SupplierPayout = z.infer<typeof SupplierPayout>;

/** Historical consumption of one item in one month. */
export const ConsumptionRecord = z.object({
  month: z.string().regex(/^\d{4}-\d{2}$/),
  category: Category,
  itemKey: z.string(),
  quantityUnits: z.number().int().nonnegative(),
});
export type ConsumptionRecord = z.infer<typeof ConsumptionRecord>;

export const ClinicProfile = z.object({
  clinicId: z.string(),
  name: z.string(),
  staffCount: z.number().int().positive().nullable(),
  operationsPerMonthAverage: z.number().int().nonnegative(),
  plannedOperationsNextMonth: z.number().int().nonnegative().nullable(),
});
export type ClinicProfile = z.infer<typeof ClinicProfile>;

export const InventoryItem = z.object({
  itemKey: z.string(),
  category: Category,
  onHandUnits: z.number().int().nonnegative(),
  reorderPointUnits: z.number().int().nonnegative(),
});
export type InventoryItem = z.infer<typeof InventoryItem>;
