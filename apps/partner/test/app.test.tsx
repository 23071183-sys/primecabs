import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "@/App";
import { ToastProvider } from "@/components/ui/Toast";
import { AuthProvider } from "@/lib/auth";
import type { Me, Partner } from "@/lib/types";

afterEach(() => {
  vi.restoreAllMocks();
  window.history.pushState({}, "", "/");
});

const partner = (status: Partner["status"], rejectionReason: string | null = null): Partner => ({
  id: "p1",
  status,
  rejectionReason,
  businessName: "Seoni Travels",
  contactName: "Ravi Sahu",
  email: "owner@example.test",
  address: "Station Road, Seoni",
  gstin: null,
  spokeCity: { id: "c1", name: "Seoni" },
  commissionPercent: 15,
  bank: { accountName: null, accountNoLast4: null, ifsc: null, upiId: null },
  approvedAt: null,
  createdAt: "2026-12-01T00:00:00Z",
});

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

/** Answers /partner/me with `me` and every other call with an empty list or object. */
function mockApi(me: Me) {
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = String(input);
    if (url.endsWith("/partner/me")) return json(me);
    if (url.includes("/partner/overview"))
      return json({
        drivers: { total: 0, approved: 0, waiting: 0 },
        cars: { total: 0, approved: 0, waiting: 0 },
        upcomingRides: 0,
        upcomingCarTrips: 0,
        seatsSoldLast30Days: 0,
        earnedLast30Days: 0,
        upcomingEarnings: 0,
        balance: 0,
        commissionPercent: 15,
        nextRides: [],
      });
    return json([]);
  });
}

const renderApp = () =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <AuthProvider>
        <ToastProvider>
          <App />
        </ToastProvider>
      </AuthProvider>
    </QueryClientProvider>,
  );

describe("who sees what", () => {
  it("sends a signed-out visitor to sign in", async () => {
    renderApp();
    expect(await screen.findByRole("heading", { name: "Sign in" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /sign up/i })).toHaveAttribute("href", "/signup");
  });

  it("shows a pending owner the waiting screen, not the dashboard", async () => {
    localStorage.setItem("pc_partner_token", "t");
    mockApi({ phone: "9000000050", partner: partner("PENDING") });
    renderApp();
    expect(await screen.findByText("Waiting for approval")).toBeInTheDocument();
    expect(screen.queryByText("Drivers")).not.toBeInTheDocument();
  });

  it("tells a rejected owner why", async () => {
    localStorage.setItem("pc_partner_token", "t");
    mockApi({ phone: "9000000050", partner: partner("REJECTED", "GSTIN doesn't match") });
    renderApp();
    expect(await screen.findByText(/GSTIN doesn't match/)).toBeInTheDocument();
  });

  it("sends a phone-verified owner without a business to finish signing up", async () => {
    localStorage.setItem("pc_partner_token", "t");
    mockApi({ phone: "9000000050", partner: null });
    renderApp();
    await waitFor(() => expect(window.location.pathname).toBe("/signup"));
  });

  it("opens the dashboard for an approved owner", async () => {
    localStorage.setItem("pc_partner_token", "t");
    mockApi({ phone: "9000000050", partner: partner("APPROVED") });
    renderApp();
    expect(await screen.findByRole("heading", { name: "Welcome, Ravi" })).toBeInTheDocument();
    expect(await screen.findByText("Get your fleet on PrimeCabs")).toBeInTheDocument();
  });
});
