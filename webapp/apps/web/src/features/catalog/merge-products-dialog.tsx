import {
  type Card,
  MAX_MERGE_GROUP_PRODUCTS,
  MAX_TEXT_LENGTH,
  marketPriceForVariant,
  onlyPricedVariant,
  type Product,
  type ProductMergeGroupFinal,
  type ProductMergeGroupPreview,
  VARIANTS,
  type Variant,
} from "@hobbystall/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, X } from "lucide-react";
import { useState } from "react";
import { ProductSearch } from "@/components/product-search/product-search";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { toast } from "@/components/ui/toast";
import { useDebounced } from "@/hooks/use-debounced";
import { api } from "@/lib/api-client";
import { errorMessage } from "@/lib/errors";
import {
  hasMixedVariants,
  MIN_MERGE_PRODUCTS,
  mergeBlockReason,
} from "./merge-selection";

type Source = "pokewallet" | "manual";
type MergeProductsDialogProps = {
  /** Products to merge; null closes the dialog. */
  products: Product[] | null;
  onClose: () => void;
  onMerged: (product: Product) => void;
};

const SEARCH_RESULTS = 8;

function history(
  row: Pick<
    ProductMergeGroupPreview["products"][number],
    "transactionCount" | "conversionInputCount" | "conversionOutputCount"
  >,
): string {
  const conversions = row.conversionInputCount + row.conversionOutputCount;
  return `${row.transactionCount} transaction${row.transactionCount === 1 ? "" : "s"}, ${conversions} conversion${conversions === 1 ? "" : "s"}`;
}

/** Merges two or more catalog products into one Final Product: a PokeWallet card, or a name and set typed by hand. */
export function MergeProductsDialog(props: MergeProductsDialogProps) {
  // Remount per opening so the form starts from the current selection.
  return (
    <MergeDialog
      key={props.products?.map((product) => product.id).join(",") ?? "closed"}
      {...props}
    />
  );
}

function resolveVariantHint(args: {
  isFetching: boolean;
  pricedCard: Card | null;
  variant: Variant | null;
  cardVariant: Variant | null;
  chosenVariant: Variant | null;
}): string {
  if (args.isFetching) return "Checking this card's prices…";
  if (
    args.pricedCard &&
    args.variant &&
    marketPriceForVariant(args.pricedCard, args.variant) === null
  ) {
    return `This card has no ${args.variant} price, so the market price will be empty.`;
  }
  if (args.cardVariant && !args.chosenVariant) {
    return `Set from the card, which only has a ${args.cardVariant} price. You can change it.`;
  }
  return "These products have different variants. Choose the one the merged product keeps.";
}

function buildFinalSpec(args: {
  source: Source;
  card: Card | null;
  name: string;
  finalSet: string;
  mixedVariants: boolean;
  variant: Variant | null;
}): { final: ProductMergeGroupFinal | null; missing: string | null } {
  const finalVariant =
    args.mixedVariants && args.variant ? { variant: args.variant } : {};
  let final: ProductMergeGroupFinal | null = null;
  if (args.source === "pokewallet") {
    final = args.card
      ? { source: "pokewallet", cardId: args.card.id, ...finalVariant }
      : null;
  } else if (args.name.trim()) {
    final = {
      source: "manual",
      name: args.name.trim(),
      setName: args.finalSet.trim() || null,
      ...finalVariant,
    };
  }
  if (!final) {
    return {
      final: null,
      missing:
        args.source === "pokewallet"
          ? "Pick the PokeWallet card for the final product."
          : "Enter the final product name.",
    };
  }
  return {
    final,
    missing:
      args.mixedVariants && !args.variant ? "Choose the final variant." : null,
  };
}

