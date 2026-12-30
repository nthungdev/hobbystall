import { PanelLeftClose, PanelLeftOpen } from "lucide-react";
import { NavLink } from "react-router-dom";
import { useAuth } from "@/components/auth/auth-provider";
import { Kbd } from "@/components/ui/kbd";
import { Tooltip } from "@/components/ui/tooltip";
import { useIsDesktop } from "@/hooks/use-media-query";
import { APP_INITIAL, APP_NAME } from "@/lib/app-name";
import { cn } from "@/lib/utils";
import { NAV_GROUPS, type NavItem, SETTINGS_ITEM } from "./nav-items";

function NavEntry({ item, rail }: { item: NavItem; rail: boolean }) {
  const Icon = item.icon;
  const link = (
    <NavLink
      to={item.to}
      end={item.end}
      aria-label={rail ? item.label : undefined}
      className={({ isActive }) =>
        cn(
          "group flex h-10 items-center gap-3 rounded-md px-2.5 text-base font-medium text-muted-foreground transition-colors duration-fast hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
          isActive &&
            "bg-accent text-accent-foreground hover:bg-accent hover:text-accent-foreground",
          rail && "justify-center px-0",
        )
      }
    >
      <Icon className="size-5 shrink-0" aria-hidden />
      {rail ? null : <span className="truncate">{item.label}</span>}
    </NavLink>
  );
  return rail ? (
    <Tooltip content={item.label} side="right">
      {link}
    </Tooltip>
  ) : (
    link
  );
}

export function SidebarNav({
  collapsed,
  onToggle,
}: {
  collapsed: boolean;
  onToggle: () => void;
}) {
  const { can } = useAuth();
  const desktop = useIsDesktop();
  const rail = !desktop || collapsed;
  return (
    <aside
      aria-label="Main"
      className={cn(
        "sticky top-0 hidden h-dvh shrink-0 flex-col border-r bg-subtle md:flex",
        rail ? "w-rail" : "w-sidebar",
        "transition-[width] duration-base ease-out motion-reduce:transition-none",
      )}
    >
      <div
        className={cn(
          "flex h-topbar shrink-0 items-center gap-2 border-b px-3",
          rail && "justify-center px-0",
        )}
      >
        <span
          aria-hidden
          className="flex size-8 items-center justify-center rounded-lg bg-primary text-sm font-bold text-primary-foreground"
        >
          {APP_INITIAL}
        </span>
        {rail ? (
          <span className="sr-only">{APP_NAME}</span>
        ) : (
          <span className="text-md font-semibold">{APP_NAME}</span>
        )}
      </div>
      <nav className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-2 py-3">
        {NAV_GROUPS.map((group) => (
          <div key={group.label} className="flex flex-col gap-0.5">
            {rail ? (
              <span className="sr-only">{group.label}</span>
            ) : (
              <span className="px-2.5 pb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                {group.label}
              </span>
            )}
            {group.items
              .filter((item) => !item.role || can(item.role))
              .map((item) => (
                <NavEntry key={item.to} item={item} rail={rail} />
              ))}
          </div>
        ))}
      </nav>
      <div className="flex shrink-0 flex-col gap-0.5 border-t px-2 py-2">
        <NavEntry item={SETTINGS_ITEM} rail={rail} />
        {desktop ? (
          <Tooltip
            content={
              <span className="flex items-center gap-1">
                {collapsed ? "Expand sidebar" : "Collapse sidebar"}{" "}
                <Kbd className="border-transparent">[</Kbd>
              </span>
            }
            side="right"
          >
            <button
              type="button"
              onClick={onToggle}
              aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
              aria-expanded={!collapsed}
              className={cn(
                "flex h-10 items-center gap-3 rounded-md px-2.5 text-base text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                rail && "justify-center px-0",
              )}
            >
              {collapsed ? (
                <PanelLeftOpen className="size-5" aria-hidden />
              ) : (
                <PanelLeftClose className="size-5" aria-hidden />
              )}
              {rail ? null : <span>Collapse</span>}
            </button>
          </Tooltip>
        ) : null}
      </div>
    </aside>
  );
}
