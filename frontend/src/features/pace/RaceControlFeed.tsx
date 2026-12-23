import { useMemo, useState } from "react";
import { ChevronDown, ChevronUp, Flag } from "lucide-react";

import type { RaceControlEvent } from "@/api/client";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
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
    <Card>
      <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-1">
          <CardTitle className="flex items-center gap-2">
            <Flag className="h-4 w-4 text-amber-400" />
            <span>Race Control Feed</span>
            <Badge variant="secondary" className="telemetry-num">
              {visibleEvents.length} / {events.length}
            </Badge>
          </CardTitle>
          <CardDescription>
            Full-session flags, VSC/SC deployments, and steward notices aligned with pace gating
          </CardDescription>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant={keyOnly ? "default" : "secondary"}
            size="sm"
            onClick={() => setKeyOnly((prev) => !prev)}
          >
            {keyOnly ? "Key Events Only" : "All Events"}
          </Button>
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
      </CardHeader>

      {expanded ? (
        <CardContent className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <label htmlFor="rc-category-filter" className="sr-only">
              Filter race control by category
            </label>
            <select
              id="rc-category-filter"
              aria-label="Filter race control by category"
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              className="h-8 rounded-md border border-[#334155] bg-[#161D29] px-2.5 text-xs text-slate-100 focus:ring-2 focus:ring-sky-500/60 focus:outline-none"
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
              className="h-8 rounded-md border border-[#334155] bg-[#161D29] px-2.5 text-xs text-slate-100 focus:ring-2 focus:ring-sky-500/60 focus:outline-none"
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
            <div className="rounded-md border border-[#243042] bg-[#0D1118] px-4 py-5 text-xs text-slate-400">
              Loading race control timeline...
            </div>
          ) : visibleEvents.length === 0 ? (
            <div className="rounded-md border border-[#243042] bg-[#0D1118] px-4 py-5 text-center text-xs text-slate-400">
              No race control events match the active filters.
            </div>
          ) : (
            <div className="max-h-72 overflow-y-auto rounded-md border border-[#243042]">
              <table className="w-full border-collapse text-left text-xs">
                <thead className="sticky top-0 bg-[#0D1118]">
                  <tr className="border-b border-[#243042] text-[11px] font-medium tracking-wider text-slate-400 uppercase">
                    <th className="px-3.5 py-2">UTC</th>
                    <th className="px-3 py-2 text-right">Lap</th>
                    <th className="px-3 py-2">Category</th>
                    <th className="px-3 py-2">Flag</th>
                    <th className="px-3 py-2">Scope</th>
                    <th className="px-3.5 py-2">Message</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1D2738]">
                  {visibleEvents.map((ev) => (
                    <tr key={ev.event_hash} className="hover:bg-[#161D29]/60">
                      <td className="telemetry-num px-3.5 py-2 whitespace-nowrap text-slate-400">
                        {formatUtcTimeOnly(ev.recorded_at)}
                      </td>
                      <td className="telemetry-num px-3 py-2 text-right whitespace-nowrap text-slate-200">
                        {ev.lap_number !== null ? `L${ev.lap_number}` : "-"}
                      </td>
                      <td className="px-3 py-2 whitespace-nowrap text-slate-300">
                        {ev.category ?? "-"}
                      </td>
                      <td className="px-3 py-2 whitespace-nowrap">
                        {ev.flag ? (
                          <Badge variant={getFlagBadgeVariant(ev.flag, ev.category)}>
                            {ev.flag}
                          </Badge>
                        ) : (
                          <span className="text-slate-500">-</span>
                        )}
                      </td>
                      <td className="px-3 py-2 whitespace-nowrap text-slate-400">
                        {ev.scope ?? "-"}
                        {ev.sector !== null ? ` S${ev.sector}` : ""}
                      </td>
                      <td className="px-3.5 py-2 text-slate-200">{ev.message}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      ) : null}
    </Card>
  );
}
