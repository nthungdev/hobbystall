import {
  type Card,
  formatPrice,
  headlinePrice,
  MARKET_LABEL,
  MISSING,
} from "@hobbystall/shared";
import { forwardRef, type KeyboardEvent, type ReactNode } from "react";
import { CardImage } from "@/components/card-image";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

interface ResultRowProps {
  card: Card;
  selected: boolean;
  /** Accordion on mobile (aria-expanded), selection on desktop (aria-pressed). */
  accordion: boolean;
  /** Show the thumbnail only once the card was opened, so browsing doesn't spend image quota. */
  showImage: boolean;
  tabIndex: number;
  detailId: string;
  onSelect: () => void;
  onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => void;
  children?: ReactNode;
}

export const ResultRow = forwardRef<HTMLButtonElement, ResultRowProps>(
  function ResultRow(
    {
      card,
      selected,
      accordion,
      showImage,
      tabIndex,
      detailId,
      onSelect,
      onKeyDown,
      children,
    },
    ref,
  ) {
    const headline = headlinePrice(card);
    const meta = [card.number, card.setName || card.setCode, card.rarity]
      .filter(Boolean)
      .join(" · ");
    return (
      <li className="border-b last:border-b-0">
        <button
          ref={ref}
          type="button"
          tabIndex={tabIndex}
          data-card-row={card.id}
          onClick={onSelect}
          onKeyDown={onKeyDown}
          {...(accordion
            ? { "aria-expanded": selected, "aria-controls": detailId }
            : { "aria-pressed": selected })}
          className={cn(
            "flex min-h-14 w-full items-center gap-3 px-3 py-2 text-left transition-colors duration-fast hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
            selected && "bg-accent hover:bg-accent",
          )}
        >
          {showImage ? (
            <CardImage
              cardId={card.id}
              alt=""
              width={40}
              compact
              className="w-10"
            />
          ) : (
            <div
              aria-hidden
              className="aspect-card w-10 shrink-0 rounded-sm bg-muted"
            />
          )}
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="flex min-w-0 items-center gap-1.5">
              <span className="truncate font-medium">
                {card.name || card.id}
              </span>
              {card.productType === "sealed" ? (
                <Badge tone="outline">Sealed</Badge>
              ) : null}
            </span>
            {meta ? (
              <span className="truncate text-xs text-muted-foreground">
                {meta}
              </span>
            ) : null}
          </span>
          <span className="shrink-0 text-right">
            {headline ? (
              <>
                <span className="mr-1 text-xs text-muted-foreground">
                  {MARKET_LABEL}
                </span>
                <span className="tabular font-semibold">
                  {formatPrice(headline.value, "USD")}
                </span>
              </>
            ) : (
              <span className="text-muted-foreground">{MISSING}</span>
            )}
          </span>
        </button>
        {accordion && selected ? (
          <div id={detailId} className="border-t bg-subtle p-3">
            {children}
          </div>
        ) : null}
      </li>
    );
  },
);
