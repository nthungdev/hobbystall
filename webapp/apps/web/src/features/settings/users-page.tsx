import {
  type AdminUser,
  AUTH_MESSAGES,
  createUserRequestSchema,
  ROLES,
  type Role,
} from "@hobbystall/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { UserPlus } from "lucide-react";
import { type FormEvent, useState } from "react";
import { useAuth } from "@/components/auth/auth-provider";
import { ErrorState } from "@/components/states";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Skeleton } from "@/components/ui/skeleton";
import { toast } from "@/components/ui/toast";
import { api, isApiError } from "@/lib/api-client";
import { APP_NAME } from "@/lib/app-name";
import { errorMessage } from "@/lib/errors";
import { relativeTime } from "@/lib/format";

const ROLE_LABEL: Record<Role, string> = {
  viewer: "Viewer",
  editor: "Editor",
  admin: "Admin",
};
const ROLE_ORDER: Role[] = ["viewer", "editor", "admin"];

function userError(error: unknown): string {
  if (
    isApiError(error) &&
    error.code === "CONFLICT" &&
    /admin/i.test(error.message)
  )
    return AUTH_MESSAGES.lastAdmin;
  return errorMessage(error);
}

function InviteDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const queryClient = useQueryClient();
  const [form, setForm] = useState({
    email: "",
    displayName: "",
    role: "viewer" as Role,
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const create = useMutation({
    mutationFn: () => api("users.create", { body: form }),
    onSuccess: (user) => {
      toast({
        title:
          "Invited " +
          user.email +
          ". They can sign in with Google after their email is verified.",
        tone: "success",
      });
      void queryClient.invalidateQueries({ queryKey: ["users"] });
      setForm({ email: "", displayName: "", role: "viewer" });
      onOpenChange(false);
    },
    onError: (e) =>
      setErrors(isApiError(e) && e.fields ? e.fields : { "": errorMessage(e) }),
  });
  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    const parsed = createUserRequestSchema.safeParse(form);
    if (!parsed.success) {
      const next: Record<string, string> = {};
      for (const issue of parsed.error.issues)
        next[String(issue.path[0] ?? "")] ??= issue.message;
      setErrors(next);
      return;
    }
    setErrors({});
    create.mutate();
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Invite user</DialogTitle>
          <DialogDescription>
            {APP_NAME} is invite-only. The user must sign in with Google using
            this email address.
          </DialogDescription>
        </DialogHeader>
        <form
          onSubmit={onSubmit}
          noValidate
          className="flex flex-col gap-4"
          aria-busy={create.isPending}
        >
          <Field label="Email" required error={errors.email}>
            <Input
              type="email"
              autoComplete="off"
              value={form.email}
              onChange={(e) => setForm({ ...form, email: e.target.value })}
            />
          </Field>
          <Field label="Display name" required error={errors.displayName}>
            <Input
              value={form.displayName}
              maxLength={100}
              onChange={(e) =>
                setForm({ ...form, displayName: e.target.value })
              }
            />
          </Field>
          <Field label="Role">
            <NativeSelect
              value={form.role}
              onChange={(e) =>
                setForm({ ...form, role: e.target.value as Role })
              }
            >
              {ROLE_ORDER.map((r) => (
                <option key={r} value={r}>
                  {ROLE_LABEL[r]}
                </option>
              ))}
            </NativeSelect>
          </Field>
          <p role="alert" className="min-h-5 text-sm text-destructive">
            {errors[""]}
          </p>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={create.isPending}>
              {create.isPending ? "Adding…" : "Add user"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function UsersTableRow({
  user,
  isSelf,
  onChangeRole,
  onToggleStatus,
}: {
  user: AdminUser;
  isSelf: boolean;
  onChangeRole: (role: Role) => void;
  onToggleStatus: () => void;
}) {
  return (
    <tr className="h-12">
      <td className="border-b px-4 font-medium">
        {user.displayName}
        {isSelf ? (
          <span className="ml-1 text-muted-foreground">(you)</span>
        ) : null}
      </td>
      <td className="border-b px-4">{user.email}</td>
      <td className="border-b px-4">
        <NativeSelect
          aria-label={"Role for " + user.displayName}
          value={user.role}
          onChange={(e) => onChangeRole(e.target.value as Role)}
          className="h-8 w-28"
        >
          {ROLES.slice()
            .reverse()
            .map((r) => (
              <option key={r} value={r}>
                {ROLE_LABEL[r]}
              </option>
            ))}
        </NativeSelect>
      </td>
      <td className="border-b px-4">
        {user.status === "active" ? (
          <Badge tone="buy">Active</Badge>
        ) : (
          <Badge tone="outline">Deactivated</Badge>
        )}
      </td>
      <td className="border-b px-4 text-muted-foreground">
        {user.lastLoginAt ? relativeTime(user.lastLoginAt) : "Never"}
      </td>
      <td className="border-b px-4 text-right">
        <Button variant="ghost" size="sm" onClick={onToggleStatus}>
          {user.status === "active" ? "Deactivate" : "Reactivate"}
        </Button>
      </td>
    </tr>
  );
}

export default function UsersPage() {
  const queryClient = useQueryClient();
  const { user: me } = useAuth();
  const [inviteOpen, setInviteOpen] = useState(false);
  const users = useQuery({
    queryKey: ["users"],
    queryFn: ({ signal }) =>
      api("users.list", { query: { pageSize: 200 }, signal }),
  });
  const patch = useMutation({
    mutationFn: ({
      user,
      body,
    }: {
      user: AdminUser;
      body: { role?: Role; disabled?: boolean };
    }) => api("users.update", { params: { id: user.id }, body }),
    onSuccess: () =>
      void queryClient.invalidateQueries({ queryKey: ["users"] }),
    onError: (e) => {
      toast({ title: userError(e), tone: "error" });
      void queryClient.invalidateQueries({ queryKey: ["users"] });
    },
  });

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-base text-muted-foreground">
          Viewers read and check prices. Editors also log, edit and void. Admins
          also manage settings.
        </p>
        <Button onClick={() => setInviteOpen(true)}>
          <UserPlus aria-hidden /> Invite
        </Button>
      </div>
      <Card className="relative overflow-x-auto">
        {users.error ? (
          <ErrorState
            title="Couldn't load users."
            body={errorMessage(users.error)}
            onRetry={() => void users.refetch()}
          />
        ) : (
          <table className="w-full min-w-[720px] border-separate border-spacing-0 text-sm">
            <thead>
              <tr className="bg-muted text-xs text-muted-foreground">
                <th className="h-10 px-4 text-left font-semibold">Name</th>
                <th className="px-4 text-left font-semibold">Email</th>
                <th className="px-4 text-left font-semibold">Role</th>
                <th className="px-4 text-left font-semibold">Status</th>
                <th className="px-4 text-left font-semibold">Last active</th>
                <th className="px-4">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {users.isPending
                ? Array.from({ length: 3 }, (_, i) => (
                    <tr key={i} aria-hidden className="h-12">
                      <td colSpan={6} className="border-b px-4">
                        <Skeleton className="h-4 w-full" />
                      </td>
                    </tr>
                  ))
                : users.data.map((u) => (
                    <UsersTableRow
                      key={u.id}
                      user={u}
                      isSelf={u.id === me?.id}
                      onChangeRole={(role) =>
                        patch.mutate({ user: u, body: { role } })
                      }
                      onToggleStatus={() =>
                        patch.mutate({
                          user: u,
                          body: { disabled: u.status === "active" },
                        })
                      }
                    />
                  ))}
            </tbody>
          </table>
        )}
      </Card>
      <InviteDialog open={inviteOpen} onOpenChange={setInviteOpen} />
    </div>
  );
}
