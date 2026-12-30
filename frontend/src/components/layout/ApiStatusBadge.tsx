import { useApiHealth, useApiReady } from "@/api/queries";
import { cn } from "@/lib/utils";

type OperationalTone = "checking" | "ready" | "degraded" | "offline";

const TONE_DOT_CLASS: Record<OperationalTone, string> = {
  checking: "bg-[var(--text-muted)] animate-pulse",
  ready: "bg-[var(--status-positive-dot)]",
  degraded: "bg-[var(--status-warning-dot)]",
  offline: "bg-[var(--status-danger-dot)]",
};

const TONE_TEXT_CLASS: Record<OperationalTone, string> = {
  checking: "text-[var(--text-muted)]",
  ready: "text-[var(--text-muted)]",
  degraded: "text-[var(--status-warning)]",
  offline: "text-[var(--status-danger)]",
};

export function ApiStatusBadge() {
  const healthQuery = useApiHealth();
  const readyQuery = useApiReady();

  const hasHealthData = healthQuery.data !== undefined;
  const hasReadyData = readyQuery.data !== undefined;
  const serviceName = healthQuery.data?.service ?? "f1-race-insights";
  const versionLabel = healthQuery.data?.version ? ` v${healthQuery.data.version}` : "";

  let tone: OperationalTone = "ready";
  let label = "API READY";
  let ariaLabel = "API Ready";
  let title = `Service: ${serviceName}${versionLabel} | DB: ok`;

  if ((!hasHealthData && healthQuery.isPending) || (!hasReadyData && readyQuery.isPending)) {
    tone = "checking";
    label = "CHECKING";
    ariaLabel = "Checking API status";
    title = "Checking backend /health and /ready probes";
  } else if (healthQuery.isError && readyQuery.isError) {
    tone = "offline";
    label = "OFFLINE";
    ariaLabel = "API Offline";
    title = "Backend /health and /ready probes are unreachable";
  } else if (
    hasReadyData &&
    (readyQuery.data.status !== "ready" || readyQuery.data.checks.database !== "ok")
  ) {
    tone = "degraded";
    label = "DEGRADED";
    ariaLabel = "API Degraded";
    title = `Service: ${serviceName}${versionLabel} | DB: not ready (${readyQuery.data.checks.database})`;
  } else if (healthQuery.isError || readyQuery.isError) {
    tone = "degraded";
    label = "DEGRADED";
    ariaLabel = "API Degraded";
    title = `Service: ${serviceName}${versionLabel} | One operational health probe failed`;
  }

  return (
    <span
      role="status"
      aria-label={ariaLabel}
      title={title}
      data-status={tone}
      className={cn(
        "inline-flex h-8 shrink-0 items-center gap-2 rounded-sm border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 text-[10px] font-semibold tracking-[0.06em] uppercase select-none",
        TONE_TEXT_CLASS[tone],
      )}
    >
      <span className={cn("h-1.5 w-1.5 shrink-0 rounded-full", TONE_DOT_CLASS[tone])} />
      <span>{label}</span>
    </span>
  );
}
