import type { Card, Product, ProductLinkPreview } from "@hobbystall/shared";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { ProductSearch } from "@/components/product-search/product-search";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { toast } from "@/components/ui/toast";
import { api } from "@/lib/api-client";
import { errorMessage } from "@/lib/errors";

type LinkPokewalletDialogProps = {
  product: Product | null;
  onClose: () => void;
};

/** Previews and confirms a PokeWallet link for the product's existing variant. */
export function LinkPokewalletDialog(props: LinkPokewalletDialogProps) {
  // Scope preview state and per-call callbacks to the open product.
  return <ProductLinkDialog key={props.product?.id} {...props} />;
}

function ProductLinkDialog({ product, onClose }: LinkPokewalletDialogProps) {
  const queryClient = useQueryClient();
  const [pending, setPending] = useState<{
    card: Card;
    preview: ProductLinkPreview;
  } | null>(null);
  const link = useMutation({
    mutationFn: ({
      productId,
      cardId,
      impactHash,
    }: {
      productId: string;
      cardId: string;
      impactHash: string;
    }) =>
      api("products.link.confirm", {
        params: { id: productId },
        body: { cardId, impactHash },
      }),
    onSuccess: (updated) => {
      queryClient.setQueryData(["products", "detail", updated.id], updated);
      toast({ title: "Linked to PokeWallet.", tone: "success" });
      void queryClient.invalidateQueries({ queryKey: ["products"] });
      void queryClient.invalidateQueries({ queryKey: ["inventory"] });
    },
    onError: (error) => toast({ title: errorMessage(error), tone: "error" }),
  });
  const pick = useMutation({
    mutationFn: async ({
      card,
      productId,
    }: {
      card: Card;
      productId: string;
    }) => {
      const completeCard = card.tcgplayer
        ? card
        : await api("pokewallet.card", { params: { id: card.id } });
      const preview = await api("products.link.preview", {
        params: { id: productId },
        body: { cardId: card.id },
      });
      return { card: completeCard, preview };
    },
    onError: (error) => toast({ title: errorMessage(error), tone: "error" }),
  });
  const busy = pick.isPending || link.isPending;
  return (
    <Dialog
      open={!!product}
      onOpenChange={(open) => (open ? undefined : onClose())}
    >
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Link to PokeWallet</DialogTitle>
          <DialogDescription>
            {product?.displayName}: pick the matching card or product.
          </DialogDescription>
        </DialogHeader>
        <fieldset disabled={busy} className="min-w-0">
          <ProductSearch
            id="link-search"
            onPickCard={(card) => {
              setPending(null);
              if (product)
                pick.mutate(
                  { card, productId: product.id },
                  { onSuccess: (result) => setPending(result) },
                );
            }}
            statusOverride={
              busy
                ? {
                    message: pick.isPending ? "Preparing preview…" : "Linking…",
                  }
                : null
            }
          />
        </fieldset>
        {pending ? (
          <div className="flex flex-col gap-3">
            <div className="rounded-md border p-3 text-sm">
              <p className="font-medium">
                {pending.card.name} · {pending.card.setName} ·{" "}
                {pending.card.number}
              </p>
              <p className="mt-1 text-muted-foreground">
                This will update {product?.displayName}. Existing variant (
                {pending.preview.variant}) stays unchanged.
              </p>
              <p className="mt-2">
                Affected history: {pending.preview.transactionCount}{" "}
                transactions, {pending.preview.conversionInputCount} conversion
                inputs, {pending.preview.conversionOutputCount} conversion
                outputs.
              </p>
              {pending.preview.mergeProducts.length ? (
                <div className="mt-2">
                  <p>Products that will merge into {product?.displayName}</p>
                  <ul className="ml-5 list-disc">
                    {pending.preview.mergeProducts.map((source) => (
                      <li key={source.productId}>
                        <span className="font-medium">
                          {source.displayName}
                        </span>
                        {" · "}
                        {source.transactionCount} transactions,{" "}
                        {source.conversionInputCount} conversion inputs,{" "}
                        {source.conversionOutputCount} conversion outputs
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
              {pending.preview.collisionProductIds.length ? (
                <p className="mt-2 text-destructive">
                  Resolve {pending.preview.collisionProductIds.length} product
                  collision(s) before linking.
                </p>
              ) : null}
            </div>
            <Button
              disabled={
                busy ||
                pending.preview.collisionProductIds.length > 0 ||
                !product
              }
              onClick={() => {
                if (product) {
                  link.mutate(
                    {
                      productId: product.id,
                      cardId: pending.card.id,
                      impactHash: pending.preview.impactHash,
                    },
                    { onSuccess: () => onClose() },
                  );
                }
              }}
            >
              Confirm link
            </Button>
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
