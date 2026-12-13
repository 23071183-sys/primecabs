import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ToastProvider } from "@/components/ui/Toast";
import { AuthProvider } from "@/lib/auth";
import { RequestsPage } from "@/pages/RequestsPage";

afterEach(() => vi.restoreAllMocks());

const request = {
  id: "q1",
  code: "RQ-261213-1002",
  type: "RENTAL",
  status: "ACCEPTED",
  fromCity: { id: "c1", name: "Nagpur" },
  toCity: null,
  destination: "Ujjain",
  pickupAddress: "Sitabuldi Main Road, Nagpur",
  dropAddress: null,
  departureAt: "2026-12-15T04:30:00.000Z",
  days: 4,
  travellers: 3,
  seats: 4,
  vehicleType: { id: "vt", name: "Sedan" },
  notes: null,
  customer: { name: "Anita Sharma", phone: "+919000000003" },
  billableKm: 1000,
  ratePerKm: 1200,
  kmAmount: 1200000,
  allowanceAmount: 120000,
  total: 1320000,
  gstMode: "INCLUDED",
  gstRateBp: 500,
  gstAmount: 62857,
  advancePercentBp: 2000,
  advanceAmount: 264000,
  balanceAmount: 1056000,
  extraKmRate: 1200,
  paymentDueAt: "2026-12-13T06:00:00.000Z",
  expiresAt: null,
  acceptedDriver: { id: "d1", user: { name: "Ramesh Kumar", phone: "+919000000001" } },
  acceptedVehicle: { registrationNo: "MH31ZZ0001" },
  acceptedAt: "2026-12-13T06:10:00.000Z",
  rideId: null,
  commissionRateBp: 1000,
  commissionAmount: 125714,
  driverEarning: 1131429,
  startedAt: null,
  completedAt: null,
  cancelledAt: null,
  cancelledBy: null,
  cancelReason: null,
  createdAt: "2026-12-13T05:50:00.000Z",
  payments: [{ id: "p1", amount: 264000, status: "PAID", providerOrderId: "order_1", providerPaymentId: "pay_1" }],
  refunds: [],
};

const me = { id: "a1", name: "Priya", email: "p@x.in", role: "SUPER_ADMIN", cityIds: null, permissions: ["bookings.read", "bookings.cancel", "bookings.fullRefund"] };

function mockApi() {
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = String(input);
    const body = url.includes("/admin/me")
      ? me
      : url.includes("/admin/requests/q1")
        ? { ...request, timeline: [{ id: "t1", action: "request.accepted", actorType: "DRIVER", createdAt: "2026-12-13T06:10:00.000Z" }] }
        : { items: [request], total: 1, page: 1, limit: 25 };
    return new Response(JSON.stringify(body));
  });
}

const renderPage = () =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <AuthProvider>
        <ToastProvider>
          <RequestsPage />
        </ToastProvider>
      </AuthProvider>
    </QueryClientProvider>,
  );

describe("Car requests page", () => {
  it("lists requests with the driver and the advance paid online", async () => {
    localStorage.setItem("pc_admin_token", "t");
    mockApi();
    renderPage();
    expect(await screen.findByText("RQ-261213-1002")).toBeInTheDocument();
    expect(screen.getByText("Rental · 4 days")).toBeInTheDocument();
    expect(screen.getByText("Ramesh Kumar")).toBeInTheDocument();
    expect(screen.getByText("₹2,640 online")).toBeInTheDocument();
    expect(screen.getByText("Driver assigned")).toBeInTheDocument();
  });

  it("opens the detail with the price breakdown, timeline and both cancel options", async () => {
    localStorage.setItem("pc_admin_token", "t");
    mockApi();
    renderPage();
    await userEvent.click(await screen.findByText("RQ-261213-1002"));
    const dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByText("1000 km × ₹12")).toBeInTheDocument();
    expect(within(dialog).getByText("Driver allowance, 4 days")).toBeInTheDocument();
    expect(within(dialog).getByText("Customer pays the driver")).toBeInTheDocument();
    expect(within(dialog).getByText("Driver accepted")).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: /Cancel by policy/ })).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: /Cancel with full refund/ })).toBeInTheDocument();
  });
});
