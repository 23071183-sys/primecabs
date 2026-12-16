// Overview, drivers and cars.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CarFront, CircleAlert, Plus, Upload, Users } from "lucide-react";
import { useRef, useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router";
import { Badge, StatusBadge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card, CardTitle, EmptyState, ErrorState, PageHeader, RowButton, SectionLabel, Skeleton, Table, TableSkeleton, Td, Th } from "@/components/ui/Data";
import { SelectInput, TextInput, Toggle } from "@/components/ui/Field";
import { Drawer, Modal } from "@/components/ui/Overlay";
import { useToast } from "@/components/ui/Toast";
import { ApiError, api, errorMessage } from "@/lib/api";
import { usePartner } from "@/lib/auth";
import { fmtDateTime, fmtPhone, inrFromPaise } from "@/lib/format";
import type { ChecklistItem, FleetCar, FleetDriver, FleetDriverDetail, Overview, VehicleType } from "@/lib/types";

export function OverviewPage() {
  const p = usePartner();
  const q = useQuery({ queryKey: ["overview"], queryFn: () => api<Overview>("/partner/overview"), refetchInterval: 60_000 });
  const o = q.data;
  const stat = (label: string, value: string | number, hint?: string, to?: string) => (
    <Card>
      <div className="text-xs font-medium text-ink-2">{label}</div>
      <div className="mt-1.5 text-2xl font-semibold tabular text-ink">{value}</div>
      {hint && <div className="mt-1 text-xs text-ink-2">{to ? <Link to={to} className="text-accent hover:underline">{hint}</Link> : hint}</div>}
    </Card>
  );
  return (
    <>
      <PageHeader title={`Welcome, ${p.contactName.split(" ")[0]}`} description={`${p.businessName} · ${p.spokeCity.name}. PrimeCabs keeps ${p.commissionPercent}% of each fleet trip; the rest is yours.`} />
      {q.isError ? (
        <ErrorState message={errorMessage(q.error)} onRetry={() => q.refetch()} />
      ) : !o ? (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-28" />
          ))}
        </div>
      ) : (
        <>
          {o.drivers.total === 0 && (
            <Card className="mb-4">
              <CardTitle>Get your fleet on PrimeCabs</CardTitle>
              <ol className="list-decimal space-y-1 pl-5 text-sm text-ink-2">
                <li>
                  <Link to="/drivers" className="text-accent hover:underline">Add your drivers</Link> and upload their licences.
                </li>
                <li>
                  <Link to="/cars" className="text-accent hover:underline">Add your cars</Link> with their papers, each given to a driver.
                </li>
                <li>
                  <Link to="/fares" className="text-accent hover:underline">Set your seat fares</Link>, then publish rides.
                </li>
              </ol>
            </Card>
          )}
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {stat("Earned in 30 days", inrFromPaise(o.earnedLast30Days), `${inrFromPaise(o.upcomingEarnings)} more from upcoming trips`)}
            {stat("Balance due to you", inrFromPaise(o.balance), "Earnings and payouts", "/earnings")}
            {stat("Drivers", o.drivers.approved, o.drivers.waiting ? `${o.drivers.waiting} not approved yet` : `${o.drivers.total} in your fleet`, "/drivers")}
            {stat("Cars", o.cars.approved, o.cars.waiting ? `${o.cars.waiting} waiting for review` : `${o.cars.total} in your fleet`, "/cars")}
            {stat("Upcoming rides", o.upcomingRides, "Publish a ride", "/rides")}
            {stat("Car trips booked", o.upcomingCarTrips, "One-way and rental trips your drivers accepted")}
            {stat("Seats sold in 30 days", o.seatsSoldLast30Days)}
          </div>
          <Card className="mt-4" padded={false}>
            <div className="px-5 pt-4">
              <CardTitle action={<Link to="/rides" className="text-sm font-medium text-accent hover:underline">All rides</Link>}>Next departures</CardTitle>
            </div>
            {o.nextRides.length === 0 ? (
              <p className="px-5 pb-5 text-sm text-ink-2">No rides coming up.</p>
            ) : (
              <Table>
                <tbody>
                  {o.nextRides.map((r) => (
                    <tr key={r.id}>
                      <Td>{fmtDateTime(r.departureAt)}</Td>
                      <Td>
                        {r.from} → {r.to}
                      </Td>
                      <Td className="text-ink-2">{r.driver.name}</Td>
                      <Td className="text-right tabular">
                        {r.seatsSold}/{r.totalSeats} seats
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            )}
          </Card>
        </>
      )}
    </>
  );
}

// ---------------------------------------------------------------- drivers

export function DriversPage() {
  const [params, setParams] = useSearchParams();
  const selected = params.get("id");
  const [adding, setAdding] = useState(false);
  const list = useQuery({ queryKey: ["drivers"], queryFn: () => api<FleetDriver[]>("/partner/drivers") });
  const open = (id: string | null) =>
    setParams((p) => {
      if (id) p.set("id", id);
      else p.delete("id");
      return p;
    });
  return (
    <>
      <PageHeader
        title="Drivers"
        description="Add your drivers by mobile number. Upload their documents here, or let them finish in the PrimeCabs driver app with “Spoke partner driver”. PrimeCabs approves each driver."
        actions={
          <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => setAdding(true)}>
            Add driver
          </Button>
        }
      />
      <Card padded={false}>
        {list.isLoading ? (
          <TableSkeleton />
        ) : list.isError ? (
          <ErrorState message={errorMessage(list.error)} onRetry={() => list.refetch()} />
        ) : !list.data?.length ? (
          <EmptyState icon={<Users className="size-5" />} title="No drivers yet" body="Add the people who drive your cars." />
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Driver</Th>
                <Th>Car</Th>
                <Th>Publishes rides</Th>
                <Th>Status</Th>
              </tr>
            </thead>
            <tbody>
              {list.data.map((d) => (
                <RowButton key={d.id} onClick={() => open(d.id)} selected={selected === d.id}>
                  <Td>
                    <div className="font-medium text-ink">{d.name ?? "No name yet"}</div>
                    <div className="text-xs tabular text-ink-2">{fmtPhone(d.phone)}</div>
                  </Td>
                  <Td className="text-ink-2">{d.cars.length ? d.cars.map((c) => `${c.type} · ${c.registrationNo}`).join(", ") : "—"}</Td>
                  <Td>{d.canPublishRides ? <Badge tone="blue">Yes</Badge> : <span className="text-ink-3">Only you</span>}</Td>
                  <Td>
                    <StatusBadge status={d.status} />
                  </Td>
                </RowButton>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
      <AddDriverModal open={adding} onClose={() => setAdding(false)} onAdded={(id) => open(id)} />
      <DriverDrawer id={selected} onClose={() => open(null)} />
    </>
  );
}

function AddDriverModal({ open, onClose, onAdded }: { open: boolean; onClose: () => void; onAdded: (id: string) => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [form, setForm] = useState({ phone: "", name: "" });
  const add = useMutation({
    mutationFn: () => api<FleetDriver>("/partner/drivers", { method: "POST", body: form }),
    onSuccess: (d) => {
      qc.invalidateQueries({ queryKey: ["drivers"] });
      toast("Driver added. Upload their documents next.");
      setForm({ phone: "", name: "" });
      onClose();
      onAdded(d.id);
    },
  });
  const err = add.error instanceof ApiError ? add.error : null;
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Add a driver"
      footer={
        <div className="flex justify-end gap-2">
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" loading={add.isPending} onClick={() => add.mutate()} disabled={!form.name.trim() || form.phone.replace(/\D/g, "").length < 10}>
            Add driver
          </Button>
        </div>
      }
    >
      <div className="space-y-3">
        <TextInput label="Driver's name" value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} error={err?.field("name")} autoFocus />
        <TextInput
          label="Driver's mobile number"
          type="tel"
          prefix="+91"
          className="pl-11"
          value={form.phone}
          onChange={(e) => setForm((f) => ({ ...f, phone: e.target.value }))}
          error={err?.field("phone") ?? (err && !err.details?.fields ? err.message : undefined)}
          hint="They sign in to the driver app with this number, using “Spoke partner driver”."
        />
      </div>
    </Modal>
  );
}

function DocRow({ item, driverId, onDone }: { item: ChecklistItem; driverId?: string; onDone: () => void }) {
  const toast = useToast();
  const input = useRef<HTMLInputElement>(null);
  const [expiry, setExpiry] = useState("");
  const [busy, setBusy] = useState(false);
  const upload = async (file: File) => {
    if (item.hasExpiry && !expiry) return toast(`Enter the expiry date of the ${item.label} first`, "error");
    const form = new FormData();
    if (item.vehicleId) form.append("vehicleId", item.vehicleId);
    else if (driverId) form.append("driverId", driverId);
    form.append("documentTypeId", item.documentTypeId);
    if (expiry) form.append("expiryDate", expiry);
    form.append("file", file);
    setBusy(true);
    try {
      await api("/partner/documents", { method: "POST", body: form });
      toast(`${item.label} uploaded`);
      onDone();
    } catch (e) {
      toast(errorMessage(e), "error");
    } finally {
      setBusy(false);
      if (input.current) input.current.value = "";
    }
  };
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl p-3 ring-1 ring-line">
      <div>
        <div className="text-sm font-medium text-ink">
          {item.label} {!item.required && <span className="text-xs font-normal text-ink-3">(optional)</span>}
        </div>
        {item.status === "REJECTED" && item.rejectReason && <div className="text-xs text-danger">Rejected: {item.rejectReason}</div>}
      </div>
      <div className="flex items-center gap-2">
        {item.status ? <StatusBadge status={item.status} /> : <Badge tone="amber">Missing</Badge>}
        {item.hasExpiry && (item.status === null || item.status === "REJECTED") && (
          <input type="date" aria-label={`${item.label} expiry date`} value={expiry} onChange={(e) => setExpiry(e.target.value)} className="h-8 rounded-[10px] bg-card px-2 text-[13px] ring-1 ring-line-strong" />
        )}
        {/* Approved papers stay: replacing one sends the driver back for review. */}
        {item.status !== "APPROVED" && (
          <>
            <input ref={input} type="file" accept="image/jpeg,image/png,application/pdf" className="hidden" onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])} />
            <Button size="sm" loading={busy} icon={<Upload className="size-3.5" />} onClick={() => input.current?.click()}>
              {item.documentId ? "Replace" : "Upload"}
            </Button>
          </>
        )}
      </div>
    </div>
  );
}

