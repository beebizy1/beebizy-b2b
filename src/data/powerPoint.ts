import { z } from "zod";

export const MAX_PPTX_BYTES = 25 * 1024 * 1024;
export const MAX_SLIDES = 100;
export const deckSlot = z.enum(["pitch", "final"]);
export type DeckSlot = z.infer<typeof deckSlot>;
export const uploadRequest = z
  .object({
    slot: deckSlot,
    bytes: z.number().int().positive().max(MAX_PPTX_BYTES),
  })
  .strict();

export const deckFile = z
  .object({
    id: z.string().uuid(),
    name: z
      .string()
      .min(6)
      .max(200)
      .regex(/\.pptx$/i),
    bytes: uploadRequest.shape.bytes,
    count: z.number().int().positive().max(MAX_SLIDES),
    // Blobs contain ciphertext only. The application grants control access to the key.
    key: z.string().regex(/^[a-f0-9]{64}$/),
    iv: z.string().regex(/^[a-f0-9]{24}$/),
    url: z
      .string()
      .max(512)
      .regex(
        /^(?:local:|https:\/\/[a-z0-9-]+\.public\.blob\.vercel-storage\.com\/buzzpitch\/[\w-]+\/(?:pitch|final)\/)[a-f0-9-]{36}(?:\.bin)?$/,
      ),
  })
  .strict();

export type DeckFile = z.infer<typeof deckFile>;
export type DeckUpload =
  { id: string; pathname: string; token: string } | { id: string; local: true };

export function deckPath(entryId: string, slot: DeckSlot, id: string) {
  return `buzzpitch/${entryId}/${slot}/${id}.bin`;
}

export function canAttachDeck(
  slot: DeckSlot,
  entry: { submittedAt: unknown; feedbackReleased: boolean; decision: string },
  accepting: boolean,
) {
  return slot === "pitch"
    ? !entry.submittedAt && accepting
    : !!entry.submittedAt &&
        entry.feedbackReleased &&
        ["finalist", "winner"].includes(entry.decision);
}
