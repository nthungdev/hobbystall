import { Ellipsis, LogOut } from "lucide-react";
import { useState } from "react";
import { NavLink, useLocation } from "react-router-dom";
import { useAuth } from "@/components/auth/auth-provider";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { ALL_NAV_ITEMS, type NavItem } from "./nav-items";
import { useSignOut } from "./user-menu";

const PRIMARY = ["/", "/prices", "/transactions", "/inventory"];
const SHORT: Record<string, string> = { "/prices": "Prices" };

const tabClass =
  "flex min-h-11 min-w-0 flex-1 flex-col items-center justify-center gap-0.5 rounded-md px-1 text-2xs font-medium text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring";

export function BottomTabBar() {
  const { can } = useAuth();
  const location = useLocation();
  const [moreOpen, setMoreOpen] = useState(false);
  const signOut = useSignOut();
  const primary = PRIMARY.map((to) =>
    ALL_NAV_ITEMS.find((i) => i.to === to),
  ).filter((i): i is NavItem => !!i);
  const more = ALL_NAV_ITEMS.filter(
    (i) => !PRIMARY.includes(i.to) && (!i.role || can(i.role)),
  );
  const moreActive = more.some((i) => location.pathname.startsWith(i.to));

  return (
    <>
      <nav
        aria-label="Main"
        className="fixed inset-x-0 bottom-0 z-30 flex h-[calc(56px+env(safe-area-inset-bottom))] items-stretch gap-1 border-t bg-background/95 px-1 pb-[env(safe-area-inset-bottom)] pt-1 backdrop-blur md:hidden"
      >
        {primary.map((item) => {
          const Icon = item.icon;
          return (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              className={({ isActive }) =>
                cn(tabClass, isActive && "text-primary")
              }
            >
              <Icon className="size-5" aria-hidden />
              <span className="truncate">{SHORT[item.to] ?? item.label}</span>
            </NavLink>
          );
        })}
        <button
          type="button"
          onClick={() => setMoreOpen(true)}
          aria-haspopup="dialog"
          className={cn(tabClass, moreActive && "text-primary")}
        >
          <Ellipsis className="size-5" aria-hidden />
          <span>More</span>
        </button>
      </nav>
      <Dialog open={moreOpen} onOpenChange={setMoreOpen}>
        <DialogContent className="bottom-0 top-auto max-w-none translate-y-0 rounded-b-none rounded-t-xl pb-[max(1.25rem,env(safe-area-inset-bottom))] sm:max-w-lg">
          <DialogTitle>More</DialogTitle>
          <DialogDescription className="sr-only">
            More pages and account actions
          </DialogDescription>
          <ul className="flex flex-col gap-1">
            {more.map((item) => {
              const Icon = item.icon;
              return (
                <li key={item.to}>
                  <NavLink
                    to={item.to}
                    onClick={() => setMoreOpen(false)}
                    className={({ isActive }) =>
                      cn(
                        "flex min-h-11 items-center gap-3 rounded-md px-3 text-md hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                        isActive && "bg-accent text-accent-foreground",
                      )
                    }
                  >
                    <Icon className="size-5" aria-hidden />
                    {item.label}
                  </NavLink>
                </li>
              );
            })}
            <li>
              <button
                type="button"
                onClick={() => {
                  setMoreOpen(false);
                  void signOut();
                }}
                className="flex min-h-11 w-full items-center gap-3 rounded-md px-3 text-md hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <LogOut className="size-5" aria-hidden />
                Sign out
              </button>
            </li>
          </ul>
        </DialogContent>
      </Dialog>
    </>
  );
}
