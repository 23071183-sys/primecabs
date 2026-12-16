import { CalendarClock, CarFront, Handshake, KeyRound, IndianRupee, LayoutDashboard, LogOut, MoreHorizontal, Route, Tags, Ticket, TicketPlus, User, Users, X } from "lucide-react";
import { useState, type ReactNode } from "react";
import { NavLink, Outlet, useLocation } from "react-router";
import { useAuth } from "@/lib/auth";
import { initials } from "@/lib/format";

interface NavItem {
  to: string;
  label: string;
  short?: string;
  icon: ReactNode;
}

const NAV: { heading?: string; items: NavItem[] }[] = [
  { items: [{ to: "/", label: "Overview", icon: <LayoutDashboard className="size-4" /> }] },
  {
    heading: "Fleet",
    items: [
      { to: "/drivers", label: "Drivers", icon: <Users className="size-4" /> },
      { to: "/cars", label: "Cars", icon: <CarFront className="size-4" /> },
      { to: "/fares", label: "Fares", icon: <Tags className="size-4" /> },
      { to: "/rides", label: "Rides", icon: <Route className="size-4" /> },
      { to: "/rentals", label: "Rentals", icon: <KeyRound className="size-4" /> },
    ],
  },
  {
    heading: "Customers",
    items: [
      { to: "/book", label: "Book for a customer", short: "Book", icon: <TicketPlus className="size-4" /> },
      { to: "/trips", label: "Bookings and trips", short: "Trips", icon: <Ticket className="size-4" /> },
    ],
  },
  {
    heading: "Account",
    items: [
      { to: "/earnings", label: "Earnings and payouts", short: "Earnings", icon: <IndianRupee className="size-4" /> },
      { to: "/profile", label: "Profile and bank", short: "Profile", icon: <User className="size-4" /> },
    ],
  },
];

function Brand() {
  return (
    <div className="flex size-8 items-center justify-center rounded-lg bg-white/10">
      <Handshake className="size-4 text-teal-400" aria-hidden />
    </div>
  );
}

function Sidebar({ onNavigate }: { onNavigate?: () => void }) {
  const { me, signOut } = useAuth();
  const p = me?.partner;
  return (
    <div className="flex h-full flex-col bg-navy-700 text-white">
      <div className="flex items-center gap-2.5 px-5 pt-5 pb-6">
        <Brand />
        <div className="leading-tight">
          <div className="text-[15px] font-semibold">PrimeCabs</div>
          <div className="text-[11px] text-white/60">Partner</div>
        </div>
      </div>
      <nav className="flex-1 space-y-5 overflow-y-auto px-3" aria-label="Main">
        {NAV.map((group, gi) => (
          <div key={gi}>
            {group.heading && <div className="mb-1.5 px-2 text-[11px] font-medium uppercase tracking-wider text-white/45">{group.heading}</div>}
            <ul className="space-y-0.5">
              {group.items.map((item) => (
                <li key={item.to}>
                  <NavLink
                    to={item.to}
                    end={item.to === "/"}
                    onClick={onNavigate}
                    className={({ isActive }) =>
                      `flex h-9 items-center gap-2.5 rounded-lg px-2.5 text-[13px] transition-colors ${isActive ? "bg-white/15 font-medium text-white" : "text-white/75 hover:bg-white/8 hover:text-white"}`
                    }
                  >
                    {item.icon}
                    <span className="flex-1">{item.label}</span>
                  </NavLink>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </nav>
      <div className="m-3 rounded-xl bg-white/8 p-3">
        <div className="flex items-center gap-2.5">
          <div className="flex size-8 items-center justify-center rounded-full bg-teal-500 text-xs font-semibold text-teal-900">{initials(p?.businessName)}</div>
          <div className="min-w-0 flex-1 leading-tight">
            <div className="truncate text-[13px] font-medium">{p?.businessName}</div>
            <div className="truncate text-[11px] text-white/60">
              <CalendarClock className="mr-1 inline size-3" aria-hidden />
              {p?.spokeCity.name} fleet
            </div>
          </div>
          <button onClick={() => signOut()} className="rounded-lg p-1.5 text-white/60 hover:bg-white/10 hover:text-white" aria-label="Sign out" title="Sign out">
            <LogOut className="size-4" />
          </button>
        </div>
      </div>
    </div>
  );
}

const TABS = ["/", "/drivers", "/rides", "/book"];

function BottomTabs({ onMore }: { onMore: () => void }) {
  const items = NAV.flatMap((g) => g.items).filter((i) => TABS.includes(i.to));
  const tab = "flex flex-1 flex-col items-center gap-1 pt-2 pb-1.5 text-[12px] font-semibold";
  const pill = "relative flex h-7 w-14 items-center justify-center rounded-full transition-colors";
  return (
    <nav className="fixed inset-x-0 bottom-0 z-30 flex border-t border-line bg-card pb-[env(safe-area-inset-bottom)] lg:hidden" aria-label="Main">
      {items.map((item) => (
        <NavLink key={item.to} to={item.to} end={item.to === "/"} className={({ isActive }) => `${tab} ${isActive ? "text-ink" : "text-ink-2"}`}>
          {({ isActive }) => (
            <>
              <span className={`${pill} ${isActive ? "bg-primary-soft text-accent" : ""}`}>
                <span className="[&>svg]:size-5">{item.icon}</span>
              </span>
              {item.short ?? item.label}
            </>
          )}
        </NavLink>
      ))}
      <button onClick={onMore} className={`${tab} text-ink-2`}>
        <span className={pill}>
          <MoreHorizontal className="size-5" />
        </span>
        More
      </button>
    </nav>
  );
}

export function Layout() {
  const [open, setOpen] = useState(false);
  const location = useLocation();
  return (
    <div className="min-h-screen lg:pl-60">
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-60 lg:block">
        <Sidebar />
      </aside>
      {open && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <div className="absolute inset-0 bg-slate-900/40" onClick={() => setOpen(false)} aria-hidden />
          <div className="relative h-full w-64">
            <Sidebar onNavigate={() => setOpen(false)} />
            <button onClick={() => setOpen(false)} className="absolute top-4 -right-11 rounded-lg bg-card p-2 text-ink-2" aria-label="Close menu">
              <X className="size-5" />
            </button>
          </div>
        </div>
      )}
      <header className="sticky top-0 z-20 flex h-14 items-center gap-2.5 bg-navy-700 px-4 text-white lg:hidden">
        <Brand />
        <span className="text-[17px] font-semibold">PrimeCabs partner</span>
      </header>
      <main key={location.pathname} className="mx-auto max-w-7xl px-4 pt-6 pb-24 sm:px-6 lg:px-8 lg:py-8">
        <Outlet />
      </main>
      <BottomTabs onMore={() => setOpen(true)} />
    </div>
  );
}
