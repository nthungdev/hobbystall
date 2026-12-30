import type { Role } from "@hobbystall/shared";
import {
  ArrowLeftRight,
  Boxes,
  LayoutDashboard,
  Library,
  type LucideIcon,
  Settings,
  Shuffle,
  Tag,
  Users,
} from "lucide-react";
import { APP_NAME } from "@/lib/app-name";

export interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  end?: boolean;
  role?: Role;
  /** Second key of the "G then …" shortcut. */
  goKey: string;
}

export interface NavGroup {
  label: string;
  items: NavItem[];
}

export const NAV_GROUPS: NavGroup[] = [
  {
    label: "Overview",
    items: [
      {
        to: "/",
        label: "Dashboard",
        icon: LayoutDashboard,
        end: true,
        goKey: "d",
      },
    ],
  },
  {
    label: "Trade",
    items: [
      {
        to: "/transactions",
        label: "Transactions",
        icon: ArrowLeftRight,
        goKey: "t",
      },
      { to: "/conversions", label: "Conversions", icon: Shuffle, goKey: "c" },
      { to: "/users", label: "Users", icon: Users, role: "admin", goKey: "u" },
    ],
  },
  {
    label: "Stock",
    items: [
      { to: "/inventory", label: "Inventory", icon: Boxes, goKey: "i" },
      { to: "/catalog", label: "Catalog", icon: Library, goKey: "k" },
    ],
  },
  {
    label: "Market",
    items: [{ to: "/prices", label: "Price Checker", icon: Tag, goKey: "p" }],
  },
];

export const SETTINGS_ITEM: NavItem = {
  to: "/settings",
  label: "Settings",
  icon: Settings,
  goKey: "s",
};

export const ALL_NAV_ITEMS: NavItem[] = [
  ...NAV_GROUPS.flatMap((g) => g.items),
  SETTINGS_ITEM,
];

/** Title for the mobile top bar. */
export function pageTitle(pathname: string): string {
  if (pathname.startsWith("/account")) return "Account";
  const match = ALL_NAV_ITEMS.filter((i) =>
    i.end
      ? pathname === i.to
      : pathname === i.to || pathname.startsWith(i.to + "/"),
  );
  return match[0]?.label ?? APP_NAME;
}
