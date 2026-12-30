import { X } from "lucide-react";
import { useState } from "react";
import {
  Popover,
  PopoverClose,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";

/** "About these prices": Esc and × return focus to the ? button (Radix restores focus to the trigger). */
export function PriceExplainerPopover() {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        aria-label="About these prices"
        className="relative inline-flex size-6 items-center justify-center rounded-full border border-input text-xs font-semibold text-muted-foreground after:absolute after:-inset-2 after:content-[''] hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
      >
        ?
      </PopoverTrigger>
      <PopoverContent
        role="dialog"
        aria-label="About these prices"
        className="w-80"
      >
        <div className="flex items-start justify-between gap-2">
          <h3 className="text-base font-semibold">About these prices</h3>
          <PopoverClose
            aria-label="Close"
            className="-mr-2 -mt-2 inline-flex size-8 items-center justify-center rounded-md text-muted-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <X className="size-4" aria-hidden />
          </PopoverClose>
        </div>
        <dl className="mt-2 grid gap-2 text-sm">
          <div>
            <dt className="font-medium">Market</dt>
            <dd className="text-muted-foreground">
              TCGplayer's market price for this printing, based on recent
              completed sales.
            </dd>
          </div>
          <div>
            <dt className="font-medium">Low · Mid · High</dt>
            <dd className="text-muted-foreground">
              The range of current listings on TCGplayer.
            </dd>
          </div>
          <div>
            <dt className="font-medium">Direct Low</dt>
            <dd className="text-muted-foreground">
              The lowest listing from a TCGplayer Direct seller.
            </dd>
          </div>
        </dl>
        <p className="mt-3 text-sm text-muted-foreground">
          Prices come from TCGplayer via{" "}
          <a
            href="https://www.pokewallet.io"
            target="_blank"
            rel="noopener noreferrer"
            className="underline underline-offset-2 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            PokéWallet
          </a>{" "}
          and refresh about once a day, so they can lag tcgplayer.com.
        </p>
        <p className="mt-2 text-sm text-muted-foreground">
          TCGplayer's product page shows a Near Mint price that is closer to
          live, so it won't match exactly.
        </p>
      </PopoverContent>
    </Popover>
  );
}
