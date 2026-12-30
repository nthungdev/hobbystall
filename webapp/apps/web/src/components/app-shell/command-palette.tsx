import { MIN_QUERY_LENGTH, normalizeKey } from "@hobbystall/shared";
import { useQuery } from "@tanstack/react-query";
import { Command } from "cmdk";
import { Clock, Download, Plus, Search, Shuffle, Tag } from "lucide-react";
import { type ReactNode, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "@/components/auth/auth-provider";
import { Kbd } from "@/components/ui/kbd";
import { useDebounced } from "@/hooks/use-debounced";
import { api, buildQuery, exportCsvUrl } from "@/lib/api-client";
import {
  newConversionHref,
  newTransactionHref,
  useOpenDrawer,
} from "@/lib/navigation";
import { pushRecent, readRecent } from "@/lib/recent";
import { hasPrimaryModifier, MOD_LABEL } from "@/lib/utils";
import { ALL_NAV_ITEMS } from "./nav-items";

const itemClass =
  "flex min-h-10 cursor-default select-none items-center gap-3 rounded-md px-3 py-2 text-base aria-disabled:opacity-60 data-[selected=true]:bg-accent data-[selected=true]:text-accent-foreground coarse:min-h-11 [&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:text-muted-foreground";
const groupClass =
  "[&_[cmdk-group-heading]]:px-3 [&_[cmdk-group-heading]]:pb-1 [&_[cmdk-group-heading]]:pt-3 [&_[cmdk-group-heading]]:text-xs [&_[cmdk-group-heading]]:font-semibold [&_[cmdk-group-heading]]:text-muted-foreground";

function Hint({ children }: { children: ReactNode }) {
  return (
    <span className="ml-auto flex shrink-0 items-center gap-1">{children}</span>
  );
}

export function CommandPalette({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const navigate = useNavigate();
  const openDrawer = useOpenDrawer();
  const { can } = useAuth();
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState("");
  const term = useDebounced(search.trim(), 150);

  useEffect(() => {
    if (!open) setSearch("");
  }, [open]);

  const catalog = useQuery({
    queryKey: ["palette", "products", term],
    queryFn: ({ signal }) =>
      api("products.list", { query: { q: term, pageSize: 8 }, signal }),
    enabled: open && term.length > 0,
    staleTime: 30_000,
  });
  const stock = useQuery({
    queryKey: ["palette", "inventory", term],
    queryFn: ({ signal }) =>
      api("inventory.list", { query: { q: term, pageSize: 50 }, signal }),
    enabled: open && term.length > 0,
    staleTime: 30_000,
  });
  const stockById = useMemo(
    () => new Map((stock.data ?? []).map((r) => [r.productId, r.inStock])),
    [stock.data],
  );
  const recent = useMemo(() => (open ? readRecent() : []), [open]);

  const run = (fn: () => void) => {
    onOpenChange(false);
    fn();
  };

  const trimmed = search.trim();
  const pokeReady = trimmed.length >= MIN_QUERY_LENGTH;
  const products = catalog.data ?? [];

  return (
    <Command.Dialog
      open={open}
      onOpenChange={onOpenChange}
      label="Command palette"
      value={selected}
      onValueChange={setSelected}
      loop
      onKeyDown={(event) => {
        if (
          event.key === "Enter" &&
          hasPrimaryModifier(event) &&
          selected.startsWith("product:") &&
          can("editor")
        ) {
          event.preventDefault();
          const product = products.find(
            (p) => "product:" + p.id === selected.split("\u0000")[0],
          );
          if (product) {
            run(() =>
              openDrawer(
                newTransactionHref({
                  type: "buy",
                  productId: product.id,
                  product: product.name,
                  set: product.setName ?? product.category ?? undefined,
                  variant: product.variant,
                }),
              ),
            );
          }
        }
      }}
      overlayClassName="fixed inset-0 z-50 bg-foreground/40 data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:duration-slow"
      contentClassName="fixed inset-0 z-50 flex flex-col overflow-hidden bg-popover text-popover-foreground shadow-e3 outline-none data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:duration-slow md:inset-auto md:left-1/2 md:top-[12vh] md:max-h-[70vh] md:w-[640px] md:-translate-x-1/2 md:rounded-xl md:border"
    >
      <div className="flex items-center gap-2 border-b px-3">
        <Search className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        <Command.Input
          value={search}
          onValueChange={setSearch}
          placeholder="Search or jump…"
          maxLength={200}
          className="h-14 min-w-0 flex-1 bg-transparent text-md outline-none placeholder:text-muted-foreground"
        />
        <button
          type="button"
          onClick={() => onOpenChange(false)}
          className="rounded-md px-2 py-1 text-xs text-muted-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          Esc
        </button>
      </div>
      <Command.List className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-2 md:max-h-[calc(70vh-3.5rem)]">
        <Command.Empty className="px-3 py-6 text-center text-base text-muted-foreground">
          No matches.
        </Command.Empty>

        <Command.Group heading="Actions" className={groupClass}>
          {can("editor") ? (
            <>
              <Command.Item
                className={itemClass}
                value="action:new-buy"
                keywords={["new buy", "purchase"]}
                onSelect={() =>
                  run(() => openDrawer(newTransactionHref({ type: "buy" })))
                }
              >
                <Plus aria-hidden /> New buy
                <Hint>
                  <Kbd>N</Kbd>
                  <Kbd>B</Kbd>
                </Hint>
              </Command.Item>
              <Command.Item
                className={itemClass}
                value="action:new-sell"
                keywords={["new sell", "sale"]}
                onSelect={() =>
                  run(() => openDrawer(newTransactionHref({ type: "sell" })))
                }
              >
                <Plus aria-hidden /> New sell
                <Hint>
                  <Kbd>N</Kbd>
                  <Kbd>S</Kbd>
                </Hint>
              </Command.Item>
              <Command.Item
                className={itemClass}
                value="action:convert"
                keywords={["convert inventory", "open box"]}
                onSelect={() => run(() => openDrawer(newConversionHref()))}
              >
                <Shuffle aria-hidden /> Convert inventory
                <Hint>
                  <Kbd>N</Kbd>
                  <Kbd>C</Kbd>
                </Hint>
              </Command.Item>
            </>
          ) : null}
          <Command.Item
            className={itemClass}
            value="action:check-price"
            keywords={["check price", "price checker"]}
            onSelect={() => run(() => navigate("/prices"))}
          >
            <Tag aria-hidden /> Check price
            <Hint>
              <Kbd>G</Kbd>
              <Kbd>P</Kbd>
            </Hint>
          </Command.Item>
          <Command.Item
            className={itemClass}
            value="action:export-transactions"
            keywords={["export transactions csv", "download"]}
            onSelect={() =>
              run(() => window.location.assign(exportCsvUrl("transactions")))
            }
          >
            <Download aria-hidden /> Export transactions CSV
          </Command.Item>
        </Command.Group>

        <Command.Group heading="Navigate" className={groupClass}>
          {ALL_NAV_ITEMS.filter((i) => !i.role || can(i.role)).map((item) => {
            const Icon = item.icon;
            return (
              <Command.Item
                key={item.to}
                className={itemClass}
                value={"nav:" + item.label}
                onSelect={() => run(() => navigate(item.to))}
              >
                <Icon aria-hidden /> {item.label}
                <Hint>
                  <Kbd>G</Kbd>
                  <Kbd>{item.goKey.toUpperCase()}</Kbd>
                </Hint>
              </Command.Item>
            );
          })}
        </Command.Group>

        {products.length ? (
          <Command.Group heading="Catalog" className={groupClass}>
            {products.map((product) => {
              const inStock = stockById.get(product.id);
              return (
                <Command.Item
                  key={product.id}
                  className={itemClass}
                  value={
                    "product:" +
                    product.id +
                    "\u0000" +
                    normalizeKey(product.displayName)
                  }
                  keywords={[
                    product.displayName,
                    product.setName ?? "",
                    product.cardNumber ?? "",
                  ]}
                  onSelect={() =>
                    run(() => {
                      pushRecent({
                        kind: "product",
                        label: product.displayName,
                        href: "/catalog/" + product.id,
                      });
                      navigate("/catalog/" + product.id);
                    })
                  }
                >
                  <span className="flex min-w-0 flex-col">
                    <span className="truncate">{product.displayName}</span>
                    <span className="truncate text-xs text-muted-foreground">
                      {[product.setName ?? product.category, product.cardNumber]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                  </span>
                  <span className="tabular ml-auto shrink-0 text-xs text-muted-foreground">
                    {inStock !== undefined ? inStock + " in stock" : ""}
                  </span>
                </Command.Item>
              );
            })}
            {can("editor") ? (
              <p className="px-3 pb-1 pt-0.5 text-xs text-muted-foreground">
                Enter opens the product. {MOD_LABEL}+Enter starts a new buy with
                it.
              </p>
            ) : null}
          </Command.Group>
        ) : null}

        {trimmed ? (
          <Command.Group heading="PokeWallet" className={groupClass} forceMount>
            <Command.Item
              className={itemClass}
              value={"pokewallet:" + trimmed}
              forceMount
              disabled={!pokeReady}
              onSelect={() =>
                run(() => {
                  const href = "/prices" + buildQuery({ q: trimmed });
                  pushRecent({ kind: "search", label: trimmed, href });
                  navigate(href);
                })
              }
            >
              <Search aria-hidden />
              {pokeReady ? (
                <span className="truncate">
                  Search PokeWallet for “{trimmed}”
                </span>
              ) : (
                <span>Type at least 3 characters.</span>
              )}
            </Command.Item>
          </Command.Group>
        ) : null}

        {!trimmed && recent.length ? (
          <Command.Group heading="Recent" className={groupClass}>
            {recent.map((item) => (
              <Command.Item
                key={item.href}
                className={itemClass}
                value={"recent:" + item.href}
                onSelect={() => run(() => navigate(item.href))}
              >
                <Clock aria-hidden />{" "}
                <span className="truncate">{item.label}</span>
              </Command.Item>
            ))}
          </Command.Group>
        ) : null}
      </Command.List>
    </Command.Dialog>
  );
}
