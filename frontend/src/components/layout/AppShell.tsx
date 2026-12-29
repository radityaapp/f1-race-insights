import { Activity, CloudDownload, FileText, Gauge, LayoutDashboard, LineChart } from "lucide-react";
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
  { to: "/", label: "Overview", icon: LayoutDashboard, end: true },
  { to: "/pace", label: "Pace & Anomalies", icon: LineChart, end: false },
  { to: "/telemetry", label: "Telemetry", icon: Gauge, end: false },
  { to: "/debrief", label: "Debrief", icon: FileText, end: false },
] as const;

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
    <div className="flex min-h-screen flex-col bg-[#090B0F] text-[#F1F5F9]">
      <header className="sticky top-0 z-40 border-b border-[#243042] bg-[#0D1118]/95 backdrop-blur">
        <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-3">
            <NavLink
              to={`/${searchSuffix}`}
              className="flex items-center gap-2.5 focus:outline-none"
            >
              <span className="flex h-8 w-8 items-center justify-center rounded-md border border-[#E10600]/60 bg-[#E10600]/15 text-[#FF4D47]">
                <Activity className="h-4 w-4" />
              </span>
              <div className="flex flex-col">
                <span className="text-sm font-semibold tracking-tight text-white">
                  f1-race-insights
                </span>
                <span className="text-[10px] font-medium tracking-[0.14em] text-slate-400 uppercase">
                  Pit-Wall Telemetry Workbench
                </span>
              </div>
            </NavLink>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-2">
              <span className="hidden text-[11px] font-medium tracking-wider text-slate-400 uppercase md:inline">
                Session
              </span>
              {sessionsLoading ? (
                <Skeleton className="h-9 w-64" aria-label="Loading sessions" />
              ) : sessionsError ? (
                <div className="flex h-9 items-center rounded-md border border-red-500/40 bg-red-500/10 px-3 text-xs text-red-300">
                  Sessions unavailable
                </div>
              ) : sessions.length === 0 ? (
                <div className="flex h-9 items-center rounded-md border border-[#334155] bg-[#161D29] px-3 text-xs text-slate-400">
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
                    className="w-[270px] sm:w-[320px]"
                    aria-label="Select race session"
                  >
                    <SelectValue placeholder="Select ingested session" />
                  </SelectTrigger>
                  <SelectContent>
                    {sessions.map((session) => (
                      <SelectItem key={session.session_key} value={String(session.session_key)}>
                        <span className="font-medium">
                          {session.year} {session.country_name ?? session.location ?? "Grand Prix"}{" "}
                          - {session.session_name}
                        </span>
                        <span className="telemetry-num ml-1.5 text-slate-400">
                          (#{session.session_key})
                        </span>
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            </div>

            <Button variant="secondary" size="sm" onClick={openDrawer}>
              <CloudDownload className="h-3.5 w-3.5 text-sky-400" />
              <span>Ingest Session</span>
            </Button>

            <ApiStatusBadge />
          </div>
        </div>

        <nav
          aria-label="Primary workbench navigation"
          className="border-t border-[#1D2738] bg-[#0B0F16]"
        >
          <div className="mx-auto flex max-w-[1440px] items-center gap-1 overflow-x-auto px-4 sm:px-6">
            {NAV_ITEMS.map(({ to, label, icon: Icon, end }) => (
              <NavLink
                key={to}
                to={`${to}${searchSuffix}`}
                end={end}
                className={({ isActive }) =>
                  cn(
                    "inline-flex items-center gap-2 border-b-2 px-3.5 py-2.5 text-xs font-medium whitespace-nowrap transition-colors",
                    isActive
                      ? "border-sky-400 text-white"
                      : "border-transparent text-slate-400 hover:border-slate-600 hover:text-slate-200",
                  )
                }
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{label}</span>
              </NavLink>
            ))}
          </div>
        </nav>
      </header>

      <main className="mx-auto w-full max-w-[1440px] flex-1 px-4 py-6 sm:px-6">
        <RouteErrorBoundary
          resetKey={`${location.pathname}${location.search}`}
          routeLabel={routeLabel}
        >
          <Outlet />
        </RouteErrorBoundary>
      </main>

      <footer className="border-t border-[#1D2738] bg-[#0B0F16] py-3">
        <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-2 px-4 text-[11px] text-slate-500 sm:px-6">
          <span>f1-race-insights V2.0 Telemetry Workbench</span>
          <span className="telemetry-num">API: {getDisplayApiTarget()}</span>
        </div>
      </footer>
    </div>
  );
}
