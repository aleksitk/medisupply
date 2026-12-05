/**
 * 17:00 checkpoint: proves lock → release and lock → partial refund on Devnet.
 * Run after setup: npm run devnet:escrow-demo
 */
import "dotenv/config";
import { createHash } from "node:crypto";
import { PublicKey } from "@solana/web3.js";
import {
  getConnection,
  loadDevnetConfig,
  loadKeypair,
  lockEscrow,
  releaseEscrow,
  remainingAllowanceTetri,
  settleEscrow,
  type EscrowContext,
} from "../packages/solana/src/index.ts";

const fakeAuditHash = (label: string) => createHash("sha256").update(label).digest("hex").slice(0, 32);

async function main() {
  const config = loadDevnetConfig();
  const ctx: EscrowContext = {
    connection: getConnection(),
    policy: loadKeypair("policy"),
    mint: new PublicKey(config.mint),
    clinic: new PublicKey(config.clinic),
  };
  const supplierA = config.suppliers["supplier-a"];
  const supplierB = config.suppliers["supplier-b"];

  console.log(`Allowance before: ${(await remainingAllowanceTetri(ctx)) / 100} tGEL\n`);

  // Scenario 1 — gloves delivered OK → full release
  const order1 = `demo-${Date.now()}-gloves`;
  const lock1 = await lockEscrow(ctx, { orderId: order1, amountTetri: 185_00, auditHash: fakeAuditHash("lock1") });
  console.log(`[1] lock 185 tGEL    ${lock1.explorer}`);
  const rel1 = await releaseEscrow(ctx, {
    orderId: order1,
    escrowAccount: lock1.escrowAccount,
    supplierWallet: supplierA,
    amountTetri: 185_00,
    auditHash: fakeAuditHash("release1"),
  });
  console.log(`[1] release → A      ${rel1.explorer}\n`);

  // Scenario 2 — reagent cold-chain breach on part of the order → partial refund
  const order2 = `demo-${Date.now()}-reagent`;
  const lock2 = await lockEscrow(ctx, { orderId: order2, amountTetri: 600_00, auditHash: fakeAuditHash("lock2") });
  console.log(`[2] lock 600 tGEL    ${lock2.explorer}`);
  const set2 = await settleEscrow(ctx, {
    orderId: order2,
    escrowAccount: lock2.escrowAccount,
    supplierWallet: supplierB,
    releaseTetri: 200_00,
    refundTetri: 400_00,
    auditHash: fakeAuditHash("settle2"),
  });
  console.log(`[2] 200 → B, 400 refunded to clinic  ${set2.explorer}\n`);

  console.log(`Allowance after: ${(await remainingAllowanceTetri(ctx)) / 100} tGEL`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
