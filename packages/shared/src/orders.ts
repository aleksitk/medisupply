import { z } from "zod";
import { Tetri } from "./domain.ts";

export const OrderStatus = z.enum([
  "draft", //            agent built the cart
  "blocked", //          firewall rejected
  "awaiting_approval", // above auto limit or anomaly → human
  "approved", //         human approved
  "awaiting_payment", // TBC: pre-authorization created, card holder has not confirmed yet
  "escrow_locked", //    funds locked on Solana
  "delivered", //        courier callback received, verification pending
  "released", //         verified → paid to supplier
  "disputed", //         verification failed → funds frozen
  "refunded", //         funds returned (full or partial)
  "cancelled",
]);
export type OrderStatus = z.infer<typeof OrderStatus>;

export const Order = z.object({
  id: z.string(),
  cartMandateId: z.string(),
  paymentMandateId: z.string().nullable(),
  supplierId: z.string(),
  amountTetri: Tetri,
  status: OrderStatus,
  /** Solana transaction signatures for lock / release / refund */
  txs: z.object({
    lock: z.string().nullable(),
    release: z.string().nullable(),
    refund: z.string().nullable(),
  }),
  refundedTetri: Tetri.default(0),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});
export type Order = z.infer<typeof Order>;
