// Phase 2 trip requests: One-way Drop, Rental and shared seats that customers ask for and drivers accept.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowRight, Ban, Inbox, Search } from "lucide-react";
import { useEffect, useState } from "react";
import { Badge, type Tone } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card, DetailList, EmptyState, ErrorState, PageHeader, Pagination, RowButton, SectionLabel, Skeleton, Table, TableSkeleton, Tabs, Td, Th } from "@/components/ui/Data";
import { SearchInput, SelectInput } from "@/components/ui/Field";
import { ConfirmDialog, Drawer } from "@/components/ui/Overlay";
import { useToast } from "@/components/ui/Toast";
import { api, errorMessage } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { fmtDateTime, fmtPhone, inrFromPaise } from "@/lib/format";
import type { Page, TripRequest, TripRequestDetail, TripRequestStatus, TripRequestType } from "@/lib/types";

type Filter = TripRequestStatus | "ALL";
const LIMIT = 25;

const statusInfo: Record<TripRequestStatus, [Tone, string]> = {
  AWAITING_PAYMENT: ["amber", "Awaiting payment"],
  OPEN: ["blue", "Waiting for a driver"],
  ACCEPTED: ["green", "Driver assigned"],
  STARTED: ["navy", "On trip"],
  COMPLETED: ["gray", "Completed"],
  CANCELLED: ["red", "Cancelled"],
  EXPIRED: ["gray", "No driver / unpaid"],
};

export function RequestStatus({ status }: { status: TripRequestStatus }) {
  const [tone, label] = statusInfo[status];
  return (
    <Badge tone={tone} dot>
      {label}
    </Badge>
  );
}

export const typeLabel: Record<TripRequestType, string> = { FULL_CAR: "One-way Drop", RENTAL: "Rental", SHARED_SEATS: "Shared seats" };

const what = (r: TripRequest) =>
  r.type === "RENTAL" ? `Rental · ${r.days} day${r.days === 1 ? "" : "s"}` : r.type === "SHARED_SEATS" ? `Shared · ${r.seats} seat${r.seats === 1 ? "" : "s"}` : "One-way Drop";

export function RequestsPage() {
  const [status, setStatus] = useState<Filter>("ALL");
  const [type, setType] = useState<TripRequestType | "">("");
  const [search, setSearch] = useState("");
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<string | null>(null);

  useEffect(() => {
    const t = setTimeout(() => (setQ(search.trim()), setPage(1)), 300);
    return () => clearTimeout(t);
  }, [search]);

  const list = useQuery({
    queryKey: ["requests", status, type, q, page],
    queryFn: () => api<Page<TripRequest>>("/admin/requests", { query: { status: status === "ALL" ? undefined : status, type: type || undefined, q, page, limit: LIMIT } }),
    placeholderData: (prev) => prev,
  });

  return (
    <>
      <PageHeader title="Car requests" description="One-way Drop, Rental and shared-seat requests. Customers pay an advance; the first driver to accept gets the trip." />
      <Card padded={false}>
        <div className="flex flex-col gap-3 border-b border-line p-4 xl:flex-row xl:items-center xl:justify-between">
          <Tabs<Filter>
            value={status}
            onChange={(s) => (setStatus(s), setPage(1))}
            options={[
              { value: "ALL", label: "All" },
              { value: "OPEN", label: "Waiting" },
              { value: "ACCEPTED", label: "Assigned" },
              { value: "STARTED", label: "On trip" },
              { value: "COMPLETED", label: "Completed" },
              { value: "CANCELLED", label: "Cancelled" },
              { value: "EXPIRED", label: "Expired" },
            ]}
          />
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
            <div className="sm:w-44">
              <SelectInput label="Type" value={type} onChange={(e) => (setType(e.target.value as TripRequestType | ""), setPage(1))}>
                <option value="">All types</option>
                <option value="FULL_CAR">One-way Drop</option>
                <option value="RENTAL">Rental</option>
                <option value="SHARED_SEATS">Shared seats</option>
              </SelectInput>
            </div>
            <SearchInput value={search} onChange={setSearch} placeholder="RQ-261213-1001 or 98765…" icon={<Search className="size-4" />} />
          </div>
        </div>
        {list.isLoading ? (
          <TableSkeleton cols={6} />
        ) : list.isError ? (
          <ErrorState message={errorMessage(list.error)} onRetry={() => list.refetch()} />
        ) : !list.data?.items.length ? (
          <EmptyState icon={<Inbox className="size-5" />} title={q ? "No requests match" : "No requests yet"} body={q ? "Check the code or phone number." : "Requests appear here as customers make them."} />
        ) : (
          <>
            <Table>
              <thead>
                <tr>
                  <Th>Request</Th>
                  <Th>Customer</Th>
                  <Th>Trip</Th>
                  <Th>Driver</Th>
                  <Th className="text-right">Price</Th>
                  <Th>Status</Th>
                </tr>
              </thead>
              <tbody>
                {list.data.items.map((r) => (
                  <RowButton key={r.id} onClick={() => setSelected(r.id)} selected={selected === r.id}>
                    <Td>
                      <div className="font-medium tabular text-ink">{r.code}</div>
                      <div className="text-xs text-ink-2">{what(r)}</div>
                    </Td>
                    <Td>
                      <div className="text-ink">{r.customer.name ?? "—"}</div>
                      <div className="text-xs tabular text-ink-2">{fmtPhone(r.customer.phone)}</div>
                    </Td>
                    <Td>
                      <div className="text-ink">
                        {r.fromCity.name} → {r.destination}
                      </div>
                      <div className="text-xs tabular text-ink-2">
                        {fmtDateTime(r.departureAt)}
                        {r.vehicleType && ` · ${r.vehicleType.name}`}
                      </div>
                    </Td>
                    <Td>
                      {r.acceptedDriver ? (
                        <>
                          <div className="text-ink">{r.acceptedDriver.user.name ?? "—"}</div>
                          <div className="text-xs tabular text-ink-2">{r.acceptedVehicle?.registrationNo}</div>
                        </>
                      ) : (
                        <span className="text-ink-3">—</span>
                      )}
                    </Td>
                    <Td className="text-right">
                      <div className="font-medium tabular">{inrFromPaise(r.total)}</div>
                      <div className="text-xs tabular text-ink-2">{inrFromPaise(r.advanceAmount)} online</div>
                    </Td>
                    <Td>
                      <RequestStatus status={r.status} />
                    </Td>
                  </RowButton>
                ))}
              </tbody>
            </Table>
            <Pagination page={page} total={list.data.total} limit={LIMIT} onPage={setPage} />
          </>
        )}
      </Card>
      <RequestDrawer id={selected} onClose={() => setSelected(null)} />
    </>
  );
}

