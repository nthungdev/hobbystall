import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { ErrorState, StatusLine } from "@/components/states";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { THUMBNAILS_QUERY_KEY, useThumbnails } from "@/hooks/use-thumbnails";
import { api } from "@/lib/api-client";
import { errorMessage } from "@/lib/errors";

const ID = "tcgplayer-thumbnails";

/** An admin's switch for pictures that each browser loads from TCGplayer. */
export function ThumbnailsCard() {
  const queryClient = useQueryClient();
  const thumbnails = useThumbnails();
  const [status, setStatus] = useState<{
    message: string;
    tone: "error" | "success";
  } | null>(null);
  const save = useMutation({
    mutationFn: (tcgplayer: boolean) =>
      api("settings.putThumbnails", { body: { tcgplayer } }),
    onMutate: () => setStatus(null),
    onSuccess: async (data) => {
      // A page may load the pictures only if the setting was on when the page itself was loaded.
      if (data.tcgplayer) {
        window.location.reload();
        return;
      }
      await queryClient.cancelQueries({ queryKey: THUMBNAILS_QUERY_KEY });
      queryClient.setQueryData(THUMBNAILS_QUERY_KEY, data);
      setStatus({ message: "Thumbnails are off.", tone: "success" });
    },
    onError: (error) =>
      setStatus({ message: errorMessage(error), tone: "error" }),
  });

  return (
    <Card>
      <CardHeader>
        <CardTitle>TCGplayer thumbnails</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {thumbnails.error && !thumbnails.data ? (
          <ErrorState
            title="Couldn't load this setting."
            body={errorMessage(thumbnails.error)}
            onRetry={() => void thumbnails.refetch()}
          />
        ) : (
          <div className="flex gap-3">
            <Checkbox
              id={ID}
              className="mt-0.5"
              checked={thumbnails.data?.tcgplayer === true}
              disabled={!thumbnails.data || save.isPending}
              aria-describedby={ID + "-help"}
              onCheckedChange={(checked) => save.mutate(checked === true)}
            />
            <div className="flex min-w-0 flex-col gap-2">
              <Label htmlFor={ID}>
                Show TCGplayer thumbnails in price checker results
              </Label>
              <div
                id={ID + "-help"}
                className="flex flex-col gap-2 text-sm text-muted-foreground"
              >
                <p>
                  Each person's browser then contacts TCGplayer to load the
                  pictures, so TCGplayer sees their IP address, their browser
                  and any TCGplayer cookies that it sends. The pictures use no
                  PokeWallet requests. Turning this on reloads the page.
                </p>
                <p>
                  TCGplayer's terms require written permission to use its
                  material. The person who turns this on is responsible for
                  having it.
                </p>
              </div>
            </div>
          </div>
        )}
        <StatusLine tone={status?.tone}>{status?.message}</StatusLine>
      </CardContent>
    </Card>
  );
}
