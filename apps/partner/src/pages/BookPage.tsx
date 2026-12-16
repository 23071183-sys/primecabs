// Book for a walk-in customer: seats on a shared ride, or a car (one-way or rental).
// The partner takes the money at the counter and pays PrimeCabs online, as the customer would.
import { useMutation, useQuery } from "@tanstack/react-query";
import { CheckCircle2, Search } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card, CardTitle, EmptyState, PageHeader, SectionLabel, Tabs } from "@/components/ui/Data";
import { SelectInput, TextInput } from "@/components/ui/Field";
import { useToast } from "@/components/ui/Toast";
import { ApiError, api, errorMessage } from "@/lib/api";
import { usePartner } from "@/lib/auth";
import { payFor } from "@/lib/checkout";
import { fmtDateTime, fmtTime, inrFromPaise } from "@/lib/format";
import type { City, SearchRide, VehicleType } from "@/lib/types";

type Gender = "MALE" | "FEMALE" | "OTHER";
interface Person {
  name: string;
  phone: string;
  age: string;
  gender: Gender | "";
}
const emptyPerson: Person = { name: "", phone: "", age: "", gender: "" };
const personBody = (p: Person) => ({ name: p.name.trim(), phone: p.phone, age: p.age ? Number(p.age) : undefined, gender: p.gender || undefined });

const todayIst = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
const istToIso = (local: string) => new Date(`${local}:00+05:30`).toISOString();

function PersonFields({ value, onChange, err, prefix, phoneHint }: { value: Person; onChange: (p: Person) => void; err?: ApiError | null; prefix: string; phoneHint?: string }) {
  const set = (k: keyof Person) => (e: { target: { value: string } }) => onChange({ ...value, [k]: e.target.value });
  return (
    <div className="grid gap-3 sm:grid-cols-4">
      <TextInput label="Name" value={value.name} onChange={set("name")} error={err?.field(`${prefix}.name`)} />
      <TextInput label="Mobile number" type="tel" prefix="+91" className="pl-11" value={value.phone} onChange={set("phone")} error={err?.field(`${prefix}.phone`)} hint={phoneHint} />
      <TextInput label="Age" inputMode="numeric" value={value.age} onChange={set("age")} error={err?.field(`${prefix}.age`)} />
      <SelectInput label="Gender" value={value.gender} onChange={set("gender")} error={err?.field(`${prefix}.gender`)}>
        <option value="">Choose</option>
        <option value="MALE">Male</option>
        <option value="FEMALE">Female</option>
        <option value="OTHER">Other</option>
      </SelectInput>
    </div>
  );
}

function Done({ code, what, onAgain }: { code: string; what: string; onAgain: () => void }) {
  return (
    <Card className="max-w-xl">
      <div className="flex items-center gap-3">
        <CheckCircle2 className="size-7 text-success" />
        <div>
          <div className="text-lg font-semibold text-ink">Booked: {code}</div>
          <p className="text-sm text-ink-2">{what} The customer gets the details by SMS and can see the trip if they sign in to the PrimeCabs app with their number.</p>
        </div>
      </div>
      <div className="mt-4 flex gap-2">
        <Button variant="primary" onClick={onAgain}>
          Book another
        </Button>
        <Link to="/trips">
          <Button>See bookings</Button>
        </Link>
      </div>
    </Card>
  );
}

export function BookPage() {
  const [tab, setTab] = useState<"seats" | "car">("seats");
  return (
    <>
      <PageHeader title="Book for a customer" description="Book seats or a car for someone at your counter. You pay online now, as the customer would; PrimeCabs sends them their ticket." />
      <div className="mb-4">
        <Tabs
          value={tab}
          onChange={setTab}
          options={[
            { value: "seats", label: "Seats on a ride" },
            { value: "car", label: "A whole car" },
          ]}
        />
      </div>
      {tab === "seats" ? <BookSeats /> : <BookCar />}
    </>
  );
}

