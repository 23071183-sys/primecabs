import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Handshake, ShieldCheck, ShieldOff, XCircle } from "lucide-react";
import { useState } from "react";
import { useSearchParams } from "react-router";
import { Badge, StatusBadge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card, DetailList, EmptyState, ErrorState, PageHeader, RowButton, SectionLabel, Skeleton, Table, TableSkeleton, Tabs, Td, Th } from "@/components/ui/Data";
import { TextInput } from "@/components/ui/Field";
import { ConfirmDialog, Drawer, Modal } from "@/components/ui/Overlay";
import { useToast } from "@/components/ui/Toast";
import { ApiError, api, errorMessage } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { fmtDate, fmtDateTime, fmtPhone, fromNow, inrFromPaise, paiseFromRupees } from "@/lib/format";
import type { PartnerDetail, PartnerRow, PartnerStatus } from "@/lib/types";

type Filter = PartnerStatus | "ALL";

/** Spoke partners: fleet owners in spoke towns who run their own cars and drivers from the partner website. */
export function PartnersPage() {
  const [params, setParams] = useSearchParams();
  const status = (params.get("status") as Filter) ?? "PENDING";
  const selected = params.get("id");
  const list = useQuery({
    queryKey: ["partners", status],
    queryFn: () => api<PartnerRow[]>("/admin/partners", { query: { status: status === "ALL" ? undefined : status } }),
  });
  const set = (k: "status" | "id", v: string | null) =>
    setParams((p) => {
      if (v) p.set(k, v);
      else p.delete(k);
      if (k === "status") p.delete("id");
      return p;
    });

  return (
    <>
      <PageHeader
        title="Spoke partners"
        description="Fleet owners in spoke towns. They sign up on the partner website, add their own drivers and cars (approved here under Drivers as usual), set their fleet's fares and publish rides. PrimeCabs keeps each partner's % of their fleet trips."
      />
      <Card padded={false}>
        <div className="border-b border-line p-4">
          <Tabs<Filter>
            value={status}
            onChange={(v) => set("status", v)}
            options={[
              { value: "PENDING", label: "Waiting for review" },
              { value: "APPROVED", label: "Approved" },
              { value: "REJECTED", label: "Rejected" },
              { value: "SUSPENDED", label: "Suspended" },
              { value: "ALL", label: "All" },
            ]}
          />
        </div>
        {list.isLoading ? (
          <TableSkeleton />
        ) : list.isError ? (
          <ErrorState message={errorMessage(list.error)} onRetry={() => list.refetch()} />
        ) : !list.data?.length ? (
          <EmptyState
            icon={<Handshake className="size-5" />}
            title={status === "PENDING" ? "No partners waiting" : "No partners here"}
            body={status === "PENDING" ? "Fleet owners appear here when they sign up on the partner website." : "Try another filter."}
          />
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Business</Th>
                <Th>Town</Th>
                <Th className="text-right">Drivers</Th>
                <Th className="text-right">Cars</Th>
                <Th className="text-right">PrimeCabs %</Th>
                <Th>Signed up</Th>
                <Th>Status</Th>
              </tr>
            </thead>
            <tbody>
              {list.data.map((p) => (
                <RowButton key={p.id} onClick={() => set("id", p.id)} selected={selected === p.id}>
                  <Td>
                    <div className="font-medium text-ink">{p.businessName}</div>
                    <div className="text-xs text-ink-2">
                      {p.contactName} · <span className="tabular">{fmtPhone(p.phone)}</span>
                    </div>
                  </Td>
                  <Td className="text-ink-2">{p.spokeCity.name}</Td>
                  <Td className="text-right tabular text-ink-2">{p.drivers}</Td>
                  <Td className="text-right tabular text-ink-2">{p.cars}</Td>
                  <Td className="text-right tabular text-ink-2">{p.commissionPercent}%</Td>
                  <Td className="text-ink-2">{fromNow(p.createdAt)}</Td>
                  <Td>
                    <StatusBadge status={p.status} />
                  </Td>
                </RowButton>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
      <PartnerDrawer id={selected} onClose={() => set("id", null)} />
    </>
  );
}

type Dialog = null | "approve" | "reject" | "suspend" | "reinstate" | "commission" | "payout";

function PartnerDrawer({ id, onClose }: { id: string | null; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const { can } = useAuth();
  const [dialog, setDialog] = useState<Dialog>(null);
  const q = useQuery({ queryKey: ["partner", id], queryFn: () => api<PartnerDetail>(`/admin/partners/${id}`), enabled: !!id });
  const p = q.data;
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ["partners"] });
    qc.invalidateQueries({ queryKey: ["partner", id] });
  };
  const act = async (action: "approve" | "reject" | "suspend" | "reinstate", reason?: string) => {
    await api(`/admin/partners/${id}/${action}`, { method: "POST", body: reason ? { reason } : {} });
    refresh();
    toast({ approve: "Partner approved", reject: "Partner rejected", suspend: "Partner suspended", reinstate: "Partner reinstated" }[action]);
  };
  const review = can("partners.review");

  const footer =
    p && (review || can("partners.payouts")) ? (
      <div className="flex flex-wrap justify-end gap-2">
        {review && p.status === "PENDING" && (
          <>
            <Button variant="danger" icon={<XCircle className="size-4" />} onClick={() => setDialog("reject")}>
              Reject
            </Button>
            <Button variant="primary" icon={<ShieldCheck className="size-4" />} onClick={() => setDialog("approve")}>
              Approve partner
            </Button>
          </>
        )}
        {review && p.status === "REJECTED" && (
          <Button variant="primary" icon={<ShieldCheck className="size-4" />} onClick={() => setDialog("approve")}>
            Approve after all
          </Button>
        )}
        {review && p.status === "APPROVED" && (
          <Button variant="danger" icon={<ShieldOff className="size-4" />} onClick={() => setDialog("suspend")}>
            Suspend
          </Button>
        )}
        {review && p.status === "SUSPENDED" && (
          <Button variant="primary" icon={<ShieldCheck className="size-4" />} onClick={() => setDialog("reinstate")}>
            Reinstate
          </Button>
        )}
        {review && <Button onClick={() => setDialog("commission")}>Change PrimeCabs %</Button>}
        {can("partners.payouts") && p.earnings.balance > 0 && (
          <Button variant="primary" onClick={() => setDialog("payout")}>
            Record payout
          </Button>
        )}
      </div>
    ) : undefined;

  return (
    <>
      <Drawer
        open={!!id}
        onClose={onClose}
        title={p?.businessName ?? "Partner"}
        subtitle={
          p && (
            <span className="flex items-center gap-2">
              <StatusBadge status={p.status} />
              <span>{p.spokeCity.name}</span>
            </span>
          )
        }
        footer={footer}
        width="max-w-2xl"
      >
        {q.isLoading ? (
          <div className="space-y-3">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-14" />
            ))}
          </div>
        ) : q.isError ? (
          <ErrorState message={errorMessage(q.error)} onRetry={() => q.refetch()} />
        ) : p ? (
          <>
            {(p.status === "REJECTED" || p.status === "SUSPENDED") && p.rejectionReason && (
              <p className="mb-4 rounded-xl bg-danger-bg px-3.5 py-2.5 text-sm text-danger">
                {p.status === "REJECTED" ? "Rejected" : "Suspended"}: {p.rejectionReason}
              </p>
            )}
            <SectionLabel>Business</SectionLabel>
            <DetailList
              items={[
                ["Owner", `${p.contactName} · ${fmtPhone(p.phone)}`],
                ["Email", p.email],
                ["Address", p.address],
                ["GSTIN", p.gstin ?? "—"],
                ["Payout to", p.bank.accountNoLast4 ? `${p.bank.accountName ?? ""} · A/c ••${p.bank.accountNoLast4} · ${p.bank.ifsc}` : p.bank.upiId ? `UPI ${p.bank.upiId}` : "Not added yet"],
                ["PrimeCabs keeps", `${p.commissionPercent}% of each fleet trip (after GST)`],
                ["Signed up", fmtDateTime(p.createdAt)],
              ]}
            />

            <SectionLabel>Money</SectionLabel>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {[
                ["Earned", p.earnings.earned],
                ["Upcoming", p.earnings.upcoming],
                ["Paid out", p.earnings.paidOut],
                ["Balance due", p.earnings.balance],
              ].map(([label, v]) => (
                <div key={label as string} className="rounded-xl ring-1 ring-line p-3">
                  <div className="text-xs text-ink-2">{label}</div>
                  <div className="mt-1 text-base font-semibold tabular text-ink">{inrFromPaise(v as number)}</div>
                </div>
              ))}
            </div>
            {p.earnings.payouts.length > 0 && (
              <div className="mt-3 space-y-1 text-sm">
                {p.earnings.payouts.map((x) => (
                  <div key={x.id} className="flex justify-between text-ink-2">
                    <span>
                      {fmtDate(x.paidAt)} · {x.reference}
                    </span>
                    <span className="tabular text-ink">{inrFromPaise(x.amount)}</span>
                  </div>
                ))}
              </div>
            )}

            <SectionLabel>Drivers ({p.drivers.length})</SectionLabel>
            {p.drivers.length === 0 ? (
              <p className="text-sm text-ink-2">No drivers added yet.</p>
            ) : (
              <div className="space-y-2">
                {p.drivers.map((d) => (
                  <a key={d.id} href={`/drivers?status=ALL&id=${d.id}`} className="flex items-center justify-between gap-3 rounded-xl ring-1 ring-line p-3 hover:bg-muted">
                    <div>
                      <div className="text-sm font-medium text-ink">{d.name ?? "No name yet"}</div>
                      <div className="text-xs text-ink-2 tabular">
                        {fmtPhone(d.phone)} · {d.cars.length ? d.cars.map((c) => c.registrationNo).join(", ") : "no car"}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      {d.canPublishRides && <Badge tone="blue">Publishes rides</Badge>}
                      <StatusBadge status={d.status} />
                    </div>
                  </a>
                ))}
              </div>
            )}

            <SectionLabel>Cars ({p.cars.length})</SectionLabel>
            {p.cars.length === 0 ? (
              <p className="text-sm text-ink-2">No cars added yet.</p>
            ) : (
              <div className="space-y-2">
                {p.cars.map((c) => (
                  <div key={c.id} className="flex items-center justify-between gap-3 rounded-xl ring-1 ring-line p-3">
                    <div>
                      <div className="text-sm font-medium text-ink">
                        {c.make} {c.model} · {c.type.name}
                      </div>
                      <div className="text-xs text-ink-2 tabular">
                        {c.registrationNo} · driven by {c.driver.name ?? "—"}
                      </div>
                    </div>
                    <StatusBadge status={c.status} />
                  </div>
                ))}
              </div>
            )}

            {p.earnings.trips.length > 0 && (
              <>
                <SectionLabel>Recent fleet trips</SectionLabel>
                <div className="space-y-1 text-sm">
                  {p.earnings.trips.map((t) => (
                    <div key={t.code} className="flex justify-between gap-3">
                      <span className="text-ink-2">
                        {fmtDate(t.at)} · {t.route} {!t.done && <Badge tone="amber">Upcoming</Badge>}
                      </span>
                      <span className="tabular text-ink">
                        {inrFromPaise(t.earning)} <span className="text-ink-3">of {inrFromPaise(t.total)}</span>
                      </span>
                    </div>
                  ))}
                </div>
              </>
            )}
          </>
        ) : null}
      </Drawer>

      <ConfirmDialog
        open={dialog === "approve" || dialog === "reinstate"}
        onClose={() => setDialog(null)}
        title={dialog === "approve" ? `Approve ${p?.businessName}?` : `Reinstate ${p?.businessName}?`}
        body={`They can then add drivers and cars, set fares and publish rides. PrimeCabs keeps ${p?.commissionPercent}% of their fleet trips; change it with "Change PrimeCabs %".`}
        confirmLabel={dialog === "approve" ? "Approve" : "Reinstate"}
        onConfirm={() => act(dialog as "approve" | "reinstate")}
      />
      <ConfirmDialog
        open={dialog === "reject" || dialog === "suspend"}
        onClose={() => setDialog(null)}
        title={dialog === "reject" ? `Reject ${p?.businessName}?` : `Suspend ${p?.businessName}?`}
        body={dialog === "suspend" ? "They can't manage their fleet or publish rides until reinstated. Rides already published stay." : undefined}
        confirmLabel={dialog === "reject" ? "Reject" : "Suspend"}
        tone="danger"
        reasonLabel="Reason shown to the partner"
        onConfirm={(reason) => act(dialog as "reject" | "suspend", reason)}
      />
      {p && <CommissionModal open={dialog === "commission"} onClose={() => setDialog(null)} partner={p} onDone={refresh} />}
      {p && <PayoutModal open={dialog === "payout"} onClose={() => setDialog(null)} partner={p} onDone={refresh} />}
    </>
  );
}

