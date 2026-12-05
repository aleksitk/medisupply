import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { Product, Supplier } from "@medisupply/shared";

export const SUPPLIER_IDS = ["supplier-a", "supplier-b", "supplier-c"] as const;
export type SupplierId = (typeof SUPPLIER_IDS)[number];

export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

const CatalogFile = z.object({
  supplier: Supplier.omit({ wallet: true, signingKey: true }),
  products: z.array(Product.omit({ supplierId: true })),
});

export function loadCatalog(id: SupplierId) {
  const file = path.join(REPO_ROOT, "data", "suppliers", `${id.replace("supplier-", "")}.json`);
  const parsed = CatalogFile.parse(JSON.parse(fs.readFileSync(file, "utf8")));
  return {
    supplier: parsed.supplier,
    products: parsed.products.map((p) => Product.parse({ ...p, supplierId: id })),
  };
}
