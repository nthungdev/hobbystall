import { Command } from "cmdk";
import { Check, ChevronsUpDown, Plus } from "lucide-react";
import { forwardRef, type ReactNode, useMemo, useState } from "react";
import { cn } from "@/lib/utils";
import { fieldClass } from "./input";
import { Popover, PopoverContent, PopoverTrigger } from "./popover";

export interface ComboboxOption {
  value: string;
  label: string;
  /** Muted right-side text, e.g. "12 in stock". */
  meta?: string;
  keywords?: string[];
}

interface ComboboxProps {
  value: string;
  /** Called with the option value, or the typed text for a created entry. */
  onChange: (value: string, option: ComboboxOption | null) => void;
  options: readonly ComboboxOption[];
  placeholder?: string;
  searchPlaceholder?: string;
  emptyText?: string;
  /** Show 'Add "<text>"' for text that matches no option. */
  creatable?: boolean;
  onCreate?: (text: string) => void;
  /** Free text typed in the search box (for remote search). */
  onSearchChange?: (text: string) => void;
  loading?: boolean;
  id?: string;
  disabled?: boolean;
  className?: string;
  displayValue?: string;
  footer?: ReactNode;
  "aria-invalid"?: boolean;
  "aria-describedby"?: string;
  "aria-required"?: boolean;
}

/** Popover + cmdk combobox; the trigger is a button so the label/Field wiring works like an input. */
export const Combobox = forwardRef<HTMLButtonElement, ComboboxProps>(
  function Combobox(
    {
      value,
      onChange,
      options,
      placeholder = "Select…",
      searchPlaceholder = "Search…",
      emptyText = "No matches.",
      creatable,
      onCreate,
      onSearchChange,
      loading,
      id,
      disabled,
      className,
      displayValue,
      footer,
      ...aria
    },
    ref,
  ) {
    const [open, setOpen] = useState(false);
    const [search, setSearch] = useState("");
    const selected = options.find((o) => o.value === value) ?? null;
    const label = displayValue ?? selected?.label ?? value;
    const trimmed = search.trim();
    const exact = useMemo(
      () =>
        options.some((o) => o.label.toLowerCase() === trimmed.toLowerCase()),
      [options, trimmed],
    );

    const pick = (option: ComboboxOption | null, text: string) => {
      onChange(option ? option.value : text, option);
      setOpen(false);
      setSearch("");
    };

    return (
      <Popover
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (!next) setSearch("");
        }}
      >
        <PopoverTrigger asChild>
          <button
            ref={ref}
            id={id}
            type="button"
            role="combobox"
            aria-expanded={open}
            aria-haspopup="listbox"
            disabled={disabled}
            className={cn(
              fieldClass,
              "h-10 items-center justify-between gap-2 text-left coarse:h-11",
              className,
            )}
            {...aria}
          >
            <span className={cn("truncate", !label && "text-muted-foreground")}>
              {label || placeholder}
            </span>
            <ChevronsUpDown
              className="size-4 shrink-0 text-muted-foreground"
              aria-hidden
            />
          </button>
        </PopoverTrigger>
        <PopoverContent
          className="w-[var(--radix-popover-trigger-width)] min-w-64 p-0"
          align="start"
        >
          <Command
            shouldFilter={!onSearchChange}
            loop
            className="flex flex-col"
          >
            <Command.Input
              value={search}
              onValueChange={(text) => {
                setSearch(text);
                onSearchChange?.(text);
              }}
              placeholder={searchPlaceholder}
              maxLength={200}
              className="h-10 border-b bg-transparent px-3 text-base outline-none placeholder:text-muted-foreground focus-visible:bg-muted/50"
            />
            <Command.List className="max-h-64 overflow-y-auto p-1">
              {loading ? (
                <Command.Loading className="px-2 py-1.5 text-sm text-muted-foreground">
                  Loading…
                </Command.Loading>
              ) : null}
              <Command.Empty className="px-2 py-1.5 text-sm text-muted-foreground">
                {creatable && trimmed ? null : emptyText}
              </Command.Empty>
              {options.map((option) => (
                <Command.Item
                  key={option.value}
                  value={option.label + "\u0000" + option.value}
                  keywords={option.keywords}
                  onSelect={() => pick(option, option.value)}
                  className="flex min-h-9 cursor-default items-center gap-2 rounded-md px-2 py-1.5 text-base data-[selected=true]:bg-accent data-[selected=true]:text-accent-foreground coarse:min-h-11"
                >
                  <Check
                    className={cn(
                      "size-4 shrink-0",
                      option.value === value ? "opacity-100" : "opacity-0",
                    )}
                    aria-hidden
                  />
                  <span className="min-w-0 flex-1 truncate">
                    {option.label}
                  </span>
                  {option.meta ? (
                    <span className="shrink-0 text-xs text-muted-foreground">
                      {option.meta}
                    </span>
                  ) : null}
                </Command.Item>
              ))}
              {creatable && trimmed && !exact ? (
                <Command.Item
                  value={"\u0001create " + trimmed}
                  onSelect={() => {
                    onCreate?.(trimmed);
                    pick(null, trimmed);
                  }}
                  className="flex min-h-9 cursor-default items-center gap-2 rounded-md px-2 py-1.5 text-base data-[selected=true]:bg-accent data-[selected=true]:text-accent-foreground coarse:min-h-11"
                >
                  <Plus className="size-4 shrink-0" aria-hidden />
                  <span className="truncate">Add “{trimmed}”</span>
                </Command.Item>
              ) : null}
            </Command.List>
            {footer}
          </Command>
        </PopoverContent>
      </Popover>
    );
  },
);
