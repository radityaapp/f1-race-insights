import { Clock, Layers, Terminal } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { useSessionSelection } from "@/features/sessions/sessionContextStore";

export interface MilestonePlaceholderProps {
  title: string;
  milestone: string;
  description: string;
  endpoints: readonly string[];
  deliverables: readonly string[];
}

export function MilestonePlaceholder({
  title,
  milestone,
  description,
  endpoints,
  deliverables,
}: MilestonePlaceholderProps) {
  const { selectedSession } = useSessionSelection();

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 space-y-0">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <CardTitle className="text-base">{title}</CardTitle>
              <Badge variant="default">{milestone}</Badge>
            </div>
            <CardDescription>{description}</CardDescription>
          </div>
          {selectedSession ? (
            <Badge variant="secondary" className="telemetry-num">
              Active Session: #{selectedSession.session_key} ({selectedSession.year}{" "}
              {selectedSession.country_name ?? selectedSession.location})
            </Badge>
          ) : null}
        </CardHeader>
        <CardContent className="grid gap-4 md:grid-cols-2">
          <div className="rounded-md border border-[#243042] bg-[#0D1118] p-4">
            <div className="mb-2.5 flex items-center gap-2 text-xs font-semibold text-slate-200">
              <Layers className="h-3.5 w-3.5 text-sky-400" />
              <span>Planned Capabilities</span>
            </div>
            <ul className="space-y-1.5 text-xs text-slate-300">
              {deliverables.map((item) => (
                <li key={item} className="flex items-start gap-2">
                  <span className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-sky-400" />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </div>

          <div className="rounded-md border border-[#243042] bg-[#0D1118] p-4">
            <div className="mb-2.5 flex items-center gap-2 text-xs font-semibold text-slate-200">
              <Terminal className="h-3.5 w-3.5 text-emerald-400" />
              <span>Consumed V1 API Contract</span>
            </div>
            <ul className="space-y-1.5">
              {endpoints.map((endpoint) => (
                <li
                  key={endpoint}
                  className="telemetry-num rounded border border-[#1E293B] bg-[#11161F] px-2.5 py-1.5 text-[11px] text-sky-300"
                >
                  {endpoint}
                </li>
              ))}
            </ul>
            <div className="mt-3 flex items-center gap-1.5 text-[11px] text-slate-400">
              <Clock className="h-3 w-3" />
              <span>Scheduled after Milestone 5 foundation sign-off (see docs/SPEC_V2.md).</span>
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
