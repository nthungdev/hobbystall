import type { RowData } from "@tanstack/react-table";

export type EditKind = "text" | "number" | "money" | "date" | "select";

export interface EditSpec<T> {
  kind: EditKind;
  /** Current value as edit text. */
  getValue: (row: T) => string;
  options?: (row: T) => { value: string; label: string }[];
  /** A user-facing message, or null when the text is valid. */
  validate?: (text: string, row: T) => string | null;
  /** Saves the change; a rejection reverts the cell and marks it. */
  commit: (row: T, text: string) => Promise<unknown>;
  maxLength?: number;
}

declare module "@tanstack/react-table" {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  interface ColumnMeta<TData extends RowData, TValue> {
    align?: "right" | "center";
    sticky?: boolean;
    edit?: EditSpec<TData>;
    /** Header label for menus when the header is not a string. */
    label?: string;
    headerClassName?: string;
    cellClassName?: string;
  }
}