function DriverDrawer({ id, onClose }: { id: string | null; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ["driver", id], queryFn: () => api<FleetDriverDetail>(`/partner/drivers/${id}`), enabled: !!id });
  const d = q.data;
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ["driver", id] });
    qc.invalidateQueries({ queryKey: ["drivers"] });
    qc.invalidateQueries({ queryKey: ["overview"] });
  };
  const publish = useMutation({
    mutationFn: (v: boolean) => api(`/partner/drivers/${id}`, { method: "PUT", body: { canPublishRides: v } }),
    onSuccess: (_r, v) => {
      refresh();
      toast(v ? "This driver can now publish rides from the driver app" : "Only you publish this driver's rides now");
    },
    onError: (e) => toast(errorMessage(e), "error"),
  });
  const submit = useMutation({
    mutationFn: () => api(`/partner/drivers/${id}/submit`, { method: "POST" }),
    onSuccess: () => {
      refresh();
      toast("Sent to PrimeCabs for approval");
    },
  });
  const driverDocs = d?.documents.items.filter((i) => !i.vehicleId) ?? [];
  const carDocs = d?.documents.items.filter((i) => i.vehicleId) ?? [];
  const canSubmit = d && (d.status === "DRAFT" || d.status === "REJECTED");
  return (
    <Drawer
      open={!!id}
      onClose={onClose}
      title={d?.name ?? "Driver"}
      subtitle={d && (
        <span className="flex items-center gap-2">
          <StatusBadge status={d.status} />
          <span className="tabular">{fmtPhone(d.phone)}</span>
        </span>
      )}
      footer={
        canSubmit ? (
          <div className="flex flex-col items-end gap-2">
            {submit.error && <p className="text-sm text-danger">{errorMessage(submit.error)}</p>}
            <Button variant="primary" loading={submit.isPending} disabled={d.documents.missing.length > 0} onClick={() => submit.mutate()}>
              Send for approval
            </Button>
          </div>
        ) : undefined
      }
    >
      {q.isLoading ? (
        <Skeleton className="h-40" />
      ) : q.isError ? (
        <ErrorState message={errorMessage(q.error)} onRetry={() => q.refetch()} />
      ) : d ? (
        <>
          {d.status === "REJECTED" && d.rejectionReason && <p className="mb-4 rounded-xl bg-danger-bg px-3.5 py-2.5 text-sm text-danger">Rejected: {d.rejectionReason}</p>}
          {canSubmit && d.documents.missing.length > 0 && (
            <p className="mb-4 flex gap-2 rounded-xl bg-warning-bg px-3.5 py-2.5 text-sm text-warning">
              <CircleAlert className="mt-0.5 size-4 shrink-0" />
              Still needed: {d.documents.missing.map((m) => m.label).join(", ")}.
            </p>
          )}
          {d.status === "PENDING" && <p className="mb-4 rounded-xl bg-info-bg px-3.5 py-2.5 text-sm text-info">PrimeCabs is reviewing this driver.</p>}
          <Toggle
            checked={d.canPublishRides}
            onChange={(v) => publish.mutate(v)}
            label="Can publish rides"
            hint="On: the driver can publish rides in the driver app, always at your fares. Off: only you publish their rides."
          />
          <SectionLabel>Driver documents</SectionLabel>
          <div className="space-y-2">
            {driverDocs.map((i) => (
              <DocRow key={i.documentTypeId} item={i} driverId={d.id} onDone={refresh} />
            ))}
          </div>
          <SectionLabel>Cars</SectionLabel>
          {d.vehicles.length === 0 ? (
            <p className="text-sm text-ink-2">
              No car yet. <Link to="/cars" className="text-accent hover:underline">Add a car</Link> and give it to this driver.
            </p>
          ) : (
            d.vehicles.map((v) => (
              <div key={v.id} className="mb-3">
                <div className="mb-2 flex items-center justify-between text-sm">
                  <span className="font-medium text-ink">
                    {v.make} {v.model} · <span className="tabular">{v.registrationNo}</span>
                  </span>
                  <StatusBadge status={v.status} />
                </div>
                <div className="space-y-2">
                  {carDocs
                    .filter((i) => i.vehicleId === v.id)
                    .map((i) => (
                      <DocRow key={i.documentTypeId} item={i} onDone={refresh} />
                    ))}
                </div>
              </div>
            ))
          )}
        </>
      ) : null}
    </Drawer>
  );
}

