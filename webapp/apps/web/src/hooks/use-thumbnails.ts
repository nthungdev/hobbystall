import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api-client";

export const THUMBNAILS_QUERY_KEY = ["thumbnails"] as const;

/** Whether price checker results show pictures from TCGplayer. Off until the answer is in. */
export function useThumbnails() {
  return useQuery({
    queryKey: THUMBNAILS_QUERY_KEY,
    queryFn: ({ signal }) => api("thumbnails.get", { signal }),
  });
}
