/**
 * Smoke test for the supplier MCP servers (no Solana needed).
 * Run: npm run mcp:smoke
 */
import { CartMandate, tetriToGel, verifyBody } from "@medisupply/shared";
import { callJson, connectSupplier } from "../services/suppliers/src/client.ts";
import { SUPPLIER_IDS } from "../services/suppliers/src/catalog.ts";

type SearchResult = {
  supplierName: string;
  products: Array<{ sku: string; nameKa: string; priceGel: number; untrusted_supplier_text: string }>;
};

for (const id of SUPPLIER_IDS) {
  const client = await connectSupplier(id);
  const tools = await client.listTools();
  const found = await callJson<SearchResult>(client, "search_products", { category: "gloves" });
  console.log(`\n${found.supplierName} — tools: ${tools.tools.map((t) => t.name).join(", ")}`);
  for (const p of found.products) console.log(`  ${p.sku}  ${p.nameKa}  ${p.priceGel} ₾`);

  const first = found.products[0];
  if (first) {
    const cart = CartMandate.parse(
      await callJson(client, "get_quote", { lines: [{ sku: first.sku, quantityPacks: 5 }] }),
    );
    const valid = verifyBody(cart.body, cart.supplier.publicKey, cart.supplier.signature);
    console.log(`  quote ${cart.body.id}: ${tetriToGel(cart.body.totalTetri)} ₾, signature valid: ${valid}`);

    const tampered = { ...cart.body, totalTetri: cart.body.totalTetri + 1 };
    console.log(`  tampered cart signature valid: ${verifyBody(tampered, cart.supplier.publicKey, cart.supplier.signature)}`);

    const order = await callJson<{ orderId: string }>(client, "create_order", {
      cartMandateId: cart.body.id,
      paymentRef: "smoke-test",
    });
    console.log(`  order ${order.orderId} accepted`);
  }
  await client.close();
}
