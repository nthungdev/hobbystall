import type { Role } from "@hobbystall/shared";
import {
  FileUp,
  type LucideIcon,
  MapPin,
  Palette,
  Plug,
  ScrollText,
  Users,
} from "lucide-react";
import { NavLink, Outlet } from "react-router-dom";
import { useAuth } from "@/components/auth/auth-provider";
import { PageHeader } from "@/components/states";
import { cn } from "@/lib/utils";

const ITEMS: { to: string; label: string; icon: LucideIcon; role?: Role }[] = [
  { to: "locations", label: "Locations", icon: MapPin, role: "admin" },
  { to: "users", label: "Users & roles", icon: Users, role: "admin" },
  { to: "integrations", label: "Integrations", icon: Plug, role: "admin" },
  { to: "import", label: "Import from sheet", icon: FileUp, role: "admin" },
  { to: "audit", label: "Audit log", icon: ScrollText, role: "admin" },
  { to: "market-colors", label: "Market colors", icon: Palette },
];

export default function SettingsLayout() {
  const { can } = useAuth();
  return (
    <div className="mx-auto flex max-w-screen-2xl flex-col gap-6 px-4 py-6 md:px-6 xl:px-8">
      <PageHeader title="Settings" />
      <div className="flex flex-col gap-6 md:flex-row">
        <nav aria-label="Settings" className="md:w-52 md:shrink-0">
          <ul className="flex flex-wrap gap-1 md:flex-col">
            {ITEMS.filter((item) => !item.role || can(item.role)).map(
              ({ to, label, icon: Icon }) => (
                <li key={to}>
                  <NavLink
                    to={to}
                    className={({ isActive }) =>
                      cn(
                        "flex h-10 items-center gap-2 rounded-md px-3 text-base text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring coarse:h-11",
                        isActive &&
                          "bg-accent text-accent-foreground hover:bg-accent",
                      )
                    }
                  >
                    <Icon className="size-4" aria-hidden />
                    {label}
                  </NavLink>
                </li>
              ),
            )}
          </ul>
        </nav>
        <div className="min-w-0 flex-1">
          <Outlet />
        </div>
      </div>
    </div>
  );
}
