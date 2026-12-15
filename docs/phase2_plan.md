# PrimeCabs Phase 2: One-way Drop, Rentals and trip requests

Status: **plan, not built yet**. Agreed with the owner on 13 Dec 2026. Decisions marked *setting* live in the database and admin can change them, like Phase 1 (see `decisions.md`).

## What the customer sees

**Bottom tabs:** Shared Ride · **One-way Drop** · Bookings · Account, plus **Rental**, which appears only once the customer has chosen a start and a destination.

**How the Rental tab appears:** the customer first picks *From* (start) and *To* (destination) on the Shared Ride or One-way Drop screen. As soon as both are set, a **Rental** tab appears in the bottom bar (with a short highlight so it's noticed), opening with those two places already filled in. If the customer clears either place, the tab hides again. Rental never shows on a fresh app open with no places chosen.

| Tab | What it is | Who is asked |
|---|---|---|
| **Shared Ride** | Today's search of published rides. New: if nothing fits, **"Request a ride"**: the customer chooses *seats only (open to sharing)* or *full car*. | Drivers based in the **start city and the destination city** |
| **One-way Drop** | Whole car, one way (A → B). Customer picks the car type and sees the price. | Drivers based in the **start city and the destination city** |
| **Rental** (appears after From and To are chosen) | Whole car for a full trip, usually round trip over several days. Example: Nagpur → Ujjain → Nagpur, 4 days, ~1,600 km. Customer picks Hatchback / Sedan / SUV. | Drivers based in the **start city only** |

A driver only sees requests for their own city ("all requests are received by drivers in the same city").

## Pricing: fixed price, first driver to accept gets the trip

The customer sees the full price before sending. No bidding.

- **One-way Drop (one way):** the middle of the route's seat fare range for the car type × (its seats + 1; + 0.5 for a hatchback), to a whole rupee. (Changed Dec 2026; it used to be route km × a per-km rate.)
- **Rental:** `days × minimum km per day × per-km rate` + `driver allowance per day` (+ night charge if set). Extra km beyond the minimum are paid to the driver at the end, from the odometer, at the same rate. All *settings* per car type (defaults below, to be confirmed by the client).
- **Shared Ride request:** seats only → the route's per-seat fare × seats; full car → same as One-way Drop.
- Tolls, parking and state permit fees: paid by the customer to the driver on the trip (shown as a note).

Suggested defaults until the client gives real numbers:

| Car type | ₹/km | Min km/day (rental) | Driver allowance/day |
|---|---|---|---|
| Hatchback | 11 | 250 | 300 |
| Sedan | 12 | 250 | 300 |
| SUV | 16 | 250 | 400 |

## Payment: advance online, rest to the driver

- When sending a One-way Drop or Rental request the customer pays an **advance** (*setting*, default **20%**) online. The rest is paid to the driver (cash or UPI) on the trip. Shared seats stay fully paid online, as today.
- If **no driver accepts** before the request expires (*setting*, default 60 min, and never later than 2 h before pickup), the request is cancelled and the advance is **refunded 100%** automatically.
- Customer cancellation after a driver accepted uses the existing refund tiers (D8) on the advance.

## Driver side (Flutter driver app)

- New **Requests** tab: open requests for the driver's city, filtered to car types the driver has an **approved vehicle** for. Shows route/places, date and time, car type, days (rental), price and the driver's share after commission.
- **Accept** is first-come: the first accept wins (database-level lock), everyone else sees "Taken".
- After accepting, the trip appears with the customer's name, phone and pickup, and uses the existing start/end OTPs.
- A *seats only* shared request, once accepted, becomes a normal published shared ride, so its other seats can be booked by other customers through search.

## Admin portal

- New **Requests** page: open, accepted, expired, cancelled; filter by city and type; cancel with refund.
- **Rates** settings page: per-km rates, rental minimum km/day, driver allowance, advance %, request expiry.

## "One-way Drop" naming (was "Car Drop", renamed Dec 2026)

"One-way Drop" is the bottom tab for whole-car one-way trips (the owner's reference: a fixed tab at the bottom like Zomato's).

## Build order

1. **API + database:** `TripRequest` (type SHARED_SEATS / FULL_CAR / RENTAL, cities, places, date, car type, days, price, advance, status, accepted driver), city-scoped request feed for drivers, atomic accept, expiry job with auto-refund, rate settings, tests.
2. **Customer app:** new bottom tabs (Rental shown only once From and To are set), One-way Drop and Rental screens, price preview, advance payment, request status in Bookings.
3. **Driver app:** Requests tab and accept flow.
4. **Admin portal:** Requests page and Rates settings.

Each step ships with tests, like Phase 1.

## Open questions for the client

- Real per-km rates, rental minimum km/day and driver allowance per car type.
- Advance percentage and request expiry time.
- Rental distances outside the route list (e.g. Ujjain): the customer enters the places and days; price is charged on the daily minimum km and extra km are settled with the driver. OK, or should admin approve each rental price?
- Do Ertiga / Tempo Traveller / Urbania join One-way Drop and Rental, or only Hatchback, Sedan and SUV for now?
- Does any driver in the city see every request, or only drivers who switch on "available for requests"?
