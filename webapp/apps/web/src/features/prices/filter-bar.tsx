import {
  activeFilterTags,
  type Facets,
  type FilterTagKey,
  LANGUAGE_OPTIONS,
  type PwSet,
  SORT_KEYS,
  type SortKey,
  setLabel,
} from "@hobbystall/shared";
import { ChevronDown, Funnel, X } from "lucide-react";
import { type RefObject, useLayoutEffect, useRef } from "react";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { cn } from "@/lib/utils";

export type ProductFilterValue = "all" | "card" | "sealed";

export interface PriceFilters {
  productType: ProductFilterValue;
  rarity: string;
  cardType: string;
  variant: string;
  minPrice: string;
  maxPrice: string;
  sort: SortKey;
}

export const DEFAULT_FILTERS: PriceFilters = {
  productType: "all",
  rarity: "",
  cardType: "",
  variant: "",
  minPrice: "",
  maxPrice: "",
  sort: "relevance",
};

const SORT_LABELS: Record<SortKey, string> = {
  relevance: "Relevance",
  "price-desc": "Price: high to low",
  "price-asc": "Price: low to high",
  number: "Number",
  name: "Name",
};

const chipClass =
  "inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-sm font-medium transition-colors duration-fast focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 coarse:h-11";

/** Clears one filter key back to its default. */
export function clearFilter(
  filters: PriceFilters,
  key: FilterTagKey,
): PriceFilters {
  return { ...filters, [key]: key === "productType" ? "all" : "" };
}

interface FilterBarProps {
  filters: PriceFilters;
  onChange: (next: PriceFilters) => void;
  panelOpen: boolean;
  onPanelOpenChange: (open: boolean) => void;
  chipRef?: RefObject<HTMLButtonElement>;
  panelId: string;
}