function MergeReviewStep({
  review,
  mixedVariants,
  busy,
  isMerging,
  onBack,
  onMerge,
}: {
  review: {
    request: { productIds: string[]; final: ProductMergeGroupFinal };
    preview: ProductMergeGroupPreview;
  };
  mixedVariants: boolean;
  busy: boolean;
  isMerging: boolean;
  onBack: () => void;
  onMerge: () => void;
}) {
  return (
    <section aria-label="Review merge" className="flex flex-col gap-3 text-sm">
      <div className="rounded-md border p-3">
        <p className="text-muted-foreground">Final product</p>
        <p className="text-base font-medium [overflow-wrap:anywhere]">
          {review.preview.finalDisplayName}
        </p>
        <p className="text-muted-foreground">
          {mixedVariants ? `${review.preview.variant} · ` : ""}
          {review.preview.finalSetName ?? "No set"}
          {review.request.final.source === "manual"
            ? " · Not on PokeWallet"
            : " · Linked to PokeWallet"}
        </p>
      </div>
      <ul className="flex flex-col divide-y rounded-md border">
        {review.preview.products.map((row) => (
          <li
            key={row.productId}
            className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 px-3 py-2"
          >
            <span className="min-w-0 font-medium [overflow-wrap:anywhere]">
              {row.displayName}
            </span>
            <span className="text-muted-foreground">
              {history(row)}
              {row.productId === review.preview.survivorProductId
                ? " · keeps its record"
                : ""}
            </span>
          </li>
        ))}
      </ul>
      {review.preview.warnings.length ? (
        <output className="block rounded-md border border-warning/40 bg-warning-soft p-3">
          <ul className="list-inside list-disc">
            {review.preview.warnings.map((warning) => (
              <li key={warning}>{warning}</li>
            ))}
          </ul>
        </output>
      ) : null}
      <p className="text-muted-foreground">
        You can undo this merge from the product's history.
      </p>
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="outline" disabled={busy} onClick={onBack}>
          Back
        </Button>
        <Button disabled={busy} onClick={onMerge}>
          {isMerging
            ? "Merging…"
            : `Merge ${review.request.productIds.length} products`}
        </Button>
      </div>
    </section>
  );
}

