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
      className="rounded-sm border border-[#222227] bg-[#111114]"
    >
      <div className="flex flex-col gap-3 border-b border-[#222227] px-5 py-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-[11px] font-semibold tracking-[0.1em] text-[#A1A1AA] uppercase">
              <span className="mr-1.5 text-[#E10600]" aria-hidden="true">
                /
              </span>
              Race Control Feed
            </h2>
            <span className="telemetry-num rounded-sm border border-[#222227] bg-[#09090B] px-1.5 py-0.5 text-[10px] text-[#A1A1AA]">
              {visibleEvents.length} / {events.length}
            </span>
          </div>
          <p className="mt-0.5 text-[11px] text-[#71717A]">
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
                ? "border-[#2E2E35] bg-[#18181C] text-[#F4F4F5]"
                : "border-[#222227] bg-[#09090B] text-[#A1A1AA] hover:text-[#F4F4F5]"
            }`}
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${keyOnly ? "bg-[#E10600]" : "bg-[#52525B]"}`}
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
          <div className="flex flex-wrap items-center gap-2 border-b border-[#222227] bg-[#0D0D10] px-5 py-2.5">
            <label htmlFor="rc-category-filter" className="sr-only">
              Filter race control by category
            </label>
            <select
              id="rc-category-filter"
              aria-label="Filter race control by category"
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              className="h-8 rounded-sm border border-[#2E2E35] bg-[#09090B] px-2.5 text-xs text-[#F4F4F5] transition-colors hover:border-[#3F3F46] focus:outline-none focus-visible:border-[#71717A]"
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
              className="h-8 rounded-sm border border-[#2E2E35] bg-[#09090B] px-2.5 text-xs text-[#F4F4F5] transition-colors hover:border-[#3F3F46] focus:outline-none focus-visible:border-[#71717A]"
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
            <div className="px-5 py-6 text-xs text-[#71717A]">Loading race control timeline...</div>
          ) : visibleEvents.length === 0 ? (
            <div className="px-5 py-6 text-center text-xs text-[#71717A]">
              No race control events match the active filters.
            </div>
          ) : (
            <div className="max-h-72 overflow-y-auto">
              <table className="w-full border-collapse text-left text-xs">
                <thead className="sticky top-0 bg-[#0D0D10]">
                  <tr className="border-b border-[#222227] text-[10px] font-semibold tracking-[0.08em] text-[#71717A] uppercase">
                    <th className="px-5 py-2">UTC</th>
                    <th className="px-3 py-2 text-right">Lap</th>
                    <th className="px-3 py-2">Category</th>
                    <th className="px-3 py-2">Flag</th>
                    <th className="px-3 py-2">Scope</th>
                    <th className="px-5 py-2">Message</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#222227]">
                  {visibleEvents.map((ev) => (
                    <tr key={ev.event_hash} className="transition-colors hover:bg-[#18181C]/70">
                      <td className="telemetry-num px-5 py-2 whitespace-nowrap text-[#71717A]">
                        {formatUtcTimeOnly(ev.recorded_at)}
                      </td>
                      <td className="telemetry-num px-3 py-2 text-right whitespace-nowrap font-medium text-[#F4F4F5]">
                        {ev.lap_number !== null ? `L${ev.lap_number}` : "-"}
                      </td>
                      <td className="px-3 py-2 whitespace-nowrap text-[#A1A1AA]">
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
                          <span className="text-[#52525B]">-</span>
                        )}
                      </td>
                      <td className="px-3 py-2 whitespace-nowrap text-[#A1A1AA]">
                        {ev.scope ?? "-"}
                        {ev.sector !== null ? (
                          <span className="telemetry-num"> S{ev.sector}</span>
                        ) : (
                          ""
                        )}
                      </td>
                      <td className="px-5 py-2 text-[#D4D4D8]">{ev.message}</td>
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