const timelineLabel: Record<string, string> = {
  "request.created": "Request made",
  "request.paid": "Advance paid, sent to drivers",
  "request.accepted": "Driver accepted",
  "request.started": "Trip started (pickup code)",
  "request.completed": "Trip completed (drop code)",
  "request.cancelled": "Cancelled",
  "request.expired": "Closed: no driver accepted or not paid in time",
};

function RequestDrawer({ id, onClose }: { id: string | null; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const { can } = useAuth();
  const [dialog, setDialog] = useState<null | "POLICY" | "FULL">(null);
  const q = useQuery({ queryKey: ["request", id], queryFn: () => api<TripRequestDetail>(`/admin/requests/${id}`), enabled: !!id });
  const r = q.data;

  const cancel = useMutation({
    mutationFn: (body: { reason: string; refund: "POLICY" | "FULL" }) =>
      api<{ refundAmount: number; refundPercent: number; refund: { status: string } | null }>(`/admin/requests/${id}/cancel`, { method: "POST", body }),
    onSuccess: (res) => {
      qc.invalidateQueries({ queryKey: ["requests"] });
      qc.invalidateQueries({ queryKey: ["request", id] });
      qc.invalidateQueries({ queryKey: ["overview"] });
      toast(
        res.refundAmount > 0
          ? `Cancelled. ${inrFromPaise(res.refundAmount)} (${res.refundPercent}%) refund ${res.refund?.status === "FAILED" ? "failed, retry it in Payments" : "sent"}.`
          : "Cancelled. No refund due.",
      );
    },
  });

  const canCancel = r && ["AWAITING_PAYMENT", "OPEN", "ACCEPTED"].includes(r.status) && can("bookings.cancel");
  // Before a driver accepts, the customer always gets everything back, so the two buttons would do the same thing.
  const policyMeansFull = r && r.status !== "ACCEPTED";
  const happened = r ? r.status !== "CANCELLED" && r.status !== "EXPIRED" : false;

  return (
    <>
      <Drawer
        open={!!id}
        onClose={onClose}
        title={r?.code ?? "Request"}
        subtitle={r && <RequestStatus status={r.status} />}
        footer={
          canCancel ? (
            <div className="flex flex-wrap justify-end gap-2">
              <Button variant="danger" icon={<Ban className="size-4" />} onClick={() => setDialog("POLICY")}>
                {policyMeansFull ? "Cancel request" : "Cancel by policy"}
              </Button>
              {can("bookings.fullRefund") && !policyMeansFull && (
                <Button variant="danger" onClick={() => setDialog("FULL")}>
                  Cancel with full refund
                </Button>
              )}
            </div>
          ) : undefined
        }
      >
        {q.isLoading ? (
          <div className="space-y-3">
            {[0, 1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-14" />
            ))}
          </div>
        ) : q.isError ? (
          <ErrorState message={errorMessage(q.error)} onRetry={() => q.refetch()} />
        ) : r ? (
          <>
            <div className="rounded-xl bg-navy-700 p-4 text-white">
              <div className="text-xs font-semibold uppercase tracking-wide text-white/60">{what(r)}</div>
              <div className="mt-1 flex items-center gap-2 text-base font-semibold">
                {r.fromCity.name} <ArrowRight className="size-4 text-white/60" /> {r.destination}
                {r.type === "RENTAL" && <span className="text-sm font-normal text-white/60">and back</span>}
              </div>
              <div className="mt-1 text-sm text-white/75">
                Pickup {fmtDateTime(r.departureAt)}
                {r.vehicleType && ` · ${r.vehicleType.name}`}
              </div>
            </div>

            {r.cancelReason && (
              <p className="mt-4 rounded-xl bg-danger-bg px-3.5 py-2.5 text-sm text-danger">
                Cancelled by {r.cancelledBy?.toLowerCase()} on {fmtDateTime(r.cancelledAt)}: {r.cancelReason}
              </p>
            )}
            {r.status === "OPEN" && r.expiresAt && (
              <p className="mt-4 rounded-xl bg-info-bg px-3.5 py-2.5 text-sm text-info">
                Shown to drivers until {fmtDateTime(r.expiresAt)}. If no one accepts by then, the customer is refunded in full.
              </p>
            )}

            <SectionLabel>Trip</SectionLabel>
            <DetailList
              items={[
                ["Pickup address", r.pickupAddress],
                ...(r.dropAddress ? [["Drop address", r.dropAddress] as [string, string]] : []),
                [r.type === "SHARED_SEATS" ? "Seats" : "Travellers", String(r.type === "SHARED_SEATS" ? r.seats : r.travellers)],
                ...(r.notes ? [["Note", r.notes] as [string, string]] : []),
              ]}
            />

            <SectionLabel>Customer</SectionLabel>
            <DetailList
              items={[
                ["Name", r.customer.name ?? "—"],
                ["Phone", <span key="p" className="tabular">{fmtPhone(r.customer.phone)}</span>],
              ]}
            />

            <SectionLabel>Driver</SectionLabel>
            {r.acceptedDriver ? (
              <DetailList
                items={[
                  ["Name", r.acceptedDriver.user.name ?? "—"],
                  ["Phone", <span key="p" className="tabular">{fmtPhone(r.acceptedDriver.user.phone)}</span>],
                  ["Car", <span key="c" className="tabular">{r.acceptedVehicle?.registrationNo}</span>],
                  ["Accepted", fmtDateTime(r.acceptedAt)],
                ]}
              />
            ) : (
              <p className="text-sm text-ink-2">No driver yet.</p>
            )}

            <SectionLabel>Price</SectionLabel>
            <DetailList
              items={[
                ...(r.type === "SHARED_SEATS"
                  ? [[`${r.seats} seat${r.seats > 1 ? "s" : ""}`, inrFromPaise(r.kmAmount)] as [string, string]]
                  : r.type === "FULL_CAR" && r.ratePerKm === 0
                    ? [["Whole car, one way (route fare range)", inrFromPaise(r.kmAmount)] as [string, string]]
                    : [[`${r.billableKm} km × ${inrFromPaise(r.ratePerKm)}`, inrFromPaise(r.kmAmount)] as [string, string]]),
                ...(r.allowanceAmount ? [[`Driver allowance, ${r.days} day${r.days === 1 ? "" : "s"}`, inrFromPaise(r.allowanceAmount)] as [string, string]] : []),
                [`GST ${r.gstRateBp / 100}% (${r.gstMode === "INCLUDED" ? "included" : "added"})`, inrFromPaise(r.gstAmount)],
                ["Trip price", <span key="t" className="text-base">{inrFromPaise(r.total)}</span>],
                [`Paid online (${r.advancePercentBp / 100}%)`, inrFromPaise(r.advanceAmount)],
                // A trip that didn't happen has nothing left to collect and earns nobody anything.
                ...(!happened ? [] : [["Customer pays the driver", inrFromPaise(r.balanceAmount)] as [string, string]]),
                ...(r.extraKmRate && happened ? [["Extra km", `${inrFromPaise(r.extraKmRate)} / km`] as [string, string]] : []),
                ...(r.commissionAmount != null && happened
                  ? [
                      [`PrimeCabs commission (${(r.commissionRateBp ?? 0) / 100}%)`, inrFromPaise(r.commissionAmount)] as [string, string],
                      ["Driver earns", inrFromPaise(r.driverEarning)] as [string, string],
                    ]
                  : []),
              ]}
            />

            <SectionLabel>Payments and refunds</SectionLabel>
            <div className="space-y-2">
              {r.payments.length === 0 && <p className="text-sm text-ink-2">No payment started.</p>}
              {r.payments.map((p) => (
                <div key={p.id} className="flex items-center justify-between rounded-xl px-3.5 py-2.5 text-sm ring-1 ring-line">
                  <div>
                    <div className="font-medium tabular">{inrFromPaise(p.amount)}</div>
                    <div className="text-xs tabular text-ink-2">{p.providerPaymentId ?? p.providerOrderId}</div>
                  </div>
                  <Badge tone={p.status === "PAID" ? "green" : p.status === "FAILED" ? "red" : "gray"} dot>
                    {p.status === "PAID" ? "Paid" : p.status === "FAILED" ? "Failed" : "Created"}
                  </Badge>
                </div>
              ))}
              {r.refunds.map((x) => (
                <div key={x.id} className="flex items-center justify-between rounded-xl bg-muted px-3.5 py-2.5 text-sm">
                  <div>
                    <div className="font-medium tabular">Refund {inrFromPaise(x.amount)}</div>
                    <div className="text-xs text-ink-2">{x.tierLabel}</div>
                    {x.failureReason && <div className="text-xs text-danger">{x.failureReason}</div>}
                  </div>
                  <Badge tone={x.status === "PROCESSED" ? "green" : x.status === "FAILED" ? "red" : "amber"} dot>
                    {x.status === "PROCESSED" ? "Refunded" : x.status === "FAILED" ? "Failed" : "Pending"}
                  </Badge>
                </div>
              ))}
            </div>

            <SectionLabel>Timeline</SectionLabel>
            <ol className="relative ml-1.5 space-y-3 border-l border-line pl-4 text-sm">
              {r.timeline.map((t) => (
                <li key={t.id}>
                  <span className={`absolute -left-[5px] mt-1.5 size-2.5 rounded-full ${t.action === "request.cancelled" ? "bg-danger" : t.action === "request.expired" ? "bg-line-strong" : "bg-teal-500"}`} />
                  <div className="text-ink">{timelineLabel[t.action] ?? t.action}</div>
                  <div className="text-xs text-ink-2">
                    {fmtDateTime(t.createdAt)} · {t.actorType.toLowerCase()}
                  </div>
                </li>
              ))}
            </ol>
          </>
        ) : null}
      </Drawer>

      {r && (
        <ConfirmDialog
          open={!!dialog}
          onClose={() => setDialog(null)}
          title={dialog === "FULL" ? "Cancel with a full refund?" : policyMeansFull ? "Cancel this request?" : "Cancel by the refund policy?"}
          body={
            r.status === "AWAITING_PAYMENT" ? (
              "This request isn't paid yet. Nothing is refunded."
            ) : policyMeansFull ? (
              <>
                No driver has accepted yet, so the customer gets the full <strong>{inrFromPaise(r.advanceAmount)}</strong> back.
              </>
            ) : dialog === "FULL" ? (
              <>
                The customer gets <strong>{inrFromPaise(r.advanceAmount)}</strong> back whatever the time before pickup, and the driver is told the trip is off. Use this when PrimeCabs or the driver is at fault.
              </>
            ) : (
              "The refund follows the time left before pickup, the same tiers as bookings. The driver is told the trip is off."
            )
          }
          confirmLabel="Cancel request"
          tone="danger"
          reasonLabel="Reason"
          reasonPlaceholder="For example: customer called, travel plans changed"
          onConfirm={(reason) => cancel.mutateAsync({ reason, refund: dialog ?? "POLICY" })}
        >
          <Badge tone="gray">Paid {inrFromPaise(r.status === "AWAITING_PAYMENT" ? 0 : r.advanceAmount)}</Badge>
        </ConfirmDialog>
      )}
    </>
  );
}
