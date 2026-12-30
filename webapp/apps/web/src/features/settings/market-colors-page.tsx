import {
  type EffectiveMarketLimits,
  MARKET_LIMIT_INCLUSIVE,
  MARKET_LIMIT_SIDES,
  MARKET_TONES,
  type MarketLimitSide,
  type MarketLimits,
  type MarketLimitsResponse,
  type MarketPercentTone,
  marketLimitsSchema,
  parseMarketLimit,
} from "@hobbystall/shared";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useRef, useState } from "react";
import { ErrorState, StatusLine } from "@/components/states";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import {
  MARKET_LIMITS_QUERY_KEY,
  useMarketLimits,
} from "@/hooks/use-market-limits";
import { api, isApiError } from "@/lib/api-client";
import { errorMessage } from "@/lib/errors";

const TITLES: Record<MarketLimitSide, string> = { buy: "Buys", sell: "Sells" };

const TONE_NAMES: Record<MarketPercentTone, string> = {
  green: "Green",
  "light-green": "Light green",
  neutral: "Yellow",
  "light-red": "Light red",
  red: "Red",
};

type LimitErrors = Partial<Record<number, string>>;

function clientErrors(texts: string[]): {
  limits: MarketLimits | null;
  errors: LimitErrors;
} {
  const parsed = marketLimitsSchema.safeParse(texts.map(parseMarketLimit));
  if (parsed.success) return { limits: parsed.data, errors: {} };
  const errors: LimitErrors = {};
  for (const issue of parsed.error.issues)
    errors[Number(issue.path[0])] ??= issue.message;
  return { limits: null, errors };
}

function serverErrors(error: unknown): LimitErrors {
  const errors: LimitErrors = {};
  if (isApiError(error))
    for (const [path, message] of Object.entries(error.fields ?? {})) {
      const index = /^limits\.(\d)$/.exec(path)?.[1];
      if (index !== undefined) errors[Number(index)] = message;
    }
  return errors;
}

function ToneChip({ tone }: { tone: MarketPercentTone }) {
  return (
    <span
      data-market-tone={tone}
      className="market-percent inline-flex w-24 shrink-0 justify-center rounded px-2 py-1 text-sm font-medium"
    >
      {TONE_NAMES[tone]}
    </span>
  );
}

function LimitRow({
  side,
  index,
  value,
  error,
  saving,
  onChange,
}: {
  side: MarketLimitSide;
  index: number;
  value: string;
  error: string | undefined;
  saving: boolean;
  onChange: (text: string) => void;
}) {
  const id = `market-limit-${side}-${index}`;
  const tone = MARKET_TONES[side][index]!;
  const word = MARKET_LIMIT_INCLUSIVE[side][index] ? "up to" : "below";
  return (
    <li className="flex flex-col gap-1">
      <div className="flex items-center gap-3">
        <ToneChip tone={tone} />
        <label htmlFor={id} className="w-12 text-base text-muted-foreground">
          <span className="sr-only">
            {TITLES[side]}, {TONE_NAMES[tone]},{" "}
          </span>
          {word}
        </label>
        <div className="relative w-28">
          <Input
            id={id}
            inputMode="decimal"
            autoComplete="off"
            value={value}
            maxLength={12}
            // The answer replaces what is typed, so typing waits for it.
            readOnly={saving}
            onChange={(e) => onChange(e.target.value)}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? id + "-error" : undefined}
            className="tabular pr-7 text-right"
          />
          <span
            aria-hidden
            className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground"
          >
            %
          </span>
        </div>
      </div>
      {error ? (
        <p id={id + "-error"} className="text-xs font-medium text-destructive">
          {error}
        </p>
      ) : null}
    </li>
  );
}

