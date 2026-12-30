import { ImageOff } from "lucide-react";
import { useEffect, useState } from "react";
import { pokewalletImageUrl } from "@/lib/api-client";
import { cn } from "@/lib/utils";

interface CardImageProps {
  cardId: string | null | undefined;
  alt: string;
  /** Tailwind width class; the height follows the 63:88 card ratio so the slot never shifts. */
  className?: string;
  /** Pixel width for the intrinsic size hint. */
  width: number;
  compact?: boolean;
}

/** Below this width "unavailable." is wider than the slot and would be cut off. */
const FULL_LABEL_MIN_WIDTH = 64;

export function CardImage({
  cardId,
  alt,
  className,
  width,
  compact,
}: CardImageProps) {
  const [state, setState] = useState<"loading" | "loaded" | "error">(
    cardId ? "loading" : "error",
  );
  useEffect(() => setState(cardId ? "loading" : "error"), [cardId]);
  const height = Math.round((width * 88) / 63);
  return (
    <div
      className={cn(
        "relative aspect-card shrink-0 overflow-hidden rounded-sm bg-skeleton",
        className,
      )}
      style={{ width }}
    >
      {state === "loading" ? (
        <div
          aria-hidden
          className="absolute inset-0 bg-skeleton motion-safe:animate-pulse"
        />
      ) : null}
      {cardId && state !== "error" ? (
        <img
          src={pokewalletImageUrl(cardId)}
          alt={alt}
          width={width}
          height={height}
          loading="lazy"
          decoding="async"
          onLoad={() => setState("loaded")}
          onError={() => setState("error")}
          className={cn(
            "absolute inset-0 size-full object-cover transition-opacity duration-base",
            state === "loaded" ? "opacity-100" : "opacity-0",
          )}
        />
      ) : null}
      {state === "error" ? (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-1 p-1 text-center text-muted-foreground">
          <ImageOff className={compact ? "size-3" : "size-5"} aria-hidden />
          {compact ? (
            <span className="sr-only">Image unavailable.</span>
          ) : (
            <span className="text-2xs">
              {width < FULL_LABEL_MIN_WIDTH ? "No image" : "Image unavailable."}
            </span>
          )}
        </div>
      ) : null}
    </div>
  );
}
