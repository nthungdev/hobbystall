import {
  type Card,
  type CreateTransactionRequestInput,
  type CreateTransactionResponse,
  displayName,
  isSafeHttpsUrl,
  isUserError,
  normalizeKey,
  setNameOptions,
  VARIANTS,
  type Variant,
  validateTransaction,
} from "@hobbystall/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  type FormEvent,
  forwardRef,
  useEffect,
  useImperativeHandle,
  useMemo,
  useReducer,
  useRef,
  useState,
} from "react";
import { useCan } from "@/components/auth/auth-provider";
import { CardImage } from "@/components/card-image";
import { ProductSearch } from "@/components/product-search/product-search";
import { Button } from "@/components/ui/button";
import { Combobox } from "@/components/ui/combobox";
import { Field } from "@/components/ui/field";
import { Input, Textarea } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { MoneyInput, QtyInput } from "@/components/ui/number-inputs";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { api } from "@/lib/api-client";
import { formErrorMessage, pokewalletErrorMessage } from "@/lib/errors";
import { formatMoney, parseMoneyInput, signedPercent } from "@/lib/format";
import { useHotkeys } from "@/lib/hotkeys";
import { cn } from "@/lib/utils";
import {
  initialTradeState,
  isDirty,
  type TradeState,
  type TradeType,
  tradeReducer,
} from "./trade-form-state";

export interface TradeFormHandle {
  isDirty: () => boolean;
  focusPrice: () => void;
  focusSearch: () => void;
}

interface TradeFormProps {
  initial?: Partial<TradeState>;
  /** PokeWallet card id from a "Use price" link: its preview is loaded without touching the fields. */
  previewCardId?: string | null;
  onSaved: (result: CreateTransactionResponse, addAnother: boolean) => void;
  onTypeChange?: (type: TradeType) => void;
  /** Saves as an amend of this transaction (void + replacement) instead of a new one. */
  amendId?: string;
}

type FieldKey = "set" | "name" | "price" | "qty" | "market" | "date" | "note";
const REQUIRED_MESSAGE = "Please fill in all required fields!";

function fieldForMessage(message: string): FieldKey | null {
  if (message.startsWith("Quantity")) return "qty";
  if (message.startsWith("Market price")) return "market";
  if (message.startsWith("Price")) return "price";
  if (message.startsWith("Date")) return "date";
  if (message.startsWith("Note")) return "note";
  if (message.startsWith("Product name")) return "name";
  if (message.startsWith("Category") || message.startsWith("Set")) return "set";
  return null;
}

function serverField(key: string): FieldKey | null {
  if (key === "quantity") return "qty";
  if (key === "unitPrice") return "price";
  if (key === "marketPrice") return "market";
  if (key === "date") return "date";
  if (key === "note") return "note";
  if (key.startsWith("product.name")) return "name";
  if (key.startsWith("product.")) return "set";
  return null;
}

const FIELD_ORDER: FieldKey[] = [
  "set",
  "name",
  "price",
  "qty",
  "market",
  "date",
  "note",
];

type PriceStatus = { message: string; tone?: "error" | "muted" } | null;

function mapServerFieldErrors(
  error: unknown,
): Partial<Record<FieldKey, string>> {
  const fields: Partial<Record<FieldKey, string>> = {};
  const apiFields = (error as { fields?: Record<string, string> }).fields;
  for (const [key, message] of Object.entries(apiFields ?? {})) {
    const f = serverField(key);
    if (f && !fields[f]) fields[f] = message;
  }
  return fields;
}

function findMissingRequiredFields(
  state: TradeState,
): Partial<Record<FieldKey, string>> {
  const missing: Partial<Record<FieldKey, string>> = {};
  if (!state.set.trim()) missing.set = "Required.";
  if (!state.name.trim()) missing.name = "Required.";
  if (!state.price.trim()) missing.price = "Required.";
  if (!state.qty.trim()) missing.qty = "Required.";
  return missing;
}