function BookSeats() {
  const p = usePartner();
  const toast = useToast();
  const cities = useQuery({ queryKey: ["cities"], queryFn: () => api<City[]>("/cities") });
  const [search, setSearch] = useState({ fromCityId: p.spokeCity.id, toCityId: "", date: todayIst(), seats: "1" });
  const [submitted, setSubmitted] = useState<typeof search | null>(null);
  const results = useQuery({
    queryKey: ["search", submitted],
    queryFn: () => api<{ items: SearchRide[] }>("/rides/search", { query: submitted! }),
    enabled: !!submitted,
  });
  const [ride, setRide] = useState<SearchRide | null>(null);
  const [pickupId, setPickupId] = useState("");
  const [dropId, setDropId] = useState("");
  const [people, setPeople] = useState<Person[]>([emptyPerson]);
  const [done, setDone] = useState<string | null>(null);
  // A booking made but not paid yet (the payment failed or was closed): paying again reuses it.
  const [unpaid, setUnpaid] = useState<{ id: string; code: string } | null>(null);
  const seats = Number(submitted?.seats ?? 1);
  const from = cities.data?.find((c) => c.id === submitted?.fromCityId);
  const to = cities.data?.find((c) => c.id === submitted?.toCityId);

  const stops = { rideId: ride?.id, seats, pickup: { pointId: pickupId }, drop: { pointId: dropId } };
  const quote = useQuery({
    queryKey: ["quote", ride?.id, seats, pickupId, dropId],
    queryFn: () => api<{ fare: { total: number; gstAmount: number; seatsAmount: number; pickupExtra: number; dropExtra: number } }>("/partner/book/seats/quote", { method: "POST", body: stops }),
    enabled: !!ride && !!pickupId && !!dropId,
  });
  const book = useMutation({
    mutationFn: async () => {
      const lead = people[0]!;
      const b =
        unpaid ??
        (await api<{ id: string; code: string }>("/partner/book/seats", {
          method: "POST",
          body: { ...stops, customer: { name: lead.name.trim(), phone: lead.phone }, passengers: people.slice(0, seats).map(personBody) },
        }));
      setUnpaid(b);
      try {
        await payFor(`/partner/book/seats/${b.id}`, `Seats ${b.code}`, { name: lead.name, contact: lead.phone });
      } catch (e) {
        throw new ApiError(0, "PAYMENT", `${e instanceof Error ? e.message : errorMessage(e)}. The seats are held for a few minutes: pay again to keep them.`);
      }
      return b;
    },
    onSuccess: (b) => {
      setUnpaid(null);
      setDone(b.code);
      toast(`Booked ${b.code}`);
    },
  });
  const err = book.error instanceof ApiError ? book.error : null;

  const reset = () => {
    setDone(null);
    setRide(null);
    setPeople([emptyPerson]);
    setPickupId("");
    setDropId("");
    book.reset();
  };
  if (done) return <Done code={done} what={`${seats} seat${seats > 1 ? "s" : ""}, ${from?.name} → ${to?.name}, ${fmtDateTime(ride?.departureAt)}.`} onAgain={reset} />;

  const setS = (k: keyof typeof search) => (e: { target: { value: string } }) => setSearch((s) => ({ ...s, [k]: e.target.value }));
  return (
    <div className="space-y-4">
      <Card>
        <form
          className="grid items-end gap-3 sm:grid-cols-5"
          onSubmit={(e) => {
            e.preventDefault();
            setRide(null);
            setSubmitted({ ...search });
            setPeople((ps) => Array.from({ length: Number(search.seats) }, (_, i) => ps[i] ?? emptyPerson));
          }}
        >
          <SelectInput label="From" value={search.fromCityId} onChange={setS("fromCityId")}>
            {cities.data?.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </SelectInput>
          <SelectInput label="To" value={search.toCityId} onChange={setS("toCityId")}>
            <option value="">Choose</option>
            {cities.data
              ?.filter((c) => c.id !== search.fromCityId)
              .map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
          </SelectInput>
          <TextInput label="Date" type="date" min={todayIst()} value={search.date} onChange={setS("date")} />
          <SelectInput label="Seats" value={search.seats} onChange={setS("seats")}>
            {[1, 2, 3, 4, 5, 6].map((n) => (
              <option key={n}>{n}</option>
            ))}
          </SelectInput>
          <Button type="submit" variant="primary" icon={<Search className="size-4" />} disabled={!search.toCityId}>
            Find rides
          </Button>
        </form>
      </Card>

      {submitted && !ride && (
        <Card padded={false}>
          {results.isLoading ? (
            <p className="p-5 text-sm text-ink-2">Searching…</p>
          ) : results.isError ? (
            <p className="p-5 text-sm text-danger">{errorMessage(results.error)}</p>
          ) : !results.data?.items.length ? (
            <EmptyState icon={<Search className="size-5" />} title="No rides that day" body="Try another date, or book a whole car." />
          ) : (
            <ul className="divide-y divide-line">
              {results.data.items.map((r) => (
                <li key={r.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
                  <div>
                    <div className="font-medium text-ink">
                      {fmtTime(r.departureAt)} → {fmtTime(r.arrivalAt)}
                    </div>
                    <div className="text-xs text-ink-2">
                      {r.vehicleType} · {r.driverFirstName} · {r.availableSeats} seats left
                    </div>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="font-semibold tabular text-ink">{inrFromPaise(r.seatFare)}</span>
                    {r.available ? (
                      <Button size="sm" variant="primary" onClick={() => setRide(r)}>
                        Choose
                      </Button>
                    ) : (
                      <Badge tone="gray">{r.unavailableReason === "FULL" ? "Full" : r.unavailableReason === "NOT_ENOUGH_SEATS" ? "Not enough seats" : "Not open yet"}</Badge>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}

      {ride && (
        <Card>
          <CardTitle action={!unpaid && <Button size="sm" variant="ghost" onClick={() => setRide(null)}>Change ride</Button>}>
            {from?.name} → {to?.name}, {fmtDateTime(ride.departureAt)}
          </CardTitle>
          <div className="grid gap-3 sm:grid-cols-2">
            <SelectInput label={`Pickup in ${from?.name}`} value={pickupId} onChange={(e) => setPickupId(e.target.value)}>
              <option value="">Choose</option>
              {from?.pickupPoints.map((pt) => (
                <option key={pt.id} value={pt.id}>
                  {pt.name}
                  {pt.extraFare ? ` (+${inrFromPaise(pt.extraFare)})` : ""}
                </option>
              ))}
            </SelectInput>
            <SelectInput label={`Drop in ${to?.name}`} value={dropId} onChange={(e) => setDropId(e.target.value)}>
              <option value="">Choose</option>
              {to?.pickupPoints.map((pt) => (
                <option key={pt.id} value={pt.id}>
                  {pt.name}
                  {pt.extraFare ? ` (+${inrFromPaise(pt.extraFare)})` : ""}
                </option>
              ))}
            </SelectInput>
          </div>
          {people.slice(0, seats).map((person, i) => (
            <div key={i}>
              <SectionLabel>{i === 0 ? "Customer (first passenger)" : `Passenger ${i + 1}`}</SectionLabel>
              <PersonFields
                value={person}
                prefix={`passengers.${i}`}
                err={err}
                phoneHint={i === 0 ? "The ticket goes to this number" : undefined}
                onChange={(np) => setPeople((ps) => ps.map((x, j) => (j === i ? np : x)))}
              />
            </div>
          ))}
          <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
            <div className="text-sm text-ink-2">
              {quote.data ? (
                <>
                  Total <span className="text-lg font-semibold tabular text-ink">{inrFromPaise(quote.data.fare.total)}</span> incl. GST {inrFromPaise(quote.data.fare.gstAmount)}
                </>
              ) : quote.isError ? (
                <span className="text-danger">{errorMessage(quote.error)}</span>
              ) : (
                "Choose the pickup and drop to see the price"
              )}
            </div>
            <Button variant="primary" loading={book.isPending} disabled={!quote.data} onClick={() => book.mutate()}>
              {unpaid ? "Pay again" : "Book and pay"} {quote.data ? inrFromPaise(quote.data.fare.total) : ""}
            </Button>
          </div>
          {err && !err.details?.fields && <p className="mt-3 text-sm text-danger">{err.message}</p>}
        </Card>
      )}
    </div>
  );
}

function BookCar() {
  const p = usePartner();
  const toast = useToast();
  const cities = useQuery({ queryKey: ["cities"], queryFn: () => api<City[]>("/cities") });
  const types = useQuery({ queryKey: ["vehicle-types"], queryFn: () => api<VehicleType[]>("/vehicle-types") });
  const [form, setForm] = useState({ type: "FULL_CAR" as "FULL_CAR" | "RENTAL", toCityId: "", destination: "", vehicleTypeId: "", departureAt: "", days: "1", travellers: "1", pickupAddress: "", dropAddress: "" });
  const [customer, setCustomer] = useState<Person>(emptyPerson);
  const [done, setDone] = useState<string | null>(null);
  const [unpaid, setUnpaid] = useState<{ id: string; code: string } | null>(null);
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const toName = cities.data?.find((c) => c.id === form.toCityId)?.name;
  const request =
    form.type === "FULL_CAR"
      ? {
          type: "FULL_CAR",
          fromCityId: p.spokeCity.id,
          toCityId: form.toCityId,
          vehicleTypeId: form.vehicleTypeId,
          departureAt: form.departureAt && istToIso(form.departureAt),
          travellers: Number(form.travellers),
          pickupAddress: form.pickupAddress,
          dropAddress: form.dropAddress || undefined,
        }
      : {
          type: "RENTAL",
          fromCityId: p.spokeCity.id,
          toCityId: form.toCityId || undefined,
          destination: form.destination || toName || "",
          vehicleTypeId: form.vehicleTypeId,
          departureAt: form.departureAt && istToIso(form.departureAt),
          days: Number(form.days),
          travellers: Number(form.travellers),
          pickupAddress: form.pickupAddress,
        };
  const ready = !!form.vehicleTypeId && !!form.departureAt && (form.type === "RENTAL" ? !!(form.destination || form.toCityId) : !!form.toCityId);
  const quote = useQuery({
    queryKey: ["request-quote", request],
    queryFn: () => api<{ total: number; gstAmount: number; advanceAmount: number; balanceAmount: number }>("/partner/book/requests/quote", { method: "POST", body: { ...request, pickupAddress: request.pickupAddress || "Address to follow" } }),
    enabled: ready,
    retry: false,
  });
  const book = useMutation({
    mutationFn: async () => {
      const r =
        unpaid ??
        (await api<{ id: string; code: string }>("/partner/book/requests", {
          method: "POST",
          body: { customer: personBody(customer), request },
        }));
      setUnpaid(r);
      await payFor(`/partner/book/requests/${r.id}`, `Trip ${r.code}`, { name: customer.name, contact: customer.phone });
      return r;
    },
    onSuccess: (r) => {
      setUnpaid(null);
      setDone(r.code);
      toast(`Booked ${r.code}`);
    },
  });
  const err = book.error instanceof ApiError ? book.error : null;
  if (done)
    return (
      <Done
        code={done}
        what="Drivers nearby can now accept it; the customer pays the balance to the driver."
        onAgain={() => {
          setDone(null);
          setCustomer(emptyPerson);
          book.reset();
        }}
      />
    );
  return (
    <Card>
      <div className="grid gap-3 sm:grid-cols-3">
        <SelectInput label="Trip" value={form.type} onChange={set("type")}>
          <option value="FULL_CAR">One-way drop</option>
          <option value="RENTAL">Rental by the day</option>
        </SelectInput>
        <SelectInput label={form.type === "RENTAL" ? "Going to (city, optional)" : "To"} value={form.toCityId} onChange={set("toCityId")}>
          <option value="">Choose</option>
          {cities.data
            ?.filter((c) => c.id !== p.spokeCity.id)
            .map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
        </SelectInput>
        {form.type === "RENTAL" && <TextInput label="Destination" value={form.destination} onChange={set("destination")} placeholder={toName ?? "Pachmarhi"} error={err?.field("request.destination")} />}
        <SelectInput label="Car type" value={form.vehicleTypeId} onChange={set("vehicleTypeId")}>
          <option value="">Choose</option>
          {types.data?.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name} ({t.passengerSeats} seats)
            </option>
          ))}
        </SelectInput>
        <TextInput label={`Pickup in ${p.spokeCity.name} (India time)`} type="datetime-local" value={form.departureAt} onChange={set("departureAt")} error={err?.field("request.departureAt")} />
        {form.type === "RENTAL" && <TextInput label="Days" inputMode="numeric" value={form.days} onChange={set("days")} error={err?.field("request.days")} />}
        <TextInput label="Travellers" inputMode="numeric" value={form.travellers} onChange={set("travellers")} error={err?.field("request.travellers")} />
        <TextInput label="Pickup address" value={form.pickupAddress} onChange={set("pickupAddress")} error={err?.field("request.pickupAddress")} />
        {form.type === "FULL_CAR" && <TextInput label="Drop address (optional)" value={form.dropAddress} onChange={set("dropAddress")} />}
      </div>
      <SectionLabel>Customer</SectionLabel>
      <PersonFields value={customer} onChange={setCustomer} err={err} prefix="customer" phoneHint="Trip details and the driver's number go here" />
      <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
        <div className="text-sm text-ink-2">
          {quote.data ? (
            <>
              Total <span className="text-lg font-semibold tabular text-ink">{inrFromPaise(quote.data.total)}</span>. Pay {inrFromPaise(quote.data.advanceAmount)} now; the customer pays{" "}
              {inrFromPaise(quote.data.balanceAmount)} to the driver.
            </>
          ) : quote.isError ? (
            <span className="text-danger">{errorMessage(quote.error)}</span>
          ) : (
            "Fill in the trip to see the price"
          )}
        </div>
        <Button variant="primary" loading={book.isPending} disabled={!quote.data || !form.pickupAddress} onClick={() => book.mutate()}>
          {unpaid ? "Pay again" : "Book and pay"} {quote.data ? inrFromPaise(quote.data.advanceAmount) : ""}
        </Button>
      </div>
      {err && !err.details?.fields && <p className="mt-3 text-sm text-danger">{err.message}</p>}
    </Card>
  );
}
