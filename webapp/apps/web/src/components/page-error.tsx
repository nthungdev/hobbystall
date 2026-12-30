import { Component, type ReactNode } from "react";
import { useRouteError } from "react-router-dom";
import { APP_NAME } from "@/lib/app-name";
import { PageLoadError } from "@/lib/lazy-page";
import { ErrorState } from "./states";

/** What a person sees when a page cannot be shown, with a way to continue. */
export function PageError({ error }: { error: unknown }) {
  const notLoaded = error instanceof PageLoadError;
  return (
    <ErrorState
      title={
        notLoaded ? "Couldn't load this page." : "This page stopped working."
      }
      body={
        notLoaded
          ? `${APP_NAME} may have been updated since you opened this tab, or the connection dropped. Reload to continue.`
          : "Reload to continue. Changes you saved are kept."
      }
      onRetry={() => window.location.reload()}
      retryLabel="Reload"
      className="py-16"
    />
  );
}

/** Keeps the navigation usable when the page inside fails. Going to another `page` clears the error. */
export class PageErrorBoundary extends Component<
  { page: string; children: ReactNode },
  { error: unknown }
> {
  override state: { error: unknown } = { error: null };

  static getDerivedStateFromError(error: unknown) {
    return { error };
  }

  override componentDidUpdate(previous: { page: string }) {
    if (this.state.error && previous.page !== this.props.page)
      this.setState({ error: null });
  }

  override render() {
    return this.state.error ? (
      <PageError error={this.state.error} />
    ) : (
      this.props.children
    );
  }
}

/** The router's last resort, for errors outside a page. */
export function RouteError() {
  return (
    <main className="flex min-h-dvh items-center justify-center">
      <PageError error={useRouteError()} />
    </main>
  );
}
