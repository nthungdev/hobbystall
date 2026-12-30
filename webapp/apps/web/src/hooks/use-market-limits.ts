import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api-client";

export const MARKET_LIMITS_QUERY_KEY = ["market-limits"] as const;

/** The signed-in user's color limits for a percent of the market price. */
export function useMarketLimits() {
  return useQuery({
    queryKey: MARKET_LIMITS_QUERY_KEY,
    queryFn: ({ signal }) => api("marketLimits.get", { signal }),
  });
}
