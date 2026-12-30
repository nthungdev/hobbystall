import {
  type Card,
  defaultVariant,
  hasMarketPrice,
  localIsoDay,
  type ProductKind,
  type Variant,
} from "@hobbystall/shared";
import { tradeProductName } from "@/components/pricing/price-block";
import { moneyInputText } from "@/lib/format";

export type TradeType = "buy" | "sell";

export interface TradeState {
  type: TradeType;
  name: string;
  set: string;
  variant: Variant;
  price: string;
  market: string;
  qty: string;
  /** Selected counterparty id, or '' with whereName for one typed in. */
  whereId: string;
  whereName: string;
  date: string;
  note: string;
  kind: ProductKind;
  cardNumber: string | null;
  rarity: string | null;
  pokewalletCardId: string | null;
  /** The picked PokeWallet card shown in the preview; null once Product name is edited by hand. */
  selected: Card | null;
  /** True once the user changed Variant after a pick: a late price keeps that variant. */
  variantTouched: boolean;
  /** Bumped on each pick so a late price for an earlier pick is ignored. */
  pickSeq: number;
  priceLoading: boolean;
}

export function initialTradeState(
  partial: Partial<TradeState> = {},
): TradeState {
  return {
    type: "buy",
    name: "",
    set: "",
    variant: "Normal",
    price: "",
    market: "",
    qty: "1",
    whereId: "",
    whereName: "",
    date: localIsoDay(new Date()),
    note: "",
    kind: "card",
    cardNumber: null,
    rarity: null,
    pokewalletCardId: null,
    selected: null,
    variantTouched: false,
    pickSeq: 0,
    priceLoading: false,
    ...(Object.fromEntries(
      Object.entries(partial).filter(([, v]) => v !== undefined),
    ) as Partial<TradeState>),
  };
}

export type TradeAction =
  | { type: "pick"; card: Card }
  | { type: "priceArrived"; card: Card; seq: number }
  | { type: "priceFailed"; seq: number }
  | { type: "preview"; card: Card }
  | {
      type: "pickCatalog";
      product: {
        name: string;
        setName: string | null;
        category: string | null;
        variant: Variant;
        marketPrice: number | null;
        kind: ProductKind;
        cardNumber: string | null;
        rarity?: string | null;
        pokewalletCardId: string | null;
      };
    }
  | { type: "setVariant"; variant: Variant }
  | { type: "setMarket"; text: string }
  | { type: "setName"; text: string }
  | { type: "setType"; tradeType: TradeType }
  | {
      type: "setField";
      field: "set" | "price" | "qty" | "date" | "note";
      value: string;
    }
  | { type: "setWhere"; id: string; name: string }
  | { type: "resetAfterSave" };

function applyPick(state: TradeState, card: Card): TradeState {
  const priced = hasMarketPrice(card);
  const variant = priced ? defaultVariant(card) : "Normal";
  return {
    ...state,
    selected: card,
    name: tradeProductName(card),
    set: card.setName || "",
    variant,
    market: "",
    variantTouched: false,
    pickSeq: state.pickSeq + 1,
    priceLoading: !priced,
    kind: card.productType,
    cardNumber: card.number || null,
    rarity: card.rarity || null,
    pokewalletCardId: card.id,
  };
}

function applyPriceArrived(
  state: TradeState,
  card: Card,
  seq: number,
): TradeState {
  if (seq !== state.pickSeq || !state.selected) return state;
  const variant = state.variantTouched ? state.variant : defaultVariant(card);
  return {
    ...state,
    selected: card,
    set: card.setName || state.set,
    variant,
    priceLoading: false,
  };
}

function applyPickCatalog(
  state: TradeState,
  product: Extract<TradeAction, { type: "pickCatalog" }>["product"],
): TradeState {
  return {
    ...state,
    selected: null,
    name: product.name,
    set: product.setName || product.category || "",
    variant: product.variant,
    market: moneyInputText(product.marketPrice),
    variantTouched: false,
    pickSeq: state.pickSeq + 1,
    priceLoading: false,
    kind: product.kind,
    cardNumber: product.cardNumber,
    rarity: product.rarity ?? null,
    pokewalletCardId: product.pokewalletCardId,
  };
}

function applySetName(state: TradeState, text: string): TradeState {
  if (!state.selected) return { ...state, name: text };
  // Editing the name drops the preview and link; Set, Variant and Market price stay.
  return {
    ...state,
    name: text,
    selected: null,
    pokewalletCardId: null,
    pickSeq: state.pickSeq + 1,
    priceLoading: false,
  };
}

export function tradeReducer(
  state: TradeState,
  action: TradeAction,
): TradeState {
  switch (action.type) {
    case "pick":
      return applyPick(state, action.card);
    case "priceArrived":
      return applyPriceArrived(state, action.card, action.seq);
    case "priceFailed":
      return action.seq === state.pickSeq
        ? { ...state, priceLoading: false }
        : state;
    case "preview":
      return {
        ...state,
        selected: action.card,
        pokewalletCardId: action.card.id,
        pickSeq: state.pickSeq + 1,
      };
    case "pickCatalog":
      return applyPickCatalog(state, action.product);
    case "setVariant":
      return { ...state, variant: action.variant, variantTouched: true };
    case "setMarket":
      return { ...state, market: action.text };
    case "setName":
      return applySetName(state, action.text);
    case "setType":
      if (action.tradeType === state.type) return state;
      // Suppliers and customers are different lists, so Where never carries over.
      return { ...state, type: action.tradeType, whereId: "", whereName: "" };
    case "setField":
      return { ...state, [action.field]: action.value };
    case "setWhere":
      return { ...state, whereId: action.id, whereName: action.name };
    case "resetAfterSave":
      return initialTradeState({
        type: state.type,
        date: state.date,
        whereId: state.whereId,
        whereName: state.whereName,
        pickSeq: state.pickSeq + 1,
      });
  }
}

/** True when the form differs from a fresh form of the same type. */
export function isDirty(state: TradeState, initial: TradeState): boolean {
  const keys: (keyof TradeState)[] = [
    "name",
    "set",
    "variant",
    "price",
    "market",
    "qty",
    "whereId",
    "whereName",
    "note",
  ];
  return keys.some((k) => state[k] !== initial[k]);
}
