import { z } from "zod";
import { isUserError } from "../core/validation";
import type { Card, CardList, PwSet, TcgPrice } from "../pokewallet/types";
import {
  CARD_ID_RE,
  normalizeLang,
  normalizePage,
  normalizeQuery,
  SET_ID_RE,
} from "../pokewallet/urls";
import { timestamp } from "./fields";

/** Wraps a PokeWalletLogic normalizer so its user message becomes the zod issue. */
function normalized<O>(parse: (value: unknown) => O) {
  return z
    .union([z.string(), z.number()])
    .optional()
    .transform((value, ctx): O => {
      try {
        return parse(value);
      } catch (error) {
        if (!isUserError(error)) throw error;
        ctx.addIssue({ code: "custom", message: error.message, input: value });
        return z.NEVER;
      }
    });
}

const langParam = normalized(normalizeLang);
const pageParam = normalized(normalizePage);

export const tcgPriceSchema = z.object({
  variant: z.string(),
  market: z.number().nullable(),
  low: z.number().nullable(),
  mid: z.number().nullable(),
  high: z.number().nullable(),
  directLow: z.number().nullable(),
  updatedAt: z.string(),
}) satisfies z.ZodType<TcgPrice>;

export const cardSchema = z.object({
  id: z.string().regex(CARD_ID_RE),
  name: z.string(),
  setName: z.string(),
  setCode: z.string(),
  setId: z.string(),
  number: z.string(),
  rarity: z.string(),
  cardType: z.string(),
  productType: z.enum(["card", "sealed"]),
  variants: z.array(z.string()),
  tcgplayer: z
    .object({ url: z.string(), prices: z.array(tcgPriceSchema) })
    .nullable(),
}) satisfies z.ZodType<Card>;

export const cardListSchema = z.object({
  cards: z.array(cardSchema),
  page: z.number().int().min(1),
  total: z.number().int().nullable(),
  totalPages: z.number().int().nullable(),
  hasMore: z.boolean(),
}) satisfies z.ZodType<CardList>;

export const pwSetSchema = z.object({
  id: z.string().regex(SET_ID_RE),
  name: z.string(),
  code: z.string(),
  language: z.string(),
  releaseDate: z.string(),
  cardCount: z.number().nullable(),
}) satisfies z.ZodType<PwSet>;

// GET /pokewallet/search
export const pokewalletSearchQuerySchema = z.object({
  q: z
    .string({ error: "Enter something to search for." })
    .transform((value, ctx) => {
      try {
        return normalizeQuery(value);
      } catch (error) {
        if (!isUserError(error)) throw error;
        ctx.addIssue({ code: "custom", message: error.message, input: value });
        return z.NEVER;
      }
    }),
  page: pageParam,
  lang: langParam,
});
export type PokewalletSearchQuery = z.input<typeof pokewalletSearchQuerySchema>;
export const pokewalletSearchResponseSchema = cardListSchema;

// GET /pokewallet/sets · /pokewallet/set-names
export const pokewalletSetsResponseSchema = z.array(pwSetSchema);
export const pokewalletSetNamesResponseSchema = z.array(z.string());

// GET /pokewallet/sets/:setId/cards
export const pokewalletSetCardsParamsSchema = z.object({
  setId: z.string().regex(SET_ID_RE, "Invalid set."),
});
export const pokewalletSetCardsQuerySchema = z.object({
  page: pageParam,
  lang: langParam,
});
export type PokewalletSetCardsQuery = z.input<
  typeof pokewalletSetCardsQuerySchema
>;
export const pokewalletSetCardsResponseSchema = cardListSchema;

// GET /pokewallet/cards/:id · /pokewallet/images/:id
export const pokewalletCardParamsSchema = z.object({
  id: z.string().regex(CARD_ID_RE, "Invalid card id."),
});
export const pokewalletCardQuerySchema = z.object({
  lang: langParam,
  background: z.coerce.boolean().optional().default(false),
});
export const pokewalletCardResponseSchema = cardSchema;

// GET /pokewallet/quota
export const pokewalletQuotaResponseSchema = z.object({
  hour: z.number().int().nullable(),
  day: z.number().int().nullable(),
  updatedAt: timestamp.nullable(),
});
export type PokewalletQuota = z.infer<typeof pokewalletQuotaResponseSchema>;
