import { z } from "zod";

/**
 * One temperature reading from the transport sensor.
 * Only readings signed by a registered sensor key count as evidence —
 * text written by an LLM or a supplier is never accepted.
 */
export const SensorReadingBody = z.object({
  sensorId: z.string(),
  orderId: z.string(),
  timestamp: z.string().datetime(),
  temperatureC: z.number(),
});
export type SensorReadingBody = z.infer<typeof SensorReadingBody>;

export const SensorReading = z.object({
  body: SensorReadingBody,
  /** base58 ed25519 signature over canonical JSON of body */
  signature: z.string(),
});
export type SensorReading = z.infer<typeof SensorReading>;

export const SensorLog = z.object({
  orderId: z.string(),
  sensorId: z.string(),
  readings: z.array(SensorReading).min(1),
});
export type SensorLog = z.infer<typeof SensorLog>;

/** Structured result the vision model must return for a delivery photo. */
export const VisionCheck = z.object({
  itemsMatchOrder: z.boolean(),
  countedPacks: z.number().int().nonnegative(),
  detectedSku: z.string().nullable(),
  detectedSize: z.string().nullable(),
  expiryDate: z.string().nullable(),
  packagingDamaged: z.boolean(),
  notes: z.string(),
});
export type VisionCheck = z.infer<typeof VisionCheck>;

export const VerificationVerdict = z.object({
  orderId: z.string(),
  outcome: z.enum(["release", "partial_refund", "full_refund"]),
  refundTetri: z.number().int().nonnegative(),
  reasons: z.array(z.string()),
  vision: VisionCheck.nullable(),
  coldChain: z
    .object({
      required: z.boolean(),
      signaturesValid: z.boolean(),
      breachMinutes: z.number().nonnegative(),
      maxTemperatureC: z.number().nullable(),
    })
    .nullable(),
});
export type VerificationVerdict = z.infer<typeof VerificationVerdict>;
