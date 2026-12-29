import { NavLink, Outlet, useLocation } from "react-router-dom";

import { getDisplayApiTarget } from "@/api/client";
import { ApiStatusBadge } from "@/components/layout/ApiStatusBadge";
import { RouteErrorBoundary } from "@/components/layout/RouteErrorBoundary";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { useIngestionDrawer } from "@/features/ingestion/ingestionDrawerStore";
import { useSessionSelection } from "@/features/sessions/sessionContextStore";
import { cn } from "@/lib/utils";

const NAV_ITEMS = [
  { to: "/", label: "Overview", end: true },
  { to: "/pace", label: "Pace & Anomalies", end: false },
  { to: "/telemetry", label: "Telemetry", end: false },
  { to: "/debrief", label: "Debrief", end: false },
] as const;

function BrandApexMark() {
  return (
    <svg
      width="24"
      height="16"
      viewBox="0 0 24 16"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className="shrink-0"
    >
      <path d="M1.5 14L8 2H13L6.5 14H1.5Z" fill="#E10600" />
      <path d="M10.5 14L17 2H20.5L14 14H10.5Z" fill="#F4F4F5" />
      <rect x="19" y="11" width="3.5" height="3" fill="#E10600" />
    </svg>
  );
}

export function AppShell() {
  const location = useLocation();
  const { openDrawer } = useIngestionDrawer();
  const {
    sessions,
    selectedSessionKey,
    setSelectedSessionKey,
    isLoading: sessionsLoading,
    isError: sessionsError,
  } = useSessionSelection();

  const searchSuffix = selectedSessionKey !== null ? `?session=${selectedSessionKey}` : "";
  const activeNav = NAV_ITEMS.find((item) =>
    item.end ? location.pathname === item.to : location.pathname.startsWith(item.to),
  );
  const routeLabel = activeNav ? `${activeNav.label} (${location.pathname})` : location.pathname;

  return (
    <div className="flex min-h-screen flex-col bg-[#09090B] text-[#F4F4F5]">
      <header className="sticky top-0 z-40 border-t-2 border-t-[#E10600] border-b border-b-[#222227] bg-[#09090B]/95 backdrop-blur-md">
        <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-x-5 px-4 sm:px-6 lg:h-14 lg:flex-nowrap">
          {/* Brand Mark + Wordmark */}
          <div className="flex h-14 shrink-0 items-center gap-4">
            <NavLink
              to={`/${searchSuffix}`}
              className="flex items-center gap-2.5 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#E10600]"
            >
              <BrandApexMark />
              <span className="font-display text-sm font-semibold tracking-[0.12em] text-[#F4F4F5] uppercase whitespace-nowrap">
                F1 RACE INSIGHTS
              </span>
            </NavLink>
            <span className="hidden h-5 w-px bg-[#222227] lg:block" aria-hidden="true" />
          </div>

          {/* Typographic Precision Navigation */}
          <nav
            aria-label="Primary workbench navigation"
            className="order-3 -mx-4 flex w-[calc(100%+2rem)] items-center gap-5 overflow-x-auto overflow-y-hidden border-t border-[#222227] px-4 [scrollbar-width:none] sm:-mx-6 sm:w-[calc(100%+3rem)] sm:px-6 lg:order-2 lg:mx-0 lg:h-14 lg:w-auto lg:flex-1 lg:overflow-visible lg:border-t-0 lg:px-0 [&::-webkit-scrollbar]:hidden"
          >
            {NAV_ITEMS.map(({ to, label, end }) => (
              <NavLink
                key={to}
                to={`${to}${searchSuffix}`}
                end={end}
                className={({ isActive }) =>
                  cn(
                    "relative inline-flex h-10 shrink-0 items-center text-[11px] font-medium tracking-[0.08em] uppercase whitespace-nowrap transition-colors after:pointer-events-none after:absolute after:inset-x-0 after:bottom-0 after:h-[2px] after:content-[''] lg:h-full",
                    isActive
                      ? "text-[#F4F4F5] after:bg-[#E10600]"
                      : "text-[#A1A1AA] after:bg-transparent hover:text-[#F4F4F5]",
                  )
                }
              >
                {label}
              </NavLink>
            ))}
          </nav>

          {/* Right-Side Timing Controls & Operational Health */}
          <div className="order-2 flex h-14 shrink-0 items-center gap-2.5 lg:order-3">
            <span className="hidden h-5 w-px bg-[#222227] xl:block" aria-hidden="true" />

            {sessionsLoading ? (
              <Skeleton className="h-8 w-52 sm:w-60" aria-label="Loading sessions" />
            ) : sessionsError ? (
              <div className="telemetry-num flex h-8 items-center rounded-sm border border-red-500/40 bg-[#190E10] px-2.5 text-[11px] text-red-300">
                Sessions unavailable
              </div>
            ) : sessions.length === 0 ? (
              <div className="telemetry-num flex h-8 items-center rounded-sm border border-[#2E2E35] bg-[#111114] px-2.5 text-[11px] text-[#A1A1AA]">
                No ingested sessions
              </div>
            ) : (
              <Select
                value={selectedSessionKey !== null ? String(selectedSessionKey) : undefined}
                onValueChange={(val) => {
                  const parsed = Number.parseInt(val, 10);
                  if (Number.isInteger(parsed)) {
                    setSelectedSessionKey(parsed);
                  }
                }}
              >
                <SelectTrigger
                  className="telemetry-num h-8 w-[200px] sm:w-[250px] xl:w-[270px]"
                  aria-label="Select race session"
                >
                  <SelectValue placeholder="Select session" />
                </SelectTrigger>
                <SelectContent>
                  {sessions.map((session) => (
                    <SelectItem key={session.session_key} value={String(session.session_key)}>
                      <span className="font-medium text-[#F4F4F5]">
                        {session.year} {session.country_name ?? session.location ?? "Grand Prix"} -{" "}
                        {session.session_name}
                      </span>
                      <span className="telemetry-num ml-1.5 text-[#71717A]">
                        #{session.session_key}
                      </span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}

            <Button
              variant="outline"
              size="sm"
              onClick={openDrawer}
              className="h-8 border-[#2E2E35] bg-[#111114] px-2.5 text-[11px] font-medium tracking-wide text-[#F4F4F5] hover:border-[#3F3F48] hover:bg-[#18181C]"
            >
              Ingest Session
            </Button>

            <span className="hidden h-4 w-px bg-[#222227] sm:block" aria-hidden="true" />

            <ApiStatusBadge />
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-[1440px] flex-1 px-4 py-6 sm:px-6">
        <RouteErrorBoundary
          resetKey={`${location.pathname}${location.search}`}
          routeLabel={routeLabel}
        >
          <Outlet />
        </RouteErrorBoundary>
      </main>

      <footer className="border-t border-[#222227] bg-[#09090B] py-3">
        <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-2 px-4 text-[11px] text-[#71717A] sm:px-6">
          <span className="font-display tracking-[0.1em] text-[#A1A1AA] uppercase">
            F1 RACE INSIGHTS - SWISS PIT-WALL WORKBENCH
          </span>
          <span className="telemetry-num">API: {getDisplayApiTarget()}</span>
        </div>
      </footer>
    </div>
  );
}