function SideCard({
  side,
  saved,
}: {
  side: MarketLimitSide;
  saved: EffectiveMarketLimits;
}) {
  const queryClient = useQueryClient();
  const form = useRef<HTMLFormElement>(null);
  /** What the user typed; null shows the saved limits. */
  const [draft, setDraft] = useState<string[] | null>(null);
  const [errors, setErrors] = useState<LimitErrors>({});
  const [status, setStatus] = useState<{
    message: string;
    tone: "error" | "success";
  } | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const texts = draft ?? saved.limits.map(String);

  const update = useMutation({
    mutationFn: (limits: MarketLimits | null) =>
      limits
        ? api("marketLimits.save", { params: { side }, body: { limits } })
        : api("marketLimits.reset", { params: { side } }),
    onSuccess: async (data, limits) => {
      // A read that started before the save must not put the old limits back.
      await queryClient.cancelQueries({ queryKey: MARKET_LIMITS_QUERY_KEY });
      queryClient.setQueryData<MarketLimitsResponse>(
        MARKET_LIMITS_QUERY_KEY,
        (current) => ({ ...(current ?? data), [side]: data[side] }),
      );
      setDraft(null);
      setErrors({});
      setStatus({
        message: limits ? "Limits saved." : "Back to the default limits.",
        tone: "success",
      });
    },
    onError: (error) => {
      setErrors(serverErrors(error));
      setStatus({ message: errorMessage(error), tone: "error" });
    },
  });

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    const { limits, errors: found } = clientErrors(texts);
    setErrors(found);
    if (limits) {
      setStatus(null);
      update.mutate(limits);
      return;
    }
    setStatus({
      message: "Not saved. Check the marked limits.",
      tone: "error",
    });
    const first = Object.keys(found)[0];
    form.current
      ?.querySelector<HTMLInputElement>(`#market-limit-${side}-${first}`)
      ?.focus();
  };

  const last = texts.length;
  const lastLimit = parseMarketLimit(texts[last - 1]!);
  const lastText = Number.isNaN(lastLimit) ? "…" : lastLimit + "%";
  return (
    <Card>
      <CardHeader>
        <CardTitle>{TITLES[side]}</CardTitle>
        <Badge tone={saved.custom ? "primary" : "neutral"}>
          {saved.custom ? "Your limits" : "Default"}
        </Badge>
      </CardHeader>
      <CardContent>
        <form
          ref={form}
          noValidate
          onSubmit={onSubmit}
          aria-label={TITLES[side]}
          aria-busy={update.isPending}
          className="flex flex-col gap-4"
        >
          <ul className="flex flex-col gap-2">
            {texts.map((text, index) => (
              <LimitRow
                // biome-ignore lint/suspicious/noArrayIndexKey: the four levels never move.
                key={index}
                side={side}
                index={index}
                value={text}
                error={errors[index]}
                saving={update.isPending}
                onChange={(value) => {
                  setDraft(texts.map((t, i) => (i === index ? value : t)));
                  setErrors({});
                  setStatus(null);
                }}
              />
            ))}
            <li className="flex min-h-10 items-center gap-3">
              <ToneChip tone={MARKET_TONES[side][last]!} />
              <span className="tabular text-base text-muted-foreground">
                {MARKET_LIMIT_INCLUSIVE[side][last - 1]
                  ? `above ${lastText}`
                  : `${lastText} or more`}
              </span>
            </li>
          </ul>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={!draft || update.isPending}>
              {update.isPending ? "Saving…" : "Save"}
            </Button>
            {draft ? (
              <Button
                type="button"
                variant="outline"
                disabled={update.isPending}
                onClick={() => {
                  setDraft(null);
                  setErrors({});
                  setStatus(null);
                }}
              >
                Cancel
              </Button>
            ) : null}
            {saved.custom ? (
              <Button
                type="button"
                variant="outline"
                disabled={update.isPending}
                onClick={() => setConfirmReset(true)}
              >
                Reset to default
              </Button>
            ) : null}
          </div>
          <StatusLine tone={status?.tone}>{status?.message}</StatusLine>
        </form>
      </CardContent>
      <ConfirmDialog
        open={confirmReset}
        onOpenChange={setConfirmReset}
        title={`Reset the limits for ${TITLES[side].toLowerCase()}?`}
        description={`Your own limits are deleted. The default is ${saved.defaults.map((limit) => limit + "%").join(", ")}.`}
        confirmLabel="Reset"
        destructive
        onConfirm={() => update.mutate(null)}
      />
    </Card>
  );
}

export default function MarketColorsPage() {
  const limits = useMarketLimits();
  return (
    <div className="flex max-w-4xl flex-col gap-4">
      <p className="text-base text-muted-foreground">
        These limits color the "% of market" column in Transactions: the price
        per item as a percent of the market price. They apply only to you, on
        every device where you sign in.
      </p>
      {limits.data ? (
        <div className="grid gap-4 xl:grid-cols-2">
          {MARKET_LIMIT_SIDES.map((side) => (
            <SideCard key={side} side={side} saved={limits.data[side]} />
          ))}
        </div>
      ) : limits.error ? (
        <ErrorState
          title="Couldn't load your limits."
          body={errorMessage(limits.error)}
          onRetry={() => void limits.refetch()}
        />
      ) : (
        <div className="grid gap-4 xl:grid-cols-2" aria-hidden>
          <Skeleton className="h-96 w-full" />
          <Skeleton className="h-96 w-full" />
        </div>
      )}
    </div>
  );
}
