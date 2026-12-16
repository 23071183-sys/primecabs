// Shapes returned by /api/v1/partner/... Money is integer paise.

export type PartnerStatus = "PENDING" | "APPROVED" | "REJECTED" | "SUSPENDED";
export type DriverStatus = "DRAFT" | "PENDING" | "APPROVED" | "REJECTED" | "SUSPENDED";
export type ReviewStatus = "PENDING" | "APPROVED" | "REJECTED";

export interface Partner {
  id: string;
  status: PartnerStatus;
  rejectionReason: string | null;
  businessName: string;
  contactName: string;
  email: string;
  address: string;
  gstin: string | null;
  spokeCity: { id: string; name: string };
  commissionPercent: number;
  bank: { accountName: string | null; accountNoLast4: string | null; ifsc: string | null; upiId: string | null };
  approvedAt: string | null;
  createdAt: string;
}

export interface Me {
  phone: string;
  /** null until the owner finishes signing up. */
  partner: Partner | null;
}

export interface City {
  id: string;
  name: string;
  type: "HUB" | "SPOKE";
  homePickupAllowed?: boolean;
  pickupPoints: { id: string; name: string; extraFare: number }[];
}
export interface VehicleType {
  id: string;
  code: string;
  name: string;
  passengerSeats: number;
}
export interface DocumentType {
  id: string;
  code: string;
  label: string;
  appliesTo: "DRIVER" | "VEHICLE";
  hasExpiry: boolean;
}

export interface Overview {
  drivers: { total: number; approved: number; waiting: number };
  cars: { total: number; approved: number; waiting: number };
  upcomingRides: number;
  upcomingCarTrips: number;
  seatsSoldLast30Days: number;
  earnedLast30Days: number;
  upcomingEarnings: number;
  balance: number;
  commissionPercent: number;
  nextRides: FleetRide[];
}

export interface FleetDriver {
  id: string;
  name: string | null;
  phone: string;
  age: number | null;
  gender: "MALE" | "FEMALE" | "OTHER" | null;
  status: DriverStatus;
  rejectionReason: string | null;
  canPublishRides: boolean;
  cars: { id: string; registrationNo: string; type: string; status: ReviewStatus }[];
}

export interface ChecklistItem {
  documentTypeId: string;
  code: string;
  label: string;
  vehicleId: string | null;
  required: boolean;
  hasExpiry: boolean;
  documentId: string | null;
  status: ReviewStatus | null;
  rejectReason: string | null;
}

export interface FleetDriverDetail {
  id: string;
  status: DriverStatus;
  rejectionReason: string | null;
  name: string | null;
  phone: string;
  age: number | null;
  gender: string | null;
  canPublishRides: boolean;
  vehicles: { id: string; registrationNo: string; make: string; model: string; type: { name: string }; status: ReviewStatus }[];
  documents: { items: ChecklistItem[]; missing: ChecklistItem[] };
}

export interface FleetCar {
  id: string;
  registrationNo: string;
  make: string;
  model: string;
  year: number;
  colour: string;
  plateType: "YELLOW" | "WHITE";
  type: { id: string; name: string; passengerSeats: number };
  status: ReviewStatus;
  rejectionReason: string | null;
  driver: { id: string; name: string | null };
  listingId: string | null;
}

export interface FaresTable {
  routes: {
    id: string;
    from: string;
    to: string;
    distanceKm: number;
    fares: { vehicleTypeId: string; vehicleType: string; seatFare: number | null; range: { min: number; max: number } | null }[];
  }[];
}

export interface FleetRide {
  id: string;
  from: string;
  to: string;
  departureAt: string;
  arrivalAt: string;
  status: string;
  cancelReason: string | null;
  driver: { id: string; name: string | null };
  vehicle: { id: string; type: string; registrationNo: string };
  totalSeats: number;
  seatsSold: number;
  seatFare: number;
  earnings: number;
}

export interface Route {
  id: string;
  fromCityId: string;
  toCityId: string;
  distanceKm: number;
  durationMinutes: number;
}

export interface FleetBooking {
  id: string;
  code: string;
  status: string;
  from: string;
  to: string;
  departureAt: string;
  seats: number;
  total: number;
  customer: { name: string | null; phone: string | null };
  madeByYou: boolean;
  onYourFleet: boolean;
  driver: string | null;
  earning: number | null;
}

export interface FleetRequest {
  id: string;
  code: string;
  type: "FULL_CAR" | "RENTAL" | "SHARED_SEATS";
  status: string;
  from: string;
  to: string;
  departureAt: string;
  days: number | null;
  vehicleType: string | null;
  total: number;
  advanceAmount: number;
  balanceAmount: number;
  customer: { name: string | null; phone: string | null };
  madeByYou: boolean;
  onYourFleet: boolean;
  driver: string | null;
  earning: number | null;
}

export interface Earnings {
  commissionPercent: number;
  earned: number;
  last7Days: number;
  last30Days: number;
  upcoming: number;
  paidOut: number;
  balance: number;
  trips: { kind: string; code: string; at: string; route: string; done: boolean; total: number; primecabs: number; earning: number }[];
  payouts: { id: string; amount: number; reference: string; paidAt: string }[];
}

export interface SearchRide {
  id: string;
  departureAt: string;
  arrivalAt: string;
  seatFare: number;
  availableSeats: number;
  totalSeats: number;
  vehicleType: string;
  driverFirstName: string;
  available: boolean;
  unavailableReason: string | null;
}

export interface PayOrder {
  provider: "FAKE" | "RAZORPAY";
  keyId: string | null;
  orderId: string;
  amount: number;
}
