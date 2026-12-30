import {
  type CreateConversionRequestInput,
  type CreateConversionResponse,
  localIsoDay,
  MAX_CONVERSION_TARGETS,
  validateConversion,
} from "@hobbystall/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, X } from "lucide-react";
import {
  type FormEvent,
  forwardRef,
  type KeyboardEvent,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { Button } from "@/components/ui/button";
import { Combobox, type ComboboxOption } from "@/components/ui/combobox";
import { Field } from "@/components/ui/field";
import { Input, Textarea } from "@/components/ui/input";
import { MoneyInput, QtyInput } from "@/components/ui/number-inputs";
import { useDebounced } from "@/hooks/use-debounced";
import { api } from "@/lib/api-client";
import { formErrorMessage } from "@/lib/errors";
import { formatMoney, moneyInputText, parseMoneyInput } from "@/lib/format";
import { useHotkeys } from "@/lib/hotkeys";
import { cn, hasPrimaryModifier } from "@/lib/utils";

interface ProductPick {
  id: string | null;
  name: string;
}

interface Line {
  key: number;
  product: ProductPick;
  toQty: string;
  cost: string;
}

export interface ConversionFormHandle {
  isDirty: () => boolean;
}

interface ConversionFormProps {
  initialFrom?: ProductPick | null;
  onSaved: (result: CreateConversionResponse, addAnother: boolean) => void;
}

const emptyPick: ProductPick = { id: null, name: "" };
let lineKey = 1;
const newLine = (): Line => ({
  key: lineKey++,
  product: emptyPick,
  toQty: "",
  cost: "",
});

interface ProductOptionsResult {
  options: ComboboxOption[];
  meta: Map<
    string,
    {
      inStock?: number;
      avgBuyCost?: number;
      marketPrice?: number | null;
      name: string;
    }
  >;
  setSearch: (q: string) => void;
  loading: boolean;
}

/** Catalog products for a combobox; stock and cost come from the inventory list (local, no quota). */
function useProductOptions(): ProductOptionsResult {
  const [search, setSearch] = useState("");
  const q = useDebounced(search.trim(), 200);
  const products = useQuery({
    queryKey: ["products", "options", q],
    queryFn: ({ signal }) =>
      api("products.list", {
        query: { q: q || undefined, pageSize: 30 },
        signal,
      }),
  });
  const stock = useQuery({
    queryKey: ["inventory", "options", q],
    queryFn: ({ signal }) =>
      api("inventory.list", {
        query: { q: q || undefined, pageSize: 100 },
        signal,
      }),
  });
  const byId = new Map((stock.data ?? []).map((r) => [r.productId, r]));
  const meta = new Map<
    string,
    {
      inStock?: number;
      avgBuyCost?: number;
      marketPrice?: number | null;
      name: string;
    }
  >();
  const options: ComboboxOption[] = (products.data ?? []).map((p) => {
    const row = byId.get(p.id);
    meta.set(p.id, {
      inStock: row?.inStock,
      avgBuyCost: row?.avgBuyCost,
      marketPrice: p.marketPrice,
      name: p.displayName,
    });
    return {
      value: p.id,
      label: p.displayName,
      meta: row ? row.inStock + " in stock" : undefined,
    };
  });
  return { options, meta, setSearch, loading: products.isPending };
}

function validateAndBuildConversionBody(args: {
  date: string;
  from: ProductPick;
  fromQty: string;
  note: string;
  lines: Line[];
}):
  | { ok: true; body: CreateConversionRequestInput }
  | { ok: false; message: string } {
  if (!(args.from.name.trim() && args.fromQty.trim())) {
    return { ok: false, message: "Please fill in the Source Product details!" };
  }
  const filled = args.lines.filter(
    (l) => l.product.name.trim() && l.toQty.trim(),
  );
  if (!filled.length) {
    return { ok: false, message: "Please enter at least 1 Target Product!" };
  }
  try {
    const valid = validateConversion({
      date: args.date,
      fromProduct: args.from.name,
      fromQty: args.fromQty.trim(),
      note: args.note,
      targets: filled.map((l) => ({
        toProduct: l.product.name,
        toQty: l.toQty.trim(),
        costTransferred: l.cost.replace(/[$,\s]/g, ""),
      })),
    });
    if (!Number.isInteger(valid.fromQty)) {
      return {
        ok: false,
        message: "Error: From quantity must be a whole number.",
      };
    }
    const fractional = valid.targets.findIndex(
      (t) => !Number.isInteger(t.toQty),
    );
    if (fractional !== -1) {
      return {
        ok: false,
        message: `Error: Target ${fractional + 1} quantity must be a whole number.`,
      };
    }
    return {
      ok: true,
      body: {
        date: valid.date || null,
        fromProduct: args.from.id
          ? { id: args.from.id }
          : { name: valid.fromProduct, variant: "Normal" },
        fromQty: valid.fromQty,
        note: valid.note,
        targets: valid.targets.map((t, i) => {
          const id = filled[i]?.product.id;
          return {
            product: id ? { id } : { name: t.toProduct, variant: "Normal" },
            toQty: t.toQty,
            costTransferred: t.costTransferred,
          };
        }),
      },
    };
  } catch (error) {
    return {
      ok: false,
      message: `Error: ${error instanceof Error ? error.message : "Invalid conversion."}`,
    };
  }
}

function ConversionTargetRow({
  line,
  index,
  targetOptions,
  onRegisterRef,
  onPick,
  onUpdate,
  onRemove,
  onKeyDown,
}: {
  line: Line;
  index: number;
  targetOptions: ProductOptionsResult;
  onRegisterRef: (node: HTMLButtonElement | null) => void;
  onPick: (value: string, option: ComboboxOption | null) => void;
  onUpdate: (patch: Partial<Line>) => void;
  onRemove: () => void;
  onKeyDown: (event: KeyboardEvent) => void;
}) {
  const n = index + 1;
  const qty = Number(line.toQty);
  const cost = parseMoneyInput(line.cost) ?? 0;
  const unit = qty > 0 ? cost / qty : null;
  return (
    <li
      onKeyDown={onKeyDown}
      className="grid grid-cols-2 gap-2 rounded-lg border p-3 md:grid-cols-[1fr_6rem_8rem_6rem_2.5rem] md:items-end md:rounded-none md:border-0 md:p-0"
    >
      <Field
        label={`Target ${n} product`}
        className="col-span-2 md:col-span-1 [&_label]:md:sr-only"
      >
        <Combobox
          ref={onRegisterRef}
          id={`target-${line.key}-product`}
          value={line.product.id ?? line.product.name}
          displayValue={line.product.name}
          onChange={onPick}
          options={targetOptions.options}
          onSearchChange={targetOptions.setSearch}
          creatable
          placeholder="Choose or add a product"
          searchPlaceholder="Search catalog…"
        />
      </Field>
      <Field label={`Target ${n} qty`} className="[&_label]:md:sr-only">
        <Input
          inputMode="numeric"
          value={line.toQty}
          onChange={(e) => onUpdate({ toQty: e.target.value })}
          className="tabular text-right"
        />
      </Field>
      <Field label={`Target ${n} cost`} className="[&_label]:md:sr-only">
        <MoneyInput
          value={line.cost}
          onValueChange={(nextCost) => onUpdate({ cost: nextCost })}
          placeholder="0.00"
        />
      </Field>
      <p className="tabular flex h-10 items-center justify-end text-sm text-muted-foreground">
        <span className="mr-auto md:sr-only">Unit cost</span>
        {formatMoney(unit)}
      </p>
      <div className="flex h-10 items-center justify-end">
        {index > 0 ? (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label={`Remove target ${n}`}
            onClick={onRemove}
          >
            <X aria-hidden />
          </Button>
        ) : null}
      </div>
    </li>
  );
}

function allocateByWeights(
  sourceCost: number,
  weights: number[],
): number[] | null {
  const sum = weights.reduce((a, b) => a + b, 0);
  if (sum <= 0) return null;
  let remaining = Math.round(sourceCost * 100);
  return weights.map((w, i) => {
    if (i === weights.length - 1) return remaining;
    const c = Math.round((sourceCost * 100 * w) / sum);
    remaining -= c;
    return c;
  });
}

function pickProduct(
  options: ProductOptionsResult,
  value: string,
  option: ComboboxOption | null,
): ProductPick {
  if (!option) return { id: null, name: value };
  return {
    id: option.value,
    name: options.meta.get(option.value)?.name ?? option.label,
  };
}

function computeMarketWeights(
  lines: Line[],
  meta: ProductOptionsResult["meta"],
): (number | null)[] {
  return lines.map((l) => {
    const price = l.product.id ? meta.get(l.product.id)?.marketPrice : null;
    return typeof price === "number" ? price * (Number(l.toQty) || 0) : null;
  });
}

function computeSourceCost(
  avgBuyCost: number | null,
  fromQty: string,
): number | null {
  const fromQtyNum = Number(fromQty);
  if (avgBuyCost === null || !Number.isFinite(fromQtyNum) || fromQtyNum <= 0) {
    return null;
  }
  return Math.round(fromQtyNum * avgBuyCost * 100) / 100;
}

function ConversionAllocationSummary({
  allocated,
  sourceCost,
  diff,
  canSplitByMarket,
  onSplitEvenly,
  onSplitByMarket,
}: {
  allocated: number;
  sourceCost: number | null;
  diff: number;
  canSplitByMarket: boolean;
  onSplitEvenly: () => void;
  onSplitByMarket: () => void;
}) {
  return (
    <section
      aria-label="Allocation summary"
      className="flex flex-col gap-2 rounded-lg bg-subtle p-3"
    >
      <p aria-live="polite" className="tabular text-sm">
        Allocated{" "}
        <span className="font-semibold">{formatMoney(allocated)}</span> of{" "}
        {formatMoney(sourceCost)} source cost
      </p>
      {sourceCost !== null && diff !== 0 ? (
        <p className="text-sm text-warning">
          Allocated cost differs from the source cost basis by{" "}
          {formatMoney(Math.abs(diff))}.
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={sourceCost === null}
          onClick={onSplitEvenly}
        >
          Split evenly
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={!canSplitByMarket}
          title={
            canSplitByMarket
              ? undefined
              : "Every target needs a catalog market price and a quantity."
          }
          onClick={onSplitByMarket}
        >
          Split by market value
        </Button>
      </div>
    </section>
  );
}

function ConversionFormFooter({
  message,
  isPending,
  addAnother,
  onSaveAndAddAnother,
}: {
  message: string | null;
  isPending: boolean;
  addAnother: boolean;
  onSaveAndAddAnother: () => void;
}) {
  return (
    <div className="sticky bottom-0 mt-auto flex flex-col gap-2 border-t bg-background px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
      <p
        role="alert"
        className={cn("min-h-5 text-sm", message ? "text-destructive" : null)}
      >
        {message}
      </p>
      <div className="flex flex-wrap gap-2">
        <Button
          type="submit"
          variant="convert"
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

export const ConversionForm = forwardRef<
  ConversionFormHandle,
  ConversionFormProps
>(function ConversionForm({ initialFrom, onSaved }, ref) {
  const queryClient = useQueryClient();
  const [date, setDate] = useState(() => localIsoDay(new Date()));
  const [from, setFrom] = useState<ProductPick>(initialFrom ?? emptyPick);
  const [fromQty, setFromQty] = useState("1");
  const [note, setNote] = useState("");
  const [lines, setLines] = useState<Line[]>(() => [newLine()]);
  const [message, setMessage] = useState<string | null>(null);
  const [focusLine, setFocusLine] = useState<number | null>(null);
  const productRefs = useRef(new Map<number, HTMLButtonElement>());
  const addAnother = useRef(false);
  const fromOptions = useProductOptions();
  const targetOptions = useProductOptions();

  useImperativeHandle(ref, () => ({
    isDirty: () =>
      !!(from.name && from !== initialFrom) ||
      !!note ||
      lines.some((l) => l.product.name || l.toQty || l.cost),
  }));

  useLayoutEffect(() => {
    if (focusLine === null) return;
    productRefs.current.get(focusLine)?.focus();
    setFocusLine(null);
  }, [focusLine]);

  const fromDetail = useQuery({
    queryKey: ["inventory", "detail", from.id],
    queryFn: ({ signal }) =>
      api("inventory.get", { params: { productId: from.id! }, signal }),
    enabled: !!from.id,
  });
  const avgBuyCost =
    fromDetail.data?.row?.avgBuyCost ??
    fromOptions.meta.get(from.id ?? "")?.avgBuyCost ??
    null;
  const inStock =
    fromDetail.data?.row?.inStock ??
    fromOptions.meta.get(from.id ?? "")?.inStock;
  const sourceCost = computeSourceCost(avgBuyCost, fromQty);
  const allocated = lines.reduce(
    (s, l) => s + (parseMoneyInput(l.cost) ?? 0),
    0,
  );
  const diff =
    sourceCost !== null ? Math.round((allocated - sourceCost) * 100) / 100 : 0;

  const updateLine = (key: number, patch: Partial<Line>) =>
    setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const addLine = () => {
    if (lines.length >= MAX_CONVERSION_TARGETS) return;
    const line = newLine();
    setLines((ls) => [...ls, line]);
    setFocusLine(line.key);
  };
  const removeLine = (index: number) => {
    const previous = lines[index - 1];
    setLines((ls) => ls.filter((_, i) => i !== index));
    if (previous) setFocusLine(previous.key);
  };

  const split = (weights: number[]) => {
    if (sourceCost === null) return;
    const cents = allocateByWeights(sourceCost, weights);
    if (!cents) return;
    setLines((ls) =>
      ls.map((l, i) => ({ ...l, cost: moneyInputText((cents[i] ?? 0) / 100) })),
    );
  };
  const marketWeights = computeMarketWeights(lines, targetOptions.meta);
  const canSplitByMarket =
    sourceCost !== null && marketWeights.every((w) => w !== null && w > 0);

  const save = useMutation({
    mutationFn: (body: CreateConversionRequestInput) =>
      api("conversions.create", { body }),
    onSuccess: (result) => {
      void queryClient.invalidateQueries({ queryKey: ["conversions"] });
      void queryClient.invalidateQueries({ queryKey: ["inventory"] });
      void queryClient.invalidateQueries({ queryKey: ["dashboard"] });
      void queryClient.invalidateQueries({ queryKey: ["products"] });
      const another = addAnother.current;
      if (another) {
        setFrom(emptyPick);
        setFromQty("1");
        setNote("");
        setLines([newLine()]);
        setMessage(null);
      }
      onSaved(result, another);
    },
    onError: (error) => setMessage(formErrorMessage(error)),
  });

  const submit = (another: boolean) => {
    if (save.isPending) return;
    addAnother.current = another;
    const outcome = validateAndBuildConversionBody({
      date,
      from,
      fromQty,
      note,
      lines,
    });
    if (!outcome.ok) {
      setMessage(outcome.message);
      return;
    }
    setMessage(null);
    save.mutate(outcome.body);
  };

  useHotkeys(
    { "mod+enter": () => submit(false), "mod+shift+enter": () => submit(true) },
    { allowInInput: true, allowInLayer: true },
  );

  const onLastLineKeyDown = (event: KeyboardEvent, index: number) => {
    if (
      index === lines.length - 1 &&
      event.key === "Enter" &&
      hasPrimaryModifier(event) &&
      !event.shiftKey
    ) {
      event.preventDefault();
      event.stopPropagation();
      addLine();
    }
  };

  return (
    <form
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        submit(false);
      }}
      noValidate
      aria-busy={save.isPending}
      aria-label="New conversion"
      className="flex min-h-full flex-1 flex-col"
    >
      <div className="flex flex-col gap-5 p-4">
        <Field label="Date" className="max-w-48">
          <Input
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
          />
        </Field>
        <fieldset className="flex flex-col gap-3 rounded-lg border p-3">
          <legend className="px-1 text-sm font-semibold">From</legend>
          <div className="grid gap-3 sm:grid-cols-[1fr_8rem]">
            <Field
              label="Source product"
              required
              hint={inStock !== undefined ? inStock + " in stock" : undefined}
            >
              <Combobox
                id="conversion-from"
                value={from.id ?? from.name}
                displayValue={from.name}
                onChange={(value, option) =>
                  setFrom(pickProduct(fromOptions, value, option))
                }
                options={fromOptions.options}
                onSearchChange={fromOptions.setSearch}
                loading={fromOptions.loading}
                placeholder="Choose a product"
                searchPlaceholder="Search catalog…"
              />
            </Field>
            <Field label="From qty" required>
              <QtyInput value={fromQty} onValueChange={setFromQty} />
            </Field>
          </div>
          <p className="tabular text-sm text-muted-foreground">
            Source cost basis: {fromQty || "0"} × {formatMoney(avgBuyCost)} ={" "}
            <span className="font-semibold text-foreground">
              {formatMoney(sourceCost)}
            </span>
          </p>
        </fieldset>

        <fieldset className="flex flex-col gap-3">
          <legend className="text-sm font-semibold">To</legend>
          <div
            className="hidden grid-cols-[1fr_6rem_8rem_6rem_2.5rem] gap-2 px-1 text-xs font-semibold text-muted-foreground md:grid"
            aria-hidden
          >
            <span>Product</span>
            <span>To qty</span>
            <span>Cost transferred</span>
            <span className="text-right">Unit cost</span>
            <span />
          </div>
          <ol className="flex flex-col gap-2" aria-label="Target products">
            {lines.map((line, index) => (
              <ConversionTargetRow
                key={line.key}
                line={line}
                index={index}
                targetOptions={targetOptions}
                onRegisterRef={(node) => {
                  if (node) productRefs.current.set(line.key, node);
                  else productRefs.current.delete(line.key);
                }}
                onPick={(value, option) =>
                  updateLine(line.key, {
                    product: pickProduct(targetOptions, value, option),
                  })
                }
                onUpdate={(patch) => updateLine(line.key, patch)}
                onRemove={() => removeLine(index)}
                onKeyDown={(e) => onLastLineKeyDown(e, index)}
              />
            ))}
          </ol>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={addLine}
              disabled={lines.length >= MAX_CONVERSION_TARGETS}
            >
              <Plus aria-hidden /> Add target
            </Button>
            <span className="text-xs text-muted-foreground">
              {lines.length} of {MAX_CONVERSION_TARGETS}
            </span>
          </div>
        </fieldset>

        <ConversionAllocationSummary
          allocated={allocated}
          sourceCost={sourceCost}
          diff={diff}
          canSplitByMarket={canSplitByMarket}
          onSplitEvenly={() => split(lines.map(() => 1))}
          onSplitByMarket={() => split(marketWeights.map((w) => w ?? 0))}
        />

        <Field label="Note">
          <Textarea
            rows={2}
            maxLength={1000}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Opening box, splitting packs…"
          />
        </Field>
      </div>
      <ConversionFormFooter
        message={message}
        isPending={save.isPending}
        addAnother={addAnother.current}
        onSaveAndAddAnother={() => submit(true)}
      />
    </form>
  );
});