function MergeItemsSection({
  items,
  mixedVariants,
  search,
  q,
  addable,
  showNoMatches,
  onSearchChange,
  onRemoveItem,
  onAddItem,
}: {
  items: Product[];
  mixedVariants: boolean;
  search: string;
  q: string;
  addable: Product[];
  showNoMatches: boolean;
  onSearchChange: (value: string) => void;
  onRemoveItem: (id: string) => void;
  onAddItem: (product: Product) => void;
}) {
  return (
    <section
      aria-labelledby="merge-products-heading"
      className="flex flex-col gap-2"
    >
      <h3 id="merge-products-heading" className="text-sm font-medium">
        Products to merge ({items.length})
      </h3>
      <ul className="flex flex-col divide-y rounded-md border">
        {items.map((item) => (
          <li
            key={item.id}
            className="flex min-h-11 items-center justify-between gap-2 px-3 py-1.5 text-sm"
          >
            <span className="min-w-0">
              <span className="block truncate font-medium">
                {item.displayName}
              </span>
              <span className="block truncate text-xs text-muted-foreground">
                {[
                  mixedVariants ? item.variant : null,
                  item.setName,
                  item.kind === "card" ? "Card" : "Sealed",
                  item.pokewalletCardId ? "Linked to PokeWallet" : null,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
            </span>
            <Button
              variant="ghost"
              size="icon-sm"
              className="shrink-0 coarse:size-11"
              aria-label={`Remove ${item.displayName}`}
              disabled={items.length <= MIN_MERGE_PRODUCTS}
              onClick={() => onRemoveItem(item.id)}
            >
              <X aria-hidden />
            </Button>
          </li>
        ))}
      </ul>
      {items.length < MAX_MERGE_GROUP_PRODUCTS ? (
        <div className="flex flex-col gap-1">
          <Field label="Add a product that isn't on this page">
            <Input
              type="search"
              value={search}
              maxLength={200}
              placeholder="Search the catalog"
              onChange={(event) => onSearchChange(event.target.value)}
            />
          </Field>
          {q.length >= 2 ? (
            <ul aria-label="Catalog matches" className="flex flex-col">
              {addable.map((product) => (
                <li key={product.id}>
                  <button
                    type="button"
                    className="flex min-h-11 w-full items-center gap-2 rounded-md px-3 py-1.5 text-left text-sm hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    onClick={() => onAddItem(product)}
                  >
                    <Plus aria-hidden className="size-4 shrink-0" />
                    <span className="truncate">
                      Add {product.displayName}
                      {product.setName ? ` · ${product.setName}` : ""}
                    </span>
                  </button>
                </li>
              ))}
              {showNoMatches ? (
                <li className="px-3 py-1.5 text-sm text-muted-foreground">
                  No other products match.
                </li>
              ) : null}
            </ul>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

function MergeFinalSection({
  source,
  card,
  name,
  finalSet,
  mixedVariants,
  variant,
  variantHint,
  onSourceChange,
  onPickCard,
  onNameChange,
  onSetChange,
  onVariantChange,
}: {
  source: Source;
  card: Card | null;
  name: string;
  finalSet: string;
  mixedVariants: boolean;
  variant: Variant | null;
  variantHint: string;
  onSourceChange: (value: Source) => void;
  onPickCard: (card: Card) => void;
  onNameChange: (value: string) => void;
  onSetChange: (value: string) => void;
  onVariantChange: (value: Variant) => void;
}) {
  return (
    <section
      aria-labelledby="merge-final-heading"
      className="flex flex-col gap-2"
    >
      <h3 id="merge-final-heading" className="text-sm font-medium">
        Final product
      </h3>
      <SegmentedControl
        label="Where the final product's details come from"
        value={source}
        onValueChange={onSourceChange}
        options={[
          { value: "pokewallet", label: "On PokeWallet" },
          { value: "manual", label: "Not on PokeWallet" },
        ]}
      />
      {source === "pokewallet" ? (
        <div className="flex flex-col gap-2">
          <ProductSearch
            id="merge-card-search"
            selectedCardId={card?.id ?? null}
            onPickCard={onPickCard}
          />
          {card ? (
            <p className="rounded-md border p-3 text-sm">
              <span className="font-medium">{card.name}</span> ·{" "}
              {[card.setName, card.number].filter(Boolean).join(" · ")}
            </p>
          ) : null}
        </div>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Product name" required>
            <Input
              value={name}
              maxLength={MAX_TEXT_LENGTH}
              onChange={(event) => onNameChange(event.target.value)}
            />
          </Field>
          <Field label="Set">
            <Input
              value={finalSet}
              maxLength={MAX_TEXT_LENGTH}
              onChange={(event) => onSetChange(event.target.value)}
            />
          </Field>
        </div>
      )}
      {mixedVariants ? (
        <Field label="Final variant" required hint={variantHint}>
          <NativeSelect
            value={variant ?? ""}
            onChange={(event) => onVariantChange(event.target.value as Variant)}
          >
            <option value="" disabled>
              Choose a variant
            </option>
            {VARIANTS.map((option) => (
              <option key={option}>{option}</option>
            ))}
          </NativeSelect>
        </Field>
      ) : null}
    </section>
  );
}

function MergeFormFooter({
  previewError,
  blockReason,
  missing,
  isPending,
  onClose,
  onReview,
}: {
  previewError: string | null;
  blockReason: string | null;
  missing: string | null;
  isPending: boolean;
  onClose: () => void;
  onReview: () => void;
}) {
  const disabledReason = blockReason ?? missing;
  return (
    <>
      {previewError ? (
        <p
          role="alert"
          className="rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm"
        >
          {previewError}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center justify-end gap-2">
        {disabledReason ? (
          <p className="mr-auto text-sm text-muted-foreground">
            {disabledReason}
          </p>
        ) : null}
        <Button variant="outline" onClick={onClose}>
          Cancel
        </Button>
        <Button disabled={Boolean(disabledReason)} onClick={onReview}>
          {isPending ? "Checking…" : "Review merge"}
        </Button>
      </div>
    </>
  );
}

function useMergeVariantResolution(
  mixedVariants: boolean,
  source: Source,
  card: Card | null,
  chosenVariant: Variant | null,
) {
  // Search results can arrive without prices, and the prices decide whether the card settles the variant.
  const cardDetail = useQuery({
    queryKey: ["pokewallet", "card", card?.id, ""],
    queryFn: ({ signal }) =>
      api("pokewallet.card", { params: { id: card!.id }, signal }),
    enabled:
      mixedVariants && source === "pokewallet" && !!card && !card.tcgplayer,
    staleTime: 15 * 60_000,
    retry: false,
  });
  const pricedCard =
    source === "pokewallet" && card
      ? card.tcgplayer
        ? card
        : (cardDetail.data ?? null)
      : null;
  const cardVariant = onlyPricedVariant(pricedCard);
  // The user's own choice wins over the card's.
  const variant = chosenVariant ?? cardVariant;
  const variantHint = resolveVariantHint({
    isFetching: cardDetail.isFetching,
    pricedCard,
    variant,
    cardVariant,
    chosenVariant,
  });
  return { variant, variantHint };
}

function MergeDialog({
  products,
  onClose,
  onMerged,
}: MergeProductsDialogProps) {
  const queryClient = useQueryClient();
  const [items, setItems] = useState<Product[]>(products ?? []);
  const [source, setSource] = useState<Source>("pokewallet");
  const [card, setCard] = useState<Card | null>(null);
  const [name, setName] = useState(products?.[0]?.name ?? "");
  const [finalSet, setFinalSet] = useState(products?.[0]?.setName ?? "");
  const [chosenVariant, setChosenVariant] = useState<Variant | null>(null);
  const [search, setSearch] = useState("");
  const [review, setReview] = useState<{
    request: { productIds: string[]; final: ProductMergeGroupFinal };
    preview: ProductMergeGroupPreview;
  } | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const q = useDebounced(search.trim(), 200);

  const chosen = new Set(items.map((item) => item.id));
  const results = useQuery({
    queryKey: ["products", "merge-search", q],
    queryFn: ({ signal }) =>
      api("products.list", { query: { q, pageSize: SEARCH_RESULTS }, signal }),
    enabled: q.length >= 2,
    staleTime: 30_000,
  });
  const addable = (results.data ?? []).filter(
    (product) =>
      !(chosen.has(product.id) || product.archivedAt || product.mergedIntoId),
  );

  const blockReason = mergeBlockReason(items);
  const mixedVariants = hasMixedVariants(items);
  const { variant, variantHint } = useMergeVariantResolution(
    mixedVariants,
    source,
    card,
    chosenVariant,
  );
  const { final, missing } = buildFinalSpec({
    source,
    card,
    name,
    finalSet,
    mixedVariants,
    variant,
  });

  const preview = useMutation({
    mutationFn: (request: {
      productIds: string[];
      final: ProductMergeGroupFinal;
    }) => api("products.mergeGroup.preview", { body: request }),
    onMutate: () => setPreviewError(null),
    onSuccess: (result, request) => setReview({ request, preview: result }),
    onError: (error) => setPreviewError(errorMessage(error)),
  });
  const merge = useMutation({
    mutationFn: () =>
      api("products.mergeGroup", {
        body: { ...review!.request, impactHash: review!.preview.impactHash },
      }),
    onSuccess: (result) => {
      toast({
        title: `Merged ${review!.request.productIds.length} products into ${result.product.displayName}.`,
        tone: "success",
      });
      void queryClient.invalidateQueries({ queryKey: ["products"] });
      void queryClient.invalidateQueries({ queryKey: ["inventory"] });
      onMerged(result.product);
    },
    onError: (error) => {
      // A stale preview or a new conflict: go back to the form with the reason.
      setReview(null);
      setPreviewError(errorMessage(error));
    },
  });
  const busy = preview.isPending || merge.isPending;
  const changeItems = (next: Product[]) => {
    setItems(next);
    // The field hides when the variants match; a choice made before must not come back with the next different product.
    if (!hasMixedVariants(next)) setChosenVariant(null);
  };
  const edit = (change: () => void) => {
    change();
    setReview(null);
    setPreviewError(null);
  };

  return (
    <Dialog
      open={!!products}
      onOpenChange={(open) => (open || busy ? undefined : onClose())}
    >
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>Merge products into one</DialogTitle>
          <DialogDescription>
            All sales history, inventory and conversions move to one product.
            The others are archived and point to it.
          </DialogDescription>
        </DialogHeader>

        {review ? (
          <MergeReviewStep
            review={review}
            mixedVariants={mixedVariants}
            busy={busy}
            isMerging={merge.isPending}
            onBack={() => setReview(null)}
            onMerge={() => merge.mutate()}
          />
        ) : (
          <fieldset disabled={busy} className="flex min-w-0 flex-col gap-4">
            <MergeItemsSection
              items={items}
              mixedVariants={mixedVariants}
              search={search}
              q={q}
              addable={addable}
              showNoMatches={results.isSuccess && !addable.length}
              onSearchChange={setSearch}
              onRemoveItem={(id) =>
                edit(() =>
                  changeItems(items.filter((other) => other.id !== id)),
                )
              }
              onAddItem={(product) =>
                edit(() => {
                  changeItems([...items, product]);
                  setSearch("");
                })
              }
            />
            <MergeFinalSection
              source={source}
              card={card}
              name={name}
              finalSet={finalSet}
              mixedVariants={mixedVariants}
              variant={variant}
              variantHint={variantHint}
              onSourceChange={(value) => edit(() => setSource(value))}
              onPickCard={(picked) => edit(() => setCard(picked))}
              onNameChange={(value) => edit(() => setName(value))}
              onSetChange={(value) => edit(() => setFinalSet(value))}
              onVariantChange={(value) => edit(() => setChosenVariant(value))}
            />
            <MergeFormFooter
              previewError={previewError}
              blockReason={blockReason}
              missing={missing}
              isPending={preview.isPending}
              onClose={onClose}
              onReview={() =>
                final &&
                preview.mutate({
                  productIds: items.map((item) => item.id),
                  final,
                })
              }
            />
          </fieldset>
        )}
      </DialogContent>
    </Dialog>
  );
}
