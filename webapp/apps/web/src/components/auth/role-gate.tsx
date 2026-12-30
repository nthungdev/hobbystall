import { AUTH_MESSAGES, type Role } from "@hobbystall/shared";
import { ShieldExclamationPoint } from "lucide-react";
import type { ReactNode } from "react";
import { EmptyState } from "@/components/states";
import { useAuth } from "./auth-provider";

/** Hides children when the user's role is below `minRole` (controls are hidden, not disabled). */
export function RoleGate({
  minRole,
  children,
  fallback = null,
}: {
  minRole: Role;
  children: ReactNode;
  fallback?: ReactNode;
}) {
  return useAuth().can(minRole) ? <>{children}</> : <>{fallback}</>;
}

/** Route guard: renders a permission message instead of the page for lower roles. */
export function RequireRole({
  minRole,
  children,
}: {
  minRole: Role;
  children: ReactNode;
}) {
  const { can } = useAuth();
  if (can(minRole)) return <>{children}</>;
  return (
    <div className="mx-auto max-w-screen-2xl px-4 py-10 md:px-6">
      <EmptyState
        icon={ShieldExclamationPoint}
        title="No access"
        body={AUTH_MESSAGES.forbidden}
      />
    </div>
  );
}
