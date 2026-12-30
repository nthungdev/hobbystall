import { apiRoutes, type Conversion, hasRole } from "@hobbystall/shared";
import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { ChevronRight, Download, Shuffle } from "lucide-react";
import { Fragment, useId, useState } from "react";
import { useAuth } from "@/components/auth/auth-provider";
import { Money } from "@/components/money";
import { EmptyState, ErrorState, PageHeader } from "@/components/states";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Skeleton } from "@/components/ui/skeleton";
import { toast } from "@/components/ui/toast";
import { api, apiEnvelope, exportCsvUrl } from "@/lib/api-client";
import { errorMessage } from "@/lib/errors";
import { formatMoney } from "@/lib/format";
import { newConversionHref, useOpenDrawer } from "@/lib/navigation";
import { useUrlState } from "@/lib/url-state";
import { cn } from "@/lib/utils";

const th =
  "h-10 whitespace-nowrap border-b bg-muted px-3 text-left text-xs font-semibold text-muted-foreground";
const td = "h-11 whitespace-nowrap border-b px-3 text-sm";

function OriginalProductSubtext({
  name,
  setName,
}: {
  name: string | null | undefined;
  setName: string | null | undefined;
}) {
  if (!name) return null;
  return (
    <span className="truncate text-xs text-muted-foreground">
      Was {name}
      {setName ? ` · ${setName}` : ""}
    </span>
  );
}

function ConversionActions({
  conversion,
  canEdit,
  canUnvoid,
  onVoid,
  onUnvoid,
}: {
  conversion: Conversion;
  canEdit: boolean;
  canUnvoid: boolean;
  onVoid: () => void;
  onUnvoid: () => void;
}) {
  if (!canEdit) return null;
  if (conversion.voidedAt) {
    return canUnvoid ? (
      <Button variant="ghost" size="sm" onClick={onUnvoid}>
        Restore
      </Button>
    ) : null;
  }
  return (
    <Button
      variant="ghost"
      size="sm"
      className="text-destructive"
      onClick={onVoid}
      aria-label={`Void conversion of ${conversion.fromProduct.displayName}`}
    >
      Void
    </Button>
  );
}

function ConversionTargetCell({
  conversion,
  open,
  onToggle,
}: {
  conversion: Conversion;
  open: boolean;
  onToggle: () => void;
}) {
  const first = conversion.lines[0]!;
  if (conversion.lines.length > 1) {
    return (
      <button
        type="button"
        aria-expanded={open}
        onClick={onToggle}
        className="inline-flex items-center gap-1 rounded-md px-1 font-medium hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <ChevronRight
          className={cn(
            "size-4 transition-transform duration-base",
            open && "rotate-90",
          )}
          aria-hidden
        />
        {conversion.lines.length} targets
      </button>
    );
  }
  return (
    <span className="flex flex-col">
      {first.product.displayName}
      <OriginalProductSubtext
        name={first.originalProductName}
        setName={first.originalProductSetName}
      />
    </span>
  );
}