/** Filters chip, Sort chip and removable tags. × on a tag hands focus to the next ×, else the previous, else the chip. */
export function FilterBar({
  filters,
  onChange,
  panelOpen,
  onPanelOpenChange,
  chipRef: externalChipRef,
  panelId,
}: FilterBarProps) {
  const ownChipRef = useRef<HTMLButtonElement>(null);
  const chipRef = externalChipRef ?? ownChipRef;
  const listRef = useRef<HTMLUListElement>(null);
  const pendingFocus = useRef<number | null>(null);
  const tags = activeFilterTags(filters);
  const count = tags.length;

  useLayoutEffect(() => {
    const index = pendingFocus.current;
    if (index === null) return;
    pendingFocus.current = null;
    const buttons = listRef.current
      ? Array.from(
          listRef.current.querySelectorAll<HTMLButtonElement>(
            "button[data-tag-remove]",
          ),
        )
      : [];
    (buttons[index] ?? buttons[index - 1] ?? chipRef.current)?.focus();
  });

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <button
          ref={chipRef}
          type="button"
          aria-expanded={panelOpen}
          aria-controls={panelId}
          aria-label={count ? "Filters (" + count + " active)" : "Filters"}
          onClick={() => onPanelOpenChange(!panelOpen)}
          className={cn(
            chipClass,
            count
              ? "border-primary bg-primary text-primary-foreground"
              : "border-input bg-background hover:bg-muted",
          )}
        >
          <Funnel className="size-3.5" aria-hidden />
          <span aria-hidden>Filters</span>
          {count ? (
            <span
              aria-hidden
              className="inline-flex min-w-5 items-center justify-center rounded-full bg-primary-foreground px-1 text-2xs font-semibold text-primary"
            >
              {count}
            </span>
          ) : null}
          <ChevronDown
            aria-hidden
            className={cn(
              "size-3.5 transition-transform duration-base ease-out",
              panelOpen && "rotate-180",
            )}
          />
        </button>
        <label
          className={cn(
            chipClass,
            "relative border-input bg-background pr-7 focus-within:ring-2 focus-within:ring-ring focus-within:ring-offset-2 hover:bg-muted",
          )}
        >
          <span className="text-muted-foreground">Sort:</span>
          <select
            aria-label="Sort"
            value={filters.sort}
            onChange={(e) =>
              onChange({ ...filters, sort: e.target.value as SortKey })
            }
            className="cursor-pointer appearance-none bg-transparent pr-1 font-medium outline-none focus-visible:outline-none"
          >
            {SORT_KEYS.map((key) => (
              <option key={key} value={key}>
                {SORT_LABELS[key]}
              </option>
            ))}
          </select>
          <ChevronDown
            aria-hidden
            className="pointer-events-none absolute right-2.5 size-3.5 text-muted-foreground"
          />
        </label>
      </div>
      {count ? (
        <ul
          ref={listRef}
          aria-label="Active filters"
          className="flex flex-wrap gap-2"
        >
          {tags.map((tag, index) => (
            <li
              key={tag.key}
              className="inline-flex h-7 items-center gap-1 rounded-full bg-accent pl-2.5 pr-0.5 text-sm text-accent-foreground"
            >
              <span>{tag.label}</span>
              <button
                type="button"
                data-tag-remove
                aria-label={"Remove " + tag.label + " filter"}
                onClick={() => {
                  pendingFocus.current = index;
                  onChange(clearFilter(filters, tag.key));
                }}
                className="relative inline-flex size-6 items-center justify-center rounded-full after:absolute after:-inset-1.5 after:content-[''] hover:bg-background/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <X className="size-3.5" aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

interface FilterPanelProps {
  id: string;
  open: boolean;
  filters: PriceFilters;
  onChange: (next: PriceFilters) => void;
  facets: Facets;
  sets: readonly PwSet[] | undefined;
  setsLoading: boolean;
  setId: string;
  onSetChange: (setId: string) => void;
  lang: string;
  onLangChange: (lang: string) => void;
  onReset: () => void;
}

function withCurrent(values: string[], current: string): string[] {
  return current && !values.includes(current) ? [...values, current] : values;
}

export function FilterPanel({
  id,
  open,
  filters,
  onChange,
  facets,
  sets,
  setsLoading,
  setId,
  onSetChange,
  lang,
  onLangChange,
  onReset,
}: FilterPanelProps) {
  return (
    <div id={id} hidden={!open} className="rounded-lg border bg-card p-3">
      <div className="grid grid-cols-2 gap-3">
        <Field label="Set" className="col-span-2">
          <NativeSelect
            value={setId}
            onChange={(e) => onSetChange(e.target.value)}
          >
            <option value="">
              {setsLoading ? "Loading sets…" : "All sets (search)"}
            </option>
            {(sets ?? []).map((set) => (
              <option key={set.id} value={set.id}>
                {setLabel(set)}
              </option>
            ))}
          </NativeSelect>
        </Field>
        <Field label="Language">
          <NativeSelect
            value={lang}
            onChange={(e) => onLangChange(e.target.value)}
          >
            {LANGUAGE_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </NativeSelect>
        </Field>
        <Field label="Product">
          <NativeSelect
            value={filters.productType}
            onChange={(e) =>
              onChange({
                ...filters,
                productType: e.target.value as ProductFilterValue,
              })
            }
          >
            <option value="all">All</option>
            <option value="card">Card</option>
            <option value="sealed">Sealed</option>
          </NativeSelect>
        </Field>
        <Field label="Rarity">
          <NativeSelect
            value={filters.rarity}
            onChange={(e) => onChange({ ...filters, rarity: e.target.value })}
          >
            <option value="">Any</option>
            {withCurrent(facets.rarities, filters.rarity).map((v) => (
              <option key={v}>{v}</option>
            ))}
          </NativeSelect>
        </Field>
        <Field label="Card type">
          <NativeSelect
            value={filters.cardType}
            onChange={(e) => onChange({ ...filters, cardType: e.target.value })}
          >
            <option value="">Any</option>
            {withCurrent(facets.cardTypes, filters.cardType).map((v) => (
              <option key={v}>{v}</option>
            ))}
          </NativeSelect>
        </Field>
        <Field label="Variant" className="col-span-2">
          <NativeSelect
            value={filters.variant}
            onChange={(e) => onChange({ ...filters, variant: e.target.value })}
          >
            <option value="">Any</option>
            {withCurrent(facets.variants, filters.variant).map((v) => (
              <option key={v}>{v}</option>
            ))}
          </NativeSelect>
        </Field>
        <Field label="Min $">
          <Input
            inputMode="decimal"
            value={filters.minPrice}
            onChange={(e) => onChange({ ...filters, minPrice: e.target.value })}
            placeholder="0.00"
          />
        </Field>
        <Field label="Max $">
          <Input
            inputMode="decimal"
            value={filters.maxPrice}
            onChange={(e) => onChange({ ...filters, maxPrice: e.target.value })}
            placeholder="Any"
          />
        </Field>
      </div>
      <Button variant="ghost" size="sm" className="mt-3" onClick={onReset}>
        Reset filters
      </Button>
    </div>
  );
}
