import { API_BASE_PATH, AUTH_MESSAGES } from "@hobbystall/shared";
import { Navigate, useSearchParams } from "react-router-dom";
import { useAuth } from "@/components/auth/auth-provider";
import { Credits } from "@/components/credits";
import { Spinner } from "@/components/states";
import { APP_INITIAL, APP_NAME } from "@/lib/app-name";

function safeNext(next: string | null): string {
  if (!next) return "/";
  if (
    !next.startsWith("/") ||
    next.startsWith("//") ||
    next.includes("\\") ||
    next.startsWith("/login")
  )
    return "/";
  const target = new URL(next, window.location.origin);
  // The URL parser turns "/.//host" into "//host", which the router refuses as another site.
  return target.origin === window.location.origin &&
    !target.pathname.startsWith("//")
    ? `${target.pathname}${target.search}${target.hash}`
    : "/";
}

const ERROR_MESSAGES: Record<string, string> = {
  canceled: AUTH_MESSAGES.googleCanceled,
  unknown: AUTH_MESSAGES.unknownInvite,
  disabled: AUTH_MESSAGES.disabledAccount,
  unverified: AUTH_MESSAGES.unverifiedEmail,
  google: AUTH_MESSAGES.googleUnavailable,
};

export default function LoginPage() {
  const { user, loading } = useAuth();
  const [params] = useSearchParams();
  const next = safeNext(params.get("next"));
  const expired = params.get("expired") === "1";
  const error = ERROR_MESSAGES[params.get("error") ?? ""];
  const signIn =
    API_BASE_PATH + "/auth/google?next=" + encodeURIComponent(next);

  if (loading)
    return (
      <div
        className="flex min-h-dvh items-center justify-center"
        aria-busy="true"
      >
        <Spinner />
      </div>
    );
  if (user) return <Navigate to={next} replace />;

  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-6 bg-subtle px-4 py-10">
      <div className="w-full max-w-sm rounded-xl border bg-card p-6 shadow-e2">
        <div className="mb-6 flex flex-col items-center gap-3 text-center">
          <span
            aria-hidden
            className="flex size-10 items-center justify-center rounded-lg bg-primary text-md font-bold text-primary-foreground"
          >
            {APP_INITIAL}
          </span>
          <h1 className="text-xl font-semibold">Sign in to {APP_NAME}</h1>
        </div>
        {expired ? (
          <output className="mb-4 block rounded-md bg-warning-soft px-3 py-2 text-sm text-warning">
            {AUTH_MESSAGES.sessionExpired}
          </output>
        ) : null}
        {error ? (
          <p
            role="alert"
            className="mb-4 rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive"
          >
            {error}
          </p>
        ) : null}
        <a
          href={signIn}
          className="flex min-h-11 w-full items-center justify-center gap-2 rounded-md border bg-background px-4 text-sm font-medium hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <svg aria-hidden="true" viewBox="0 0 24 24" className="size-5">
            <path
              fill="#4285F4"
              d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.77h3.57c2.09-1.92 3.27-4.75 3.27-8.1Z"
            />
            <path
              fill="#34A853"
              d="M12 23c2.97 0 5.46-.98 7.28-2.65l-3.57-2.77c-.99.66-2.25 1.06-3.71 1.06-2.86 0-5.28-1.93-6.15-4.53H2.16v2.84A11 11 0 0 0 12 23Z"
            />
            <path
              fill="#FBBC05"
              d="M5.85 14.11a6.6 6.6 0 0 1 0-4.22V7.05H2.16a11 11 0 0 0 0 9.9l3.69-2.84Z"
            />
            <path
              fill="#EA4335"
              d="M12 5.36c1.62 0 3.07.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1a11 11 0 0 0-9.84 6.05l3.69 2.84c.87-2.6 3.29-4.53 6.15-4.53Z"
            />
          </svg>
          Continue with Google
        </a>
      </div>
      <Credits className="max-w-sm justify-center text-center" />
    </main>
  );
}
