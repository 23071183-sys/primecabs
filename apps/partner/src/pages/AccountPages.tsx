// Earnings and payouts; business profile and bank details.
import { useMutation, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card, CardTitle, DetailList, ErrorState, PageHeader, Skeleton, Table, Td, Th } from "@/components/ui/Data";
import { TextInput } from "@/components/ui/Field";
import { useToast } from "@/components/ui/Toast";
import { ApiError, api, errorMessage } from "@/lib/api";
import { useAuth, usePartner } from "@/lib/auth";
import { fmtDate, fmtDateTime, fmtPhone, inrFromPaise } from "@/lib/format";
import type { Earnings } from "@/lib/types";

const kindLabel: Record<string, string> = { SEATS: "Seats", FULL_CAR: "One-way car", RENTAL: "Rental", SHARED_SEATS: "Seats request" };

export function EarningsPage() {
  const q = useQuery({ queryKey: ["earnings"], queryFn: () => api<Earnings>("/partner/earnings") });
  const e = q.data;
  const tile = (label: string, value: number, hint?: string) => (
    <Card>
      <div className="text-xs font-medium text-ink-2">{label}</div>
      <div className="mt-1.5 text-2xl font-semibold tabular text-ink">{inrFromPaise(value)}</div>
      {hint && <div className="mt-1 text-xs text-ink-2">{hint}</div>}
    </Card>
  );
  return (
    <>
      <PageHeader
        title="Earnings and payouts"
        description={e ? `Your share of each fleet trip is the fare after GST, less PrimeCabs' ${e.commissionPercent}%. PrimeCabs pays the balance to your bank account.` : undefined}
      />
      {q.isError ? (
        <ErrorState message={errorMessage(q.error)} onRetry={() => q.refetch()} />
      ) : !e ? (
        <Skeleton className="h-40" />
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {tile("Balance due to you", e.balance, `Earned ${inrFromPaise(e.earned)} · paid ${inrFromPaise(e.paidOut)}`)}
            {tile("Last 7 days", e.last7Days)}
            {tile("Last 30 days", e.last30Days)}
            {tile("From upcoming trips", e.upcoming, "Yours once the trips are done")}
          </div>
          <div className="mt-4 grid gap-4 lg:grid-cols-3">
            <Card padded={false} className="lg:col-span-2">
              <div className="px-5 pt-4">
                <CardTitle>Trips</CardTitle>
              </div>
              {!e.trips.length ? (
                <p className="px-5 pb-5 text-sm text-ink-2">No trips yet.</p>
              ) : (
                <Table>
                  <thead>
                    <tr>
                      <Th>Trip</Th>
                      <Th className="text-right">Customer paid</Th>
                      <Th className="text-right">PrimeCabs</Th>
                      <Th className="text-right">Yours</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {e.trips.map((t) => (
                      <tr key={t.code}>
                        <Td>
                          <div className="font-medium text-ink">
                            {t.route} {!t.done && <Badge tone="blue">Upcoming</Badge>}
                          </div>
                          <div className="text-xs text-ink-2">
                            {kindLabel[t.kind] ?? t.kind} · {t.code} · {fmtDateTime(t.at)}
                          </div>
                        </Td>
                        <Td className="text-right tabular">{inrFromPaise(t.total)}</Td>
                        <Td className="text-right tabular text-ink-2">{inrFromPaise(t.primecabs)}</Td>
                        <Td className="text-right font-medium tabular">{inrFromPaise(t.earning)}</Td>
                      </tr>
                    ))}
                  </tbody>
                </Table>
              )}
            </Card>
            <Card padded={false}>
              <div className="px-5 pt-4">
                <CardTitle>Payouts</CardTitle>
              </div>
              {!e.payouts.length ? (
                <p className="px-5 pb-5 text-sm text-ink-2">No payouts yet.</p>
              ) : (
                <ul className="divide-y divide-line">
                  {e.payouts.map((p) => (
                    <li key={p.id} className="flex items-center justify-between px-5 py-3 text-sm">
                      <div>
                        <div className="font-medium text-ink">{fmtDate(p.paidAt)}</div>
                        <div className="text-xs text-ink-2">Ref {p.reference}</div>
                      </div>
                      <span className="font-semibold tabular">{inrFromPaise(p.amount)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </div>
        </>
      )}
    </>
  );
}

export function ProfilePage() {
  const p = usePartner();
  const { me, reload } = useAuth();
  const toast = useToast();
  const [form, setForm] = useState({ contactName: p.contactName, address: p.address, gstin: p.gstin ?? "" });
  const [bank, setBank] = useState({ bankAccountName: p.bank.accountName ?? "", bankAccountNo: "", bankIfsc: p.bank.ifsc ?? "", upiId: p.bank.upiId ?? "" });
  const save = useMutation({
    mutationFn: (body: Record<string, unknown>) => api("/partner/me", { method: "PUT", body }),
    onSuccess: async () => {
      await reload();
      setBank((b) => ({ ...b, bankAccountNo: "" }));
      toast("Saved");
    },
  });
  const err = save.error instanceof ApiError ? save.error : null;
  const setF = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const setB = (k: keyof typeof bank) => (e: { target: { value: string } }) => setBank((f) => ({ ...f, [k]: e.target.value }));
  const saveBank = () => {
    const body: Record<string, unknown> = {};
    if (bank.bankAccountNo.trim()) Object.assign(body, { bankAccountNo: bank.bankAccountNo.trim(), bankAccountName: bank.bankAccountName, bankIfsc: bank.bankIfsc });
    if (bank.upiId.trim() && bank.upiId.trim() !== p.bank.upiId) body.upiId = bank.upiId.trim();
    if (!Object.keys(body).length) return toast("Enter a new account number or UPI ID", "error");
    save.mutate(body);
  };
  return (
    <>
      <PageHeader title="Profile and bank" />
      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardTitle>Business</CardTitle>
          <DetailList
            items={[
              ["Business", p.businessName],
              ["Town", p.spokeCity.name],
              ["Sign-in email", p.email],
              ["Mobile", fmtPhone(me?.phone)],
              ["PrimeCabs keeps", `${p.commissionPercent}% of each fleet trip`],
              ["Partner since", fmtDate(p.approvedAt)],
            ]}
          />
          <div className="mt-4 space-y-3">
            <TextInput label="Your name" value={form.contactName} onChange={setF("contactName")} error={err?.field("contactName")} />
            <TextInput label="Business address" value={form.address} onChange={setF("address")} error={err?.field("address")} />
            <TextInput label="GSTIN" value={form.gstin} onChange={setF("gstin")} error={err?.field("gstin")} />
            <Button variant="primary" loading={save.isPending && !!save.variables?.contactName} onClick={() => save.mutate({ ...form, gstin: form.gstin.trim() || null })}>
              Save business details
            </Button>
          </div>
        </Card>
        <Card>
          <CardTitle>Payouts go to</CardTitle>
          <p className="mb-3 text-sm text-ink-2">
            {p.bank.accountNoLast4
              ? `${p.bank.accountName} · A/c ••${p.bank.accountNoLast4} · ${p.bank.ifsc}`
              : p.bank.upiId
                ? `UPI ${p.bank.upiId}`
                : "Add a bank account or UPI ID so PrimeCabs can pay you."}
          </p>
          <div className="space-y-3">
            <TextInput label="Account holder name" value={bank.bankAccountName} onChange={setB("bankAccountName")} error={err?.field("bankAccountName")} />
            <TextInput label={p.bank.accountNoLast4 ? "New account number" : "Account number"} inputMode="numeric" autoComplete="off" value={bank.bankAccountNo} onChange={setB("bankAccountNo")} error={err?.field("bankAccountNo")} />
            <TextInput label="IFSC" value={bank.bankIfsc} onChange={setB("bankIfsc")} error={err?.field("bankIfsc")} />
            <TextInput label="UPI ID (optional)" value={bank.upiId} onChange={setB("upiId")} error={err?.field("upiId")} />
            {err && !err.details?.fields && <p className="text-sm text-danger">{err.message}</p>}
            <Button variant="primary" loading={save.isPending && !save.variables?.contactName} onClick={saveBank}>
              Save payout details
            </Button>
          </div>
        </Card>
      </div>
    </>
  );
}
