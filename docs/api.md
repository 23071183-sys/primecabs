# PrimeCabs API (Phase 1)

Base URL: `/api/v1`. JSON in and out. Money is integer **paise** (₹550 = `55000`). Times are ISO 8601 UTC; apps show them in IST.

Every error has one shape, with the right HTTP status:

```json
{ "error": { "code": "SEATS_UNAVAILABLE", "message": "Only 2 seats left", "details": { "availableSeats": 2 } } }
```

Sign-in returns a JWT. Send it as `Authorization: Bearer <token>`. Customer and driver tokens last 30 days, admin and partner tokens 12 hours. `POST /auth/refresh` swaps a valid token for a new one.

## Auth
| Method | Path | Body | Notes |
|---|---|---|---|
| POST | /auth/otp/request | `{phone, app: customer\|driver, fleet?}` | 6-digit code, 5 min expiry, 30 s resend, 5 per hour. `devCode` is returned only while the fake SMS sender is on and `NODE_ENV` is not `production` (development and staging). Driver app: `fleet: true` is the "Spoke partner driver" sign-in (403 `NOT_IN_FLEET` unless a partner added the number); `fleet: false` sends a fleet driver's number to it with 409 `USE_FLEET_SIGN_IN`. |
| POST | /auth/otp/verify | `{phone, otp, app}` | → `{token, user, isNewUser, profileComplete}`. 5 tries. A phone number belongs to one app only. |
| POST | /auth/refresh | — | New token |
| POST | /auth/admin/login | `{email, password}` | Locks for 15 min after 5 failures |

## Public
`GET /cities` (with pickup points) · `GET /routes` · `GET /vehicle-types` · `GET /document-types` · `GET /config` (hold minutes, GST, refund policy, support, and `requests`: advance %, accept window, lead time, max rental days, per-car-type `rates`) · `GET /health` (outside `/api/v1`)

## Customer (customer token)
| Method | Path | Notes |
|---|---|---|
| GET/PUT | /me | Name, email, age and gender are required before booking |
| GET | /rides/search?fromCityId&toCityId&date=YYYY-MM-DD&seats | IST date. Full rides come back with `available:false` and `unavailableReason` |
| GET | /rental-cars?cityId&departureAt&days&travellers | Drivers' listed cars (with the driver) free for the whole rental, cheapest first, with `total`, `advanceAmount` and `includedKm` for those days. Book one with `POST /requests` (type RENTAL, `listingId`, the car's `vehicleTypeId`): paying the advance confirms it with that driver |
| GET | /one-way-fares?fromCityId&toCityId | One-way Drop price per car type on the route: `{items: [{vehicleTypeId, total, advanceAmount}]}`, cheapest first. Price = the middle of the route's seat fare range for the car × (its seats + 1; + 0.5 for a hatchback). Car types without a fare on the route are left out |
| GET | /rides/:id | Ride with pickup points for both cities |
| POST | /bookings/quote | `{rideId, seats, pickup, drop}`. A stop is `{pointId}` or `{address}` (spoke towns only) |
| POST | /bookings | Quote body plus `passengers[{name, phone, age, gender}]`, one per seat → `HELD` booking with a 5-min hold |
| GET | /bookings?tab=upcoming\|past\|cancelled | |
| GET | /bookings/:id | E-ticket: start codes until boarded, end codes once on board |
| POST | /bookings/:id/pay | Creates the gateway order → `{provider, keyId, orderId, amount}` |
| POST | /payments/verify | `{bookingId, razorpayOrderId, razorpayPaymentId, razorpaySignature}` |
| POST | /payments/fake-checkout | Development only: returns what Razorpay checkout would |
| GET | /bookings/:id/cancel-preview | Refund % and amount if cancelled now |
| POST | /bookings/:id/cancel | `{reason?}` |

