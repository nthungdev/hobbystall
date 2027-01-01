import { z } from "zod";
import { quotaSchema } from "./common";

export const API_KEY_MESSAGES = {
  saved: "API key saved.",
  blank: "No key entered. The API key was not changed.",
  rejected: "PokeWallet rejected the API key.",
} as const;

export const pokewalletKeySourceSchema = z.enum(["env", "db"]).nullable();

// GET /settings · PUT, DELETE /settings/pokewallet-key
export const settingsResponseSchema = z.object({
  pokewallet: z.object({
    configured: z.boolean(),
    source: pokewalletKeySourceSchema,
  }),
  quota: quotaSchema.nullable(),
});
export type Settings = z.infer<typeof settingsResponseSchema>;

export const putPokewalletKeyRequestSchema = z.object({
  apiKey: z
    .string({ error: API_KEY_MESSAGES.blank })
    .trim()
    .min(1, API_KEY_MESSAGES.blank)
    .max(256, "API key must be 256 characters or fewer.")
    .regex(
      /^[\x21-\x7e]+$/,
      "API key must not contain spaces or special characters.",
    ),
});
export type PutPokewalletKeyRequest = z.input<
  typeof putPokewalletKeyRequestSchema
>;
export const putPokewalletKeyResponseSchema = settingsResponseSchema;
export const deletePokewalletKeyResponseSchema = settingsResponseSchema;

// GET /thumbnails · PUT /settings/thumbnails
/** `tcgplayer`: price checker results show pictures that the browser loads from TCGplayer. */
export const thumbnailsSchema = z.object({ tcgplayer: z.boolean() });
export type Thumbnails = z.infer<typeof thumbnailsSchema>;
