import type { Counterparty, CounterpartyKind } from "@hobbystall/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Pencil } from "lucide-react";
import { type FormEvent, useId, useState } from "react";
import { ErrorState } from "@/components/states";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { toast } from "@/components/ui/toast";
import { api } from "@/lib/api-client";
import { errorMessage } from "@/lib/errors";

function LocationListRow({
  cp,
  editingName,
  onStartEdit,
  onChangeEdit,
  onSaveEdit,
  onCancelEdit,
  onToggleArchive,
}: {
  cp: Counterparty;
  editingName: string | null;
  onStartEdit: () => void;
  onChangeEdit: (value: string) => void;
  onSaveEdit: (name: string) => void;
  onCancelEdit: () => void;
  onToggleArchive: () => void;
}) {
  return (
    <li className="flex min-h-12 items-center gap-2 border-b px-3 py-1.5 last:border-b-0">
      {editingName !== null ? (
        <form
          className="flex flex-1 gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (editingName.trim()) onSaveEdit(editingName.trim());
          }}
        >
          <Input
            autoFocus
            aria-label={"Rename " + cp.name}
            value={editingName}
            maxLength={200}
            onChange={(e) => onChangeEdit(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") onCancelEdit();
            }}
            className="h-8"
          />
          <Button type="submit" size="sm">
            Save
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={onCancelEdit}
          >
            Cancel
          </Button>
        </form>
      ) : (
        <>
          <span className="min-w-0 flex-1 truncate">{cp.name}</span>
          {cp.archivedAt ? <Badge tone="outline">Archived</Badge> : null}
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={"Rename " + cp.name}
            onClick={onStartEdit}
          >
            <Pencil aria-hidden />
          </Button>
          <Button variant="ghost" size="sm" onClick={onToggleArchive}>
            {cp.archivedAt ? "Restore" : "Archive"}
          </Button>
        </>
      )}
    </li>
  );
}

function LocationList({
  kind,
  title,
  empty,
  showArchived,
}: {
  kind: CounterpartyKind;
  title: string;
  empty: string;
  showArchived: boolean;
}) {
  const queryClient = useQueryClient();
  const [name, setName] = useState("");
  const [editing, setEditing] = useState<{ id: string; name: string } | null>(
    null,
  );
  const list = useQuery({
    queryKey: ["counterparties", kind, "settings", showArchived],
    queryFn: ({ signal }) =>
      api("counterparties.list", {
        query: { kind, includeArchived: showArchived ? "true" : undefined },
        signal,
      }),
  });
  const done = () =>
    void queryClient.invalidateQueries({ queryKey: ["counterparties"] });
  const create = useMutation({
    mutationFn: (n: string) =>
      api("counterparties.create", { body: { kind, name: n } }),
    onSuccess: () => {
      setName("");
      done();
    },
    onError: (e) => toast({ title: errorMessage(e), tone: "error" }),
  });
  const patch = useMutation({
    mutationFn: ({
      cp,
      body,
    }: {
      cp: Counterparty;
      body: { name?: string; archived?: boolean };
    }) => api("counterparties.update", { params: { id: cp.id }, body }),
    onSuccess: () => {
      setEditing(null);
      done();
    },
    onError: (e) => toast({ title: errorMessage(e), tone: "error" }),
  });

  const onAdd = (event: FormEvent) => {
    event.preventDefault();
    if (name.trim()) create.mutate(name.trim());
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
      </CardHeader>
      <form onSubmit={onAdd} className="flex gap-2 border-b p-3">
        <Input
          aria-label={"New " + title.toLowerCase() + " name"}
          placeholder="Add a name"
          value={name}
          maxLength={200}
          onChange={(e) => setName(e.target.value)}
        />
        <Button
          type="submit"
          variant="outline"
          disabled={!name.trim() || create.isPending}
        >
          Add
        </Button>
      </form>
      {list.error ? (
        <ErrorState
          title="Couldn't load this panel."
          onRetry={() => void list.refetch()}
        />
      ) : list.isPending ? (
        <div className="flex flex-col gap-2 p-3" aria-hidden>
          <Skeleton className="h-8 w-full" />
          <Skeleton className="h-8 w-full" />
        </div>
      ) : list.data.length ? (
        <ul>
          {list.data.map((cp) => (
            <LocationListRow
              key={cp.id}
              cp={cp}
              editingName={editing?.id === cp.id ? editing.name : null}
              onStartEdit={() => setEditing({ id: cp.id, name: cp.name })}
              onChangeEdit={(value) => setEditing({ id: cp.id, name: value })}
              onSaveEdit={(trimmed) =>
                patch.mutate({ cp, body: { name: trimmed } })
              }
              onCancelEdit={() => setEditing(null)}
              onToggleArchive={() =>
                patch.mutate({ cp, body: { archived: !cp.archivedAt } })
              }
            />
          ))}
        </ul>
      ) : (
        <p className="p-4 text-base text-muted-foreground">{empty}</p>
      )}
    </Card>
  );
}

export default function LocationsPage() {
  const showArchivedId = useId();
  const [showArchived, setShowArchived] = useState(false);
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-base text-muted-foreground">
          Suppliers fill Where on buys; customers and platforms fill it on
          sells. Archived names stay on old transactions.
        </p>
        <label
          htmlFor={showArchivedId}
          className="flex h-10 items-center gap-2 text-base"
        >
          <Checkbox
            id={showArchivedId}
            checked={showArchived}
            onCheckedChange={(v) => setShowArchived(v === true)}
          />
          Show archived
        </label>
      </div>
      <div className="grid gap-4 xl:grid-cols-2">
        <LocationList
          kind="supplier"
          title="Suppliers"
          empty="No suppliers yet."
          showArchived={showArchived}
        />
        <LocationList
          kind="customer"
          title="Customers / Platforms"
          empty="No customers or platforms yet."
          showArchived={showArchived}
        />
      </div>
    </div>
  );
}
