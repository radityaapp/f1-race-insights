import { useMemo, useState } from "react";
import { ChevronDown, ChevronUp } from "lucide-react";

import type { RaceControlEvent } from "@/api/client";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { filterRaceControlEvents } from "@/features/pace/paceTransforms";
import { formatUtcTimeOnly } from "@/lib/utils";

export interface RaceControlFeedProps {
  readonly events: readonly RaceControlEvent[];
  readonly isLoading: boolean;
}

function getFlagBadgeVariant(
  flag: string | null,
  category: string | null,
): "destructive" | "warning" | "success" | "secondary" | "default" {
  const upperFlag = (flag ?? "").toUpperCase();
  const upperCat = (category ?? "").toUpperCase();
  if (upperFlag === "RED") return "destructive";
  if (upperCat === "SAFETYCAR" || upperFlag === "YELLOW" || upperFlag === "DOUBLE YELLOW") {
    return "warning";
  }
  if (upperFlag === "CLEAR" || upperFlag === "GREEN") return "success";
  if (upperFlag === "CHEQUERED") return "default";
  return "secondary";
}

export function RaceControlFeed({ events, isLoading }: RaceControlFeedProps) {
  const [expanded, setExpanded] = useState(true);
  const [categoryFilter, setCategoryFilter] = useState("ALL");
  const [flagFilter, setFlagFilter] = useState("ALL");
  const [keyOnly, setKeyOnly] = useState(true);

  const categories = useMemo(() => {
    const set = new Set<string>();
    for (const ev of events) {
      if (ev.category) {
        set.add(ev.category);
      }
    }
    return [...set].sort();
  }, [events]);

  const flags = useMemo(() => {
    const set = new Set<string>();
    for (const ev of events) {
      if (ev.flag) {
        set.add(ev.flag);
      }
    }
    return [...set].sort();
  }, [events]);

  const visibleEvents = useMemo(
    () =>
      filterRaceControlEvents(events, {
        category: categoryFilter,
        flag: flagFilter,
        keyOnly,
      }),
    [events, categoryFilter, flagFilter, keyOnly],
  );

  return (
    <section
      aria-label="Race Control Feed"
      className="rounded-sm border border-[var(--border-hairline)] bg-[var(--bg-surface)]"
    >
      <div className="flex flex-col gap-3 border-b border-[var(--border-hairline)] px-5 py-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-[11px] font-semibold tracking-[0.1em] text-[var(--text-muted)] uppercase">
              <span className="mr-1.5 text-[#E10600]" aria-hidden="true">
                /
              </span>
              Race Control Feed
            </h2>
            <span className="telemetry-num rounded-sm border border-[var(--border-hairline)] bg-[var(--bg-control)] px-1.5 py-0.5 text-[10px] text-[var(--text-muted)]">
              {visibleEvents.length} / {events.length}
            </span>
          </div>
          <p className="mt-0.5 text-[11px] text-[var(--text-faint)]">
            Full-session flags, VSC/SC deployments, and steward notices aligned with pace gating
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            aria-pressed={keyOnly}
            onClick={() => setKeyOnly((prev) => !prev)}
            className={`inline-flex h-8 items-center gap-1.5 rounded-sm border px-2.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#E10600] ${
              keyOnly
                ? "border-[var(--border-strong)] bg-[var(--bg-control-active)] text-[var(--text-primary)]"
                : "border-[var(--border-hairline)] bg-[var(--bg-control)] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            }`}
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                keyOnly ? "bg-[#E10600]" : "bg-[var(--text-disabled)]"
              }`}
            />
            <span>{keyOnly ? "Key Events Only" : "All Events"}</span>
          </button>

          <Button
            variant="outline"
            size="sm"
            onClick={() => setExpanded((prev) => !prev)}
            aria-expanded={expanded}
          >
            {expanded ? (
              <>
                <span>Collapse</span>
                <ChevronUp className="h-3.5 w-3.5" />
              </>
            ) : (
              <>
                <span>Expand</span>
                <ChevronDown className="h-3.5 w-3.5" />
              </>
            )}
          </Button>
        </div>
      </div>

      {expanded ? (
        <div>
          <div className="flex flex-wrap items-center gap-2 border-b border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] px-5 py-2.5">
            <label htmlFor="rc-category-filter" className="sr-only">
              Filter race control by category
            </label>
            <select
              id="rc-category-filter"
              aria-label="Filter race control by category"
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              className="h-8 rounded-sm border border-[var(--border-strong)] bg-[var(--bg-control)] px-2.5 text-xs text-[var(--text-primary)] transition-colors hover:border-[var(--border-hover)] focus:outline-none focus-visible:border-[var(--border-focus)]"
            >
              <option value="ALL">All Categories</option>
              {categories.map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </select>

            <label htmlFor="rc-flag-filter" className="sr-only">
              Filter race control by flag
            </label>
            <select
              id="rc-flag-filter"
              aria-label="Filter race control by flag"
              value={flagFilter}
              onChange={(e) => setFlagFilter(e.target.value)}
              className="h-8 rounded-sm border border-[var(--border-strong)] bg-[var(--bg-control)] px-2.5 text-xs text-[var(--text-primary)] transition-colors hover:border-[var(--border-hover)] focus:outline-none focus-visible:border-[var(--border-focus)]"
            >
              <option value="ALL">All Flags</option>
              {flags.map((flg) => (
                <option key={flg} value={flg}>
                  {flg}
                </option>
              ))}
            </select>
          </div>

          {isLoading ? (
            <div className="px-5 py-6 text-xs text-[var(--text-faint)]">
              Loading race control timeline...
            </div>
          ) : visibleEvents.length === 0 ? (
            <div className="px-5 py-6 text-center text-xs text-[var(--text-faint)]">
              No race control events match the active filters.
            </div>
          ) : (
            <div className="max-h-72 overflow-y-auto">
              <table className="w-full border-collapse text-left text-xs">
                <thead className="sticky top-0 bg-[var(--bg-surface-subtle)]">
                  <tr className="border-b border-[var(--border-hairline)] text-[10px] font-semibold tracking-[0.08em] text-[var(--text-faint)] uppercase">
                    <th className="px-5 py-2">UTC</th>
                    <th className="px-3 py-2 text-right">Lap</th>
                    <th className="px-3 py-2">Category</th>
                    <th className="px-3 py-2">Flag</th>
                    <th className="px-3 py-2">Scope</th>
                    <th className="px-5 py-2">Message</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-hairline)]">
                  {visibleEvents.map((ev) => (
                    <tr
                      key={ev.event_hash}
                      className="transition-colors hover:bg-[var(--bg-row-hover)]"
                    >
                      <td className="telemetry-num px-5 py-2 whitespace-nowrap text-[var(--text-faint)]">
                        {formatUtcTimeOnly(ev.recorded_at)}
                      </td>
                      <td className="telemetry-num px-3 py-2 text-right whitespace-nowrap font-medium text-[var(--text-primary)]">
                        {ev.lap_number !== null ? `L${ev.lap_number}` : "-"}
                      </td>
                      <td className="px-3 py-2 whitespace-nowrap text-[var(--text-muted)]">
                        {ev.category ?? "-"}
                      </td>
                      <td className="px-3 py-2 whitespace-nowrap">
                        {ev.flag ? (
                          <Badge
                            variant={getFlagBadgeVariant(ev.flag, ev.category)}
                            className="text-[10px]"
                          >
                            {ev.flag}
                          </Badge>
                        ) : (
                          <span className="text-[var(--text-disabled)]">-</span>
                        )}
                      </td>
                      <td className="px-3 py-2 whitespace-nowrap text-[var(--text-muted)]">
                        {ev.scope ?? "-"}
                        {ev.sector !== null ? (
                          <span className="telemetry-num"> S{ev.sector}</span>
                        ) : (
                          ""
                        )}
                      </td>
                      <td className="px-5 py-2 text-[var(--text-secondary)]">{ev.message}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : null}
    </section>
  );
}
