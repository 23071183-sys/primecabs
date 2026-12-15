import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowRight, Home, MapPin, Pencil, Plus, Route as RouteIcon } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Badge } from "@/components/ui/Badge";
import { Button, IconButton } from "@/components/ui/Button";
import { Card, CardTitle, EmptyState, ErrorState, PageHeader, Skeleton, Table, Td, Th } from "@/components/ui/Data";
import { SelectInput, TextInput, Toggle } from "@/components/ui/Field";
import { Modal } from "@/components/ui/Overlay";
import { useToast } from "@/components/ui/Toast";
import { ApiError, api, errorMessage } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { inrFromPaise, paiseFromRupees, rupeesFromPaise } from "@/lib/format";
import type { City, PickupPoint, Route, VehicleType } from "@/lib/types";

const KIND_LABEL: Record<PickupPoint["kind"], string> = { RAILWAY: "Railway station", BUS_STAND: "Bus stand", AIRPORT: "Airport", OTHER: "Other" };

function useSave() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ method, path, body }: { method: "POST" | "PUT"; path: string; body: unknown }) => api(path, { method, body }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["cities"] });
      qc.invalidateQueries({ queryKey: ["routes"] });
    },
  });
}

export function PlacesPage() {
  const { can } = useAuth();
  const edit = can("config.write");
  const cities = useQuery({ queryKey: ["cities"], queryFn: () => api<City[]>("/admin/cities") });
  const routes = useQuery({ queryKey: ["routes"], queryFn: () => api<Route[]>("/admin/routes") });
  const types = useQuery({ queryKey: ["vehicle-types"], queryFn: () => api<VehicleType[]>("/admin/vehicle-types") });
  const qc = useQueryClient();
  const toast = useToast();
  const refreshTimes = useMutation({
    mutationFn: () => api<{ routes: number; fromGoogle: number; changed: number; googleConfigured: boolean }>("/admin/routes/journey-times", { method: "POST" }),
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ["routes"] });
      toast(
        !r.googleConfigured
          ? "Google Maps isn't set up yet, so times use 80 km/h"
          : `${r.fromGoogle} of ${r.routes} routes timed by Google Maps${r.changed ? `, ${r.changed} updated` : ", nothing changed"}`,
      );
    },
    onError: (e) => toast(errorMessage(e), "error"),
  });

  const [cityModal, setCityModal] = useState<City | "new" | null>(null);
  const [pointModal, setPointModal] = useState<{ city: City; point?: PickupPoint } | null>(null);
  const [routeModal, setRouteModal] = useState<Route | "new" | null>(null);

  return (
    <>
      <PageHeader
        title="Cities and routes"
        description="Hubs use fixed pickup points. Spoke towns can also offer home pickup. Deactivating hides a place from search but keeps its history."
        actions={
          edit && (
            <>
              <Button icon={<Plus className="size-4" />} onClick={() => setCityModal("new")}>
                Add city
              </Button>
              <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => setRouteModal("new")}>
                Add route
              </Button>
            </>
          )
        }
      />

      {cities.isError ? (
        <Card>
          <ErrorState message={errorMessage(cities.error)} onRetry={() => cities.refetch()} />
        </Card>
      ) : !cities.data ? (
        <div className="grid gap-4 md:grid-cols-3">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-48 rounded-card" />
          ))}
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {cities.data.map((c) => (
            <Card key={c.id} className={c.active ? "" : "opacity-60"}>
              <div className="mb-3 flex items-start justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="text-base font-semibold text-ink">{c.name}</h3>
                    <Badge tone={c.type === "HUB" ? "navy" : "gray"}>{c.type === "HUB" ? "Hub" : "Spoke"}</Badge>
                    {!c.active && <Badge tone="red">Inactive</Badge>}
                  </div>
                  <p className="text-xs text-ink-2">
                    {c.state}
                    {c.hubCityId && ` · served from ${cities.data.find((h) => h.id === c.hubCityId)?.name ?? "hub"}`}
                  </p>
                </div>
                {edit && (
                  <IconButton label={`Edit ${c.name}`} onClick={() => setCityModal(c)}>
                    <Pencil className="size-4" />
                  </IconButton>
                )}
              </div>
              {c.type === "SPOKE" && (
                <p className="mb-3 flex items-center gap-2 rounded-lg bg-muted px-3 py-2 text-xs text-ink-2">
                  <Home className="size-3.5" />
                  {c.homePickupAllowed ? `Home pickup within ${c.homePickupRadiusKm} km · ${c.homePickupFee ? `+${inrFromPaise(c.homePickupFee)}` : "free"}` : "No home pickup"}
                </p>
              )}
              <ul className="space-y-1.5">
                {c.pickupPoints.length === 0 && <li className="text-sm text-ink-2">No pickup points yet.</li>}
                {c.pickupPoints.map((p) => (
                  <li key={p.id} className={`flex items-center gap-2 text-sm ${p.active ? "" : "opacity-50"}`}>
                    <MapPin className="size-3.5 shrink-0 text-ink-3" />
                    <span className="flex-1 truncate text-ink" title={p.name}>
                      {p.name}
                    </span>
                    <span className="text-xs text-ink-2">{p.extraFare ? `+${inrFromPaise(p.extraFare)}` : "Free"}</span>
                    {edit && (
                      <button onClick={() => setPointModal({ city: c, point: p })} className="text-xs font-medium text-accent hover:underline">
                        Edit
                      </button>
                    )}
                  </li>
                ))}
              </ul>
              {edit && (
                <Button size="sm" variant="ghost" className="mt-3 -ml-2" icon={<Plus className="size-4" />} onClick={() => setPointModal({ city: c })}>
                  Add pickup point
                </Button>
              )}
            </Card>
          ))}
        </div>
      )}

      <Card className="mt-6" padded={false}>
        <div className="flex flex-wrap items-start justify-between gap-3 px-5 pt-5">
          <div>
            <CardTitle>Routes and fare ranges</CardTitle>
            <p className="-mt-2 mb-4 max-w-3xl text-sm text-ink-2">
              A driver's fare per seat inside the route's range goes live straight away; outside it, the ride waits in Ride approvals. The range also prices One-way Drop: the middle of the range × (the car's seats + 1, or + 0.5 for a hatchback). Journey time is Google Maps' driving time; when Google can't answer, it's the distance at 80 km/h.
            </p>
          </div>
          {edit && (
            <Button size="sm" loading={refreshTimes.isPending} onClick={() => refreshTimes.mutate()}>
              Update journey times
            </Button>
          )}
        </div>
        {!routes.data || !types.data ? (
          <div className="space-y-2 px-5 pb-5">
            <Skeleton className="h-10" />
            <Skeleton className="h-10" />
          </div>
        ) : routes.data.length === 0 ? (
          <EmptyState icon={<RouteIcon className="size-5" />} title="No routes yet" body="Add a route between a hub and a spoke town." />
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Route</Th>
                <Th className="text-right">Distance</Th>
                <Th className="text-right">Time</Th>
                {types.data.filter((t) => t.active).map((t) => (
                  <Th key={t.id} className="text-right">
                    {t.name.replace(" or similar 7-seater", "")}
                  </Th>
                ))}
                <Th />
              </tr>
            </thead>
            <tbody>
              {routes.data.map((r) => (
                <tr key={r.id} className={r.active ? "" : "opacity-50"}>
                  <Td className="font-medium text-ink">
                    <span className="flex items-center gap-1.5">
                      {r.fromCity.name} <ArrowRight className="size-3.5 text-ink-3" /> {r.toCity.name}
                      {!r.active && <Badge tone="red">Inactive</Badge>}
                    </span>
                  </Td>
                  <Td className="text-right tabular text-ink-2">{r.distanceKm} km</Td>
                  <Td className="text-right tabular text-ink-2">
                    {Math.floor(r.durationMinutes / 60)}h {String(r.durationMinutes % 60).padStart(2, "0")}m
                    <span className="block text-[11px] text-ink-3">{r.durationSource === "GOOGLE" ? "Google Maps" : "at 80 km/h"}</span>
                  </Td>
                  {types.data.filter((t) => t.active).map((t) => (
                    <Td key={t.id} className="text-right tabular text-ink-2">
                      {fareRangeLabel(r.fares.find((f) => f.vehicleTypeId === t.id))}
                    </Td>
                  ))}
                  <Td className="text-right">
                    {edit && (
                      <IconButton label={`Edit ${r.fromCity.name} to ${r.toCity.name}`} onClick={() => setRouteModal(r)}>
                        <Pencil className="size-4" />
                      </IconButton>
                    )}
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>

      {cityModal && <CityModal city={cityModal === "new" ? null : cityModal} hubs={(cities.data ?? []).filter((c) => c.type === "HUB")} onClose={() => setCityModal(null)} />}
      {pointModal && <PointModal city={pointModal.city} point={pointModal.point} onClose={() => setPointModal(null)} />}
      {routeModal && cities.data && types.data && (
        <RouteModal route={routeModal === "new" ? null : routeModal} cities={cities.data} types={types.data.filter((t) => t.active)} onClose={() => setRouteModal(null)} />
      )}
    </>
  );
}

function FormError({ error }: { error: unknown }) {
  if (!error) return null;
  return (
    <p className="rounded-lg bg-danger-bg px-3 py-2 text-sm text-danger" role="alert">
      {errorMessage(error)}
    </p>
  );
}

function CityModal({ city, hubs, onClose }: { city: City | null; hubs: City[]; onClose: () => void }) {
  const save = useSave();
  const toast = useToast();
  const [f, setF] = useState({
    name: city?.name ?? "",
    state: city?.state ?? "Madhya Pradesh",
    type: city?.type ?? ("SPOKE" as City["type"]),
    hubCityId: city?.hubCityId ?? hubs[0]?.id ?? "",
    homePickupAllowed: city?.homePickupAllowed ?? true,
    homePickupFee: city ? rupeesFromPaise(city.homePickupFee) : "0",
    homePickupRadiusKm: String(city?.homePickupRadiusKm ?? 10),
    active: city?.active ?? true,
  });
  const fee = paiseFromRupees(f.homePickupFee);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (fee === null) return;
    const spoke = f.type === "SPOKE";
    const body = {
      name: f.name,
      state: f.state,
      type: f.type,
      hubCityId: spoke ? f.hubCityId || null : null,
      homePickupAllowed: spoke && f.homePickupAllowed,
      homePickupFee: spoke ? fee : 0,
      homePickupRadiusKm: Number(f.homePickupRadiusKm) || 0,
      active: f.active,
    };
    await save.mutateAsync(city ? { method: "PUT", path: `/admin/cities/${city.id}`, body } : { method: "POST", path: "/admin/cities", body });
    toast(city ? "City saved" : "City added");
    onClose();
  };
  const err = save.error instanceof ApiError ? save.error : null;
  return (
    <Modal
      open
      onClose={onClose}
      title={city ? `Edit ${city.name}` : "Add a city"}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" type="submit" form="city-form" loading={save.isPending}>
            Save
          </Button>
        </>
      }
    >
      <form id="city-form" onSubmit={(e) => submit(e).catch(() => {})} className="space-y-4">
        <div className="grid grid-cols-2 gap-3">
          <TextInput label="Name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} error={err?.field("name")} required />
          <TextInput label="State" value={f.state} onChange={(e) => setF({ ...f, state: e.target.value })} error={err?.field("state")} required />
        </div>
        <SelectInput label="Type" value={f.type} onChange={(e) => setF({ ...f, type: e.target.value as City["type"] })}>
          <option value="HUB">Hub: big city, fixed pickup points only</option>
          <option value="SPOKE">Spoke: smaller town</option>
        </SelectInput>
        {f.type === "SPOKE" && (
          <>
            <SelectInput label="Served from hub" value={f.hubCityId} onChange={(e) => setF({ ...f, hubCityId: e.target.value })}>
              {hubs.map((h) => (
                <option key={h.id} value={h.id}>
                  {h.name}
                </option>
              ))}
            </SelectInput>
            <Toggle label="Offer home pickup and drop" checked={f.homePickupAllowed} onChange={(v) => setF({ ...f, homePickupAllowed: v })} />
            {f.homePickupAllowed && (
              <div className="grid grid-cols-2 gap-3">
                <TextInput label="Home pickup fee" prefix="₹" inputMode="decimal" value={f.homePickupFee} onChange={(e) => setF({ ...f, homePickupFee: e.target.value })} error={fee === null ? "Enter an amount" : undefined} />
                <TextInput label="Up to" suffix="km" inputMode="numeric" value={f.homePickupRadiusKm} onChange={(e) => setF({ ...f, homePickupRadiusKm: e.target.value.replace(/\D/g, "") })} />
              </div>
            )}
          </>
        )}
        {city && <Toggle label="Active" hint="Inactive cities don't appear in the apps." checked={f.active} onChange={(v) => setF({ ...f, active: v })} />}
        <FormError error={save.error} />
      </form>
    </Modal>
  );
}

function PointModal({ city, point, onClose }: { city: City; point?: PickupPoint; onClose: () => void }) {
  const save = useSave();
  const toast = useToast();
  const [f, setF] = useState({ name: point?.name ?? "", kind: point?.kind ?? ("BUS_STAND" as PickupPoint["kind"]), extraFare: point ? rupeesFromPaise(point.extraFare) : "0", active: point?.active ?? true });
  const extra = paiseFromRupees(f.extraFare);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (extra === null) return;
    const body = { name: f.name, kind: f.kind, extraFare: extra, active: f.active };
    await save.mutateAsync(point ? { method: "PUT", path: `/admin/pickup-points/${point.id}`, body } : { method: "POST", path: "/admin/pickup-points", body: { ...body, cityId: city.id } });
    toast("Pickup point saved");
    onClose();
  };
  return (
    <Modal
      open
      onClose={onClose}
      title={point ? `Edit pickup point` : `Add a pickup point in ${city.name}`}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" type="submit" form="point-form" loading={save.isPending}>
            Save
          </Button>
        </>
      }
    >
      <form id="point-form" onSubmit={(e) => submit(e).catch(() => {})} className="space-y-4">
        <TextInput label="Name" placeholder="Ganeshpeth Bus Stand" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required />
        <div className="grid grid-cols-2 gap-3">
          <SelectInput label="Kind" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value as PickupPoint["kind"] })}>
            {Object.entries(KIND_LABEL).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </SelectInput>
          <TextInput label="Extra charge" prefix="₹" inputMode="decimal" hint="0 for a free point" value={f.extraFare} onChange={(e) => setF({ ...f, extraFare: e.target.value })} error={extra === null ? "Enter an amount" : undefined} />
        </div>
        {point && <Toggle label="Active" checked={f.active} onChange={(v) => setF({ ...f, active: v })} />}
        <FormError error={save.error} />
      </form>
    </Modal>
  );
}

