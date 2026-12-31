import {
  type CommitImportResponse,
  IMPORT_PARSE_ERROR_MESSAGE,
  type ImportBatch,
  type ImportKind,
  type ImportPreview,
  type ImportRowIssue,
  MAX_IMPORT_BYTES,
  MAX_IMPORT_ISSUES,
  type RevertImportPreviewResponse,
} from "@hobbystall/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { FileUp } from "lucide-react";
import { type DragEvent, useEffect, useId, useRef, useState } from "react";
import { useBlocker } from "react-router-dom";
import { useAuth } from "@/components/auth/auth-provider";
import { ErrorState } from "@/components/states";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Field } from "@/components/ui/field";
import { Input, Textarea } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { toast } from "@/components/ui/toast";
import { downloadText } from "@/features/transactions/ledger-utils";
import { api, isApiError } from "@/lib/api-client";
import { errorMessage } from "@/lib/errors";
import { formatDateTime } from "@/lib/format";
import { cn } from "@/lib/utils";

const KIND_LABELS: Record<ImportKind, string> = {
  buy: "Buy History",
  sell: "Sell History",
  conversions: "Conversions",
  product_list: "Product List",
  sealed_list: "Sealed List",
  config: "Config (locations)",
};
const HISTORY_KINDS: ImportKind[] = ["buy", "sell", "conversions"];
const STEPS = ["Source", "Header row", "Preview", "Import"] as const;

/** TSV pasted from Sheets → CSV text. */
export function tsvToCsv(tsv: string): string {
  return tsv
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) =>
      line
        .split("\t")
        .map((cell) =>
          /[",\n]/.test(cell) ? '"' + cell.replace(/"/g, '""') + '"' : cell,
        )
        .join(","),
    )
    .join("\n");
}

function Stepper({ step }: { step: number }) {
  return (
    <ol className="flex flex-wrap items-center gap-2" aria-label="Import steps">
      {STEPS.map((label, i) => (
        <li
          key={label}
          aria-current={i === step ? "step" : undefined}
          className="flex items-center gap-2"
        >
          <span
            className={cn(
              "flex size-6 items-center justify-center rounded-full border text-xs font-semibold",
              i < step
                ? "border-primary bg-primary text-primary-foreground"
                : i === step
                  ? "border-primary text-primary"
                  : "text-muted-foreground",
            )}
          >
            {i + 1}
          </span>
          <span
            className={cn(
              "text-sm",
              i === step ? "font-semibold" : "text-muted-foreground",
            )}
          >
            {label}
          </span>
          {i < STEPS.length - 1 ? (
            <span aria-hidden className="h-px w-6 bg-border" />
          ) : null}
        </li>
      ))}
    </ol>
  );
}

/** Row errors or warnings of a preview. The list scrolls on its own, so hundreds of rows never push Import away. */
function RowIssues({
  title,
  issues,
  tone,
}: {
  title: string;
  issues: ImportRowIssue[];
  tone: "destructive" | "warning";
}) {
  if (!issues.length) return null;
  const capped = issues.length >= MAX_IMPORT_ISSUES;
  return (
    <details open className="rounded-lg border text-sm">
      <summary
        className={cn(
          "cursor-pointer px-3 py-2 font-medium",
          tone === "warning" ? "text-warning" : "text-destructive",
        )}
      >
        {title} ({capped ? "first " + MAX_IMPORT_ISSUES : issues.length})
      </summary>
      <ul
        aria-label={title}
        className="max-h-48 overflow-y-auto border-t focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        {issues.map((issue, i) => (
          <li
            key={i}
            className="tabular flex gap-3 border-b px-3 py-2 last:border-b-0"
          >
            <span className="w-16 shrink-0 text-muted-foreground">
              Row {issue.row}
            </span>
            <span className="min-w-0 break-words">{issue.message}</span>
          </li>
        ))}
      </ul>
    </details>
  );
}

const plural = (n: number, one: string, many = one + "s"): string =>
  n.toLocaleString("en-US") + " " + (n === 1 ? one : many);

