import {
  type CreateTransactionResponse,
  isVariant,
  type Variant,
} from "@hobbystall/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useAuth } from "@/components/auth/auth-provider";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Drawer } from "@/components/ui/drawer";
import { Skeleton } from "@/components/ui/skeleton";
import { toast } from "@/components/ui/toast";
import { api } from "@/lib/api-client";
import { errorMessage } from "@/lib/errors";
import { moneyInputText } from "@/lib/format";
import { TradeForm, type TradeFormHandle } from "./trade-form";
import type { TradeState, TradeType } from "./trade-form-state";
import { useCloseDrawer } from "./use-close-drawer";

function baseName(display: string, variant: Variant): string {
  const suffix = " (" + variant + ")";
  return variant !== "Normal" && display.endsWith(suffix)
    ? display.slice(0, -suffix.length)
    : display;
}

export function useVoidWithToast() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      api("transactions.void", { params: { id }, body: { reason: "undo" } }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["transactions"] });
      void queryClient.invalidateQueries({ queryKey: ["inventory"] });
      toast({ title: "Undone. The transaction was voided." });
    },
    onError: (error) => toast({ title: errorMessage(error), tone: "error" }),
  });
}

type TransactionSource = Awaited<ReturnType<typeof api<"transactions.get">>>;
type InventoryRowData = Awaited<ReturnType<typeof api<"inventory.get">>>["row"];

function initialFromSource(
  src: TransactionSource,
  amendId: string | null,
): Partial<TradeState> {
  return {
    type: src.type,
    name: src.product.name,
    set: src.product.setName ?? src.product.category ?? "",
    variant: src.product.variant,
    price: moneyInputText(src.unitPrice),
    market: moneyInputText(src.marketPrice),
    qty: String(src.quantity),
    whereId: src.counterparty?.id ?? "",
    whereName: src.counterparty?.name ?? "",
    date: amendId ? src.occurredOn : undefined,
    note: src.note,
    kind: src.product.kind,
    cardNumber: src.product.cardNumber,
    pokewalletCardId: src.product.pokewalletCardId,
  };
}

function initialFromInventory(
  row: NonNullable<InventoryRowData>,
  type: TradeType,
): Partial<TradeState> {
  return {
    type,
    name: baseName(row.name, row.variant),
    set: row.setName ?? (row.category === "N/A" ? "" : row.category),
    variant: row.variant,
    market: moneyInputText(row.marketPrice),
    kind: row.kind,
    cardNumber: row.cardNumber,
    pokewalletCardId: row.pokewalletCardId,
  };
}

function initialFromParams(
  params: URLSearchParams,
  type: TradeType,
): Partial<TradeState> {
  const variantParam = params.get("variant") ?? "";
  return {
    type,
    name: params.get("product") ?? "",
    set: params.get("set") ?? "",
    variant: isVariant(variantParam) ? variantParam : "Normal",
    price: params.get("price") ?? "",
    market: params.get("market") ?? "",
    kind: params.get("kind") === "sealed" ? "sealed" : "card",
    pokewalletCardId: params.get("card"),
  };
}

function buildInitialTradeState({
  src,
  row,
  params,
  type,
  amendId,
}: {
  src: TransactionSource | undefined;
  row: InventoryRowData | undefined;
  params: URLSearchParams;
  type: TradeType;
  amendId: string | null;
}): Partial<TradeState> {
  if (src) return initialFromSource(src, amendId);
  if (row) return initialFromInventory(row, type);
  return initialFromParams(params, type);
}

function drawerTitle(amendId: string | null, type: TradeType): string {
  if (amendId) return "Edit transaction";
  return type === "buy" ? "New buy" : "New sell";
}

function notifyTransactionSaved(
  result: CreateTransactionResponse,
  canEdit: boolean,
  onNavigate: (href: string) => void,
  onUndo: (id: string) => void,
) {
  const t = result.transaction;
  toast({
    title: "Saved.",
    tone: "success",
    description: result.warnings?.map((w) => w.message).join(" ") || undefined,
    actions: [
      {
        label: "View",
        onClick: () =>
          onNavigate("/transactions?q=" + encodeURIComponent(t.product.name)),
      },
      ...(canEdit
        ? [
            {
              label: "Undo",
              altText: "Undo this transaction",
              onClick: () => onUndo(t.id),
            },
          ]
        : []),
    ],
  });
  if (result.warnings?.length)
    toast({ title: result.warnings[0]!.message, tone: "warning" });
}

export default function TransactionDrawer() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const close = useCloseDrawer("/transactions");
  const { can } = useAuth();
  const formRef = useRef<TradeFormHandle>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [type, setType] = useState<TradeType>(
    params.get("type") === "sell" ? "sell" : "buy",
  );
  const undo = useVoidWithToast();
  const productId = params.get("productId");
  const amendId = params.get("amend");
  const sourceId = amendId ?? params.get("duplicate");
  const source = useQuery({
    queryKey: ["transactions", "detail", sourceId],
    queryFn: ({ signal }) =>
      api("transactions.get", { params: { id: sourceId! }, signal }),
    enabled: !!sourceId,
  });

  const product = useQuery({
    queryKey: ["inventory", "detail", productId],
    queryFn: ({ signal }) =>
      api("inventory.get", { params: { productId: productId! }, signal }),
    enabled: !!productId,
  });

  const row = product.data?.row;
  const src = source.data;
  const initial = buildInitialTradeState({ src, row, params, type, amendId });
  const waiting =
    (!!productId && product.isPending) || (!!sourceId && source.isPending);

  const requestClose = () => {
    if (formRef.current?.isDirty()) setConfirmOpen(true);
    else close();
  };

  const onSaved = (result: CreateTransactionResponse, another: boolean) => {
    notifyTransactionSaved(result, can("editor"), navigate, (id) =>
      undo.mutate(id),
    );
    if (!another) close();
  };

  return (
    <>
      <Drawer
        open
        onRequestClose={requestClose}
        title={drawerTitle(amendId, type)}
        description={
          type === "buy"
            ? "Log cards or sealed product you bought."
            : "Log a sale to a customer or platform."
        }
        initialFocus={() =>
          params.get("price")
            ? document.querySelector<HTMLInputElement>("#trade-price")
            : document.querySelector<HTMLInputElement>("#product-search")
        }
      >
        {waiting ? (
          <div className="flex flex-col gap-4 p-4" aria-busy="true">
            <Skeleton className="h-9 w-40" />
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-64 w-full" />
          </div>
        ) : source.error ? (
          <p role="alert" className="p-4 text-base text-destructive">
            {errorMessage(source.error)}
          </p>
        ) : (
          <TradeForm
            ref={formRef}
            amendId={amendId ?? undefined}
            initial={initial}
            previewCardId={row ? row.pokewalletCardId : params.get("card")}
            onSaved={onSaved}
            onTypeChange={setType}
          />
        )}
      </Drawer>
      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title="Discard this transaction?"
        confirmLabel="Discard"
        cancelLabel="Keep editing"
        destructive
        onConfirm={close}
      />
    </>
  );
}
