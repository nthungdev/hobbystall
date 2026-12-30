import {
  DEFAULT_ENTRY_PAY_CURRENCY,
  type EntryPayCurrency,
  type EntryPayment,
  type EntryPaySummary,
  localIsoDay,
} from "@hobbystall/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { EmptyState, ErrorState, PageHeader } from "@/components/states";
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
import { api } from "@/lib/api-client";
import { errorMessage } from "@/lib/errors";

function formatAmount(amount: number, currency: EntryPayCurrency): string {
  return new Intl.NumberFormat(currency === "VND" ? "vi-VN" : "en-US", {
    style: "currency",
    currency,
    maximumFractionDigits: currency === "VND" ? 0 : 2,
  }).format(amount);
}

function isValidCurrencyNumber(
  value: number,
  currency: EntryPayCurrency,
): boolean {
  if (!Number.isFinite(value)) return false;
  return currency === "VND"
    ? Number.isSafeInteger(value)
    : Math.round(value * 100) / 100 === value;
}

function validateRateInput(
  rawRate: string,
  currency: EntryPayCurrency,
  user: EntryPaySummary,
): { ok: true; value: number } | { ok: false; error: string } {
  if (currency !== user.currency && rawRate === "") {
    return { ok: false, error: "Enter a new rate in the selected currency." };
  }
  const value = Number(rawRate === "" ? user.rate : rawRate);
  if (value < 0 || !isValidCurrencyNumber(value, currency)) {
    return {
      ok: false,
      error:
        currency === "VND"
          ? "Enter a non-negative whole VND rate."
          : "Enter a non-negative USD rate with at most two decimal places.",
    };
  }
  return { ok: true, value };
}

function validatePaymentInput(
  paidOn: string,
  rawAmount: string,
  currency: EntryPayCurrency,
  userCurrency: EntryPayCurrency | undefined,
): { ok: true; value: number } | { ok: false; error: string } {
  if (currency !== userCurrency) {
    return {
      ok: false,
      error: "Save the rate to apply this currency before recording a payment.",
    };
  }
  const value = Number(rawAmount);
  if (!paidOn || value <= 0 || !isValidCurrencyNumber(value, currency)) {
    return {
      ok: false,
      error:
        currency === "VND"
          ? "Enter a date and a positive whole VND amount."
          : "Enter a date and a positive USD amount with at most two decimal places.",
    };
  }
  return { ok: true, value };
}