function ConversionRowGroup({
  conversion,
  open,
  canEdit,
  canUnvoid,
  onToggle,
  onVoid,
  onUnvoid,
}: {
  conversion: Conversion;
  open: boolean;
  canEdit: boolean;
  canUnvoid: boolean;
  onToggle: () => void;
  onVoid: () => void;
  onUnvoid: () => void;
}) {
  const multi = conversion.lines.length > 1;
  const first = conversion.lines[0]!;
  const cost = conversion.lines.reduce((s, l) => s + l.costTransferred, 0);
  const totalQty = multi
    ? conversion.lines.reduce((s, l) => s + l.toQty, 0)
    : first.toQty;
  const muted = conversion.voidedAt ? "text-muted-foreground line-through" : "";

  return (
    <Fragment>
      <tr className={cn("bg-card", conversion.voidedAt && "bg-muted/40")}>
        <td className={cn(td, "tabular")}>{conversion.occurredOn}</td>
        <td
          className={cn(
            td,
            "sticky left-0 z-[1] max-w-80 bg-inherit font-medium max-md:max-w-56",
          )}
        >
          <span className="flex min-w-0 flex-col">
            <span
              className={cn("truncate", muted)}
              title={conversion.fromProduct.displayName}
            >
              {conversion.fromProduct.displayName}
            </span>
            <OriginalProductSubtext
              name={conversion.originalFromProductName}
              setName={conversion.originalFromProductSetName}
            />
          </span>
          {conversion.voidedAt ? (
            <Badge tone="outline" className="ml-2">
              Voided
            </Badge>
          ) : null}
        </td>
        <td className={cn(td, "tabular text-right")}>{conversion.fromQty}</td>
        <td className={td}>
          <ConversionTargetCell
            conversion={conversion}
            open={open}
            onToggle={onToggle}
          />
        </td>
        <td className={cn(td, "tabular text-right")}>{totalQty}</td>
        <td className={cn(td, "text-right")}>
          <Money value={cost} />
        </td>
        <td className={cn(td, "tabular text-right")}>
          {multi ? "—" : formatMoney(first.unitCostAfter)}
        </td>
        <td className={cn(td, "max-w-48 truncate")}>
          {conversion.note || "—"}
        </td>
        <td className={td}>{conversion.createdBy?.displayName ?? "—"}</td>
        <td className={td}>
          <ConversionActions
            conversion={conversion}
            canEdit={canEdit}
            canUnvoid={canUnvoid}
            onVoid={onVoid}
            onUnvoid={onUnvoid}
          />
        </td>
      </tr>
      {multi && open
        ? conversion.lines.map((line) => (
            <tr key={line.id} className="bg-subtle">
              <td className={td} colSpan={3}>
                <span className="sr-only">Target {line.lineNo}</span>
              </td>
              <td className={cn(td, "pl-8")}>
                <span className="flex flex-col">
                  {line.product.displayName}
                  <OriginalProductSubtext
                    name={line.originalProductName}
                    setName={line.originalProductSetName}
                  />
                </span>
              </td>
              <td className={cn(td, "tabular text-right")}>{line.toQty}</td>
              <td className={cn(td, "text-right")}>
                <Money value={line.costTransferred} />
              </td>
              <td className={cn(td, "tabular text-right")}>
                {formatMoney(line.unitCostAfter)}
              </td>
              <td className={td} colSpan={3} />
            </tr>
          ))
        : null}
    </Fragment>
  );
}

function ConversionsPagination({
  page,
  total,
  onPageChange,
}: {
  page: number;
  total: number;
  onPageChange: (nextPage: number | null) => void;
}) {
  if (total <= 50) return null;
  return (
    <div className="mt-3 flex items-center justify-end gap-2 text-sm">
      <Button
        variant="outline"
        size="sm"
        disabled={page <= 1}
        onClick={() => onPageChange(page - 1 > 1 ? page - 1 : null)}
      >
        Previous
      </Button>
      <span className="tabular">
        Page {page} of {Math.ceil(total / 50)}
      </span>
      <Button
        variant="outline"
        size="sm"
        disabled={page * 50 >= total}
        onClick={() => onPageChange(page + 1)}
      >
        Next
      </Button>
    </div>
  );
}

function ConversionsSkeletonRows() {
  return (
    <>
      {Array.from({ length: 8 }, (_, i) => (
        <tr key={i} aria-hidden>
          {Array.from({ length: 10 }, (__, j) => (
            <td key={j} className={td}>
              <Skeleton className="h-3.5 w-3/4" />
            </td>
          ))}
        </tr>
      ))}
    </>
  );
}

function ConversionsTableSection({
  rows,
  isPending,
  expanded,
  canEdit,
  canUnvoid,
  page,
  total,
  onToggle,
  onVoid,
  onUnvoid,
  onOpenConvert,
  onPageChange,
}: {
  rows: Conversion[];
  isPending: boolean;
  expanded: Set<string>;
  canEdit: boolean;
  canUnvoid: boolean;
  page: number;
  total: number;
  onToggle: (id: string) => void;
  onVoid: (id: string) => void;
  onUnvoid: (id: string) => void;
  onOpenConvert: () => void;
  onPageChange: (nextPage: number | null) => void;
}) {
  return (
    <div className="px-4 md:px-6 xl:px-8">
      <div className="relative overflow-x-auto rounded-lg border bg-card">
        <table className="w-full min-w-[960px] border-separate border-spacing-0">
          <thead>
            <tr>
              <th className={th}>Date</th>
              <th className={cn(th, "sticky left-0 z-[1]")}>From product</th>
              <th className={cn(th, "text-right")}>From qty</th>
              <th className={th}>To product</th>
              <th className={cn(th, "text-right")}>To qty</th>
              <th className={cn(th, "text-right")}>Cost transferred</th>
              <th className={cn(th, "text-right")}>Unit cost after</th>
              <th className={th}>Note</th>
              <th className={th}>By</th>
              <th className={th}>
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {isPending ? (
              <ConversionsSkeletonRows />
            ) : (
              rows.map((c) => (
                <ConversionRowGroup
                  key={c.id}
                  conversion={c}
                  open={expanded.has(c.id)}
                  canEdit={canEdit}
                  canUnvoid={canUnvoid}
                  onToggle={() => onToggle(c.id)}
                  onVoid={() => onVoid(c.id)}
                  onUnvoid={() => onUnvoid(c.id)}
                />
              ))
            )}
          </tbody>
        </table>
        {!(isPending || rows.length) ? (
          <EmptyState
            icon={Shuffle}
            title="No conversions yet. Use Convert when you open a box or split a bundle."
            action={
              canEdit ? <Button onClick={onOpenConvert}>Convert</Button> : null
            }
          />
        ) : null}
      </div>
      <ConversionsPagination
        page={page}
        total={total}
        onPageChange={onPageChange}
      />
    </div>
  );
}

