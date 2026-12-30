import {
  type Card,
  directLowLine,
  formatPrice,
  MARKET_LABEL,
  priceAsOfLine,
  priceToClipboard,
  productName,
  secondaryPriceLine,
  type TcgPrice,
  variantForSubType,
} from "@hobbystall/shared";
import { ChevronDown, Copy } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useCan } from "@/components/auth/auth-provider";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { newTransactionHref, useOpenDrawer } from "@/lib/navigation";

export type CopyStatus = (message: string, tone?: "success" | "muted") => void;

/** Copies a plain price ("2.50"); on clipboard failure shows a selected read-only input to copy by hand. */
export async function copyPrice(
  value: number | null,
  onStatus: CopyStatus,
  showFallback: (text: string) => void,
): Promise<void> {
  const text = priceToClipboard(value);
  if (!text) return;
  try {
    if (!navigator.clipboard?.writeText) throw new Error("no clipboard");
    await navigator.clipboard.writeText(text);
    onStatus("Copied " + text + ".", "success");
  } catch {
    showFallback(text);
    onStatus("Press Ctrl+C (⌘C on Mac) to copy the selected price.", "muted");
  }
}

/** Product name for a card in the trade form: "Name 199/165", or the name alone for sealed products. */
export function tradeProductName(
  card: Pick<Card, "name" | "number" | "productType">,
): string {
  return productName(card);
}

export function priceHref(
  card: Card,
  price: TcgPrice,
  type: "buy" | "sell",
): string {
  return newTransactionHref({
    type,
    product: tradeProductName(card),
    set: card.setName || undefined,
    variant: variantForSubType(price.variant),
    price: price.market,
    market: price.market,
    card: card.id,
    kind: card.productType,
  });
}

interface PriceBlockProps {
  card: Card;
  price: TcgPrice;
  onStatus: CopyStatus;
}

export function PriceBlock({ card, price, onStatus }: PriceBlockProps) {
  const canEdit = useCan("editor");
  const openDrawer = useOpenDrawer();
  const [fallback, setFallback] = useState<string | null>(null);
  const fallbackRef = useRef<HTMLInputElement>(null);
  const hasMarket = price.market !== null;
  const asOf = priceAsOfLine(price);
  const buyHref = priceHref(card, price, "buy");
  const sellHref = priceHref(card, price, "sell");

  useEffect(() => {
    if (fallback !== null) {
      fallbackRef.current?.focus();
      fallbackRef.current?.select();
    }
  }, [fallback]);

  return (
    <div className="flex flex-col gap-1 rounded-lg border bg-card p-3">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <span className="text-sm font-medium text-muted-foreground">
          {price.variant}
        </span>
        <span className="text-xl font-semibold">
          <span className="mr-1 text-sm font-normal text-muted-foreground">
            {MARKET_LABEL}
          </span>
          <span className="tabular">{formatPrice(price.market, "USD")}</span>
        </span>
      </div>
      <p className="tabular text-xs text-muted-foreground">
        {secondaryPriceLine(price)}
      </p>
      <p className="tabular text-xs text-muted-foreground">
        {directLowLine(price)}
      </p>
      {asOf ? <p className="text-xs text-muted-foreground">{asOf}</p> : null}
      {hasMarket ? (
        <div className="mt-1 flex flex-wrap items-center gap-2">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => void copyPrice(price.market, onStatus, setFallback)}
            aria-label={"Copy " + price.variant + " market price"}
          >
            <Copy aria-hidden />
            Copy
          </Button>
          {canEdit ? (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="outline"
                  size="sm"
                  aria-label={"Use " + price.variant + " price"}
                >
                  Use price
                  <ChevronDown aria-hidden />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start">
                <DropdownMenuItem onSelect={() => openDrawer(buyHref)}>
                  New buy with this price
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => openDrawer(sellHref)}>
                  New sell with this price
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          ) : null}
        </div>
      ) : null}
      {fallback !== null ? (
        <input
          ref={fallbackRef}
          readOnly
          value={fallback}
          aria-label="Price to copy"
          onBlur={() => setFallback(null)}
          className="tabular mt-1 h-9 w-28 rounded-md border border-input bg-muted px-2 text-base focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        />
      ) : null}
    </div>
  );
}