/** What an undo does to the catalog, in the words of the confirmation. */
function undoCatalogText({
  productsArchived: archived,
  productsKept: kept,
}: RevertImportPreviewResponse): string {
  const stay = `${plural(kept, "product")} it added ${kept === 1 ? "stays" : "stay"} in the catalog: used by other records, linked or edited since.`;
  if (!archived) return kept ? stay : "No catalog products will be archived.";
  return (
    `${plural(archived, "catalog product")} that only this import added and nothing else uses will be archived. You can unarchive them in the catalog.` +
    (kept ? " " + stay : "")
  );
}

/** Names the import and says what undoing it changes, from a fresh server count. */
function UndoImportDialog({
  batch,
  onClose,
  onConfirm,
}: {
  batch: ImportBatch | null;
  onClose: () => void;
  onConfirm: (id: string) => void;
}) {
  const id = batch?.id;
  const impact = useQuery({
    queryKey: ["imports", "revert-preview", id],
    queryFn: ({ signal }) =>
      api("imports.revertPreview", { params: { id: id! }, signal }),
    enabled: !!id,
    staleTime: 0,
    gcTime: 0,
  });
  const ready = impact.data && !impact.isFetching;
  return (
    <ConfirmDialog
      open={!!batch}
      onOpenChange={(open) => (open ? undefined : onClose())}
      title={batch ? `Undo the import of “${batch.filename}”?` : ""}
      description={
        batch ? (
          <div className="flex flex-col gap-3">
            <p>
              {KIND_LABELS[batch.kind]}, imported{" "}
              {formatDateTime(batch.committedAt ?? batch.createdAt)}
              {batch.createdBy ? " by " + batch.createdBy.displayName : ""}.
            </p>
            <div aria-live="polite" className="min-h-36 sm:min-h-32">
              {ready ? (
                <ul className="flex list-disc flex-col gap-1 pl-5">
                  <li className="text-foreground">
                    <strong className="tabular font-semibold">
                      {plural(impact.data.rows, "row")}
                    </strong>{" "}
                    will be removed from the ledger.
                  </li>
                  <li>{undoCatalogText(impact.data)}</li>
                </ul>
              ) : impact.isError && !impact.isFetching ? (
                <div className="flex flex-col items-start gap-2">
                  <p className="text-destructive">
                    Couldn’t check what this undo changes.{" "}
                    {errorMessage(impact.error)}
                  </p>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => void impact.refetch()}
                  >
                    Try again
                  </Button>
                </div>
              ) : (
                <p>Counting what this undo changes…</p>
              )}
            </div>
            <p>Other imports are not changed. The audit log records this.</p>
          </div>
        ) : null
      }
      confirmLabel="Undo import"
      destructive
      confirmDisabled={!ready}
      onConfirm={() => id && onConfirm(id)}
    />
  );
}

