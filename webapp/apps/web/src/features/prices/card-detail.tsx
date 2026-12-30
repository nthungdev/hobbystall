import { type Card, isSafeHttpsUrl } from "@hobbystall/shared";
import { CardImage } from "@/components/card-image";
import { type CopyStatus, PriceBlock } from "@/components/pricing/price-block";
import { PriceExplainerPopover } from "@/components/pricing/price-explainer-popover";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";

interface CardDetailProps {
  card: Card;
  loading: boolean;
  error: string | null;
  onStatus: CopyStatus;
}

export function CardDetail({
  card,
  loading,
  error,
  onStatus,
}: CardDetailProps) {
  const url = card.tcgplayer?.url;
  const prices = card.tcgplayer?.prices ?? [];
  const meta = [card.number, card.setName || card.setCode, card.rarity]
    .filter(Boolean)
    .join(" · ");
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-4 sm:flex-row">
        <CardImage
          cardId={card.id}
          alt={[card.name, card.number].filter(Boolean).join(" ")}
          width={192}
          className="w-48"
        />
        <div className="flex min-w-0 flex-col gap-1">
          <h2 className="text-lg font-semibold">
            {card.name}
            {card.productType === "sealed" ? (
              <Badge className="ml-2 align-middle" tone="outline">
                Sealed
              </Badge>
            ) : null}
          </h2>
          {meta ? (
            <p className="text-sm text-muted-foreground">{meta}</p>
          ) : null}
          {card.cardType ? (
            <p className="text-sm text-muted-foreground">{card.cardType}</p>
          ) : null}
          {url && isSafeHttpsUrl(url) ? (
            <a
              href={url}
              target="_blank"
              rel="noopener noreferrer"
              className="text-sm font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              View on TCGplayer ↗
            </a>
          ) : null}
        </div>
      </div>
      <div className="flex items-center gap-2">
        <h3 className="text-base font-semibold">TCGplayer prices (USD)</h3>
        <PriceExplainerPopover />
      </div>
      {loading ? (
        <div className="flex flex-col gap-2" aria-busy="true">
          <p className="text-sm text-muted-foreground">Loading prices…</p>
          <Skeleton className="h-28 w-full" />
        </div>
      ) : error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : prices.length ? (
        <div className="grid gap-2 xl:grid-cols-2">
          {prices.map((price) => (
            <PriceBlock
              key={price.variant}
              card={card}
              price={price}
              onStatus={onStatus}
            />
          ))}
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">No TCGplayer prices.</p>
      )}
    </div>
  );
}