// ---------------------------------------------------------------- cars

export function CarsPage() {
  const qc = useQueryClient();
  const toast = useToast();
  const [adding, setAdding] = useState(false);
  const [assigning, setAssigning] = useState<FleetCar | null>(null);
  const cars = useQuery({ queryKey: ["cars"], queryFn: () => api<FleetCar[]>("/partner/vehicles") });
  const drivers = useQuery({ queryKey: ["drivers"], queryFn: () => api<FleetDriver[]>("/partner/drivers") });
  const assign = useMutation({
    mutationFn: ({ car, driverId }: { car: FleetCar; driverId: string }) => api(`/partner/vehicles/${car.id}/assign`, { method: "POST", body: { driverId } }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["cars"] });
      qc.invalidateQueries({ queryKey: ["drivers"] });
      toast("Car given to the driver");
      setAssigning(null);
    },
  });
  return (
    <>
      <PageHeader
        title="Cars"
        description="Each car is driven by one of your drivers. Upload its papers from the driver's page; PrimeCabs reviews every car."
        actions={
          <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => setAdding(true)} disabled={!drivers.data?.length}>
            Add car
          </Button>
        }
      />
      <Card padded={false}>
        {cars.isLoading ? (
          <TableSkeleton />
        ) : cars.isError ? (
          <ErrorState message={errorMessage(cars.error)} onRetry={() => cars.refetch()} />
        ) : !cars.data?.length ? (
          <EmptyState icon={<CarFront className="size-5" />} title="No cars yet" body={drivers.data?.length ? "Add your first car." : "Add a driver first: every car is given to a driver."} />
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Car</Th>
                <Th>Driver</Th>
                <Th>Status</Th>
                <Th />
              </tr>
            </thead>
            <tbody>
              {cars.data.map((c) => (
                <tr key={c.id}>
                  <Td>
                    <div className="font-medium text-ink">
                      {c.make} {c.model} <Badge tone={c.plateType === "YELLOW" ? "amber" : "gray"}>{c.plateType === "YELLOW" ? "Yellow plate" : "White plate"}</Badge>
                    </div>
                    <div className="text-xs tabular text-ink-2">
                      {c.registrationNo} · {c.type.name} · {c.type.passengerSeats} seats · {c.year} · {c.colour}
                    </div>
                    {c.status === "REJECTED" && c.rejectionReason && <div className="text-xs text-danger">{c.rejectionReason}</div>}
                  </Td>
                  <Td>
                    <Link to={`/drivers?id=${c.driver.id}`} className="text-accent hover:underline">
                      {c.driver.name}
                    </Link>
                  </Td>
                  <Td>
                    <StatusBadge status={c.status} />
                  </Td>
                  <Td className="text-right">
                    {(drivers.data?.length ?? 0) > 1 && (
                      <Button size="sm" onClick={() => setAssigning(c)}>
                        Change driver
                      </Button>
                    )}
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
      <AddCarModal open={adding} onClose={() => setAdding(false)} drivers={drivers.data ?? []} />
      <Modal open={!!assigning} onClose={() => setAssigning(null)} title={assigning ? `Who drives ${assigning.registrationNo}?` : ""}>
        <p className="mb-3 text-sm text-ink-2">Its papers and rental listing move with it. Not possible while it has upcoming trips.</p>
        {assign.error && <p className="mb-3 text-sm text-danger">{errorMessage(assign.error)}</p>}
        <div className="space-y-2">
          {drivers.data
            ?.filter((d) => d.id !== assigning?.driver.id)
            .map((d) => (
              <Button key={d.id} className="w-full justify-between" loading={assign.isPending && assign.variables?.driverId === d.id} onClick={() => assign.mutate({ car: assigning!, driverId: d.id })}>
                {d.name ?? fmtPhone(d.phone)}
              </Button>
            ))}
        </div>
      </Modal>
    </>
  );
}

function AddCarModal({ open, onClose, drivers }: { open: boolean; onClose: () => void; drivers: FleetDriver[] }) {
  const qc = useQueryClient();
  const toast = useToast();
  const types = useQuery({ queryKey: ["vehicle-types"], queryFn: () => api<VehicleType[]>("/vehicle-types"), enabled: open });
  const empty = { driverId: "", vehicleTypeId: "", registrationNo: "", make: "", model: "", year: String(new Date().getFullYear()), colour: "", plateType: "YELLOW" };
  const [form, setForm] = useState(empty);
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const add = useMutation({
    mutationFn: () => api("/partner/vehicles", { method: "POST", body: { ...form, year: Number(form.year) } }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["cars"] });
      qc.invalidateQueries({ queryKey: ["drivers"] });
      qc.invalidateQueries({ queryKey: ["driver", form.driverId] });
      toast("Car added. Upload its papers on the driver's page.");
      setForm(empty);
      onClose();
    },
  });
  const err = add.error instanceof ApiError ? add.error : null;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    add.mutate();
  };
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Add a car"
      footer={
        <div className="flex justify-end gap-2">
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" loading={add.isPending} onClick={submit}>
            Add car
          </Button>
        </div>
      }
    >
      <form onSubmit={submit} className="grid gap-3 sm:grid-cols-2" noValidate>
        <SelectInput label="Driver" value={form.driverId} onChange={set("driverId")} error={err?.field("driverId")}>
          <option value="">Who drives it?</option>
          {drivers.map((d) => (
            <option key={d.id} value={d.id}>
              {d.name ?? d.phone}
            </option>
          ))}
        </SelectInput>
        <SelectInput label="Car type" value={form.vehicleTypeId} onChange={set("vehicleTypeId")} error={err?.field("vehicleTypeId")}>
          <option value="">Choose</option>
          {types.data?.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name} ({t.passengerSeats} seats)
            </option>
          ))}
        </SelectInput>
        <TextInput label="Number plate" value={form.registrationNo} onChange={set("registrationNo")} error={err?.field("registrationNo")} placeholder="MP22AB1234" />
        <SelectInput label="Plate" value={form.plateType} onChange={set("plateType")}>
          <option value="YELLOW">Yellow (commercial)</option>
          <option value="WHITE">White (private)</option>
        </SelectInput>
        <TextInput label="Make" value={form.make} onChange={set("make")} error={err?.field("make")} placeholder="Maruti" />
        <TextInput label="Model" value={form.model} onChange={set("model")} error={err?.field("model")} placeholder="Ertiga" />
        <TextInput label="Year" inputMode="numeric" value={form.year} onChange={set("year")} error={err?.field("year")} />
        <TextInput label="Colour" value={form.colour} onChange={set("colour")} error={err?.field("colour")} />
        {err && !err.details?.fields && <p className="text-sm text-danger sm:col-span-2">{err.message}</p>}
      </form>
    </Modal>
  );
}

