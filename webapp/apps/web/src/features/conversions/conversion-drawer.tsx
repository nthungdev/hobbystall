import { useQuery } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Drawer } from "@/components/ui/drawer";
import { Skeleton } from "@/components/ui/skeleton";
import { toast } from "@/components/ui/toast";
import { useCloseDrawer } from "@/features/transactions/use-close-drawer";
import { api } from "@/lib/api-client";
import { ConversionForm, type ConversionFormHandle } from "./conversion-form";

export default function ConversionDrawer() {
  const [params] = useSearchParams();
  const close = useCloseDrawer("/conversions");
  const formRef = useRef<ConversionFormHandle>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const fromId = params.get("from");
  const from = useQuery({
    queryKey: ["inventory", "detail", fromId],
    queryFn: ({ signal }) =>
      api("inventory.get", { params: { productId: fromId! }, signal }),
    enabled: !!fromId,
  });
  const initialFrom = from.data?.row
    ? { id: from.data.row.productId, name: from.data.row.name }
    : null;

  return (
    <>
      <Drawer
        open
        onRequestClose={() =>
          formRef.current?.isDirty() ? setConfirmOpen(true) : close()
        }
        title="Convert inventory"
        description="Open a box or split a bundle: stock and cost move from the source to the targets."
        initialFocus={() =>
          document.querySelector<HTMLElement>("#conversion-from")
        }
      >
        {fromId && from.isPending ? (
          <div className="flex flex-col gap-4 p-4" aria-busy="true">
            <Skeleton className="h-10 w-48" />
            <Skeleton className="h-40 w-full" />
          </div>
        ) : (
          <ConversionForm
            ref={formRef}
            initialFrom={initialFrom}
            onSaved={(result, another) => {
              toast({
                title: "Conversion recorded successfully!",
                tone: "success",
                description:
                  result.warnings?.map((w) => w.message).join(" ") || undefined,
              });
              if (!another) close();
            }}
          />
        )}
      </Drawer>
      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title="Discard this conversion?"
        confirmLabel="Discard"
        cancelLabel="Keep editing"
        destructive
        onConfirm={close}
      />
    </>
  );
}
