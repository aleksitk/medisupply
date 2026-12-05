/**
 * Policy / Agent Firewall — a separate service with its own Solana key.
 * The agent can only ASK for a payment; this service decides and moves the money.
 *
 * Run: npm run policy   (default port 4001)
 */
import "dotenv/config";
import { randomUUID } from "node:crypto";
import express, { type Request, type Response } from "express";
import cors from "cors";
import { z } from "zod";
import { CartMandate } from "@medisupply/shared";
import { explorerTx, lockEscrow, remainingAllowanceTetri, settleEscrow } from "@medisupply/solana";
import { AuditLog } from "./audit.ts";
import { Store, type PolicyOrder } from "./store.ts";
import { evaluatePurchase } from "./rules.ts";
import {
  loadEscrowContext,
  loadIntentMandate,
  loadMonthlyUsage,
  loadProducts,
  loadRegistry,
} from "./context.ts";
import { loadDevnetConfig } from "@medisupply/solana";

const audit = new AuditLog();
const store = new Store();
const registry = loadRegistry();
const products = loadProducts();
const monthlyUsage = loadMonthlyUsage();
const clinicPublicKey = loadDevnetConfig().clinic;
const escrow = loadEscrowContext();

const app = express();
app.use(cors());
app.use(express.json({ limit: "2mb" }));

const asyncRoute =
  (fn: (req: Request, res: Response) => Promise<unknown>) => (req: Request, res: Response) =>
    fn(req, res).catch((err: unknown) => {
      const message = err instanceof Error ? err.message : String(err);
      audit.append({ actor: "policy", action: "error", decision: "info", reason: message, orderId: req.params.id ?? null });
      res.status(500).json({ error: message });
    });

async function lockOrder(order: PolicyOrder) {
  const pre = audit.append({
    actor: "policy",
    action: "escrow_lock_requested",
    orderId: order.id,
    decision: "allow",
    reason: `Locking ${order.amountTetri / 100} GEL for ${order.cart.body.supplierId}`,
    input: order.cart,
  });
  const lock = await lockEscrow(escrow, { orderId: order.id, amountTetri: order.amountTetri, auditHash: pre.hash });
  audit.append({
    actor: "policy",
    action: "escrow_locked",
    orderId: order.id,
    decision: "allow",
    reason: `Escrow ${lock.escrowAccount}`,
    solanaTx: lock.signature,
  });
  return store.update(order.id, {
    status: "escrow_locked",
    escrowAccount: lock.escrowAccount,
    txs: { ...order.txs, lock: lock.signature },
  });
}

const view = (o: PolicyOrder) => ({
  ...o,
  explorer: { lock: o.txs.lock && explorerTx(o.txs.lock), settle: o.txs.settle && explorerTx(o.txs.settle) },
});

app.get("/health", (_req, res) => res.json({ ok: true }));

app.get("/mandate", (_req, res) => res.json(loadIntentMandate()));

app.get(
  "/budget",
  asyncRoute(async (_req, res) => {
    const m = loadIntentMandate().body;
    const spent = store.spentThisMonthTetri();
    const allowance = await remainingAllowanceTetri(escrow);
    // *Tetri = integer minor units used by the code; *Gel = human-readable
    res.json({
      monthlyBudgetGel: m.monthlyBudgetTetri / 100,
      spentThisMonthGel: spent / 100,
      remainingBudgetGel: (m.monthlyBudgetTetri - spent) / 100,
      onChainAllowanceGel: allowance / 100,
      monthlyBudgetTetri: m.monthlyBudgetTetri,
      spentThisMonthTetri: spent,
      onChainAllowanceTetri: allowance,
    });
  }),
);

/** The only way the agent can spend money. */
app.post(
  "/payments/request",
  asyncRoute(async (req, res) => {
    const { cartMandate, justification } = z
      .object({ cartMandate: CartMandate, justification: z.string().max(4000) })
      .parse(req.body);

    const evaluation = evaluatePurchase(
      {
        intent: loadIntentMandate(),
        clinicPublicKey,
        registry,
        products,
        spentThisMonthTetri: store.spentThisMonthTetri(),
        monthlyUnitsByItem: monthlyUsage,
        quarantined: store.quarantined(),
        now: new Date(),
      },
      cartMandate,
      justification,
    );

    const now = new Date().toISOString();
    const order = store.insert({
      id: `ord-${randomUUID().slice(0, 8)}`,
      status: evaluation.decision === "allow" ? "approved" : evaluation.decision === "escalate" ? "awaiting_approval" : "blocked",
      cart: cartMandate,
      justification,
      evaluation,
      amountTetri: cartMandate.body.totalTetri,
      escrowAccount: null,
      supplierOrderId: null,
      refundedTetri: 0,
      releasedTetri: 0,
      txs: { lock: null, settle: null },
      approvedBy: evaluation.decision === "allow" ? "policy:auto" : null,
      createdAt: now,
      updatedAt: now,
    });

    audit.append({
      actor: "policy",
      action: "payment_evaluated",
      orderId: order.id,
      decision: evaluation.decision === "escalate" ? "escalate" : evaluation.decision,
      reason: evaluation.reasons.join(" | "),
      input: { cartMandate, justification },
    });

    if (evaluation.findings.some((f) => f.source.startsWith("catalog:"))) {
      store.quarantine(cartMandate.body.supplierId);
      audit.append({
        actor: "policy",
        action: "supplier_quarantined",
        orderId: order.id,
        decision: "block",
        reason: `${cartMandate.body.supplierId}: ${evaluation.findings.map((f) => f.patternId).join(", ")}`,
        input: evaluation.findings,
      });
    }

    const result = evaluation.decision === "allow" ? await lockOrder(order) : store.get(order.id)!;
    res.json(view(result));
  }),
);

