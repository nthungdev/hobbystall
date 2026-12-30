import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Kbd } from "@/components/ui/kbd";
import { MOD_LABEL } from "@/lib/utils";

const GROUPS: { title: string; rows: [string[], string][] }[] = [
  {
    title: "Global",
    rows: [
      [[MOD_LABEL, "K"], "Command palette"],
      [["/"], "Focus the page's search"],
      [["?"], "Show this sheet"],
      [["["], "Collapse or expand the sidebar"],
      [["Esc"], "Close the top layer"],
    ],
  },
  {
    title: "Go to",
    rows: [
      [["G", "D"], "Dashboard"],
      [["G", "P"], "Price Checker"],
      [["G", "T"], "Transactions"],
      [["G", "C"], "Conversions"],
      [["G", "I"], "Inventory"],
      [["G", "K"], "Catalog"],
      [["G", "S"], "Settings"],
    ],
  },
  {
    title: "Create",
    rows: [
      [["N", "B"], "New buy"],
      [["N", "S"], "New sell"],
      [["N", "C"], "Convert"],
      [[MOD_LABEL, "Enter"], "Save the open form"],
      [[MOD_LABEL, "Shift", "Enter"], "Save & add another"],
    ],
  },
  {
    title: "Price Checker",
    rows: [
      [["F"], "Toggle filters"],
      [["↑", "↓"], "Move between results"],
      [["C"], "Copy the selected price"],
      [["B"], "Use the price in a new buy"],
      [["S"], "Use the price in a new sell"],
    ],
  },
  {
    title: "Transactions",
    rows: [
      [["Space"], "Select row"],
      [[MOD_LABEL, "A"], "Select all"],
      [[MOD_LABEL, "⌫"], "Void selected"],
      [[MOD_LABEL, "Z"], "Undo void"],
      [["E"], "Export CSV"],
    ],
  },
];

export function ShortcutSheet({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>Keyboard shortcuts</DialogTitle>
          <DialogDescription>
            Letter shortcuts are ignored while you type in a field.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-6 sm:grid-cols-2">
          {GROUPS.map((group) => (
            <section key={group.title}>
              <h3 className="mb-2 text-sm font-semibold text-muted-foreground">
                {group.title}
              </h3>
              <dl className="flex flex-col gap-1.5">
                {group.rows.map(([keys, label]) => (
                  <div
                    key={label}
                    className="flex items-center justify-between gap-4"
                  >
                    <dt className="text-base">{label}</dt>
                    <dd className="flex shrink-0 items-center gap-1">
                      {keys.map((k, i) => (
                        <Kbd key={i}>{k}</Kbd>
                      ))}
                    </dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}
