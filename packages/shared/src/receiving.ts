/**
 * Receiving: what the supplier says it shipped (Despatch Advice / ASN — in Georgia the rs.ge
 * electronic waybill plays this role) and what the nurse actually scanned on arrival.
 *
 * Every trade pack carries a GS1 DataMatrix with:
 *   (01) GTIN — identifies the product AND the pack size (50-pair box ≠ 100-pair box)
 *   (17) expiry date YYMMDD
 *   (10) batch / lot
 *   (21) serial number — makes every pack unique, so a pack cannot be counted twice
 */
import { z } from "zod";

/* ------------------------------------------------------------------ GS1 */

export const GS = "\u001d"; // FNC1 group separator in raw scanner output

/** GS1 mod-10 check digit for the first 13 digits of a GTIN-14. */
export function gtinCheckDigit(first13: string): string {
  const sum = first13
    .split("")
    .reverse()
    .reduce((s, d, i) => s + Number(d) * (i % 2 === 0 ? 3 : 1), 0);
  return String((10 - (sum % 10)) % 10);
}

export function isValidGtin(gtin: string): boolean {
  return /^\d{14}$/.test(gtin) && gtinCheckDigit(gtin.slice(0, 13)) === gtin[13];
}

export type Gs1Data = { gtin: string; expiry: string | null; lot: string | null; serial: string | null };

const toYymmdd = (iso: string) => iso.slice(2, 4) + iso.slice(5, 7) + iso.slice(8, 10);
function fromYymmdd(v: string): string {
  const yy = Number(v.slice(0, 2));
  const year = yy >= 50 ? 1900 + yy : 2000 + yy;
  const month = v.slice(2, 4);
  let day = v.slice(4, 6);
  if (day === "00") day = String(new Date(Date.UTC(year, Number(month), 0)).getUTCDate()).padStart(2, "0"); // "00" = last day of month
  return `${year}-${month}-${day}`;
}

/** Human-readable GS1 element string, e.g. (01)02100000000014(17)270930(10)24K1187(21)000123 */
export function encodeGs1(d: { gtin: string; expiry: string; lot: string; serial: string }): string {
  return `(01)${d.gtin}(17)${toYymmdd(d.expiry)}(10)${d.lot}(21)${d.serial}`;
}

/**
 * Parse what a scanner returns: the bracketed form, or the raw form with FNC1 separators
 * (USB scanners often send "]d2" prefix + raw data). Returns null if there is no valid GTIN.
 */
export function parseGs1(input: string): Gs1Data | null {
  let s = input.trim().replace(/^\]d2|^\]C1|^\]Q3/, "");
  const out: Gs1Data = { gtin: "", expiry: null, lot: null, serial: null };
  if (s.startsWith("(")) {
    for (const m of s.matchAll(/\((\d{2})\)([^(]+)/g)) {
      const [, ai, value] = m;
      if (ai === "01") out.gtin = value!.trim();
      if (ai === "17") out.expiry = fromYymmdd(value!.trim());
      if (ai === "10") out.lot = value!.trim();
      if (ai === "21") out.serial = value!.trim();
    }
  } else {
    // raw: fixed-length AIs 01 (14) and 17 (6); variable-length 10 / 21 end at GS or end of string
    while (s.length >= 2) {
      const ai = s.slice(0, 2);
      if (ai === "01") {
        out.gtin = s.slice(2, 16);
        s = s.slice(16);
      } else if (ai === "17") {
        out.expiry = fromYymmdd(s.slice(2, 8));
        s = s.slice(8);
      } else if (ai === "10" || ai === "21") {
        const end = s.indexOf(GS, 2);
        const value = end === -1 ? s.slice(2) : s.slice(2, end);
        if (ai === "10") out.lot = value;
        else out.serial = value;
        s = end === -1 ? "" : s.slice(end + 1);
      } else break;
      if (s.startsWith(GS)) s = s.slice(1);
    }
  }
  return isValidGtin(out.gtin) ? out : null;
}

/* ------------------------------------------------------------------ Despatch Advice (ASN) */

export const ShippedPack = z.object({
  sku: z.string(),
  gtin: z.string().regex(/^\d{14}$/),
  lot: z.string(),
  expiry: z.string().date(),
  serial: z.string(),
});
export type ShippedPack = z.infer<typeof ShippedPack>;

export const DespatchAdviceBody = z.object({
  id: z.string(),
  orderId: z.string(),
  supplierId: z.string(),
  /** Georgian electronic waybill number (rs.ge) — mock in the demo */
  waybillNumber: z.string(),
  shippedAt: z.string().datetime(),
  packs: z.array(ShippedPack).min(1),
});
export type DespatchAdviceBody = z.infer<typeof DespatchAdviceBody>;

/** Signed by the supplier's key, like the Cart Mandate — the supplier cannot later deny what it declared. */
export const DespatchAdvice = z.object({
  body: DespatchAdviceBody,
  supplier: z.object({ publicKey: z.string(), signature: z.string() }),
});
export type DespatchAdvice = z.infer<typeof DespatchAdvice>;