### Trip requests (Phase 2: One-way Drop, Rental, shared seats)
A request has a fixed price; the customer pays an advance (`requests.advancePercent`, default 20%; shared seats pay everything) and the first driver in a matching city to accept gets it. One-way Drop and shared-seat requests go to drivers in the start **and** destination cities; Rental goes to the start city only. Status: `AWAITING_PAYMENT` (15 min to pay) → `OPEN` (drivers can accept until `expiresAt`) → `ACCEPTED` → `STARTED` → `COMPLETED`, or `CANCELLED` / `EXPIRED`. An `OPEN` request no driver accepts in time expires and the advance is refunded in full.

| Method | Path | Notes |
|---|---|---|
| POST | /requests/quote | Body as below; returns the price without saving |
| POST | /requests | `FULL_CAR {fromCityId, toCityId, vehicleTypeId, departureAt, travellers, pickupAddress, dropAddress?, notes?}` · `RENTAL {fromCityId, destination, toCityId?, vehicleTypeId, departureAt, days, travellers, pickupAddress, notes?}` · `SHARED_SEATS {fromCityId, toCityId, departureAt, seats, pickupAddress, dropAddress?, notes?}`, each with `type`. Pickup at least `minLeadMinutes` + 15 min ahead |
| GET | /requests?tab=active\|past | |
| GET | /requests/:id | Price breakdown (`advanceAmount` online, `balanceAmount` to the driver), driver and car once accepted, `startCode` while accepted, `endCode` once started |
| POST | /requests/:id/pay | Gateway order for the advance |
| POST | /requests/:id/verify-payment | `{razorpayOrderId, razorpayPaymentId, razorpaySignature}` |
| POST | /requests/:id/fake-checkout | Development only: `{orderId}` |
| GET, POST | /requests/:id/messages | Rental chat with the driver (`GET` also marks their messages read; `/unread` gives the count). Only RENTAL requests with a driver, from booking until 3 days after the trip |
| GET | /requests/:id/cancel-preview | |
| POST | /requests/:id/cancel | `{reason?}`. Before a driver accepts: 100% back. After: refund tiers on the advance |