function validateAndBuildTradeBody(
  state: TradeState,
  isBuy: boolean,
):
  | { ok: true; body: CreateTransactionRequestInput }
  | { ok: false; errors: Partial<Record<FieldKey, string>>; summary: string } {
  const missing = findMissingRequiredFields(state);
  if (Object.keys(missing).length) {
    return { ok: false, errors: missing, summary: REQUIRED_MESSAGE };
  }
  try {
    const valid = validateTransaction({
      type: isBuy ? "BUY" : "SELL",
      name: state.name,
      category: state.set,
      variant: state.variant,
      quantity: state.qty.trim(),
      price: state.price.replace(/[$,\s]/g, ""),
      marketPrice: state.market.replace(/[$,\s]/g, ""),
      where: state.whereName,
      date: state.date,
      note: state.note,
    });
    if (!Number.isInteger(valid.quantity))
      throw Object.assign(new Error("Quantity must be a whole number."), {
        field: "qty",
      });
    return {
      ok: true,
      body: {
        type: valid.type,
        date: valid.date || null,
        product: {
          name: valid.name,
          variant: valid.variant,
          category: valid.category,
          setName: valid.category,
          kind: state.kind,
          cardNumber: state.cardNumber,
          rarity: state.rarity,
          pokewalletCardId: state.pokewalletCardId,
        },
        quantity: valid.quantity,
        unitPrice: valid.price,
        marketPrice: valid.marketPrice,
        ...(state.whereId
          ? { counterpartyId: state.whereId }
          : { counterpartyName: valid.where }),
        note: valid.note,
      },
    };
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Invalid transaction.";
    const field = isUserError(error) ? fieldForMessage(message) : "qty";
    return {
      ok: false,
      errors: field ? { [field]: message } : {},
      summary: message,
    };
  }
}

function computeTradeMetrics(
  state: TradeState,
  isBuy: boolean,
  stockRow: { avgBuyCost: number; inStock: number } | null,
) {
  const qty = Number(state.qty);
  const price = parseMoneyInput(state.price);
  const market = parseMoneyInput(state.market);
  const total =
    Number.isInteger(qty) && qty > 0 && price !== null ? qty * price : null;
  const vsMarket =
    isBuy && price !== null && market ? (price - market) / market : null;
  const estProfit =
    !isBuy && stockRow && price !== null && total !== null
      ? (price - stockRow.avgBuyCost) * qty
      : null;
  const oversell =
    !isBuy && stockRow && Number.isFinite(qty) && qty > stockRow.inStock
      ? stockRow.inStock
      : null;
  return { total, vsMarket, estProfit, oversell };
}

function useCardPriceSync({
  loadingCardId,
  pickSeq,
  previewCardId,
  dispatch,
  onPriceStatus,
}: {
  loadingCardId: string | undefined;
  pickSeq: number;
  previewCardId: string | null | undefined;
  dispatch: React.Dispatch<Parameters<typeof tradeReducer>[1]>;
  onPriceStatus: (status: PriceStatus) => void;
}) {
  const cardDetail = useQuery({
    queryKey: ["pokewallet", "card", loadingCardId, ""],
    queryFn: ({ signal }) =>
      api("pokewallet.card", { params: { id: loadingCardId! }, signal }),
    enabled: !!loadingCardId,
    staleTime: 15 * 60_000,
    retry: false,
  });
  useEffect(() => {
    if (!loadingCardId) return;
    if (cardDetail.data) {
      dispatch({ type: "priceArrived", card: cardDetail.data, seq: pickSeq });
      onPriceStatus(
        cardDetail.data.tcgplayer?.prices.some((p) => p.market !== null)
          ? null
          : { message: "No TCGplayer price for this product." },
      );
    } else if (cardDetail.error) {
      dispatch({ type: "priceFailed", seq: pickSeq });
      onPriceStatus({
        message: pokewalletErrorMessage(cardDetail.error),
        tone: "error",
      });
    } else {
      onPriceStatus({ message: "Loading price…" });
    }
  }, [
    cardDetail.data,
    cardDetail.error,
    loadingCardId,
    pickSeq,
    dispatch,
    onPriceStatus,
  ]);

  const preview = useQuery({
    queryKey: ["pokewallet", "card", previewCardId, ""],
    queryFn: ({ signal }) =>
      api("pokewallet.card", { params: { id: previewCardId! }, signal }),
    enabled: !!previewCardId,
    staleTime: 15 * 60_000,
    retry: false,
  });
  useEffect(() => {
    if (preview.data) dispatch({ type: "preview", card: preview.data });
  }, [preview.data, dispatch]);
}

