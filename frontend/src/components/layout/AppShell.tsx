import { Moon, Sun } from "lucide-react";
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
import { useTheme } from "@/theme/ThemeContext";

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
      className="shrink-0 text-[var(--text-primary)]"
    >
      <path d="M1.5 14L8 2H13L6.5 14H1.5Z" fill="#E10600" />
      <path d="M10.5 14L17 2H20.5L14 14H10.5Z" fill="currentColor" />
      <rect x="19" y="11" width="3.5" height="3" fill="#E10600" />
    </svg>
  );
}

export function AppShell() {
  const location = useLocation();
  const { openDrawer } = useIngestionDrawer();
  const { theme, toggleTheme } = useTheme();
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
  const nextThemeLabel =
    theme === "dark" ? "Switch to Swiss Daylight light mode" : "Switch to Pit-Wall dark mode";

  return (
    <div className="flex min-h-screen flex-col bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      <header className="sticky top-0 z-40 border-t-2 border-t-[#E10600] border-b border-b-[var(--border-hairline)] bg-[var(--bg-header)] backdrop-blur-md">
        <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-x-5 px-4 sm:px-6 lg:h-14 lg:flex-nowrap">
          {/* Brand Mark + Wordmark */}
          <div className="flex h-14 shrink-0 items-center gap-4">
            <NavLink
              to={`/${searchSuffix}`}
              className="flex items-center gap-2.5 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#E10600]"
            >
              <BrandApexMark />
              <span className="font-display text-[13px] font-bold tracking-[0.06em] text-[var(--text-primary)] uppercase whitespace-nowrap">
                F1 RACE INSIGHTS
              </span>
            </NavLink>
            <span
              className="hidden h-5 w-px bg-[var(--border-hairline)] lg:block"
              aria-hidden="true"
            />
          </div>

          {/* Typographic Precision Navigation */}
          <nav
            aria-label="Primary workbench navigation"
            className="order-3 -mx-4 flex w-[calc(100%+2rem)] items-center gap-5 overflow-x-auto overflow-y-hidden border-t border-[var(--border-hairline)] px-4 [scrollbar-width:none] sm:-mx-6 sm:w-[calc(100%+3rem)] sm:px-6 lg:order-2 lg:mx-0 lg:h-14 lg:w-auto lg:flex-1 lg:overflow-visible lg:border-t-0 lg:px-0 [&::-webkit-scrollbar]:hidden"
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
                      ? "text-[var(--text-primary)] after:bg-[#E10600]"
                      : "text-[var(--text-muted)] after:bg-transparent hover:text-[var(--text-primary)]",
                  )
                }
              >
                {label}
              </NavLink>
            ))}
          </nav>

          {/* Right-Side Timing Controls, Theme Switch & Operational Health */}
          <div className="order-2 flex h-14 shrink-0 items-center gap-2 lg:order-3">
            <span
              className="hidden h-5 w-px bg-[var(--border-hairline)] xl:block"
              aria-hidden="true"
            />

            {sessionsLoading ? (
              <Skeleton className="h-8 w-52 sm:w-60" aria-label="Loading sessions" />
            ) : sessionsError ? (
              <div className="flex h-8 items-center rounded-sm border border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] px-2.5 text-[11px] font-medium text-[var(--status-danger)]">
                Sessions unavailable
              </div>
            ) : sessions.length === 0 ? (
              <div className="flex h-8 items-center rounded-sm border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 text-[11px] font-medium text-[var(--text-muted)]">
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
                  className="h-8 w-[195px] sm:w-[240px] xl:w-[260px]"
                  aria-label="Select race session"
                >
                  <SelectValue placeholder="Select session" />
                </SelectTrigger>
                <SelectContent>
                  {sessions.map((session) => (
                    <SelectItem key={session.session_key} value={String(session.session_key)}>
                      <span className="font-medium text-[var(--text-primary)]">
                        {session.year} {session.country_name ?? session.location ?? "Grand Prix"} -{" "}
                        {session.session_name}
                      </span>
                      <span className="telemetry-num ml-1.5 text-[var(--text-faint)]">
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
              className="h-8 border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 text-[11px] font-medium tracking-wide text-[var(--text-primary)] hover:border-[var(--border-hover)] hover:bg-[var(--bg-surface-elevated)]"
            >
              Ingest Session
            </Button>

            <Button
              type="button"
              variant="outline"
              size="icon"
              data-testid="theme-toggle"
              onClick={toggleTheme}
              aria-label={nextThemeLabel}
              title={nextThemeLabel}
              className="h-8 w-8 shrink-0 border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--text-muted)] hover:border-[var(--border-hover)] hover:bg-[var(--bg-surface-elevated)] hover:text-[var(--text-primary)]"
            >
              {theme === "dark" ? (
                <Sun className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <Moon className="h-3.5 w-3.5" aria-hidden="true" />
              )}
            </Button>

            <span
              className="hidden h-4 w-px bg-[var(--border-hairline)] sm:block"
              aria-hidden="true"
            />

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

      <footer className="border-t border-[var(--border-hairline)] bg-[var(--bg-canvas)] py-3">
        <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-2 px-4 text-[11px] text-[var(--text-faint)] sm:px-6">
          <span className="font-display font-semibold tracking-[0.06em] text-[var(--text-muted)] uppercase">
            F1 RACE INSIGHTS - SWISS PIT-WALL WORKBENCH
          </span>
          <span className="telemetry-num">API: {getDisplayApiTarget()}</span>
        </div>
      </footer>
    </div>
  );
}