## Driver (driver token)
| Method | Path | Notes |
|---|---|---|
| GET/PUT | /driver/me | Profile, bank/UPI (account number is stored encrypted), document checklist |
| POST, PUT | /driver/vehicles, /driver/vehicles/:id | Editing sends the vehicle back for review |
| POST | /driver/documents | multipart: fields `documentTypeId`, `vehicleId?`, `expiryDate?` **before** `file`. JPG/PNG/PDF, max 5 MB. Fleet drivers upload their own papers only (a car's: 403 `FLEET_MANAGED`) |
| POST | /driver/submit | DRAFT/REJECTED → PENDING once everything required is in |
| GET | /driver/rides?scope=upcoming\|past | |
| POST | /driver/rides | `{vehicleId, routeId, departureAt, totalSeats, seatFare}` → PENDING_APPROVAL, plus `returnSuggestion` |
| GET/PUT | /driver/rides/:id | Passenger list (codes never shown). Edits only while unbooked; a fare change needs approval again |
| POST | /driver/rides/:id/cancel | `{reason}`. Every customer gets 100% back |
| POST | /driver/rides/:id/passengers/:pid/start | `{otp}`, opens 2 h before departure |
| POST | /driver/rides/:id/passengers/:pid/end | `{otp}` |
| POST | /driver/rides/:id/passengers/:pid/no-show | After departure time |
| POST | /driver/rides/:id/complete | When nobody is waiting or on board |
| GET | /driver/earnings | Last 7 and 30 days, upcoming |
| GET | /driver/requests/open | Open requests for the driver's home city that one of their approved cars fits. No customer details or address until accepted; shows `collectFromCustomer` and the estimated `driverEarning` |
| GET | /driver/requests?scope=upcoming\|past, /driver/requests/:id | Accepted requests, with customer name, phone and addresses |
| POST | /driver/requests/:id/accept | `{vehicleId}`. First driver wins; others get 409 `REQUEST_TAKEN`. 409 `DRIVER_BUSY` if it clashes with the driver's rides or trips. A shared-seat request publishes a ride with the remaining seats |
| POST | /driver/requests/:id/start, /complete | `{otp}`: the customer's start code (from 2 h before pickup), then end code |
| POST | /driver/requests/:id/cancel | `{reason}`. The customer gets the whole advance back |
| GET | /driver/reference-fare?routeId&vehicleId&seatFare? | For a fleet car, `fleetSeatFare` is the owner's fare (null if not set) and the breakdown uses it. Otherwise: admin reference fare and fare range (`fareRange: {min,max}` or null; a fare inside it goes live without review) for the route and vehicle type, and a per-seat breakdown at the proposed fare (customer pays, GST, PrimeCabs fee, driver keeps), from the same pricing code as bookings |
| GET, POST | /driver/rental-listings | The driver's cars listed for rental. Send `kmPerDay` (the minimum a day), `extraKmRate` (price per km, paise), `description`, `active`; `ratePerDay` is worked out as km × price per km (at least ₹500), and extra km are charged at the same price. `availableFrom` and `availableUntil` (IST `YYYY-MM-DD`, both included, or both null for any date) are the hosting dates: customers see and book the car only when the whole rental falls within them. One listing per approved car, in the driver's home city |
| GET, POST | /driver/requests/:id/messages | Rental chat with the customer (`GET` also marks their messages read; `/unread` gives the count). Open from booking until 3 days after the trip |
| PUT | /driver/rental-listings/:id | Change the price, km or description, or pause (`active:false`). Bookings already made keep their price |

### Fleet drivers
A driver a spoke partner added (`fleet` on `GET /driver/me`: `{partnerId, partnerName, canPublishRides}`) drives the partner's car and is paid by the partner. They can't change their town, bank or UPI, cars, car papers or rental listings (403 `FLEET_MANAGED`). `POST /driver/rides` needs `canPublishRides` (else 403 `FLEET_NO_PUBLISH`) and always uses the partner's fare for the route and car type, whatever `seatFare` says (400 `NO_FLEET_FARE` if none); they can't change a ride's fare. Accepting requests works as usual; the trip's earning is the partner's.

## Spoke partner (partner token)
Fleet owners in a spoke town, on the partner site. PrimeCabs keeps the partner's commission (set per partner by an admin) of each fleet trip's fare after GST; the rest (`driverEarning` on bookings and requests) is the partner's. Everything below except sign-up, `/partner/me` and the auth routes needs an APPROVED partner (else 403 `PARTNER_NOT_APPROVED`).

| Method | Path | Notes |
|---|---|---|
| POST | /partner/auth/otp/request, /otp/verify | `{phone}`, then `{phone, otp}` → `{token, registered, phone, partner}`. The token signs in a registered owner, or is used for `/register` |
| POST | /partner/auth/register | Phone token. `{businessName, contactName, email, password, spokeCityId, address, gstin?}` → PENDING. Spoke towns only; 409 `EMAIL_TAKEN` |
| POST | /partner/auth/login | `{email, password}`. Locks for 15 min after 5 failures |
| POST | /partner/auth/reset-password | Phone token. `{password}` |
| GET/PUT | /partner/me | `{phone, partner}` (any status). PUT: contact name, address, GSTIN, bank (account number stored encrypted) or UPI |
| GET | /partner/overview | Fleet counts, upcoming rides and car trips, seats sold and earnings, balance, next departures |
| GET, POST | /partner/drivers | Add a driver by `{phone, name}`: they finish in the driver app with "Spoke partner driver". 409 `IN_OTHER_FLEET` / `INDEPENDENT_DRIVER` |
| GET, PUT | /partner/drivers/:id | Profile and document checklist. PUT: `{name?, age?, gender?, canPublishRides?}` |
| POST | /partner/drivers/:id/submit | Sends the driver for PrimeCabs review |
| POST | /partner/documents | multipart: `driverId` or `vehicleId`, `documentTypeId`, `expiryDate?`, then `file` |
| GET, POST, PUT | /partner/vehicles, /partner/vehicles/:id | Cars, each driven by one fleet driver (`driverId`). Reviewed like any car |
| POST | /partner/vehicles/:id/assign | `{driverId}`. Papers and rental listing move with the car. 409 `VEHICLE_IN_USE` while it has upcoming trips |
| GET, PUT | /partner/fares | Seat fares per route (to or from the partner's town) and car type, with PrimeCabs' range. PUT `{items: [{routeId, vehicleTypeId, seatFare\|null}]}` |
| GET, POST | /partner/rides?scope | Publish `{driverId, vehicleId, routeId, departureAt, totalSeats, notes?}` at the fleet fare. Inside PrimeCabs' range it goes live at once |
| POST | /partner/rides/:id/cancel | `{reason}`. Every customer gets 100% back |
| GET, POST, PUT | /partner/rental-listings | As the driver's, for fleet cars |
| GET | /partner/bookings, /partner/requests | Seats on fleet rides and car trips fleet drivers took, plus what the partner booked for customers (`madeByYou`; customer phone shown only then), with `earning` on the partner's own trips |
| GET | /partner/earnings | `earned`, `last7Days`, `last30Days`, `upcoming`, `paidOut`, `balance`, trips and payouts |
| POST | /partner/book/seats/quote, /partner/book/seats | Book seats for a walk-in customer: the booking body plus `customer: {phone, name}`. The customer account is found or created by phone |
| GET, POST | /partner/book/seats/:id, …/pay, …/verify-payment, …/fake-checkout, …/cancel-preview, …/cancel | As the customer's |
| POST | /partner/book/requests/quote, /partner/book/requests | A car for a walk-in customer: `{customer, request}` (request as `POST /requests`) |
| GET, POST | /partner/book/requests/:id, …/pay, …/verify-payment, …/fake-checkout, …/cancel-preview, …/cancel | As the customer's |

## Admin (admin token; role checked on every call)
| Area | Endpoints | Who |
|---|---|---|
| Overview | `GET /admin/me` (includes the role's `permissions`, which the portal uses to show or hide screens), `GET /admin/overview` (counts, money in the last 24 h, next departures) | all |
| Drivers | `GET /admin/drivers`, `GET /admin/drivers/:id`, `POST …/approve\|reject\|suspend\|reinstate` | read: location, support · act: location |
| Documents | `GET /admin/documents/:id/url` (5-min signed link, logged), `POST /admin/documents/:id/approve\|reject`, `POST /admin/vehicles/:id/approve\|reject` | location |
| Rides | `GET /admin/rides?status`, `GET /admin/rides/:id`, `POST …/approve {seatFare?}`, `…/reject {reason}`, `…/cancel {reason}` | location |
| Bookings | `GET /admin/bookings?q&status`, `GET /admin/bookings/:id`, `POST …/cancel {reason, refund: POLICY\|FULL}` | location, support (POLICY only), accountant (read) |
| Requests | `GET /admin/requests?status&type&cityId&q`, `GET /admin/requests/:id` (with timeline), `POST …/cancel {reason, refund: POLICY\|FULL}` | as Bookings |
| Money | `GET /admin/payments`, `GET /admin/refunds`, `POST /admin/refunds/:id/retry` | accountant |
| Config | `/admin/cities`, `/admin/pickup-points`, `/admin/routes` (creates the reverse route too), `PUT /admin/route-fares`, `/admin/vehicle-types`, `/admin/document-types` | write: super admin |
| Settings | `GET /admin/settings`, `PUT /admin/settings/:key {value}` | write: super admin |
| Spoke partners | `GET /admin/partners?status`, `GET /admin/partners/:id` (fleet, money, trips), `POST …/approve\|reject\|suspend\|reinstate`, `PUT …/commission {percent}` (0–50), `POST …/payouts {amount, reference, paidAt}` (not more than the balance) | read: location, support, accountant · act: location · payouts: accountant |
| Staff | `/admin/admin-users`, `GET /admin/audit-logs` | super admin |

Location admins only see drivers whose home city is in their cities, and rides and bookings on routes that start or end there. Super admins can do everything.

## Webhook
`POST /webhooks/razorpay`: header `x-razorpay-signature`, handles `payment.captured` and `payment.failed`.

## Browser apps (CORS)
Allowed origins come from `CORS_ORIGINS` (comma-separated; a bare hostname gets `https://`). Allowed methods: GET, HEAD, POST, PUT. Phone apps are not affected by CORS.
