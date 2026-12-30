import {
  type Cell,
  flexRender,
  type Header,
  type Row,
  type Table,
} from "@tanstack/react-table";
import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react";
import {
  type KeyboardEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { EditableCellInput } from "./editable-cell";
import "./types";

export type Density = "comfortable" | "compact";

interface DataGridProps<T> {
  table: Table<T>;
  label: string;
  density: Density;
  loading?: boolean;
  skeletonRows?: number;
  footer?: boolean;
  empty?: ReactNode;
  rowClassName?: (row: Row<T>) => string | undefined;
  /** Space, ⌘⌫ … on a row; return true when handled. */
  onRowKey?: (event: KeyboardEvent, row: Row<T>) => boolean;
  canEdit?: boolean;
  className?: string;
}

interface Pos {
  row: number;
  col: number;
}

const INTERACTIVE =
  'button, a[href], input, select, textarea, [role="checkbox"]';

function navigationTarget(
  event: KeyboardEvent<HTMLElement>,
  rowIndex: number,
  colIndex: number,
  rowCount: number,
  colCount: number,
): Pos | null {
  const page = 10;
  switch (event.key) {
    case "ArrowRight":
      return { row: rowIndex, col: colIndex + 1 };
    case "ArrowLeft":
      return { row: rowIndex, col: colIndex - 1 };
    case "ArrowDown":
      return { row: rowIndex + 1, col: colIndex };
    case "ArrowUp":
      return { row: rowIndex - 1, col: colIndex };
    case "Home":
      return { row: event.ctrlKey ? 0 : rowIndex, col: 0 };
    case "End":
      return {
        row: event.ctrlKey ? rowCount - 1 : rowIndex,
        col: colCount - 1,
      };
    case "PageDown":
      return { row: rowIndex + page, col: colIndex };
    case "PageUp":
      return { row: Math.max(0, rowIndex - page), col: colIndex };
    default:
      return null;
  }
}

function isPrintableKey(event: KeyboardEvent<HTMLElement>): boolean {
  return (
    event.key.length === 1 && !event.metaKey && !event.ctrlKey && !event.altKey
  );
}

function sortAriaValue(
  sorted: false | "asc" | "desc",
  sortable: boolean,
): "ascending" | "descending" | "none" | undefined {
  if (sorted === "asc") return "ascending";
  if (sorted === "desc") return "descending";
  return sortable ? "none" : undefined;
}

function SortIcon({ sorted }: { sorted: false | "asc" | "desc" }) {
  if (sorted === "asc") return <ArrowUp className="size-3" aria-hidden />;
  if (sorted === "desc") return <ArrowDown className="size-3" aria-hidden />;
  return <ArrowUpDown className="size-3 opacity-50" aria-hidden />;
}

function HeaderCell<T>({
  header,
  colIndex,
  active,
  stickyLeft,
  lastSticky,
  onFocusHeader,
  onCellKeyDown,
}: {
  header: Header<T, unknown>;
  colIndex: number;
  active: Pos;
  stickyLeft: Record<string, number>;
  lastSticky: string | undefined;
  onFocusHeader: (colIndex: number) => void;
  onCellKeyDown: (
    event: KeyboardEvent<HTMLElement>,
    rowIndex: number,
    colIndex: number,
  ) => void;
}) {
  const sortable = header.column.getCanSort();
  const sorted = header.column.getIsSorted();
  const sticky = header.column.id in stickyLeft;
  const meta = header.column.columnDef.meta;
  const isActive = active.row === -1 && active.col === colIndex;

  return (
    <th
      scope="col"
      aria-sort={sortAriaValue(sorted, sortable)}
      data-pos={`-1:${colIndex}`}
      tabIndex={isActive ? 0 : -1}
      onFocus={() => {
        if (!isActive) onFocusHeader(colIndex);
      }}
      onKeyDown={(event) => {
        if (
          (event.key === "Enter" || event.key === " ") &&
          sortable &&
          event.target === event.currentTarget
        ) {
          event.preventDefault();
          header.column.toggleSorting(undefined, event.shiftKey);
          return;
        }
        onCellKeyDown(event, -1, colIndex);
      }}
      style={{
        width: header.getSize(),
        ...(sticky ? { left: stickyLeft[header.column.id] } : {}),
      }}
      className={cn(
        "h-10 truncate border-b px-3 text-left text-xs font-semibold text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
        meta?.align === "right" && "text-right",
        sticky && "sticky z-[4] bg-muted",
        header.column.id === lastSticky && "border-r",
        meta?.headerClassName,
      )}
    >
      {header.isPlaceholder ? null : sortable ? (
        <button
          type="button"
          tabIndex={-1}
          onClick={(event) =>
            header.column.toggleSorting(undefined, event.shiftKey)
          }
          className={cn(
            "inline-flex max-w-full items-center gap-1 hover:text-foreground",
            meta?.align === "right" && "flex-row-reverse",
          )}
        >
          <span className="truncate">
            {flexRender(header.column.columnDef.header, header.getContext())}
          </span>
          <SortIcon sorted={sorted} />
        </button>
      ) : (
        flexRender(header.column.columnDef.header, header.getContext())
      )}
    </th>
  );
}

function isInsideInteractiveElement(target: HTMLElement): boolean {
  return (
    target.matches(INTERACTIVE) &&
    target.tagName !== "TD" &&
    target.tagName !== "TH"
  );
}

function GridCellContent<T>({
  cell,
  rowIndex,
  colIndex,
  isEditing,
  seed,
  onFinishEdit,
  onClearError,
  onCommitError,
}: {
  cell: Cell<T, unknown>;
  rowIndex: number;
  colIndex: number;
  isEditing: boolean;
  seed?: string;
  onFinishEdit: (
    rowIndex: number,
    colIndex: number,
    next: "down" | "right" | "stay",
  ) => void;
  onClearError: (key: string) => void;
  onCommitError: (key: string, err: unknown) => void;
}) {
  const meta = cell.column.columnDef.meta;
  const key = `${cell.row.id}:${cell.column.id}`;
  if (!(isEditing && meta?.edit)) {
    return <>{flexRender(cell.column.columnDef.cell, cell.getContext())}</>;
  }
  const spec = meta.edit;
  return (
    <EditableCellInput
      spec={spec}
      row={cell.row.original}
      seed={seed}
      label={`${meta.label ?? cell.column.id} for row ${rowIndex + 1}`}
      onCancel={() => onFinishEdit(rowIndex, colIndex, "stay")}
      onCommit={(text, next) => {
        if (text === spec.getValue(cell.row.original)) {
          onFinishEdit(rowIndex, colIndex, next);
          return;
        }
        onClearError(key);
        onFinishEdit(rowIndex, colIndex, next);
        spec
          .commit(cell.row.original, text)
          .catch((err: unknown) => onCommitError(key, err));
      }}
    />
  );
}

function GridBodyCell<T>({
  cell,
  rowIndex,
  colIndex,
  active,
  editing,
  error,
  canEdit,
  stickyLeft,
  lastSticky,
  onActivate,
  onStartEdit,
  onFinishEdit,
  onCellKeyDown,
  onClearError,
  onCommitError,
}: {
  cell: Cell<T, unknown>;
  rowIndex: number;
  colIndex: number;
  active: Pos;
  editing: { rowId: string; colId: string; seed?: string } | null;
  error: string | undefined;
  canEdit: boolean;
  stickyLeft: Record<string, number>;
  lastSticky: string | undefined;
  onActivate: (pos: Pos) => void;
  onStartEdit: (row: Row<T>, colId: string) => void;
  onFinishEdit: (
    rowIndex: number,
    colIndex: number,
    next: "down" | "right" | "stay",
  ) => void;
  onCellKeyDown: (
    event: KeyboardEvent<HTMLElement>,
    rowIndex: number,
    colIndex: number,
  ) => void;
  onClearError: (key: string) => void;
  onCommitError: (key: string, err: unknown) => void;
}) {
  const meta = cell.column.columnDef.meta;
  const isEditing =
    editing?.rowId === cell.row.id && editing.colId === cell.column.id;
  const sticky = cell.column.id in stickyLeft;
  const isActive = active.row === rowIndex && active.col === colIndex;

  return (
    // biome-ignore lint/a11y/useSemanticElements: WAI-ARIA APG interactive grid widget uses <table role="grid"> with <td role="gridcell">.
    <td
      // biome-ignore lint/a11y/noNoninteractiveElementToInteractiveRole: WAI-ARIA APG interactive grid widget uses <table role="grid"> with <td role="gridcell">.
      role="gridcell"
      data-pos={`${rowIndex}:${colIndex}`}
      data-editable={meta?.edit && canEdit ? "1" : undefined}
      tabIndex={isActive ? 0 : -1}
      aria-invalid={error ? true : undefined}
      title={error}
      onFocus={(event) => {
        if (
          !isActive &&
          (event.target === event.currentTarget ||
            event.currentTarget.contains(event.target))
        ) {
          onActivate({ row: rowIndex, col: colIndex });
        }
      }}
      onDoubleClick={() => onStartEdit(cell.row, cell.column.id)}
      onKeyDown={(event) => onCellKeyDown(event, rowIndex, colIndex)}
      style={{
        width: cell.column.getSize(),
        ...(sticky ? { left: stickyLeft[cell.column.id] } : {}),
      }}
      className={cn(
        "relative truncate border-b px-3 text-sm outline-none focus-visible:z-[1] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
        meta?.align === "right" && "tabular text-right",
        meta?.align === "center" && "text-center",
        sticky && "sticky z-[2] bg-inherit",
        cell.column.id === lastSticky && "border-r",
        error && "ring-2 ring-inset ring-destructive",
        meta?.cellClassName,
      )}
    >
      <GridCellContent
        cell={cell}
        rowIndex={rowIndex}
        colIndex={colIndex}
        isEditing={isEditing}
        seed={editing?.seed}
        onFinishEdit={onFinishEdit}
        onClearError={onClearError}
        onCommitError={onCommitError}
      />
      {error ? <span className="sr-only">Not saved: {error}</span> : null}
    </td>
  );
}

export function DataGrid<T>({
  table,
  label,
  density,
  loading,
  skeletonRows = 12,
  footer,
  empty,
  rowClassName,
  onRowKey,
  canEdit = true,
  className,
}: DataGridProps<T>) {
  const rows = table.getRowModel().rows;
  const columns = table.getVisibleLeafColumns();
  const [active, setActive] = useState<Pos>({ row: -1, col: 0 });
  const [editing, setEditing] = useState<{
    rowId: string;
    colId: string;
    seed?: string;
  } | null>(null);
  const [cellErrors, setCellErrors] = useState<Record<string, string>>({});
  const focusRequest = useRef(false);
  const gridRef = useRef<HTMLTableElement>(null);
  const rowHeight = density === "compact" ? "h-row-compact" : "h-row";

  // Sticky offsets from the fixed column sizes.
  const stickyLeft: Record<string, number> = {};
  let offset = 0;
  for (const column of columns) {
    if (!column.columnDef.meta?.sticky) break;
    stickyLeft[column.id] = offset;
    offset += column.getSize();
  }
  const lastSticky = Object.keys(stickyLeft).at(-1);

  const clamp = useCallback(
    (pos: Pos): Pos => ({
      row: Math.max(-1, Math.min(rows.length - 1, pos.row)),
      col: Math.max(0, Math.min(columns.length - 1, pos.col)),
    }),
    [rows.length, columns.length],
  );

  useLayoutEffect(() => {
    if (!focusRequest.current) return;
    focusRequest.current = false;
    const cell = gridRef.current?.querySelector<HTMLElement>(
      `[data-pos="${active.row}:${active.col}"]`,
    );
    if (!cell) return;
    const inner = cell.querySelector<HTMLElement>(INTERACTIVE);
    (inner && !cell.dataset.editable ? inner : cell).focus();
  });

  useEffect(() => {
    if (active.row >= rows.length) setActive((a) => clamp(a));
  }, [rows.length, active.row, clamp]);

  const move = (pos: Pos) => {
    focusRequest.current = true;
    setActive(clamp(pos));
  };

  const startEdit = (row: Row<T>, colId: string, seed?: string) => {
    const meta = table.getColumn(colId)?.columnDef.meta;
    if (!(canEdit && meta?.edit)) return false;
    setEditing({ rowId: row.id, colId, seed });
    return true;
  };

  const tryStartEditFromKey = (
    event: KeyboardEvent<HTMLElement>,
    row: Row<T>,
    colId: string,
    editKind: string | undefined,
  ): void => {
    if (event.key === "Enter" || event.key === "F2") {
      if (startEdit(row, colId)) event.preventDefault();
      return;
    }
    if (
      isPrintableKey(event) &&
      editKind !== "select" &&
      startEdit(row, colId, event.key)
    ) {
      event.preventDefault();
    }
  };

  const onCellKeyDown = (
    event: KeyboardEvent<HTMLElement>,
    rowIndex: number,
    colIndex: number,
  ) => {
    if (editing) return;
    const nav = navigationTarget(
      event,
      rowIndex,
      colIndex,
      rows.length,
      columns.length,
    );
    if (nav) {
      event.preventDefault();
      move(nav);
      return;
    }
    const row = rowIndex >= 0 ? rows[rowIndex] : undefined;
    const column = columns[colIndex];
    if (!(row && column)) return;
    if (onRowKey?.(event, row)) return;
    if (isInsideInteractiveElement(event.target as HTMLElement)) return;
    tryStartEditFromKey(
      event,
      row,
      column.id,
      column.columnDef.meta?.edit?.kind,
    );
  };

  const finishEdit = (
    rowIndex: number,
    colIndex: number,
    next: "down" | "right" | "stay",
  ) => {
    setEditing(null);
    move(
      next === "down"
        ? { row: rowIndex + 1, col: colIndex }
        : next === "right"
          ? { row: rowIndex, col: colIndex + 1 }
          : { row: rowIndex, col: colIndex },
    );
  };

  const clearCellError = (key: string) => {
    setCellErrors((e) => {
      const copy = { ...e };
      delete copy[key];
      return copy;
    });
  };

  const setCommitError = (key: string, err: unknown) => {
    setCellErrors((e) => ({
      ...e,
      [key]: err instanceof Error ? err.message : "Not saved.",
    }));
  };

  const headerGroups = table.getHeaderGroups();
  const footerGroups = table.getFooterGroups();

  return (
    <div
      className={cn(
        "relative min-w-0 overflow-auto rounded-lg border bg-card",
        className,
      )}
    >
      {/* biome-ignore lint/a11y/useSemanticElements: WAI-ARIA APG interactive grid widget uses <table role="grid"> with <td role="gridcell">. */}
      <table
        ref={gridRef}
        // biome-ignore lint/a11y/noNoninteractiveElementToInteractiveRole: WAI-ARIA APG interactive grid widget uses <table role="grid"> with <td role="gridcell">.
        role="grid"
        aria-label={label}
        aria-rowcount={rows.length + 1}
        aria-busy={loading || undefined}
        // `table-fixed` keeps the column sizes only when the table has a width. Without one a long name widens its column,
        // and a pinned column then covers the others on a phone.
        style={{ width: table.getTotalSize() }}
        className="min-w-full table-fixed border-separate border-spacing-0"
      >
        <thead className="sticky top-0 z-[3] bg-muted">
          {headerGroups.map((group) => (
            <tr key={group.id} className="bg-muted">
              {group.headers.map((header, colIndex) => (
                <HeaderCell
                  key={header.id}
                  header={header}
                  colIndex={colIndex}
                  active={active}
                  stickyLeft={stickyLeft}
                  lastSticky={lastSticky}
                  onFocusHeader={(col) => setActive({ row: -1, col })}
                  onCellKeyDown={onCellKeyDown}
                />
              ))}
            </tr>
          ))}
        </thead>
        <tbody>
          {loading
            ? Array.from({ length: skeletonRows }, (_, i) => (
                <tr key={`s${i}`} aria-hidden className={rowHeight}>
                  {columns.map((column) => (
                    <td
                      key={column.id}
                      className="border-b px-3"
                      style={{ width: column.getSize() }}
                    >
                      <Skeleton className="h-3.5 w-3/4" />
                    </td>
                  ))}
                </tr>
              ))
            : rows.map((row, rowIndex) => (
                <tr
                  key={row.id}
                  aria-selected={
                    row.getCanSelect() ? row.getIsSelected() : undefined
                  }
                  className={cn(
                    rowHeight,
                    "bg-card hover:bg-subtle aria-selected:bg-accent/60",
                    rowClassName?.(row),
                  )}
                >
                  {row.getVisibleCells().map((cell, colIndex) => (
                    <GridBodyCell
                      key={cell.id}
                      cell={cell}
                      rowIndex={rowIndex}
                      colIndex={colIndex}
                      active={active}
                      editing={editing}
                      error={cellErrors[`${cell.row.id}:${cell.column.id}`]}
                      canEdit={canEdit}
                      stickyLeft={stickyLeft}
                      lastSticky={lastSticky}
                      onActivate={setActive}
                      onStartEdit={startEdit}
                      onFinishEdit={finishEdit}
                      onCellKeyDown={onCellKeyDown}
                      onClearError={clearCellError}
                      onCommitError={setCommitError}
                    />
                  ))}
                </tr>
              ))}
        </tbody>
        {footer && !loading && rows.length ? (
          <tfoot className="sticky bottom-0 z-[3] bg-muted">
            {footerGroups.slice(0, 1).map((group) => (
              <tr key={group.id} className="h-10 bg-muted">
                {group.headers.map((header) => {
                  const sticky = header.column.id in stickyLeft;
                  return (
                    <td
                      key={header.id}
                      style={{
                        width: header.getSize(),
                        ...(sticky
                          ? { left: stickyLeft[header.column.id] }
                          : {}),
                      }}
                      className={cn(
                        "truncate border-t px-3 text-sm font-semibold",
                        header.column.columnDef.meta?.align === "right" &&
                          "tabular text-right",
                        sticky && "sticky z-[4] bg-muted",
                        header.column.id === lastSticky && "border-r",
                      )}
                    >
                      {header.isPlaceholder
                        ? null
                        : flexRender(
                            header.column.columnDef.footer,
                            header.getContext(),
                          )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tfoot>
        ) : null}
      </table>
      {!(loading || rows.length) ? empty : null}
    </div>
  );
}
