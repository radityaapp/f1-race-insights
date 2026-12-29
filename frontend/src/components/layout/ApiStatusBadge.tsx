import { Activity, AlertTriangle, Database, WifiOff } from "lucide-react";

import { useApiHealth, useApiReady } from "@/api/queries";
import { Badge } from "@/components/ui/badge";

export function ApiStatusBadge() {
  const healthQuery = useApiHealth();
  const readyQuery = useApiReady();

  const hasHealthData = healthQuery.data !== undefined;
  const hasReadyData = readyQuery.data !== undefined;

  if ((!hasHealthData && healthQuery.isPending) || (!hasReadyData && readyQuery.isPending)) {
    return (
      <Badge variant="secondary" className="gap-1.5" aria-label="Checking API status">
        <Activity className="h-3 w-3 animate-pulse text-sky-400" />
        <span>API Checking</span>
      </Badge>
    );
  }

  if (healthQuery.isError && readyQuery.isError) {
    return (
      <Badge
        variant="destructive"
        className="gap-1.5"
        title="Backend /health and /ready probes are unreachable"
        aria-label="API Offline"
      >
        <WifiOff className="h-3 w-3" />
        <span>API Offline</span>
      </Badge>
    );
  }

  if (hasReadyData) {
    const dbReady = readyQuery.data.status === "ready" && readyQuery.data.checks.database === "ok";
    if (!dbReady) {
      return (
        <Badge
          variant="warning"
          className="gap-1.5"
          title="Backend is reachable, but database readiness probe reported not ready"
          aria-label="API Degraded"
        >
          <AlertTriangle className="h-3 w-3" />
          <span>DB Not Ready</span>
        </Badge>
      );
    }
  }

  if (healthQuery.isError || readyQuery.isError) {
    return (
      <Badge
        variant="warning"
        className="gap-1.5"
        title="One operational health probe failed while the backend remains partially reachable"
        aria-label="API Degraded"
      >
        <AlertTriangle className="h-3 w-3" />
        <span>API Degraded</span>
      </Badge>
    );
  }

  const version = healthQuery.data?.version;

  return (
    <Badge
      variant="success"
      className="gap-1.5"
      title={`Service: ${healthQuery.data?.service ?? "f1-race-insights"} | DB: ok`}
      aria-label="API Ready"
    >
      <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
      <Database className="h-3 w-3" />
      <span>API Ready</span>
      {version ? <span className="telemetry-num text-emerald-200/80">v{version}</span> : null}
    </Badge>
  );
}
