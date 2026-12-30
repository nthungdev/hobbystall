import { ChevronDown, Plus } from "lucide-react";
import { RoleGate } from "@/components/auth/role-gate";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  newConversionHref,
  newTransactionHref,
  useOpenDrawer,
} from "@/lib/navigation";
import { cn } from "@/lib/utils";

/** New buy, with a menu for New sell and Convert. Hidden for viewers. */
export function NewSplitButton({ compact }: { compact?: boolean }) {
  const openDrawer = useOpenDrawer();
  return (
    <RoleGate minRole="editor">
      <div className="inline-flex items-stretch rounded-md shadow-e1">
        <Button
          onClick={() => openDrawer(newTransactionHref({ type: "buy" }))}
          className={cn("rounded-r-none shadow-none", compact && "px-3")}
          aria-label={compact ? "New buy" : undefined}
        >
          <Plus aria-hidden />
          {compact ? <span aria-hidden>New</span> : "New buy"}
        </Button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              aria-label="More new options"
              className="w-9 rounded-l-none border-l border-primary-foreground/30 px-0 shadow-none coarse:w-11"
            >
              <ChevronDown aria-hidden />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem
              onSelect={() => openDrawer(newTransactionHref({ type: "buy" }))}
            >
              New buy <DropdownMenuShortcut>N B</DropdownMenuShortcut>
            </DropdownMenuItem>
            <DropdownMenuItem
              onSelect={() => openDrawer(newTransactionHref({ type: "sell" }))}
            >
              New sell <DropdownMenuShortcut>N S</DropdownMenuShortcut>
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => openDrawer(newConversionHref())}>
              Convert <DropdownMenuShortcut>N C</DropdownMenuShortcut>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </RoleGate>
  );
}
