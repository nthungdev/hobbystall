import { useQuery } from "@tanstack/react-query";
import { Gauge } from "lucide-react";
import { useEffect } from "react";
import { Tooltip } from "@/components/ui/tooltip";
import { api } from "@/lib/api-client";
import { quotaLine, quotaStore, useQuota } from "@/lib/quota-store";
import { cn } from "@/lib/utils";

/** Seeds the quota from GET /pokewallet/quota (no upstream call); later PokeWallet responses update it. */
export function useQuotaSeed(): void {
  const seed = useQuery({
    queryKey: ["pokewallet", "quota"],
    queryFn: ({ signal }) => api("pokewallet.quota", { signal }),
    staleTime: 60_000,
    retry: false,
  });
  useEffect(() => {
    if (seed.data && !quotaStore.get())
      quotaStore.set({ hour: seed.data.hour, day: seed.data.day });
  }, [seed.data]);
}

export function QuotaBadge({ className }: { className?: string }) {
  const quota = useQuota();
  const low =
    quota?.hour !== null && quota?.hour !== undefined && quota.hour < 10;
  const text =
    quota && (quota.hour !== null || quota.day !== null)
      ? (quota.hour ?? "—") + "/hr · " + (quota.day ?? "—") + "/day"
      : "—";
  return (
    <Tooltip content="PokeWallet requests left. Searches run only when you press Enter or Search.">
      <button
        type="button"
        aria-label={`PokeWallet ${quotaLine(quota)}`}
        className={cn(
          "tabular inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-md border px-2 text-xs font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
          low
            ? "border-warning/40 bg-warning-soft text-warning"
            : "text-muted-foreground",
          className,
        )}
      >
        <output aria-live="polite" className="inline-flex items-center gap-1.5">
          <Gauge className="size-3.5" aria-hidden />
          {text}
        </output>
      </button>
    </Tooltip>
  );
}