function CommissionModal({ open, onClose, partner, onDone }: { open: boolean; onClose: () => void; partner: PartnerDetail; onDone: () => void }) {
  const toast = useToast();
  const [value, setValue] = useState(String(partner.commissionPercent));
  const save = useMutation({
    mutationFn: () => api(`/admin/partners/${partner.id}/commission`, { method: "PUT", body: { percent: Number(value) } }),
    onSuccess: () => {
      onDone();
      toast("PrimeCabs % saved");
      onClose();
    },
  });
  const n = Number(value);
  const bad = value.trim() === "" || !Number.isFinite(n) || n < 0 || n > 50;
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="PrimeCabs %"
      footer={
        <div className="flex justify-end gap-2">
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" loading={save.isPending} disabled={bad} onClick={() => save.mutate()}>
            Save
          </Button>
        </div>
      }
    >
      <p className="mb-3 text-sm text-ink-2">
        PrimeCabs keeps this share of each {partner.businessName} trip, after GST; the rest goes to the partner. New bookings and accepted requests use it; earlier ones keep theirs.
      </p>
      <TextInput
        label="PrimeCabs keeps"
        suffix="%"
        inputMode="decimal"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        error={save.error ? errorMessage(save.error) : bad ? "Enter 0 to 50" : undefined}
      />
    </Modal>
  );
}