/** The API's fallback when Google Maps can't answer: distance at 80 km/h, to the nearest 5 minutes (at least 10). */
const AVERAGE_SPEED_KMH = 80;
const journeyMinutes = (km: number) => Math.max(10, Math.round((km * 60) / AVERAGE_SPEED_KMH / 5) * 5);
/** "₹450–₹550", or "Review all" when the route has no range for this car. */
const fareRangeLabel = (f: { minSeatFare: number; maxSeatFare: number } | undefined) =>
  !f || f.maxSeatFare === 0 ? "Review all" : f.minSeatFare === f.maxSeatFare ? inrFromPaise(f.minSeatFare) : `${inrFromPaise(f.minSeatFare)}–${inrFromPaise(f.maxSeatFare)}`;
const hoursMinutes = (m: number) => `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, "0")}m`;

function RouteModal({ route, cities, types, onClose }: { route: Route | null; cities: City[]; types: VehicleType[]; onClose: () => void }) {
  const qc = useQueryClient();
  const save = useSave();
  const toast = useToast();
  const [f, setF] = useState({
    fromCityId: route?.fromCityId ?? cities.find((c) => c.type === "HUB")?.id ?? "",
    toCityId: route?.toCityId ?? cities.find((c) => c.type === "SPOKE")?.id ?? "",
    distanceKm: String(route?.distanceKm ?? ""),
    active: route?.active ?? true,
  });
  const [fares, setFares] = useState<Record<string, { min: string; max: string }>>(() =>
    Object.fromEntries(
      types.map((t) => {
        const x = route?.fares.find((y) => y.vehicleTypeId === t.id);
        return [t.id, x && x.maxSeatFare > 0 ? { min: rupeesFromPaise(x.minSeatFare), max: rupeesFromPaise(x.maxSeatFare) } : { min: "", max: "" }];
      }),
    ),
  );
  const [error, setError] = useState<unknown>(null);
  // Per car type: both ends or neither, and lowest ≤ highest.
  const fareError = (t: string) => {
    const v = fares[t] ?? { min: "", max: "" };
    if (!v.min && !v.max) return undefined;
    const lo = paiseFromRupees(v.min);
    const hi = paiseFromRupees(v.max);
    if (!lo || !hi) return "Enter both amounts";
    return lo > hi ? "Lowest is more than highest" : undefined;
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (types.some((t) => fareError(t.id))) return;
    try {
      const base = { distanceKm: Number(f.distanceKm), active: f.active };
      let routeIds: string[];
      if (route) {
        await save.mutateAsync({ method: "PUT", path: `/admin/routes/${route.id}`, body: base });
        routeIds = [route.id];
      } else {
        const created = (await api<Route[]>("/admin/routes", { method: "POST", body: { ...base, fromCityId: f.fromCityId, toCityId: f.toCityId, createReverse: true } })).map((r) => r.id);
        routeIds = created;
      }
      for (const [vehicleTypeId, v] of Object.entries(fares)) {
        const minSeatFare = paiseFromRupees(v.min);
        const maxSeatFare = paiseFromRupees(v.max);
        if (!minSeatFare || !maxSeatFare) continue;
        for (const routeId of routeIds) await api("/admin/route-fares", { method: "PUT", body: { routeId, vehicleTypeId, minSeatFare, maxSeatFare } });
      }
      await qc.invalidateQueries({ queryKey: ["routes"] });
      toast(route ? "Route saved" : "Route added in both directions");
      onClose();
    } catch (err) {
      setError(err);
    }
  };

  const sameCity = f.fromCityId === f.toCityId;
  return (
    <Modal
      open
      onClose={onClose}
      title={route ? `${route.fromCity.name} → ${route.toCity.name}` : "Add a route"}
      wide
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" type="submit" form="route-form" loading={save.isPending} disabled={!route && sameCity}>
            Save
          </Button>
        </>
      }
    >
      <form id="route-form" onSubmit={submit} className="space-y-5">
        {!route && (
          <div className="grid grid-cols-2 gap-3">
            <SelectInput label="From" value={f.fromCityId} onChange={(e) => setF({ ...f, fromCityId: e.target.value })}>
              {cities.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </SelectInput>
            <SelectInput label="To" value={f.toCityId} onChange={(e) => setF({ ...f, toCityId: e.target.value })} error={sameCity ? "Choose a different city" : undefined}>
              {cities.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </SelectInput>
          </div>
        )}
        <div className="grid grid-cols-3 gap-3">
          <TextInput label="Distance" suffix="km" inputMode="numeric" value={f.distanceKm} onChange={(e) => setF({ ...f, distanceKm: e.target.value.replace(/\D/g, "") })} required />
          <div className="col-span-2">
            <p className="mb-1.5 text-[13px] font-medium text-ink-2">Journey time</p>
            <p className="flex min-h-10 flex-wrap items-center gap-x-2 text-[15px] text-ink">
              {route && Number(f.distanceKm) === route.distanceKm
                ? `About ${hoursMinutes(route.durationMinutes)}`
                : Number(f.distanceKm) > 0
                  ? `About ${hoursMinutes(journeyMinutes(Number(f.distanceKm)))}`
                  : "—"}
              <span className="text-[13px] text-ink-3">
                {route && Number(f.distanceKm) === route.distanceKm && route.durationSource === "GOOGLE"
                  ? "from Google Maps; refreshed when you save"
                  : `at ${AVERAGE_SPEED_KMH} km/h; Google Maps' time is used when you save, if available`}
              </span>
            </p>
          </div>
        </div>
        <div>
          <p className="text-[13px] font-medium text-ink-2">Fare range per seat{route ? "" : " (both directions)"}</p>
          <p className="mb-3 text-[13px] text-ink-3">A driver's fare inside the range goes live straight away. Anything outside it comes to Ride approvals. Leave a car blank to review every fare.</p>
          <div className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
            {types.map((t) => {
              const v = fares[t.id] ?? { min: "", max: "" };
              const set = (k: "min" | "max", x: string) => setFares({ ...fares, [t.id]: { ...v, [k]: x } });
              const err = fareError(t.id);
              return (
                <div key={t.id}>
                  <p className="mb-1.5 text-[13px] font-medium text-ink">{t.name}</p>
                  <div className="flex items-center gap-2 [&>div]:flex-1">
                    <TextInput label={`${t.name}, lowest fare`} hideLabel prefix="₹" placeholder="Lowest" inputMode="decimal" value={v.min} onChange={(e) => set("min", e.target.value)} aria-invalid={!!err} />
                    <span className="text-sm text-ink-3">to</span>
                    <TextInput label={`${t.name}, highest fare`} hideLabel prefix="₹" placeholder="Highest" inputMode="decimal" value={v.max} onChange={(e) => set("max", e.target.value)} aria-invalid={!!err} />
                  </div>
                  {err && (
                    <p className="mt-1.5 text-xs text-danger" role="alert">
                      {err}
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        </div>
        {route && <Toggle label="Active" hint="Inactive routes don't appear in search." checked={f.active} onChange={(v) => setF({ ...f, active: v })} />}
        <FormError error={error ?? save.error} />
      </form>
    </Modal>
  );
}