function PaymentHistorySection({
  payments,
  isPending,
  error,
  onRetry,
  onCorrect,
}: {
  payments: EntryPayment[] | undefined;
  isPending: boolean;
  error: unknown;
  onRetry: () => void;
  onCorrect: (payment: EntryPayment) => void;
}) {
  return (
    <div>
      <h3 className="mb-2 font-semibold">Payment history</h3>
      {error ? (
        <ErrorState
          title="Couldn't load payments."
          body={errorMessage(error)}
          onRetry={onRetry}
        />
      ) : isPending ? (
        <Skeleton className="h-14 w-full" />
      ) : !payments?.length ? (
        <p className="text-sm text-muted-foreground">No payments recorded.</p>
      ) : (
        <ul className="max-h-44 space-y-1 overflow-y-auto">
          {payments.map((payment) => (
            <li
              key={payment.id}
              className="flex items-center justify-between gap-3 rounded-md border px-3 py-2 text-sm"
            >
              <span>
                {payment.paidOn} ·{" "}
                {formatAmount(payment.amount, payment.currency)}
              </span>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => onCorrect(payment)}
              >
                Correct
              </Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function PayRateForm({
  user,
  rate,
  currency,
  hasPayments,
  paymentsPending,
  saving,
  onRateChange,
  onCurrencyChange,
  onSubmit,
}: {
  user: EntryPaySummary;
  rate: string;
  currency: EntryPayCurrency;
  hasPayments: boolean;
  paymentsPending: boolean;
  saving: boolean;
  onRateChange: (value: string) => void;
  onCurrencyChange: (value: EntryPayCurrency) => void;
  onSubmit: (event: FormEvent) => void;
}) {
  return (
    <form className="flex items-end gap-2" onSubmit={onSubmit}>
      <Field label="Rate per entry" className="flex-1">
        <Input
          type="number"
          min="0"
          step={currency === "VND" ? "1" : "0.01"}
          value={rate}
          placeholder={
            currency === user.currency ? String(user.rate) : "Enter new rate"
          }
          onChange={(event) => onRateChange(event.target.value)}
        />
      </Field>
      <Field
        label="Currency"
        hint={
          hasPayments ? "Currency is fixed after the first payment." : undefined
        }
      >
        <NativeSelect
          aria-label="Currency"
          value={currency}
          onChange={(event) =>
            onCurrencyChange(event.target.value as EntryPayCurrency)
          }
          className="w-28"
          disabled={paymentsPending || hasPayments}
        >
          <option value="VND">VND</option>
          <option value="USD">USD</option>
        </NativeSelect>
      </Field>
      <Button type="submit" variant="outline" disabled={saving || rate === ""}>
        Save rate
      </Button>
    </form>
  );
}

function UserPayDialog({
  user,
  onClose,
}: {
  user: EntryPaySummary | null;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const [rate, setRate] = useState("");
  const [currencyOverride, setCurrencyOverride] =
    useState<EntryPayCurrency | null>(null);
  const [editing, setEditing] = useState<EntryPayment | null>(null);
  const [paidOn, setPaidOn] = useState(localIsoDay(new Date()));
  const [amount, setAmount] = useState("");
  const [error, setError] = useState("");
  const currency =
    currencyOverride ?? user?.currency ?? DEFAULT_ENTRY_PAY_CURRENCY;
  const payments = useQuery({
    queryKey: ["entry-pay", "payments", user?.userId],
    queryFn: ({ signal }) =>
      api("entryPay.payments", { params: { id: user!.userId }, signal }),
    enabled: !!user,
  });
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ["entry-pay"] });
    setError("");
  };
  const saveRate = useMutation({
    mutationFn: (value: number) =>
      api("entryPay.rate", {
        params: { id: user!.userId },
        body: { rate: value, currency },
      }),
    onSuccess: () => {
      refresh();
      toast({ title: "Pay rate updated.", tone: "success" });
    },
    onError: (cause) => setError(errorMessage(cause)),
  });
  const savePayment = useMutation({
    mutationFn: (body: { paidOn: string; amount: number }) =>
      editing
        ? api("entryPay.updatePayment", { params: { id: editing.id }, body })
        : api("entryPay.createPayment", { params: { id: user!.userId }, body }),
    onSuccess: () => {
      refresh();
      toast({
        title: editing ? "Payment corrected." : "Payment recorded.",
        tone: "success",
      });
      setEditing(null);
      setPaidOn(localIsoDay(new Date()));
      setAmount("");
      setCurrencyOverride(null);
    },
    onError: (cause) => setError(errorMessage(cause)),
  });
  const handleRateSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (!user) return;
    const outcome = validateRateInput(rate, currency, user);
    if (!outcome.ok) {
      setError(outcome.error);
      return;
    }
    saveRate.mutate(outcome.value);
    setRate("");
  };
  const record = (event: FormEvent) => {
    event.preventDefault();
    const outcome = validatePaymentInput(
      paidOn,
      amount,
      currency,
      user?.currency,
    );
    if (!outcome.ok) {
      setError(outcome.error);
      return;
    }
    setError("");
    savePayment.mutate({ paidOn, amount: outcome.value });
  };
  return (
    <Dialog
      open={!!user}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>{user?.displayName} · entry pay</DialogTitle>
          <DialogDescription>
            Set the pay rate and record dated payments.
          </DialogDescription>
        </DialogHeader>
        {user ? (
          <div className="space-y-5">
            <div className="grid grid-cols-2 gap-3 rounded-lg bg-muted p-3 text-sm sm:grid-cols-4">
              <div>
                <p className="text-muted-foreground">Entries</p>
                <strong>{user.entryCount}</strong>
              </div>
              <div>
                <p className="text-muted-foreground">Owed</p>
                <strong>{formatAmount(user.owed, user.currency)}</strong>
              </div>
              <div>
                <p className="text-muted-foreground">Paid</p>
                <strong>{formatAmount(user.paid, user.currency)}</strong>
              </div>
              <div>
                <p className="text-muted-foreground">Remaining</p>
                <strong>{formatAmount(user.remaining, user.currency)}</strong>
              </div>
            </div>
            <PayRateForm
              user={user}
              rate={rate}
              currency={currency}
              hasPayments={Boolean(payments.data?.length)}
              paymentsPending={payments.isPending}
              saving={saveRate.isPending}
              onRateChange={setRate}
              onCurrencyChange={setCurrencyOverride}
              onSubmit={handleRateSubmit}
            />
            <form
              className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end"
              onSubmit={record}
            >
              <Field label="Payment date" required>
                <Input
                  type="date"
                  value={paidOn}
                  onChange={(event) => setPaidOn(event.target.value)}
                />
              </Field>
              <Field label={`Amount (${currency})`} required>
                <Input
                  type="number"
                  min={currency === "VND" ? "1" : "0.01"}
                  step={currency === "VND" ? "1" : "0.01"}
                  value={amount}
                  onChange={(event) => setAmount(event.target.value)}
                />
              </Field>
              <Button
                type="submit"
                disabled={savePayment.isPending || currency !== user.currency}
              >
                {editing ? "Save correction" : "Record payment"}
              </Button>
            </form>
            {editing ? (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => {
                  setEditing(null);
                  setAmount("");
                  setPaidOn(localIsoDay(new Date()));
                }}
              >
                Cancel correction
              </Button>
            ) : null}
            {error ? (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            ) : null}
            <PaymentHistorySection
              payments={payments.data}
              isPending={payments.isPending}
              error={payments.error}
              onRetry={() => void payments.refetch()}
              onCorrect={(payment) => {
                setEditing(payment);
                setPaidOn(payment.paidOn);
                setAmount(String(payment.amount));
                setError("");
              }}
            />
          </div>
        ) : null}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export default function EntryPayPage() {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const summary = useQuery({
    queryKey: ["entry-pay", "summary"],
    queryFn: ({ signal }) => api("entryPay.list", { signal }),
  });
  const selected =
    summary.data?.find((user) => user.userId === selectedId) ?? null;
  return (
    <div className="flex flex-col gap-4 py-6">
      <div className="px-4 md:px-6 xl:px-8">
        <PageHeader
          title="Users"
          description="Entry counts and payments for non-voided transactions, including imports."
        />
      </div>
      <div className="px-4 md:px-6 xl:px-8">
        <Card className="overflow-x-auto">
          {summary.error ? (
            <ErrorState
              title="Couldn't load entry pay."
              body={errorMessage(summary.error)}
              onRetry={() => void summary.refetch()}
            />
          ) : summary.isPending ? (
            <Skeleton className="m-4 h-40" />
          ) : !summary.data?.length ? (
            <EmptyState title="No users yet." />
          ) : (
            <table className="w-full min-w-[760px] border-separate border-spacing-0 text-sm">
              <thead className="bg-muted text-muted-foreground">
                <tr>
                  {[
                    "User",
                    "Entries",
                    "Rate / entry",
                    "Amount owed",
                    "Paid",
                    "Remaining",
                    "",
                  ].map((header) => (
                    <th
                      key={header}
                      className="px-4 py-3 text-left font-semibold"
                    >
                      {header}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {summary.data.map((user) => (
                  <tr key={user.userId} className="border-b">
                    <td className="px-4 py-3">
                      <strong>{user.displayName}</strong>
                      <span className="block text-xs text-muted-foreground">
                        {user.email}
                      </span>
                    </td>
                    <td className="px-4 py-3 tabular-nums">
                      {user.entryCount}
                    </td>
                    <td className="px-4 py-3 tabular-nums">
                      {formatAmount(user.rate, user.currency)}
                    </td>
                    <td className="px-4 py-3 tabular-nums">
                      {formatAmount(user.owed, user.currency)}
                    </td>
                    <td className="px-4 py-3 tabular-nums">
                      {formatAmount(user.paid, user.currency)}
                    </td>
                    <td className="px-4 py-3 tabular-nums">
                      {formatAmount(user.remaining, user.currency)}
                    </td>
                    <td className="px-4 py-3">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => setSelectedId(user.userId)}
                      >
                        Manage pay
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      </div>
      <UserPayDialog
        key={selected?.userId ?? "none"}
        user={selected}
        onClose={() => setSelectedId(null)}
      />
    </div>
  );
}
