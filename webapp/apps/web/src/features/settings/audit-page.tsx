import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Fragment, useState } from "react";
import { ErrorState } from "@/components/states";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { apiEnvelope } from "@/lib/api-client";
import { errorMessage } from "@/lib/errors";
import { formatDateTime } from "@/lib/format";
import { useUrlState } from "@/lib/url-state";

const PAGE_SIZE = 50;

type AuditEntry = Awaited<
  ReturnType<typeof apiEnvelope<"audit.list">>
>["data"][number];

function AuditTableRow({
  entry,
  open,
  onToggle,
}: {
  entry: AuditEntry;
  open: boolean;
  onToggle: () => void;
}) {
  return (
    <Fragment>
      <tr className="h-11">
        <td className="tabular border-b px-4">{formatDateTime(entry.at)}</td>
        <td className="border-b px-4">{entry.user?.displayName ?? "System"}</td>
        <td className="border-b px-4 font-mono text-xs">{entry.action}</td>
        <td className="border-b px-4 text-muted-foreground">
          {[entry.entityType, entry.entityId?.slice(0, 8)]
            .filter(Boolean)
            .join(" ") || "—"}
        </td>
        <td className="border-b px-4 text-right">
          <Button
            variant="ghost"
            size="sm"
            aria-expanded={open}
            onClick={onToggle}
          >
            {open ? "Hide" : "Details"}
          </Button>
        </td>
      </tr>
      {open ? (
        <tr>
          <td colSpan={5} className="border-b bg-subtle p-4">
            <div className="grid gap-4 md:grid-cols-2">
              <div>
                <p className="mb-1 text-xs font-semibold text-muted-foreground">
                  Before
                </p>
                <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-all rounded-md bg-background p-2 text-xs">
                  {JSON.stringify(entry.before, null, 2) ?? "null"}
                </pre>
              </div>
              <div>
                <p className="mb-1 text-xs font-semibold text-muted-foreground">
                  After
                </p>
                <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-all rounded-md bg-background p-2 text-xs">
                  {JSON.stringify(entry.after, null, 2) ?? "null"}
                </pre>
              </div>
            </div>
          </td>
        </tr>
      ) : null}
    </Fragment>
  );
}

function AuditPagination({
  page,
  total,
  onPageChange,
}: {
  page: number;
  total: number;
  onPageChange: (nextPage: number | null) => void;
}) {
  if (total <= PAGE_SIZE) return null;
  return (
    <div className="flex items-center justify-end gap-2 text-sm">
      <Button
        variant="outline"
        size="sm"
        disabled={page <= 1}
        onClick={() => onPageChange(page - 1 > 1 ? page - 1 : null)}
      >
        Previous
      </Button>
      <span className="tabular">
        Page {page} of {Math.ceil(total / PAGE_SIZE)}
      </span>
      <Button
        variant="outline"
        size="sm"
        disabled={page * PAGE_SIZE >= total}
        onClick={() => onPageChange(page + 1)}
      >
        Next
      </Button>
    </div>
  );
}

function readAuditQuery(params: URLSearchParams) {
  const page = Number(params.get("page") ?? 1) || 1;
  return {
    page,
    pageSize: PAGE_SIZE,
    action: params.get("action") ?? undefined,
    entityType: params.get("entityType") ?? undefined,
    entityId: params.get("entityId") ?? undefined,
    from: params.get("from") ?? undefined,
    to: params.get("to") ?? undefined,
  };
}

export default function AuditPage() {
  const [params, update] = useUrlState();
  const [open, setOpen] = useState<string | null>(null);
  const query = readAuditQuery(params);
  const { page } = query;
  const list = useQuery({
    queryKey: ["audit", query],
    queryFn: ({ signal }) => apiEnvelope("audit.list", { query, signal }),
    placeholderData: keepPreviousData,
  });
  const total = list.data?.meta?.total ?? 0;

  return (
    <div className="flex flex-col gap-4">
      <div
        role="toolbar"
        aria-label="Audit filters"
        className="flex flex-wrap items-end gap-3"
      >
        <Field label="Action">
          <Input
            value={params.get("action") ?? ""}
            placeholder="transaction.void"
            onChange={(e) =>
              update({ action: e.target.value, page: null }, { replace: true })
            }
            className="w-48"
          />
        </Field>
        <Field label="Entity">
          <Input
            value={params.get("entityType") ?? ""}
            placeholder="transaction"
            onChange={(e) =>
              update(
                { entityType: e.target.value, page: null },
                { replace: true },
              )
            }
            className="w-40"
          />
        </Field>
        <Field label="From">
          <Input
            type="date"
            value={params.get("from") ?? ""}
            onChange={(e) =>
              update({ from: e.target.value, page: null }, { replace: true })
            }
            className="w-40"
          />
        </Field>
        <Field label="To">
          <Input
            type="date"
            value={params.get("to") ?? ""}
            onChange={(e) =>
              update({ to: e.target.value, page: null }, { replace: true })
            }
            className="w-40"
          />
        </Field>
        {params.get("entityId") ? (
          <Button
            variant="outline"
            onClick={() => update({ entityId: null, page: null })}
          >
            Clear entity filter
          </Button>
        ) : null}
      </div>
      <Card className="relative overflow-x-auto">
        {list.error ? (
          <ErrorState
            title="Couldn't load the audit log."
            body={errorMessage(list.error)}
            onRetry={() => void list.refetch()}
          />
        ) : (
          <table className="w-full min-w-[720px] border-separate border-spacing-0 text-sm">
            <thead>
              <tr className="bg-muted text-xs text-muted-foreground">
                <th className="h-10 px-4 text-left font-semibold">When</th>
                <th className="px-4 text-left font-semibold">Who</th>
                <th className="px-4 text-left font-semibold">Action</th>
                <th className="px-4 text-left font-semibold">Entity</th>
                <th className="px-4">
                  <span className="sr-only">Details</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {list.isPending
                ? Array.from({ length: 6 }, (_, i) => (
                    <tr key={i} aria-hidden className="h-11">
                      <td colSpan={5} className="border-b px-4">
                        <Skeleton className="h-4 w-full" />
                      </td>
                    </tr>
                  ))
                : list.data.data.map((e) => (
                    <AuditTableRow
                      key={e.id}
                      entry={e}
                      open={open === e.id}
                      onToggle={() => setOpen(open === e.id ? null : e.id)}
                    />
                  ))}
            </tbody>
          </table>
        )}
      </Card>
      <AuditPagination
        page={page}
        total={total}
        onPageChange={(nextPage) => update({ page: nextPage })}
      />
    </div>
  );
}
