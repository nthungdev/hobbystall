import {
  API_KEY_MESSAGES,
  putPokewalletKeyRequestSchema,
} from "@hobbystall/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { ErrorState, StatusLine } from "@/components/states";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { api, isApiError } from "@/lib/api-client";
import { errorMessage } from "@/lib/errors";
import { quotaStore } from "@/lib/quota-store";
import { ThumbnailsCard } from "./thumbnails-card";

type SettingsData = Awaited<ReturnType<typeof api<"settings.get">>>;

function PokewalletStatusSummary({
  settings,
  error,
  isPending,
  onRetry,
}: {
  settings: SettingsData | undefined;
  error: unknown;
  isPending: boolean;
  onRetry: () => void;
}) {
  if (error) {
    return (
      <ErrorState
        title="Couldn't load settings."
        body={errorMessage(error)}
        onRetry={onRetry}
      />
    );
  }
  if (isPending || !settings) {
    return <Skeleton className="h-16 w-full" />;
  }
  const quotaText =
    settings.quota &&
    (settings.quota.hour !== null || settings.quota.day !== null)
      ? (settings.quota.hour ?? "—") +
        "/hr · " +
        (settings.quota.day ?? "—") +
        "/day left"
      : "—";
  return (
    <dl className="grid grid-cols-[8rem_1fr] gap-x-4 gap-y-2 text-base">
      <dt className="text-muted-foreground">API key</dt>
      <dd className="flex flex-wrap items-center gap-2">
        {settings.pokewallet.configured ? (
          <Badge tone="buy">Configured</Badge>
        ) : (
          <Badge tone="warning">Not set</Badge>
        )}
        {settings.pokewallet.source === "env" ? (
          <span className="text-sm text-muted-foreground">
            Set by the server environment (POKEWALLET_API_KEY); it wins over a
            saved key.
          </span>
        ) : null}
      </dd>
      <dt className="text-muted-foreground">Quota</dt>
      <dd className="tabular">{quotaText}</dd>
    </dl>
  );
}

function PokewalletKeyForm({
  apiKey,
  isPending,
  onChangeKey,
  onSubmit,
  onCancel,
}: {
  apiKey: string;
  isPending: boolean;
  onChangeKey: (value: string) => void;
  onSubmit: (event: FormEvent) => void;
  onCancel: () => void;
}) {
  return (
    <form
      onSubmit={onSubmit}
      className="flex flex-col gap-3"
      aria-busy={isPending}
    >
      <Field
        label="New API key"
        hint="Write-only: the saved key is never shown again."
      >
        <Input
          type="password"
          autoComplete="off"
          spellCheck={false}
          value={apiKey}
          maxLength={256}
          onChange={(e) => onChangeKey(e.target.value)}
          autoFocus
        />
      </Field>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={isPending}>
          {isPending ? "Saving…" : "Save"}
        </Button>
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

export default function IntegrationsPage() {
  const queryClient = useQueryClient();
  const [replacing, setReplacing] = useState(false);
  const [key, setKey] = useState("");
  const [status, setStatus] = useState<{
    message: string;
    tone?: "error" | "success";
  } | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const settings = useQuery({
    queryKey: ["settings"],
    queryFn: ({ signal }) => api("settings.get", { signal }),
  });

  const onSaved = (data: SettingsData, message: string) => {
    queryClient.setQueryData(["settings"], data);
    // A new key starts a new quota window; the stored numbers no longer apply.
    quotaStore.set(data.quota);
    void queryClient.invalidateQueries({ queryKey: ["pokewallet"] });
    setStatus({ message, tone: "success" });
  };
  const save = useMutation({
    mutationFn: (apiKey: string) =>
      api("settings.putPokewalletKey", { body: { apiKey } }),
    onSuccess: (data) => {
      setKey("");
      setReplacing(false);
      onSaved(data, API_KEY_MESSAGES.saved);
    },
    onError: (e) =>
      setStatus({
        message:
          isApiError(e) && e.fields?.apiKey ? e.fields.apiKey : errorMessage(e),
        tone: "error",
      }),
  });
  const remove = useMutation({
    mutationFn: () => api("settings.deletePokewalletKey"),
    onSuccess: (data) => onSaved(data, "API key removed."),
    onError: (e) => setStatus({ message: errorMessage(e), tone: "error" }),
  });

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    const parsed = putPokewalletKeyRequestSchema.safeParse({ apiKey: key });
    if (!parsed.success) {
      setStatus({
        message: parsed.error.issues[0]?.message ?? API_KEY_MESSAGES.blank,
        tone: "error",
      });
      return;
    }
    save.mutate(parsed.data.apiKey);
  };

  const s = settings.data;
  return (
    <div className="flex max-w-2xl flex-col gap-4">
      <Card>
        <CardHeader>
          <CardTitle>PokeWallet</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <PokewalletStatusSummary
            settings={s}
            error={settings.error}
            isPending={settings.isPending}
            onRetry={() => void settings.refetch()}
          />
          <p className="text-sm text-muted-foreground">
            Free tier: 100 requests/hour, 1,000/day. Searches and card details
            are cached for 15 minutes, sets for 6 hours and images for 30 days.
          </p>
          {replacing ? (
            <PokewalletKeyForm
              apiKey={key}
              isPending={save.isPending}
              onChangeKey={setKey}
              onSubmit={onSubmit}
              onCancel={() => {
                setReplacing(false);
                setKey("");
              }}
            />
          ) : (
            <div className="flex flex-wrap gap-2">
              <Button
                onClick={() => {
                  setReplacing(true);
                  setStatus(null);
                }}
              >
                {s?.pokewallet.configured ? "Replace key" : "Add key"}
              </Button>
              {s?.pokewallet.source === "db" ? (
                <Button
                  variant="outline"
                  className="text-destructive"
                  onClick={() => setConfirmRemove(true)}
                >
                  Remove saved key
                </Button>
              ) : null}
            </div>
          )}
          <StatusLine tone={status?.tone}>{status?.message}</StatusLine>
        </CardContent>
        <ConfirmDialog
          open={confirmRemove}
          onOpenChange={setConfirmRemove}
          title="Remove the saved API key?"
          description="Price lookups stop working until a new key is added."
          confirmLabel="Remove"
          destructive
          onConfirm={() => remove.mutate()}
        />
      </Card>
      <ThumbnailsCard />
    </div>
  );
}