function TradeCardPreview({ selected }: { selected: Card | null }) {
  if (!selected) return null;
  const link = selected.tcgplayer?.url;
  return (
    <div className="flex items-center gap-3 rounded-lg border bg-subtle p-2">
      <CardImage
        cardId={selected.id}
        alt={[selected.name, selected.number].filter(Boolean).join(" ")}
        width={64}
        className="w-16"
      />
      <div className="flex min-w-0 flex-col gap-0.5">
        <span className="truncate font-medium">{selected.name}</span>
        <span className="truncate text-xs text-muted-foreground">
          {[selected.setName || selected.setCode, selected.number]
            .filter(Boolean)
            .join(" · ")}
        </span>
        {link && isSafeHttpsUrl(link) ? (
          <a
            href={link}
            target="_blank"
            rel="noopener noreferrer"
            className="text-sm font-medium text-primary underline-offset-4 hover:underline"
          >
            View on TCGplayer ↗
          </a>
        ) : null}
      </div>
    </div>
  );
}

function TradeFormFooter({
  isBuy,
  total,
  vsMarket,
  estProfit,
  summary,
  isPending,
  addAnother,
  onSaveAndAddAnother,
}: {
  isBuy: boolean;
  total: number | null;
  vsMarket: number | null;
  estProfit: number | null;
  summary: string | null;
  isPending: boolean;
  addAnother: boolean;
  onSaveAndAddAnother: () => void;
}) {
  return (
    <div className="sticky bottom-0 mt-auto flex flex-col gap-2 border-t bg-background px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
      <div
        aria-live="polite"
        className="flex min-h-5 flex-wrap items-baseline justify-between gap-x-3 text-sm"
      >
        <span className="tabular font-semibold">
          Total {formatMoney(total)}
        </span>
        {isBuy && vsMarket !== null ? (
          <span
            className={cn("tabular", vsMarket <= 0 ? "text-gain" : "text-loss")}
          >
            vs market {signedPercent(vsMarket)}
          </span>
        ) : null}
        {!isBuy && estProfit !== null ? (
          <span
            className={cn("tabular", estProfit < 0 ? "text-loss" : "text-gain")}
          >
            Est. profit {formatMoney(estProfit)}
          </span>
        ) : null}
      </div>
      <p role="alert" className="min-h-5 text-sm text-destructive">
        {summary}
      </p>
      <div className="flex flex-wrap gap-2">
        <Button
          type="submit"
          variant={isBuy ? "buy" : "sell"}
          className="min-w-28"
          disabled={isPending}
        >
          {isPending && !addAnother ? "Saving…" : "Save"}
        </Button>
        <Button
          type="button"
          variant="outline"
          className="min-w-44"
          disabled={isPending}
          onClick={onSaveAndAddAnother}
        >
          {isPending && addAnother ? "Saving…" : "Save & add another"}
        </Button>
      </div>
    </div>
  );
}

