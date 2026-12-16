// Fares, rides, rentals, bookings and trips.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { KeyRound, Plus, Route as RouteIcon, Ticket } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Badge, StatusBadge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card, EmptyState, ErrorState, PageHeader, Table, TableSkeleton, Tabs, Td, Th } from "@/components/ui/Data";
import { SelectInput, TextInput, Toggle } from "@/components/ui/Field";
import { ConfirmDialog, Modal } from "@/components/ui/Overlay";
import { useToast } from "@/components/ui/Toast";
import { ApiError, api, errorMessage } from "@/lib/api";
import { fmtDate, fmtDateTime, fmtPhone, inrFromPaise, paiseFromRupees, rupeesFromPaise } from "@/lib/format";
import type { FaresTable, FleetBooking, FleetCar, FleetDriver, FleetRequest, FleetRide } from "@/lib/types";

// ---------------------------------------------------------------- fares

/** Key of one fare cell. */
const cell = (routeId: string, vehicleTypeId: string) => `${routeId}:${vehicleTypeId}`;

export function FaresPage() {
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ["fares"], queryFn: () => api<FaresTable>("/partner/fares") });
  const [draft, setDraft] = useState<Record<string, string>>({});
  useEffect(() => {
    if (!q.data) return;
    const d: Record<string, string> = {};
    for (const r of q.data.routes) for (const f of r.fares) d[cell(r.id, f.vehicleTypeId)] = f.seatFare === null ? "" : rupeesFromPaise(f.seatFare);
    setDraft(d);
  }, [q.data]);

  const changes = useMemo(() => {
    if (!q.data) return { items: [], bad: [] as string[] };
    const items: { routeId: string; vehicleTypeId: string; seatFare: number | null }[] = [];
    const bad: string[] = [];
    for (const r of q.data.routes)
      for (const f of r.fares) {
        const raw = (draft[cell(r.id, f.vehicleTypeId)] ?? "").trim();
        const next = raw === "" ? null : paiseFromRupees(raw);
        if (raw !== "" && (next === null || next < 100)) bad.push(cell(r.id, f.vehicleTypeId));
        else if (next !== f.seatFare) items.push({ routeId: r.id, vehicleTypeId: f.vehicleTypeId, seatFare: next });
      }
    return { items, bad };
  }, [draft, q.data]);

  const save = useMutation({
    mutationFn: () => api("/partner/fares", { method: "PUT", body: { items: changes.items } }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["fares"] });
      toast("Fares saved. New rides use them; rides already published keep their fare.");
    },
    onError: (e) => toast(errorMessage(e), "error"),
  });

  const types = q.data?.routes[0]?.fares ?? [];
  return (
    <>
      <PageHeader
        title="Fares"
        description="The seat fare for each route and car type. Your drivers always publish at these fares. Inside PrimeCabs' range a ride goes live at once; outside it, PrimeCabs checks it first."
        actions={
          <Button variant="primary" disabled={!changes.items.length || changes.bad.length > 0} loading={save.isPending} onClick={() => save.mutate()}>
            Save {changes.items.length ? `${changes.items.length} change${changes.items.length > 1 ? "s" : ""}` : ""}
          </Button>
        }
      />
      <Card padded={false}>
        {q.isLoading ? (
          <TableSkeleton />
        ) : q.isError ? (
          <ErrorState message={errorMessage(q.error)} onRetry={() => q.refetch()} />
        ) : !q.data?.routes.length ? (
          <EmptyState icon={<RouteIcon className="size-5" />} title="No routes from your town yet" body="PrimeCabs adds routes; ask support." />
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Route</Th>
                {types.map((t) => (
                  <Th key={t.vehicleTypeId}>{t.vehicleType} (per seat)</Th>
                ))}
              </tr>
            </thead>
            <tbody>
              {q.data.routes.map((r) => (
                <tr key={r.id}>
                  <Td>
                    <div className="font-medium text-ink">
                      {r.from} → {r.to}
                    </div>
                    <div className="text-xs text-ink-2">{r.distanceKm} km</div>
                  </Td>
                  {r.fares.map((f) => {
                    const k = cell(r.id, f.vehicleTypeId);
                    const v = paiseFromRupees(draft[k] ?? "");
                    const outside = v !== null && f.range && (v < f.range.min || v > f.range.max);
                    return (
                      <Td key={k} className="min-w-36 align-top">
                        <TextInput
                          label={`${r.from} to ${r.to}, ${f.vehicleType}`}
                          hideLabel
                          prefix="₹"
                          inputMode="decimal"
                          placeholder="Not set"
                          value={draft[k] ?? ""}
                          onChange={(e) => setDraft((d) => ({ ...d, [k]: e.target.value }))}
                          error={changes.bad.includes(k) ? "Enter at least ₹1" : undefined}
                        />
                        {f.range && (
                          <div className={`mt-1 text-[11px] ${outside ? "text-warning" : "text-ink-3"}`}>
                            PrimeCabs: {inrFromPaise(f.range.min)}–{inrFromPaise(f.range.max)}
                            {outside ? " · needs review" : ""}
                          </div>
                        )}
                      </Td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
    </>
  );
}

// ---------------------------------------------------------------- rides

export function RidesPage() {
  const qc = useQueryClient();
  const toast = useToast();
  const [scope, setScope] = useState<"upcoming" | "past">("upcoming");
  const [publishing, setPublishing] = useState(false);
  const [cancelling, setCancelling] = useState<FleetRide | null>(null);
  const q = useQuery({ queryKey: ["rides", scope], queryFn: () => api<FleetRide[]>("/partner/rides", { query: { scope } }) });
  const cancel = useMutation({
    mutationFn: (reason: string) => api(`/partner/rides/${cancelling!.id}/cancel`, { method: "POST", body: { reason } }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["rides"] });
      qc.invalidateQueries({ queryKey: ["overview"] });
      toast("Ride cancelled. Booked customers get a full refund.");
    },
  });
  return (
    <>
      <PageHeader
        title="Rides"
        description="Shared rides your fleet runs. Publish one for any approved driver and car, at your fare."
        actions={
          <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => setPublishing(true)}>
            Publish a ride
          </Button>
        }
      />
      <div className="mb-4">
        <Tabs value={scope} onChange={setScope} options={[{ value: "upcoming", label: "Upcoming" }, { value: "past", label: "Past" }]} />
      </div>
      <Card padded={false}>
        {q.isLoading ? (
          <TableSkeleton />
        ) : q.isError ? (
          <ErrorState message={errorMessage(q.error)} onRetry={() => q.refetch()} />
        ) : !q.data?.length ? (
          <EmptyState icon={<RouteIcon className="size-5" />} title={scope === "upcoming" ? "No rides coming up" : "No past rides"} />
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Leaves</Th>
                <Th>Route</Th>
                <Th>Driver and car</Th>
                <Th className="text-right">Seats sold</Th>
                <Th className="text-right">Your share</Th>
                <Th>Status</Th>
                <Th />
              </tr>
            </thead>
            <tbody>
              {q.data.map((r) => (
                <tr key={r.id}>
                  <Td className="whitespace-nowrap">{fmtDateTime(r.departureAt)}</Td>
                  <Td>
                    {r.from} → {r.to}
                    <div className="text-xs text-ink-2">{inrFromPaise(r.seatFare)} a seat</div>
                  </Td>
                  <Td>
                    {r.driver.name}
                    <div className="text-xs tabular text-ink-2">
                      {r.vehicle.type} · {r.vehicle.registrationNo}
                    </div>
                  </Td>
                  <Td className="text-right tabular">
                    {r.seatsSold}/{r.totalSeats}
                  </Td>
                  <Td className="text-right tabular">{inrFromPaise(r.earnings)}</Td>
                  <Td>
                    <StatusBadge status={r.status} />
                    {r.cancelReason && <div className="text-xs text-ink-2">{r.cancelReason}</div>}
                  </Td>
                  <Td className="text-right">
                    {scope === "upcoming" && ["PENDING_APPROVAL", "OPEN", "FULL"].includes(r.status) && (
                      <Button size="sm" variant="danger" onClick={() => setCancelling(r)}>
                        Cancel
                      </Button>
                    )}
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
      <PublishModal open={publishing} onClose={() => setPublishing(false)} />
      <ConfirmDialog
        open={!!cancelling}
        onClose={() => setCancelling(null)}
        onConfirm={(reason) => cancel.mutateAsync(reason)}
        title="Cancel this ride?"
        body={cancelling ? `${cancelling.from} → ${cancelling.to}, ${fmtDateTime(cancelling.departureAt)}. ${cancelling.seatsSold} seats are booked; those customers get a full refund.` : ""}
        confirmLabel="Cancel ride"
        tone="danger"
        reasonLabel="Reason"
        reasonPlaceholder="Car breakdown"
      />
    </>
  );
}

/** "2026-12-18T09:30" in IST for a datetime-local input → ISO. */
const istToIso = (local: string) => new Date(`${local}:00+05:30`).toISOString();

function PublishModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const drivers = useQuery({ queryKey: ["drivers"], queryFn: () => api<FleetDriver[]>("/partner/drivers"), enabled: open });
  const cars = useQuery({ queryKey: ["cars"], queryFn: () => api<FleetCar[]>("/partner/vehicles"), enabled: open });
  const fares = useQuery({ queryKey: ["fares"], queryFn: () => api<FaresTable>("/partner/fares"), enabled: open });
  const [form, setForm] = useState({ vehicleId: "", routeId: "", departureAt: "", totalSeats: "", notes: "" });
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const readyCars = (cars.data ?? []).filter((c) => c.status === "APPROVED" && drivers.data?.find((d) => d.id === c.driver.id)?.status === "APPROVED");
  const car = readyCars.find((c) => c.id === form.vehicleId);
  const route = fares.data?.routes.find((r) => r.id === form.routeId);
  const fare = route?.fares.find((f) => f.vehicleTypeId === car?.type.id)?.seatFare ?? null;
  const publish = useMutation({
    mutationFn: () =>
      api<{ ride: { status: string } }>("/partner/rides", {
        method: "POST",
        body: {
          driverId: car!.driver.id,
          vehicleId: car!.id,
          routeId: form.routeId,
          departureAt: istToIso(form.departureAt),
          totalSeats: Number(form.totalSeats || car!.type.passengerSeats),
          notes: form.notes.trim() || undefined,
        },
      }),
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ["rides"] });
      qc.invalidateQueries({ queryKey: ["overview"] });
      toast(r.ride.status === "PENDING_APPROVAL" ? "Published. PrimeCabs checks the fare before it goes live." : "Published. Customers can book it now.");
      setForm({ vehicleId: "", routeId: "", departureAt: "", totalSeats: "", notes: "" });
      onClose();
    },
  });
  const err = publish.error instanceof ApiError ? publish.error : null;
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Publish a ride"
      footer={
        <div className="flex justify-end gap-2">
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" loading={publish.isPending} disabled={!car || !form.routeId || !form.departureAt || fare === null} onClick={() => publish.mutate()}>
            Publish
          </Button>
        </div>
      }
    >
      <div className="space-y-3">
        {cars.data && !readyCars.length && <p className="rounded-xl bg-warning-bg px-3.5 py-2.5 text-sm text-warning">You need a car and driver PrimeCabs has approved.</p>}
        <SelectInput label="Car and driver" value={form.vehicleId} onChange={set("vehicleId")}>
          <option value="">Choose</option>
          {readyCars.map((c) => (
            <option key={c.id} value={c.id}>
              {c.type.name} {c.registrationNo} · {c.driver.name}
            </option>
          ))}
        </SelectInput>
        <SelectInput label="Route" value={form.routeId} onChange={set("routeId")}>
          <option value="">Choose</option>
          {fares.data?.routes.map((r) => (
            <option key={r.id} value={r.id}>
              {r.from} → {r.to}
            </option>
          ))}
        </SelectInput>
        {car && route && (
          <p className={`rounded-xl px-3.5 py-2.5 text-sm ${fare === null ? "bg-warning-bg text-warning" : "bg-muted text-ink-2"}`}>
            {fare === null ? `Set your ${car.type.name} fare for this route on the Fares page first.` : `Seat fare: ${inrFromPaise(fare)} (your fare)`}
          </p>
        )}
        <TextInput label="Leaves at (India time)" type="datetime-local" value={form.departureAt} onChange={set("departureAt")} error={err?.field("departureAt")} />
        <TextInput
          label="Seats for sale"
          inputMode="numeric"
          placeholder={car ? String(car.type.passengerSeats) : ""}
          value={form.totalSeats}
          onChange={set("totalSeats")}
          error={err?.field("totalSeats")}
        />
        <TextInput label="Note for customers (optional)" value={form.notes} onChange={set("notes")} />
        {err && !err.details?.fields && <p className="text-sm text-danger">{err.message}</p>}
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------- rentals

interface Listing {
  id: string;
  vehicle: { id: string; name: string; registrationNo: string };
  vehicleType: { name: string; seats: number };
  ratePerDay: number;
  kmPerDay: number;
  extraKmRate: number;
  availableFrom: string | null;
  availableUntil: string | null;
  active: boolean;
  pausedByAdmin: boolean;
  pauseReason: string | null;
  live: boolean;
}

export function RentalsPage() {
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ["listings"], queryFn: () => api<Listing[]>("/partner/rental-listings") });
  const cars = useQuery({ queryKey: ["cars"], queryFn: () => api<FleetCar[]>("/partner/vehicles") });
  const [editing, setEditing] = useState<{ listing?: Listing; vehicleId?: string } | null>(null);
  const toggle = useMutation({
    mutationFn: (l: Listing) => api(`/partner/rental-listings/${l.id}`, { method: "PUT", body: { active: !l.active } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["listings"] }),
    onError: (e) => toast(errorMessage(e), "error"),
  });
  const unlisted = (cars.data ?? []).filter((c) => c.status === "APPROVED" && !c.listingId);
  return (
    <>
      <PageHeader title="Rentals" description="Offer a car for rental by the day. The daily price comes from PrimeCabs' rental rates; you set the km included and the price per extra km." />
      <Card padded={false}>
        {q.isLoading ? (
          <TableSkeleton />
        ) : q.isError ? (
          <ErrorState message={errorMessage(q.error)} onRetry={() => q.refetch()} />
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Car</Th>
                <Th>Per day</Th>
                <Th>Km a day</Th>
                <Th>Extra km</Th>
                <Th>Dates</Th>
                <Th>Shown to customers</Th>
                <Th />
              </tr>
            </thead>
            <tbody>
              {q.data?.map((l) => (
                <tr key={l.id}>
                  <Td>
                    <div className="font-medium text-ink">{l.vehicle.name}</div>
                    <div className="text-xs tabular text-ink-2">
                      {l.vehicleType.name} · {l.vehicle.registrationNo}
                    </div>
                  </Td>
                  <Td className="tabular">{inrFromPaise(l.ratePerDay)}</Td>
                  <Td className="tabular">{l.kmPerDay} km</Td>
                  <Td className="tabular">{inrFromPaise(l.extraKmRate)}/km</Td>
                  <Td className="text-ink-2">{l.availableFrom ? `${fmtDate(l.availableFrom)} – ${fmtDate(l.availableUntil)}` : "Any date"}</Td>
                  <Td>
                    {l.pausedByAdmin ? (
                      <Badge tone="red">Paused by PrimeCabs{l.pauseReason ? `: ${l.pauseReason}` : ""}</Badge>
                    ) : (
                      <Toggle checked={l.active} onChange={() => toggle.mutate(l)} label={l.live ? "Live" : l.active ? "On" : "Off"} />
                    )}
                  </Td>
                  <Td className="text-right">
                    <Button size="sm" onClick={() => setEditing({ listing: l })}>
                      Edit
                    </Button>
                  </Td>
                </tr>
              ))}
              {unlisted.map((c) => (
                <tr key={c.id}>
                  <Td>
                    <div className="font-medium text-ink">
                      {c.make} {c.model}
                    </div>
                    <div className="text-xs tabular text-ink-2">
                      {c.type.name} · {c.registrationNo}
                    </div>
                  </Td>
                  <Td colSpan={5} className="text-ink-3">
                    Not offered for rental
                  </Td>
                  <Td className="text-right">
                    <Button size="sm" icon={<Plus className="size-3.5" />} onClick={() => setEditing({ vehicleId: c.id })}>
                      Offer
                    </Button>
                  </Td>
                </tr>
              ))}
              {!q.data?.length && !unlisted.length && (
                <tr>
                  <Td colSpan={7} className="py-8 text-center text-ink-2">
                    No approved cars yet.
                  </Td>
                </tr>
              )}
            </tbody>
          </Table>
        )}
      </Card>
      {editing && <ListingModal {...editing} onClose={() => setEditing(null)} />}
    </>
  );
}

function ListingModal({ listing, vehicleId, onClose }: { listing?: Listing; vehicleId?: string; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [form, setForm] = useState({
    kmPerDay: String(listing?.kmPerDay ?? 250),
    extraKmRate: listing ? rupeesFromPaise(listing.extraKmRate) : "14",
    availableFrom: listing?.availableFrom ?? "",
    availableUntil: listing?.availableUntil ?? "",
  });
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const save = useMutation({
    mutationFn: () => {
      const body = {
        kmPerDay: Number(form.kmPerDay),
        extraKmRate: paiseFromRupees(form.extraKmRate) ?? 0,
        availableFrom: form.availableFrom || null,
        availableUntil: form.availableUntil || null,
      };
      return listing
        ? api(`/partner/rental-listings/${listing.id}`, { method: "PUT", body })
        : api("/partner/rental-listings", { method: "POST", body: { ...body, vehicleId } });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["listings"] });
      qc.invalidateQueries({ queryKey: ["cars"] });
      toast(listing ? "Saved" : "Car offered for rental");
      onClose();
    },
  });
  const err = save.error instanceof ApiError ? save.error : null;
  return (
    <Modal
      open
      onClose={onClose}
      title={listing ? `Rental: ${listing.vehicle.name}` : "Offer for rental"}
      footer={
        <div className="flex justify-end gap-2">
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" loading={save.isPending} onClick={() => save.mutate()}>
            Save
          </Button>
        </div>
      }
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <TextInput label="Km included a day" inputMode="numeric" value={form.kmPerDay} onChange={set("kmPerDay")} error={err?.field("kmPerDay")} />
        <TextInput label="Price per extra km" prefix="₹" inputMode="decimal" value={form.extraKmRate} onChange={set("extraKmRate")} error={err?.field("extraKmRate")} />
        <TextInput label="First day (optional)" type="date" value={form.availableFrom} onChange={set("availableFrom")} />
        <TextInput label="Last day (optional)" type="date" value={form.availableUntil} onChange={set("availableUntil")} />
        {err && !err.details?.fields && <p className="text-sm text-danger sm:col-span-2">{err.message}</p>}
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------- bookings and trips

const requestLabel: Record<FleetRequest["type"], string> = { FULL_CAR: "One-way car", RENTAL: "Rental", SHARED_SEATS: "Seats request" };

export function TripsPage() {
  const [tab, setTab] = useState<"seats" | "requests">("seats");
  const bookings = useQuery({ queryKey: ["bookings"], queryFn: () => api<FleetBooking[]>("/partner/bookings"), enabled: tab === "seats" });
  const requests = useQuery({ queryKey: ["requests"], queryFn: () => api<FleetRequest[]>("/partner/requests"), enabled: tab === "requests" });
  const q = tab === "seats" ? bookings : requests;
  const who = (x: { customer: { name: string | null; phone: string | null }; madeByYou: boolean }) => (
    <>
      {x.customer.name ?? "Customer"}
      {x.customer.phone && <div className="text-xs tabular text-ink-2">{fmtPhone(x.customer.phone)}</div>}
      {x.madeByYou && (
        <Badge tone="navy">
          <KeyRound className="size-3" /> Booked by you
        </Badge>
      )}
    </>
  );
  return (
    <>
      <PageHeader title="Bookings and trips" description="Seats sold on your rides, car trips your drivers took, and everything you booked for customers. Customer numbers show only for bookings you made." />
      <div className="mb-4">
        <Tabs
          value={tab}
          onChange={setTab}
          options={[
            { value: "seats", label: "Seat bookings" },
            { value: "requests", label: "Car trips and requests" },
          ]}
        />
      </div>
      <Card padded={false}>
        {q.isLoading ? (
          <TableSkeleton />
        ) : q.isError ? (
          <ErrorState message={errorMessage(q.error)} onRetry={() => q.refetch()} />
        ) : tab === "seats" ? (
          !bookings.data?.length ? (
            <EmptyState icon={<Ticket className="size-5" />} title="No bookings yet" />
          ) : (
            <Table>
              <thead>
                <tr>
                  <Th>Booking</Th>
                  <Th>Customer</Th>
                  <Th>Trip</Th>
                  <Th className="text-right">Paid</Th>
                  <Th className="text-right">Your share</Th>
                  <Th>Status</Th>
                </tr>
              </thead>
              <tbody>
                {bookings.data.map((b) => (
                  <tr key={b.id}>
                    <Td className="font-medium tabular">{b.code}</Td>
                    <Td>{who(b)}</Td>
                    <Td>
                      {b.from} → {b.to}
                      <div className="text-xs text-ink-2">
                        {fmtDateTime(b.departureAt)} · {b.seats} seat{b.seats > 1 ? "s" : ""}
                        {b.driver ? ` · ${b.driver}` : " · another operator's ride"}
                      </div>
                    </Td>
                    <Td className="text-right tabular">{inrFromPaise(b.total)}</Td>
                    <Td className="text-right tabular">{b.onYourFleet ? inrFromPaise(b.earning) : "—"}</Td>
                    <Td>
                      <StatusBadge status={b.status} />
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )
        ) : !requests.data?.length ? (
          <EmptyState icon={<Ticket className="size-5" />} title="No car trips yet" />
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Request</Th>
                <Th>Customer</Th>
                <Th>Trip</Th>
                <Th className="text-right">Fare</Th>
                <Th className="text-right">Your share</Th>
                <Th>Status</Th>
              </tr>
            </thead>
            <tbody>
              {requests.data.map((r) => (
                <tr key={r.id}>
                  <Td>
                    <div className="font-medium tabular">{r.code}</div>
                    <div className="text-xs text-ink-2">{requestLabel[r.type]}</div>
                  </Td>
                  <Td>{who(r)}</Td>
                  <Td>
                    {r.from} → {r.to}
                    <div className="text-xs text-ink-2">
                      {fmtDateTime(r.departureAt)}
                      {r.days ? ` · ${r.days} day${r.days > 1 ? "s" : ""}` : ""}
                      {r.vehicleType ? ` · ${r.vehicleType}` : ""}
                      {r.driver ? ` · ${r.driver}` : ""}
                    </div>
                  </Td>
                  <Td className="text-right tabular">
                    {inrFromPaise(r.total)}
                    <div className="text-xs text-ink-2">{inrFromPaise(r.advanceAmount)} paid online</div>
                  </Td>
                  <Td className="text-right tabular">{r.onYourFleet ? inrFromPaise(r.earning) : "—"}</Td>
                  <Td>
                    <StatusBadge status={r.status} />
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
    </>
  );
}

