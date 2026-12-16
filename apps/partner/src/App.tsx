import { Loader2 } from "lucide-react";
import type { ReactNode } from "react";
import { BrowserRouter, Navigate, Route, Routes } from "react-router";
import { Layout } from "@/components/Layout";
import { Button } from "@/components/ui/Button";
import { useAuth } from "@/lib/auth";
import { EarningsPage, ProfilePage } from "@/pages/AccountPages";
import { ForgotPage, SignInPage, SignUpPage, StatusPage } from "@/pages/AuthPages";
import { BookPage } from "@/pages/BookPage";
import { CarsPage, DriversPage, OverviewPage } from "@/pages/FleetPages";
import { FaresPage, RentalsPage, RidesPage, TripsPage } from "@/pages/OperationsPages";

/** Signed in as an approved partner; otherwise to sign-in, sign-up or the approval screen. */
function Approved({ children }: { children: ReactNode }) {
  const { me } = useAuth();
  if (!me) return <Navigate to="/login" replace />;
  if (!me.partner) return <Navigate to="/signup" replace />;
  if (me.partner.status !== "APPROVED") return <Navigate to="/status" replace />;
  return children;
}

export function App() {
  const { loading, bootError, retry } = useAuth();
  if (loading)
    return (
      <div className="flex min-h-screen items-center justify-center">
        <Loader2 className="size-6 animate-spin text-ink-3" aria-label="Loading" />
      </div>
    );
  if (bootError)
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-3 p-6 text-center">
        <p className="text-sm text-ink-2">{bootError}</p>
        <Button onClick={retry}>Try again</Button>
      </div>
    );
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/login" element={<SignInPage />} />
        <Route path="/signup" element={<SignUpPage />} />
        <Route path="/forgot" element={<ForgotPage />} />
        <Route path="/status" element={<StatusPage />} />
        <Route
          element={
            <Approved>
              <Layout />
            </Approved>
          }
        >
          <Route index element={<OverviewPage />} />
          <Route path="drivers" element={<DriversPage />} />
          <Route path="cars" element={<CarsPage />} />
          <Route path="fares" element={<FaresPage />} />
          <Route path="rides" element={<RidesPage />} />
          <Route path="rentals" element={<RentalsPage />} />
          <Route path="book" element={<BookPage />} />
          <Route path="trips" element={<TripsPage />} />
          <Route path="earnings" element={<EarningsPage />} />
          <Route path="profile" element={<ProfilePage />} />
        </Route>
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
  );
}