export const TradeForm = forwardRef<TradeFormHandle, TradeFormProps>(
  function TradeForm(
    { initial, previewCardId, onSaved, onTypeChange, amendId },
    ref,
  ) {
    const queryClient = useQueryClient();
    const canCreateWhere = useCan("editor");
    const [start] = useState(() => initialTradeState(initial));
    const [state, dispatch] = useReducer(tradeReducer, start);
    const [errors, setErrors] = useState<Partial<Record<FieldKey, string>>>({});
    const [summary, setSummary] = useState<string | null>(null);
    const [priceStatus, setPriceStatus] = useState<{
      message: string;
      tone?: "error" | "muted";
    } | null>(null);
    const addAnother = useRef(false);
    const refs = {
      search: useRef<HTMLInputElement>(null),
      set: useRef<HTMLButtonElement>(null),
      name: useRef<HTMLInputElement>(null),
      price: useRef<HTMLInputElement>(null),
      qty: useRef<HTMLInputElement>(null),
      market: useRef<HTMLInputElement>(null),
      date: useRef<HTMLInputElement>(null),
      note: useRef<HTMLTextAreaElement>(null),
    };

    useImperativeHandle(ref, () => ({
      isDirty: () => isDirty(state, start),
      focusPrice: () => {
        refs.price.current?.focus();
        refs.price.current?.select();
      },
      focusSearch: () => refs.search.current?.focus(),
    }));

    const isBuy = state.type === "buy";
    const kind = isBuy ? "supplier" : "customer";

    const sets = useQuery({
      queryKey: ["pokewallet", "sets"],
      queryFn: ({ signal }) => api("pokewallet.sets", { signal }),
      staleTime: 6 * 3_600_000,
      retry: false,
    });
    const categories = useQuery({
      queryKey: ["products", "categories"],
      queryFn: ({ signal }) => api("products.categories", { signal }),
      staleTime: 60_000,
    });
    const setOptions = useMemo(() => {
      const names = [
        ...setNameOptions(sets.data ?? []),
        ...(categories.data ?? []),
      ];
      return [...new Set(names)].map((n) => ({ value: n, label: n }));
    }, [sets.data, categories.data]);

    const where = useQuery({
      queryKey: ["counterparties", kind],
      queryFn: ({ signal }) =>
        api("counterparties.list", { query: { kind }, signal }),
    });
    const createWhere = useMutation({
      mutationFn: (name: string) =>
        api("counterparties.create", { body: { kind, name } }),
      onSuccess: (cp) => {
        dispatch({ type: "setWhere", id: cp.id, name: cp.name });
        void queryClient.invalidateQueries({ queryKey: ["counterparties"] });
      },
      onError: (error) => setSummary(formErrorMessage(error)),
    });

    // Late price: a picked result without prices is fetched; the reducer ignores answers for an older pick.
    useCardPriceSync({
      loadingCardId: state.priceLoading ? state.selected?.id : undefined,
      pickSeq: state.pickSeq,
      previewCardId,
      dispatch,
      onPriceStatus: setPriceStatus,
    });

    // Stock for the oversell warning and the estimated profit (local data, no quota).
    const productKey = normalizeKey(
      displayName(state.name.trim(), state.variant),
    );
    const stock = useQuery({
      queryKey: ["inventory", "lookup", productKey],
      queryFn: ({ signal }) =>
        api("inventory.list", {
          query: { q: state.name.trim(), pageSize: 20 },
          signal,
        }),
      enabled: state.name.trim().length >= 2,
      staleTime: 10_000,
    });
    const stockRow =
      stock.data?.find((r) => normalizeKey(r.name) === productKey) ?? null;

    const { total, vsMarket, estProfit, oversell } = computeTradeMetrics(
      state,
      isBuy,
      stockRow,
    );

    const save = useMutation({
      mutationFn: (body: CreateTransactionRequestInput) =>
        amendId
          ? api("transactions.amend", { params: { id: amendId }, body })
          : api("transactions.create", { body }),
      onSuccess: (result) => {
        void queryClient.invalidateQueries({ queryKey: ["transactions"] });
        void queryClient.invalidateQueries({ queryKey: ["inventory"] });
        void queryClient.invalidateQueries({ queryKey: ["dashboard"] });
        void queryClient.invalidateQueries({ queryKey: ["products"] });
        const another = addAnother.current;
        if (another) {
          dispatch({ type: "resetAfterSave" });
          setErrors({});
          setSummary(null);
          setPriceStatus(null);
          refs.search.current?.focus();
        }
        onSaved(result, another);
      },
      onError: (error) => {
        setErrors(mapServerFieldErrors(error));
        setSummary(formErrorMessage(error));
      },
    });

    const submit = (another: boolean) => {
      if (save.isPending) return;
      addAnother.current = another;
      const outcome = validateAndBuildTradeBody(state, isBuy);
      if (!outcome.ok) {
        setErrors(outcome.errors);
        setSummary(outcome.summary);
        const first = FIELD_ORDER.find((k) => outcome.errors[k]);
        if (first) refs[first].current?.focus();
        return;
      }
      setErrors({});
      setSummary(null);
      save.mutate(outcome.body);
    };

    useHotkeys(
      {
        "mod+enter": () => submit(false),
        "mod+shift+enter": () => submit(true),
      },
      { allowInInput: true, allowInLayer: true },
    );

    const onSubmit = (event: FormEvent) => {
      event.preventDefault();
      submit(false);
    };

    const pickCard = (card: Card) => {
      setPriceStatus(null);
      dispatch({ type: "pick", card });
    };

    const selected = state.selected;
    const whereOptions = (where.data ?? []).map((c) => ({
      value: c.id,
      label: c.name,
    }));

    return (
      <form
        onSubmit={onSubmit}
        noValidate
        aria-busy={save.isPending}
        className="flex min-h-full flex-1 flex-col"
        aria-label={isBuy ? "New buy" : "New sell"}
      >
        <div className="flex flex-col gap-4 p-4">
          <SegmentedControl
            label="Transaction type"
            value={state.type}
            onValueChange={(t) => {
              dispatch({ type: "setType", tradeType: t });
              onTypeChange?.(t);
            }}
            options={[
              { value: "buy", label: "Buy", tone: "buy" },
              { value: "sell", label: "Sell", tone: "sell" },
            ]}
            className="self-start"
          />
          <ProductSearch
            ref={refs.search}
            onPickCard={pickCard}
            onPickProduct={(product) =>
              dispatch({ type: "pickCatalog", product })
            }
            selectedCardId={selected?.id}
            statusOverride={priceStatus}
          />
          <TradeCardPreview selected={selected} />

          <div className="grid gap-4 sm:grid-cols-2">
            <Field
              label="Set"
              required
              error={errors.set}
              className="sm:col-span-2"
            >
              <Combobox
                ref={refs.set}
                value={state.set}
                onChange={(value) =>
                  dispatch({ type: "setField", field: "set", value })
                }
                options={setOptions}
                creatable
                placeholder="Choose or type a set"
                searchPlaceholder="Search sets…"
                loading={sets.isPending}
                footer={
                  sets.error ? (
                    <p className="border-t px-3 py-2 text-xs text-destructive">
                      Set list unavailable: {pokewalletErrorMessage(sets.error)}
                    </p>
                  ) : null
                }
              />
            </Field>
            <Field
              label="Product name"
              required
              error={errors.name}
              className="sm:col-span-2"
              hint={
                !isBuy && stockRow ? stockRow.inStock + " in stock" : undefined
              }
            >
              <Input
                ref={refs.name}
                value={state.name}
                maxLength={200}
                onChange={(e) =>
                  dispatch({ type: "setName", text: e.target.value })
                }
                autoComplete="off"
              />
            </Field>
            <Field label="Variant">
              <NativeSelect
                value={state.variant}
                onChange={(e) =>
                  dispatch({
                    type: "setVariant",
                    variant: e.target.value as Variant,
                  })
                }
              >
                {VARIANTS.map((v) => (
                  <option key={v}>{v}</option>
                ))}
              </NativeSelect>
            </Field>
            <Field label="Qty" required error={errors.qty}>
              <QtyInput
                ref={refs.qty}
                value={state.qty}
                onValueChange={(value) =>
                  dispatch({ type: "setField", field: "qty", value })
                }
              />
            </Field>
            <Field
              id="trade-price"
              label={isBuy ? "Price/Item" : "Sell price/Unit"}
              required
              error={errors.price}
            >
              <MoneyInput
                ref={refs.price}
                value={state.price}
                onValueChange={(value) =>
                  dispatch({ type: "setField", field: "price", value })
                }
              />
            </Field>
            <Field label="Market price" error={errors.market}>
              <MoneyInput
                ref={refs.market}
                value={state.market}
                onValueChange={(text) => dispatch({ type: "setMarket", text })}
              />
            </Field>
            <Field label={isBuy ? "Where (Supplier)" : "Customer / Platform"}>
              <Combobox
                value={state.whereId}
                displayValue={state.whereId ? undefined : state.whereName}
                onChange={(_value, option) => {
                  if (option)
                    dispatch({
                      type: "setWhere",
                      id: option.value,
                      name: option.label,
                    });
                }}
                options={whereOptions}
                creatable={canCreateWhere}
                onCreate={(text) => createWhere.mutate(text)}
                placeholder={
                  isBuy ? "Choose a supplier" : "Choose a customer or platform"
                }
                emptyText="No matches."
              />
            </Field>
            <Field label="Date" error={errors.date}>
              <Input
                ref={refs.date}
                type="date"
                value={state.date}
                onChange={(e) =>
                  dispatch({
                    type: "setField",
                    field: "date",
                    value: e.target.value,
                  })
                }
              />
            </Field>
            <Field label="Note" error={errors.note} className="sm:col-span-2">
              <Textarea
                ref={refs.note}
                rows={2}
                maxLength={1000}
                value={state.note}
                onChange={(e) =>
                  dispatch({
                    type: "setField",
                    field: "note",
                    value: e.target.value,
                  })
                }
              />
            </Field>
          </div>
          {oversell !== null ? (
            <output className="block rounded-md bg-warning-soft px-3 py-2 text-sm text-warning">
              Only {oversell} in stock. Inventory will go negative.
            </output>
          ) : null}
        </div>

        <TradeFormFooter
          isBuy={isBuy}
          total={total}
          vsMarket={vsMarket}
          estProfit={estProfit}
          summary={summary}
          isPending={save.isPending}
          addAnother={addAnother.current}
          onSaveAndAddAnother={() => submit(true)}
        />
      </form>
    );
  },
);