export default function ConversionsPage() {
  const showVoidedId = useId();
  const [params, update] = useUrlState();
  const queryClient = useQueryClient();
  const openDrawer = useOpenDrawer();
  const { user, can } = useAuth();
  const canEdit = can("editor");
  const canUnvoid =
    !!user && hasRole(user.role, apiRoutes["conversions.unvoid"].access);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const page = Number(params.get("page") ?? 1) || 1;
  const showVoided = params.get("voided") === "1";
  const query = {
    page,
    pageSize: 50,
    includeVoided: showVoided ? "true" : undefined,
    sort: "occurredOn:desc",
  };
  const list = useQuery({
    queryKey: ["conversions", "list", query],
    queryFn: ({ signal }) => apiEnvelope("conversions.list", { query, signal }),
    placeholderData: keepPreviousData,
  });
  const rows = list.data?.data ?? [];
  const total = list.data?.meta?.total ?? rows.length;

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ["conversions"] });
    void queryClient.invalidateQueries({ queryKey: ["inventory"] });
  };
  const unvoid = useMutation({
    mutationFn: (id: string) => api("conversions.unvoid", { params: { id } }),
    onSuccess: () => {
      toast({ title: "Restored 1 conversion." });
      refresh();
    },
    onError: (error) => toast({ title: errorMessage(error), tone: "error" }),
  });
  const voidOne = useMutation({
    mutationFn: (id: string) =>
      api("conversions.void", { params: { id }, body: {} }),
    onSuccess: (c) => {
      toast({
        title: "Voided 1 conversion.",
        actions: canUnvoid
          ? [
              {
                label: "Undo",
                altText: "Undo void",
                onClick: () => unvoid.mutate(c.id),
              },
            ]
          : undefined,
      });
      refresh();
    },
    onError: (error) => toast({ title: errorMessage(error), tone: "error" }),
  });

  const toggle = (id: string) =>
    setExpanded((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
    <div className="flex flex-col gap-4 py-6">
      <div className="mx-auto w-full max-w-screen-2xl px-4 md:px-6 xl:px-8">
        <PageHeader
          title="Conversions"
          description="Opened boxes and split bundles. Voiding one reverses its stock effect."
          actions={
            <>
              <Button variant="outline" asChild>
                <a href={exportCsvUrl("conversions")} download>
                  <Download aria-hidden /> Export CSV
                </a>
              </Button>
              {canEdit ? (
                <Button
                  variant="convert"
                  onClick={() => openDrawer(newConversionHref())}
                >
                  <Shuffle aria-hidden /> Convert
                </Button>
              ) : null}
            </>
          }
        />
        <label
          htmlFor={showVoidedId}
          className="mt-4 flex h-10 items-center gap-2 text-base"
        >
          <Checkbox
            id={showVoidedId}
            checked={showVoided}
            onCheckedChange={(v) => update({ voided: v === true, page: null })}
          />
          Show voided
        </label>
      </div>
      {list.error ? (
        <ErrorState
          title="Couldn't load conversions."
          body={errorMessage(list.error)}
          onRetry={() => void list.refetch()}
        />
      ) : (
        <ConversionsTableSection
          rows={rows}
          isPending={list.isPending}
          expanded={expanded}
          canEdit={canEdit}
          canUnvoid={canUnvoid}
          page={page}
          total={total}
          onToggle={toggle}
          onVoid={(id) => voidOne.mutate(id)}
          onUnvoid={(id) => unvoid.mutate(id)}
          onOpenConvert={() => openDrawer(newConversionHref())}
          onPageChange={(nextPage) => update({ page: nextPage })}
        />
      )}
    </div>
  );
}