function History() {
  const queryClient = useQueryClient();
  const { can } = useAuth();
  const list = useQuery({
    queryKey: ["imports"],
    queryFn: ({ signal }) =>
      api("imports.list", { query: { pageSize: 50 }, signal }),
  });
  const revert = useMutation({
    mutationFn: (id: string) => api("imports.revert", { params: { id } }),
    onSuccess: (r) => {
      toast({
        title:
          `Import undone. Removed ${plural(r.deleted, "row")}` +
          (r.productsArchived
            ? ` and archived ${plural(r.productsArchived, "product")}.`
            : "."),
      });
      void queryClient.invalidateQueries();
    },
    onError: (e) => toast({ title: errorMessage(e), tone: "error" }),
  });
  const [confirm, setConfirm] = useState<ImportBatch | null>(null);
  return (
    <Card>
      <CardHeader>
        <CardTitle>Import history</CardTitle>
      </CardHeader>
      {list.error ? (
        <ErrorState
          title="Couldn't load this panel."
          onRetry={() => void list.refetch()}
        />
      ) : (
        <div className="relative overflow-x-auto">
          <table className="w-full min-w-[640px] border-separate border-spacing-0 text-sm">
            <thead>
              <tr className="bg-muted text-xs text-muted-foreground">
                <th className="h-9 px-4 text-left font-semibold">File</th>
                <th className="px-4 text-left font-semibold">Tab</th>
                <th className="px-4 text-left font-semibold">Status</th>
                <th className="px-4 text-right font-semibold">Rows</th>
                <th className="px-4 text-left font-semibold">When</th>
                <th className="px-4">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {(list.data ?? []).map((b) => (
                <tr key={b.id} className="h-11">
                  <td className="border-b px-4 font-medium">{b.filename}</td>
                  <td className="border-b px-4">{KIND_LABELS[b.kind]}</td>
                  <td className="border-b px-4">
                    <Badge
                      tone={
                        b.status === "committed"
                          ? "buy"
                          : b.status === "failed"
                            ? "sell"
                            : "outline"
                      }
                    >
                      {b.status}
                    </Badge>
                  </td>
                  <td className="tabular border-b px-4 text-right">
                    {b.rowCount}
                  </td>
                  <td className="border-b px-4 text-muted-foreground">
                    {formatDateTime(b.committedAt ?? b.createdAt)}
                  </td>
                  <td className="border-b px-4 text-right">
                    {b.status === "committed" && can("admin") ? (
                      <Button
                        variant="ghost"
                        size="sm"
                        aria-label={`Undo import of ${b.filename}`}
                        onClick={() => setConfirm(b)}
                      >
                        Undo import
                      </Button>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {list.data && !list.data.length ? (
            <p className="p-4 text-base text-muted-foreground">
              No imports yet.
            </p>
          ) : null}
        </div>
      )}
      <UndoImportDialog
        batch={confirm}
        onClose={() => setConfirm(null)}
        onConfirm={revert.mutate}
      />
    </Card>
  );
}

function ImportStepSource({
  kind,
  mode,
  file,
  paste,
  dragging,
  fileRef,
  onKindChange,
  onModeChange,
  onFileChange,
  onPasteChange,
  onDraggingChange,
  onDrop,
}: {
  kind: ImportKind;
  mode: "file" | "paste";
  file: File | null;
  paste: string;
  dragging: boolean;
  fileRef: React.RefObject<HTMLInputElement>;
  onKindChange: (kind: ImportKind) => void;
  onModeChange: (mode: "file" | "paste") => void;
  onFileChange: (file: File | null) => void;
  onPasteChange: (paste: string) => void;
  onDraggingChange: (dragging: boolean) => void;
  onDrop: (event: DragEvent) => void;
}) {
  return (
    <>
      <Field label="Tab">
        <NativeSelect
          value={kind}
          onChange={(e) => onKindChange(e.target.value as ImportKind)}
          className="max-w-xs"
        >
          {(Object.keys(KIND_LABELS) as ImportKind[]).map((k) => (
            <option key={k} value={k}>
              {KIND_LABELS[k]}
            </option>
          ))}
        </NativeSelect>
      </Field>
      <SegmentedControl
        label="Source"
        value={mode}
        onValueChange={onModeChange}
        options={[
          { value: "file", label: "Upload CSV" },
          { value: "paste", label: "Paste from Sheets" },
        ]}
        className="self-start"
      />
      {mode === "file" ? (
        <section
          aria-label="CSV file upload"
          onDragOver={(e) => {
            e.preventDefault();
            onDraggingChange(true);
          }}
          onDragLeave={() => onDraggingChange(false)}
          onDrop={onDrop}
          className={cn(
            "flex flex-col items-center gap-2 rounded-lg border-2 border-dashed p-6 text-center",
            dragging && "border-primary bg-accent",
          )}
        >
          <FileUp className="size-6 text-muted-foreground" aria-hidden />
          <p className="text-base">
            {file
              ? file.name + " (" + Math.ceil(file.size / 1024) + " KB)"
              : "Drop a CSV here, or choose a file."}
          </p>
          {file && file.size > MAX_IMPORT_BYTES ? (
            <p className="text-sm text-destructive">The file is over 5 MB.</p>
          ) : null}
          <input
            ref={fileRef}
            id="import-file"
            type="file"
            accept=".csv,text/csv"
            className="sr-only"
            onChange={(e) => onFileChange(e.target.files?.[0] ?? null)}
          />
          <Button
            variant="outline"
            size="sm"
            onClick={() => fileRef.current?.click()}
          >
            Choose file
          </Button>
          <p className="text-xs text-muted-foreground">
            In Google Sheets: File → Download → Comma-separated values (.csv),
            for one tab at a time.
          </p>
        </section>
      ) : (
        <Field
          label="Pasted cells"
          hint="Select the whole tab in Sheets (⌘A / Ctrl+A), copy, and paste here."
        >
          <Textarea
            rows={8}
            value={paste}
            onChange={(e) => onPasteChange(e.target.value)}
            className="font-mono text-sm"
          />
        </Field>
      )}
    </>
  );
}

function ImportStepHeader({
  kind,
  headerRow,
  autoHeader,
  splitVariants,
  onHeaderRowChange,
  onAutoHeaderChange,
  onSplitVariantsChange,
}: {
  kind: ImportKind;
  headerRow: string;
  autoHeader: boolean;
  splitVariants: boolean;
  onHeaderRowChange: (value: string) => void;
  onAutoHeaderChange: (value: boolean) => void;
  onSplitVariantsChange: (value: boolean) => void;
}) {
  const autoHeaderId = useId();
  const splitVariantsId = useId();
  return (
    <>
      <label
        htmlFor={autoHeaderId}
        className="flex items-center gap-2 text-base"
      >
        <Checkbox
          id={autoHeaderId}
          checked={autoHeader}
          onCheckedChange={(v) => onAutoHeaderChange(v === true)}
        />
        Detect the header row automatically
      </label>
      {!autoHeader ? (
        <Field
          label="Header row"
          hint={
            "Data starts on the next row. " +
            (HISTORY_KINDS.includes(kind) ? "History tabs use row 3." : "")
          }
        >
          <Input
            inputMode="numeric"
            value={headerRow}
            onChange={(e) => onHeaderRowChange(e.target.value)}
            className="w-24"
          />
        </Field>
      ) : null}
      <label
        htmlFor={splitVariantsId}
        className="flex items-center gap-2 text-base"
      >
        <Checkbox
          id={splitVariantsId}
          checked={splitVariants}
          onCheckedChange={(v) => onSplitVariantsChange(v === true)}
        />
        Split “Name (Holofoil)” product cells into name and variant
      </label>
      <p className="text-sm text-muted-foreground">
        Columns are matched by header name (Date, Where, Customer, Product name,
        Category → Set, Qty, Price/Item, Market Price, Total, Note). Columns
        with “%” are skipped. A blank qty counts as 1. Total is always qty ×
        price; the preview warns when the file’s Total differs.
      </p>
    </>
  );
}

function ImportStepPreview({
  preview,
  onlyProblems,
  skipErrors,
  skipDuplicates,
  onOnlyProblemsChange,
  onSkipErrorsChange,
  onSkipDuplicatesChange,
}: {
  preview: ImportPreview;
  onlyProblems: boolean;
  skipErrors: boolean;
  skipDuplicates: boolean;
  onOnlyProblemsChange: (value: boolean) => void;
  onSkipErrorsChange: (value: boolean) => void;
  onSkipDuplicatesChange: (value: boolean) => void;
}) {
  const skipErrorsId = useId();
  const skipDuplicatesId = useId();
  const warningsOf = (row: number) =>
    preview.warnings.filter((w) => w.row === row).map((w) => w.message);
  const rows = preview.sample
    .map((r) => ({ ...r, warnings: warningsOf(r.row) }))
    .filter(
      (r) =>
        !onlyProblems || r.errors.length || r.warnings.length || r.duplicate,
    );
  const columns = [
    ...new Set(preview.sample.flatMap((r) => Object.keys(r.values))),
  ];
  const valid = preview.rowCount - preview.errorCount;

  return (
    <>
      <p className="tabular text-base" aria-live="polite">
        {preview.rowCount} rows · {valid} valid · {preview.warningCount}{" "}
        warnings · {preview.errorCount} errors
        {preview.duplicateCount
          ? " · " + preview.duplicateCount + " duplicates"
          : ""}
      </p>
      {preview.duplicateFile ? (
        <p className="rounded-md bg-warning-soft px-3 py-2 text-sm text-warning">
          This file was already imported for this tab.
        </p>
      ) : null}
      <p className="text-sm text-muted-foreground">
        {preview.newProducts} new products and {preview.newCounterparties} new
        locations will be created.
      </p>
      <RowIssues
        title="Row errors"
        issues={preview.errors}
        tone="destructive"
      />
      <RowIssues
        title="Row warnings"
        issues={preview.warnings}
        tone="warning"
      />
      <SegmentedControl
        label="Rows shown"
        size="sm"
        value={onlyProblems ? "problems" : "all"}
        onValueChange={(v) => onOnlyProblemsChange(v === "problems")}
        options={[
          { value: "problems", label: "Only problems" },
          { value: "all", label: "All rows" },
        ]}
        className="self-start"
      />
      <div className="relative max-h-96 overflow-auto rounded-lg border">
        <table className="w-max min-w-full border-separate border-spacing-0 text-sm">
          <thead className="sticky top-0 bg-muted text-xs text-muted-foreground">
            <tr>
              <th className="h-9 px-3 text-left font-semibold">Row</th>
              {columns.map((c) => (
                <th key={c} className="px-3 text-left font-semibold">
                  {c}
                </th>
              ))}
              <th className="px-3 text-left font-semibold">Problems</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr
                key={r.row}
                className={cn("h-10", r.errors.length && "bg-sell-soft/50")}
              >
                <th
                  scope="row"
                  className="tabular border-b px-3 text-left font-normal"
                >
                  {r.row}
                </th>
                {columns.map((c) => (
                  <td
                    key={c}
                    tabIndex={r.errors.length ? 0 : undefined}
                    title={r.errors.join(" ") || undefined}
                    className={cn(
                      "tabular border-b px-3",
                      r.errors.length &&
                        "outline outline-1 -outline-offset-1 outline-destructive",
                    )}
                  >
                    {r.values[c] ?? ""}
                  </td>
                ))}
                <td className="border-b px-3">
                  {r.duplicate ? <Badge tone="warning">Duplicate</Badge> : null}{" "}
                  <span className="text-destructive">{r.errors.join(" ")}</span>{" "}
                  <span className="text-warning">{r.warnings.join(" ")}</span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {!rows.length ? (
          <p className="p-4 text-base text-muted-foreground">
            {onlyProblems ? "No problems in the first 50 rows." : "No rows."}
          </p>
        ) : null}
      </div>
      <label
        htmlFor={skipErrorsId}
        className="flex items-center gap-2 text-base"
      >
        <Checkbox
          id={skipErrorsId}
          checked={skipErrors}
          onCheckedChange={(v) => onSkipErrorsChange(v === true)}
        />
        Skip rows with errors
      </label>
      <label
        htmlFor={skipDuplicatesId}
        className="flex items-center gap-2 text-base"
      >
        <Checkbox
          id={skipDuplicatesId}
          checked={skipDuplicates}
          onCheckedChange={(v) => onSkipDuplicatesChange(v === true)}
        />
        Skip rows already imported (same date, product, qty, price and where)
      </label>
    </>
  );
}

function ImportStepDone({ result }: { result: CommitImportResponse }) {
  return (
    <>
      <div
        role="progressbar"
        aria-valuenow={100}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label="Import progress"
        className="h-2 overflow-hidden rounded-full bg-muted"
      >
        <div className="h-full w-full bg-primary" />
      </div>
      <output className="block text-md font-medium">
        Imported {result.inserted} rows, skipped {result.skipped}.
      </output>
      {result.skippedRows.length ? (
        <Button
          variant="link"
          className="self-start"
          onClick={() =>
            downloadText(
              "skipped-rows.csv",
              "Row,Reason\r\n" +
                result.skippedRows
                  .map(
                    (r) => r.row + ',"' + r.message.replace(/"/g, '""') + '"',
                  )
                  .join("\r\n") +
                "\r\n",
            )
          }
        >
          Download skipped rows (CSV)
        </Button>
      ) : null}
      <p className="text-sm text-muted-foreground">
        You can undo this import from the history below.
      </p>
    </>
  );
}

function ImportStepActions({
  step,
  sourceValid,
  headerValid,
  uploadPending,
  commitPending,
  commitDisabled,
  onBack,
  onNextSource,
  onUpload,
  onCommit,
  onRestart,
}: {
  step: number;
  sourceValid: boolean;
  headerValid: boolean;
  uploadPending: boolean;
  commitPending: boolean;
  commitDisabled: boolean;
  onBack: () => void;
  onNextSource: () => void;
  onUpload: () => void;
  onCommit: () => void;
  onRestart: () => void;
}) {
  return (
    <div className="flex flex-wrap gap-2">
      {step > 0 && step < 3 ? (
        <Button variant="outline" onClick={onBack}>
          Back
        </Button>
      ) : null}
      {step === 0 ? (
        <Button disabled={!sourceValid} onClick={onNextSource}>
          Next
        </Button>
      ) : null}
      {step === 1 ? (
        <Button disabled={!headerValid || uploadPending} onClick={onUpload}>
          {uploadPending ? "Reading file…" : "Next"}
        </Button>
      ) : null}
      {step === 2 ? (
        <Button disabled={commitDisabled} onClick={onCommit}>
          {commitPending ? "Importing…" : "Import"}
        </Button>
      ) : null}
      {step === 3 ? (
        <Button onClick={onRestart}>Import another file</Button>
      ) : null}
    </div>
  );
}

export default function ImportPage() {
  const queryClient = useQueryClient();
  const [step, setStep] = useState(0);
  const [kind, setKind] = useState<ImportKind>("buy");
  const [mode, setMode] = useState<"file" | "paste">("file");
  const [file, setFile] = useState<File | null>(null);
  const [paste, setPaste] = useState("");
  const [headerRow, setHeaderRow] = useState("3");
  const [autoHeader, setAutoHeader] = useState(false);
  const [splitVariants, setSplitVariants] = useState(true);
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [onlyProblems, setOnlyProblems] = useState(true);
  const [skipErrors, setSkipErrors] = useState(true);
  const [skipDuplicates, setSkipDuplicates] = useState(true);
  const [result, setResult] = useState<CommitImportResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);

  const dirty = step > 0 && step < 3 && !result;
  // True from Discard until the page shows the result, which takes a while when the next page or drawer has to load.
  // Another step in that time is not asked about, because the question would open under the drawer.
  const discarding = useRef(false);
  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      dirty &&
      !discarding.current &&
      currentLocation.pathname !== nextLocation.pathname,
  );
  useEffect(() => {
    if (blocker.state === "unblocked") discarding.current = false;
  }, [blocker.state]);
  useEffect(() => {
    if (!dirty) return undefined;
    const onUnload = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", onUnload);
    return () => window.removeEventListener("beforeunload", onUnload);
  }, [dirty]);
  useEffect(() => {
    if (step >= 0) headingRef.current?.focus();
  }, [step]);

  useEffect(() => {
    setHeaderRow(HISTORY_KINDS.includes(kind) ? "3" : "1");
  }, [kind]);

  const source = (): File | null => {
    if (mode === "file") return file;
    if (!paste.trim()) return null;
    return new File([tsvToCsv(paste)], "pasted-" + kind + ".csv", {
      type: "text/csv",
    });
  };
  const sourceValid =
    mode === "file" ? !!file && file.size <= MAX_IMPORT_BYTES : !!paste.trim();
  const headerValid =
    autoHeader ||
    (/^\d+$/.test(headerRow) &&
      Number(headerRow) >= 1 &&
      Number(headerRow) <= 15);

  const upload = useMutation({
    mutationFn: () => {
      const f = source();
      if (!f) throw new Error("No file");
      const body = new FormData();
      body.set("kind", kind);
      if (!autoHeader) body.set("headerRow", headerRow);
      body.set("splitVariants", String(splitVariants));
      body.set("file", f);
      return api("imports.create", { body });
    },
    onSuccess: (data) => {
      setPreview(data);
      setError(null);
      setStep(2);
      void queryClient.invalidateQueries({ queryKey: ["imports"] });
    },
    onError: (e) =>
      setError(
        isApiError(e) && e.code === "VALIDATION_ERROR" && !e.fields?.kind
          ? IMPORT_PARSE_ERROR_MESSAGE + " (" + e.message + ")"
          : errorMessage(e),
      ),
  });
  const commit = useMutation({
    mutationFn: () =>
      api("imports.commit", {
        params: { id: preview!.id },
        body: { skipErrorRows: skipErrors, skipDuplicateRows: skipDuplicates },
      }),
    onSuccess: (data) => {
      setResult(data);
      setStep(3);
      void queryClient.invalidateQueries();
    },
    onError: (e) => setError(errorMessage(e)),
  });

  const restart = () => {
    setStep(0);
    setFile(null);
    setPaste("");
    setPreview(null);
    setResult(null);
    setError(null);
  };

  const onDrop = (event: DragEvent) => {
    event.preventDefault();
    setDragging(false);
    const f = event.dataTransfer.files[0];
    if (f) setFile(f);
  };

  const commitDisabled =
    commit.isPending || (!skipErrors && (preview?.errorCount ?? 0) > 0);

  return (
    <div className="flex flex-col gap-6">
      <Card>
        <CardHeader>
          <CardTitle>Import from sheet</CardTitle>
          <Stepper step={step} />
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <h3
            ref={headingRef}
            tabIndex={-1}
            className="text-md font-semibold outline-none"
          >
            {STEPS[step]}
          </h3>
          {step === 0 ? (
            <ImportStepSource
              kind={kind}
              mode={mode}
              file={file}
              paste={paste}
              dragging={dragging}
              fileRef={fileRef}
              onKindChange={setKind}
              onModeChange={setMode}
              onFileChange={setFile}
              onPasteChange={setPaste}
              onDraggingChange={setDragging}
              onDrop={onDrop}
            />
          ) : null}
          {step === 1 ? (
            <ImportStepHeader
              kind={kind}
              headerRow={headerRow}
              autoHeader={autoHeader}
              splitVariants={splitVariants}
              onHeaderRowChange={setHeaderRow}
              onAutoHeaderChange={setAutoHeader}
              onSplitVariantsChange={setSplitVariants}
            />
          ) : null}
          {step === 2 && preview ? (
            <ImportStepPreview
              preview={preview}
              onlyProblems={onlyProblems}
              skipErrors={skipErrors}
              skipDuplicates={skipDuplicates}
              onOnlyProblemsChange={setOnlyProblems}
              onSkipErrorsChange={setSkipErrors}
              onSkipDuplicatesChange={setSkipDuplicates}
            />
          ) : null}
          {step === 3 && result ? <ImportStepDone result={result} /> : null}

          <p role="alert" className="min-h-5 text-sm text-destructive">
            {error}
          </p>
          <ImportStepActions
            step={step}
            sourceValid={sourceValid}
            headerValid={headerValid}
            uploadPending={upload.isPending}
            commitPending={commit.isPending}
            commitDisabled={commitDisabled}
            onBack={() => setStep(step - 1)}
            onNextSource={() => setStep(1)}
            onUpload={() => upload.mutate()}
            onCommit={() => commit.mutate()}
            onRestart={restart}
          />
        </CardContent>
      </Card>
      <History />
      <ConfirmDialog
        open={blocker.state === "blocked"}
        onOpenChange={(open) => {
          // Discard closes the dialog too, before the Back button has left the page. A reset then would block it again.
          if (!(open || discarding.current)) blocker.reset?.();
        }}
        title="Discard this import?"
        description="The preview is kept in the history, but nothing is imported."
        confirmLabel="Discard"
        cancelLabel="Keep going"
        destructive
        onConfirm={() => {
          if (discarding.current) return;
          discarding.current = true;
          blocker.proceed?.();
        }}
      />
    </div>
  );
}