function PayoutModal({ open, onClose, partner, onDone }: { open: boolean; onClose: () => void; partner: PartnerDetail; onDone: () => void }) {
  const toast = useToast();
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
  const [amount, setAmount] = useState("");
  const [reference, setReference] = useState("");
  const [paidOn, setPaidOn] = useState(today);
  const save = useMutation({
    mutationFn: () => api(`/admin/partners/${partner.id}/payouts`, { method: "POST", body: { amount: paiseFromRupees(amount), reference, paidAt: `${paidOn}T12:00:00+05:30` } }),
    onSuccess: () => {
      onDone();
      toast("Payout recorded");
      setAmount("");
      setReference("");
      onClose();
    },
  });
  const paise = paiseFromRupees(amount);
  const err = save.error instanceof ApiError ? save.error : null;
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={`Payout to ${partner.businessName}`}
      footer={
        <div className="flex justify-end gap-2">
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" loading={save.isPending} disabled={!paise || reference.trim().length < 3} onClick={() => save.mutate()}>
            Record payout
          </Button>
        </div>
      }
    >
      <p className="mb-3 text-sm text-ink-2">
        Record money already sent to the partner. Balance due: <span className="font-medium text-ink tabular">{inrFromPaise(partner.earnings.balance)}</span>.
      </p>
      <div className="space-y-3">
        <TextInput label="Amount" prefix="₹" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} error={err?.field("amount") ?? (err && !err.field("reference") ? err.message : undefined)} />
        <TextInput label="Bank or UPI reference" value={reference} onChange={(e) => setReference(e.target.value)} error={err?.field("reference")} placeholder="UTR number" />
        <TextInput label="Paid on" type="date" max={today} value={paidOn} onChange={(e) => setPaidOn(e.target.value)} />
      </div>
    </Modal>
  );
}
