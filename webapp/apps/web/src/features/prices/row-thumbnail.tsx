import { type Card, tcgplayerThumbnailUrl } from "@hobbystall/shared";
import { useState } from "react";
import { CardImage } from "@/components/card-image";
import { useInView } from "@/hooks/use-in-view";
import { cn } from "@/lib/utils";

interface RowThumbnailProps {
  card: Card;
  /** The card was opened, so its PokeWallet image was asked for anyway. */
  opened: boolean;
  /** The thumbnails setting is on. */
  tcgplayer: boolean;
}

/** The 40×56 picture of a result row. Every state takes the same slot, so the row never shifts. */
export function RowThumbnail({ card, opened, tcgplayer }: RowThumbnailProps) {
  const src = tcgplayer ? tcgplayerThumbnailUrl(card.tcgplayer?.url) : null;
  const [failed, setFailed] = useState<string | null>(null);
  if (src && src !== failed)
    return (
      <TcgplayerThumbnail key={src} src={src} onError={() => setFailed(src)} />
    );
  // Without a picture from TCGplayer, only an opened card spends a PokeWallet request.
  if (opened)
    return (
      <CardImage cardId={card.id} alt="" width={40} compact className="w-10" />
    );
  return (
    <div
      aria-hidden
      className="aspect-card w-10 shrink-0 rounded-sm bg-muted"
    />
  );
}

/** Asks TCGplayer only once the row comes near the screen, and does not tell it which page asked. */
function TcgplayerThumbnail({
  src,
  onError,
}: {
  src: string;
  onError: () => void;
}) {
  const [ref, inView] = useInView<HTMLDivElement>("200px");
  const [loaded, setLoaded] = useState(false);
  return (
    <div
      ref={ref}
      aria-hidden
      className="relative aspect-card w-10 shrink-0 overflow-hidden rounded-sm bg-muted"
    >
      {loaded ? null : (
        <div className="absolute inset-0 bg-skeleton motion-safe:animate-pulse" />
      )}
      {inView ? (
        <img
          // Before src, so the request is already sent without a referrer.
          referrerPolicy="no-referrer"
          src={src}
          alt=""
          width={40}
          height={56}
          decoding="async"
          onLoad={() => setLoaded(true)}
          onError={onError}
          className={cn(
            "absolute inset-0 size-full object-contain transition-opacity duration-base",
            loaded ? "opacity-100" : "opacity-0",
          )}
        />
      ) : null}
    </div>
  );
}
