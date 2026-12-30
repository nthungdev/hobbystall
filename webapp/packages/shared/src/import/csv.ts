import { userError } from "../core/validation";
import {
  IMPORT_PARSE_ERROR_MESSAGE,
  IMPORT_TOO_MANY_COLUMNS_MESSAGE,
  IMPORT_TOO_MANY_ROWS_MESSAGE,
  MAX_IMPORT_COLUMNS,
  MAX_IMPORT_ROWS,
} from "../schemas/imports";

export type CsvGrid = string[][];

export interface ReadCsvOptions {
  /** Field separator; `,` for CSV, `\t` for TSV pasted from Sheets. */
  delimiter?: string;
  /** Default MAX_IMPORT_ROWS. */
  maxRows?: number;
  /** Default MAX_IMPORT_COLUMNS. */
  maxColumns?: number;
}

interface CsvReaderState {
  rows: CsvGrid;
  row: string[];
  field: string;
  quoted: boolean;
  index: number;
}

function endCsvField(state: CsvReaderState, maxColumns: number): void {
  if (state.row.length >= maxColumns)
    throw userError(IMPORT_TOO_MANY_COLUMNS_MESSAGE);
  state.row.push(state.field);
  state.field = "";
}

function endCsvRow(
  state: CsvReaderState,
  maxRows: number,
  maxColumns: number,
): void {
  endCsvField(state, maxColumns);
  if (state.rows.length >= maxRows)
    throw userError(IMPORT_TOO_MANY_ROWS_MESSAGE);
  state.rows.push(state.row);
  state.row = [];
}

function stepQuoted(text: string, state: CsvReaderState): void {
  const ch = text.charAt(state.index);
  if (ch !== '"') {
    state.field += ch;
    state.index += 1;
    return;
  }
  if (text.charAt(state.index + 1) === '"') {
    state.field += '"';
    state.index += 2;
    return;
  }
  state.quoted = false;
  state.index += 1;
}

function stepUnquoted(
  text: string,
  state: CsvReaderState,
  delimiter: string,
  maxRows: number,
  maxColumns: number,
): void {
  const ch = text.charAt(state.index);
  if (ch === '"' && state.field === "") {
    state.quoted = true;
  } else if (ch === delimiter) {
    endCsvField(state, maxColumns);
  } else if (ch === "\r" || ch === "\n") {
    endCsvRow(state, maxRows, maxColumns);
    if (ch === "\r" && text.charAt(state.index + 1) === "\n") state.index += 1;
  } else {
    state.field += ch;
  }
  state.index += 1;
}

/**
 * RFC 4180 reader: quoted fields may hold delimiters, `""` and CR/LF line breaks. A leading BOM is dropped,
 * CRLF/LF/CR all end a record and a trailing line break adds no empty record. Stray quotes inside an unquoted
 * field are kept literally (as Sheets does); an unterminated quoted field throws the import parse error.
 * Reading stops with a user error as soon as the grid outgrows `maxRows` × `maxColumns`.
 */
export function readCsv(input: string, options: ReadCsvOptions = {}): CsvGrid {
  const delimiter = options.delimiter ?? ",";
  const maxRows = options.maxRows ?? MAX_IMPORT_ROWS;
  const maxColumns = options.maxColumns ?? MAX_IMPORT_COLUMNS;
  const text = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;
  const state: CsvReaderState = {
    rows: [],
    row: [],
    field: "",
    quoted: false,
    index: 0,
  };

  while (state.index < text.length) {
    if (state.quoted) stepQuoted(text, state);
    else stepUnquoted(text, state, delimiter, maxRows, maxColumns);
  }
  if (state.quoted) throw userError(IMPORT_PARSE_ERROR_MESSAGE);
  if (state.field !== "" || state.row.length > 0)
    endCsvRow(state, maxRows, maxColumns);
  return state.rows;
}
