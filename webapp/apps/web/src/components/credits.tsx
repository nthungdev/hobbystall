import { SOURCE_URL } from "@/lib/app-name";
import { cn } from "@/lib/utils";

const linkClass =
  "rounded-sm underline underline-offset-2 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

/**
 * The data credit that PokéWallet's terms ask for, the source link that the AGPL asks for, and the trademark notice.
 * Keep all three when you change the app.
 */
export function Credits({ className }: { className?: string }) {
  return (
    <footer
      className={cn(
        "flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground",
        className,
      )}
    >
      <span>
        Data by{" "}
        <a
          href="https://www.pokewallet.io"
          target="_blank"
          rel="noopener noreferrer"
          className={linkClass}
        >
          PokéWallet
        </a>
      </span>
      <a
        href={SOURCE_URL}
        target="_blank"
        rel="noopener noreferrer"
        className={linkClass}
      >
        Source code
      </a>
      <span>
        Not affiliated with Nintendo, The Pokémon Company or TCGplayer.
      </span>
    </footer>
  );
}