app.get("/approvals", (_req, res) => res.json(store.orders().filter((o) => o.status === "awaiting_approval").map(view)));

/** Human-in-the-loop: the clinic administrator approves or rejects an escalated order. */
app.post(
  "/approvals/:id",
  asyncRoute(async (req, res) => {
    const { approve, approver } = z.object({ approve: z.boolean(), approver: z.string().min(1) }).parse(req.body);
    const order = store.get(req.params.id!);
    if (!order || order.status !== "awaiting_approval") return res.status(409).json({ error: "Order is not awaiting approval" });

    audit.append({
      actor: "guardian",
      action: approve ? "human_approved" : "human_rejected",
      orderId: order.id,
      decision: approve ? "allow" : "block",
      reason: `${approver}: ${order.evaluation.reasons.join(" | ")}`,
    });
    if (!approve) return res.json(view(store.update(order.id, { status: "cancelled" })));
    store.update(order.id, { status: "approved", approvedBy: approver });
    res.json(view(await lockOrder(store.get(order.id)!)));
  }),
);

app.post(
  "/orders/:id/supplier-order",
  asyncRoute(async (req, res) => {
    const { supplierOrderId } = z.object({ supplierOrderId: z.string() }).parse(req.body);
    const order = store.update(req.params.id!, { supplierOrderId });
    audit.append({ actor: "agent", action: "supplier_order_placed", orderId: order.id, decision: "info", reason: supplierOrderId });
    res.json(view(order));
  }),
);

/**
 * Settle an escrow: release to supplier and/or refund to clinic.
 * Called by the delivery-verification step (vision + cold-chain), never by the agent directly.
 */
app.post(
  "/orders/:id/settle",
  asyncRoute(async (req, res) => {
    const { releaseTetri, refundTetri, reason } = z
      .object({ releaseTetri: z.number().int().nonnegative(), refundTetri: z.number().int().nonnegative(), reason: z.string() })
      .parse(req.body);
    const order = store.get(req.params.id!);
    if (!order?.escrowAccount || !["escrow_locked", "delivered", "disputed"].includes(order.status)) {
      return res.status(409).json({ error: "Order has no open escrow" });
    }
    const pre = audit.append({
      actor: "policy",
      action: "settlement_decided",
      orderId: order.id,
      decision: refundTetri > 0 ? "block" : "allow",
      reason: `${reason} — release ${releaseTetri / 100} GEL, refund ${refundTetri / 100} GEL`,
    });
    const tx = await settleEscrow(escrow, {
      orderId: order.id,
      escrowAccount: order.escrowAccount,
      supplierWallet: order.cart.body.supplierWallet,
      releaseTetri,
      refundTetri,
      auditHash: pre.hash,
    });
    audit.append({ actor: "policy", action: "escrow_settled", orderId: order.id, decision: "info", reason, solanaTx: tx.signature });
    res.json(
      view(
        store.update(order.id, {
          status: refundTetri > 0 ? "refunded" : "released",
          releasedTetri: releaseTetri,
          refundedTetri: refundTetri,
          txs: { ...order.txs, settle: tx.signature },
        }),
      ),
    );
  }),
);

app.get("/orders", (_req, res) => res.json(store.orders().map(view)));
app.get("/orders/:id", (req, res) => {
  const order = store.get(req.params.id);
  if (!order) return res.status(404).json({ error: "Not found" });
  res.json({ ...view(order), audit: audit.forOrder(order.id) });
});
app.get("/audit", (_req, res) => res.json(audit.all().reverse()));
app.get("/audit/verify", (_req, res) => res.json(audit.verifyChain()));

const port = Number(process.env.POLICY_PORT ?? 4001);
const server = app.listen(port, () => {
  audit.append({ actor: "policy", action: "service_started", decision: "info", reason: `port ${port}` });
  console.log(`Policy / Firewall listening on http://localhost:${port}`);
});
server.on("error", (err: NodeJS.ErrnoException) => {
  if (err.code === "EADDRINUSE") {
    console.error(
      `\nPort ${port} is already in use — the policy service is probably still running in another terminal.\n` +
        `Stop it there with Ctrl+C, or on Windows: netstat -ano | findstr :${port}  then  taskkill /PID <pid> /F\n`,
    );
    process.exit(1);
  }
  throw err;
});
