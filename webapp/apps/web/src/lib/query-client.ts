import { QueryClient } from "@tanstack/react-query";
import { isApiError } from "./api-client";

export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 30_000,
        refetchOnWindowFocus: false,
        // 4xx answers won't change on retry; PokeWallet calls opt out entirely to protect the quota.
        retry: (count, error) =>
          !(isApiError(error) && error.status >= 400 && error.status < 500) &&
          count < 1,
      },
      // By default a save made offline waits, without a message, until the connection is back. This lets it fail at once.
      mutations: { retry: false, networkMode: "always" },
    },
  });
}
