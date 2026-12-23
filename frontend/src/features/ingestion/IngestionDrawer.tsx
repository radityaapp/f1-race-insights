import { useCallback, useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  CloudDownload,
  ExternalLink,
  Loader2,
  ShieldAlert,
  X,
} from "lucide-react";
import { useNavigate } from "react-router-dom";

import { ApiError, type IngestSessionRequest, type IngestionStatus } from "@/api/client";
import { isTerminalIngestionStatus, useIngestionRun, useTriggerIngestion } from "@/api/queries";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  IngestionDrawerContext,
  type IngestionDrawerContextValue,
} from "@/features/ingestion/ingestionDrawerStore";
import { useSessionSelection } from "@/features/sessions/sessionContextStore";
import { formatInteger } from "@/lib/utils";

type LookupMode = "session_key" | "event_lookup";

interface ValidationResult {
  readonly error: string | null;
  readonly payload: IngestSessionRequest | null;
}

function validateIngestionForm(params: {
  lookupMode: LookupMode;
  sessionKeyInput: string;
  yearInput: string;
  countryInput: string;
  sessionNameInput: string;
  driversInput: string;
  includeCarData: boolean;
}): ValidationResult {
  const rawDrivers = params.driversInput
    .split(",")
    .map((part) => part.trim().toUpperCase())
    .filter((part) => part.length > 0);

  for (const code of rawDrivers) {
    if (!/^[A-Z0-9]{2,6}$/.test(code)) {
      return {
        error: `Invalid driver code "${code}". Use comma-separated acronyms such as VER, NOR, HAM.`,
        payload: null,
      };
    }
  }

  const drivers = rawDrivers.length > 0 ? [...new Set(rawDrivers)] : null;

  if (params.lookupMode === "session_key") {
    const trimmed = params.sessionKeyInput.trim();
    if (!trimmed) {
      return { error: "Enter a positive numeric OpenF1 session_key.", payload: null };
    }
    const parsedKey = Number.parseInt(trimmed, 10);
    if (!Number.isInteger(parsedKey) || parsedKey < 1 || String(parsedKey) !== trimmed) {
      return {
        error: "Session key must be a positive integer (for example 11436).",
        payload: null,
      };
    }
    return {
      error: null,
      payload: {
        session_key: parsedKey,
        year: null,
        country_name: null,
        session_name: null,
        drivers,
        include_car_data: params.includeCarData,
      },
    };
  }

  const trimmedYear = params.yearInput.trim();
  const parsedYear = Number.parseInt(trimmedYear, 10);
  if (!Number.isInteger(parsedYear) || parsedYear < 2023 || parsedYear > 2100) {
    return { error: "Season year must be an integer between 2023 and 2100.", payload: null };
  }
  const country = params.countryInput.trim();
  if (country.length === 0) {
    return { error: "Country name is required for event lookup.", payload: null };
  }
  const sessionName = params.sessionNameInput.trim();
  if (sessionName.length === 0) {
    return { error: "Session name is required (for example Race).", payload: null };
  }

  return {
    error: null,
    payload: {
      session_key: null,
      year: parsedYear,
      country_name: country,
      session_name: sessionName,
      drivers,
      include_car_data: params.includeCarData,
    },
  };
}

function getStatusBadge(status: IngestionStatus) {
  if (status === "succeeded") {
    return (
      <Badge variant="success" className="gap-1 uppercase" data-testid="ingestion-status-badge">
        <CheckCircle2 className="h-3 w-3" />
        <span>succeeded</span>
      </Badge>
    );
  }
  if (status === "failed") {
    return (
      <Badge variant="destructive" className="gap-1 uppercase" data-testid="ingestion-status-badge">
        <AlertTriangle className="h-3 w-3" />
        <span>failed</span>
      </Badge>
    );
  }
  return (
    <Badge variant="default" className="gap-1 uppercase" data-testid="ingestion-status-badge">
      <Loader2 className="h-3 w-3 animate-spin" />
      <span>{status}</span>
    </Badge>
  );
}

export interface IngestionDrawerProps {
  readonly isOpen: boolean;
  readonly onClose: () => void;
  readonly pollIntervalMs?: number;
}

export function IngestionDrawer({ isOpen, onClose, pollIntervalMs = 2_000 }: IngestionDrawerProps) {
  const navigate = useNavigate();
  const { setSelectedSessionKey } = useSessionSelection();
  const triggerMutation = useTriggerIngestion();

  const [lookupMode, setLookupMode] = useState<LookupMode>("session_key");
  const [sessionKeyInput, setSessionKeyInput] = useState("");
  const [yearInput, setYearInput] = useState("2026");
  const [countryInput, setCountryInput] = useState("United Arab Emirates");
  const [sessionNameInput, setSessionNameInput] = useState("Race");
  const [driversInput, setDriversInput] = useState("");
  const [includeCarData, setIncludeCarData] = useState(true);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [activeRunId, setActiveRunId] = useState<string | null>(null);

  const runQuery = useIngestionRun(activeRunId, pollIntervalMs);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) {
    return null;
  }

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const checked = validateIngestionForm({
      lookupMode,
      sessionKeyInput,
      yearInput,
      countryInput,
      sessionNameInput,
      driversInput,
      includeCarData,
    });
    if (checked.error || !checked.payload) {
      setValidationError(checked.error);
      return;
    }

    setValidationError(null);
    triggerMutation.reset();
    triggerMutation.mutate(checked.payload, {
      onSuccess: (accepted) => {
        setActiveRunId(accepted.run_id);
      },
    });
  };

  const activeRun = runQuery.data;
  const effectiveStatus: IngestionStatus | null =
    activeRun?.status ?? triggerMutation.data?.status ?? null;
  const resolvedSessionKey = activeRun?.session_key ?? triggerMutation.data?.session_key ?? null;
  const isPolling =
    activeRunId !== null && !isTerminalIngestionStatus(effectiveStatus ?? undefined);
  const rowCountEntries = activeRun ? Object.entries(activeRun.row_counts) : [];

  const submitErrorCopy =
    triggerMutation.error instanceof ApiError
      ? {
          code: triggerMutation.error.code,
          message: triggerMutation.error.message,
          requestId: triggerMutation.error.requestId,
        }
      : triggerMutation.error instanceof Error
        ? { code: "REQUEST_ERROR", message: triggerMutation.error.message, requestId: null }
        : null;

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/70 backdrop-blur-xs">
      <div className="flex-1" onClick={onClose} aria-hidden="true" />
      <aside
        role="dialog"
        aria-modal="true"
        aria-label="Ingest OpenF1 Session"
        className="flex h-full w-full max-w-md flex-col border-l border-[#243042] bg-[#0D1118] text-slate-100 shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-[#243042] px-5 py-4">
          <div className="flex items-center gap-2.5">
            <CloudDownload className="h-4 w-4 text-sky-400" />
            <div>
              <h2 className="text-sm font-semibold text-white">Async OpenF1 Ingestion</h2>
              <p className="text-[11px] text-slate-400">
                Idempotent UPSERT run via POST /api/v1/ingest/sessions (202 Accepted)
              </p>
            </div>
          </div>
          <Button variant="ghost" size="icon" onClick={onClose} aria-label="Close ingestion drawer">
            <X className="h-4 w-4" />
          </Button>
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto px-5 py-4">
          <form onSubmit={handleSubmit} className="space-y-4" noValidate>
            <div className="space-y-2">
              <span className="text-[11px] font-medium tracking-wider text-slate-400 uppercase">
                Session Lookup Mode
              </span>
              <Tabs
                value={lookupMode}
                onValueChange={(val) => {
                  if (val === "session_key" || val === "event_lookup") {
                    setLookupMode(val);
                    setValidationError(null);
                  }
                }}
              >
                <TabsList className="w-full">
                  <TabsTrigger value="session_key" className="flex-1">
                    By Session Key
                  </TabsTrigger>
                  <TabsTrigger value="event_lookup" className="flex-1">
                    By Event Lookup
                  </TabsTrigger>
                </TabsList>
              </Tabs>
            </div>

            {lookupMode === "session_key" ? (
              <div className="space-y-1.5">
                <label
                  htmlFor="ingest-session-key"
                  className="block text-xs font-medium text-slate-200"
                >
                  OpenF1 Session Key
                </label>
                <input
                  id="ingest-session-key"
                  type="text"
                  inputMode="numeric"
                  placeholder="e.g. 11436"
                  value={sessionKeyInput}
                  onChange={(e) => setSessionKeyInput(e.target.value)}
                  className="telemetry-num h-9 w-full rounded-md border border-[#334155] bg-[#161D29] px-3 text-xs text-white placeholder:text-slate-500 focus:ring-2 focus:ring-sky-500/60 focus:outline-none"
                />
                <p className="text-[11px] text-slate-400">
                  Re-ingesting an existing session is 100% idempotent (zero duplicate rows).
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                <div className="grid grid-cols-3 gap-2.5">
                  <div className="space-y-1">
                    <label
                      htmlFor="ingest-year"
                      className="block text-xs font-medium text-slate-200"
                    >
                      Year
                    </label>
                    <input
                      id="ingest-year"
                      type="text"
                      inputMode="numeric"
                      value={yearInput}
                      onChange={(e) => setYearInput(e.target.value)}
                      className="telemetry-num h-9 w-full rounded-md border border-[#334155] bg-[#161D29] px-2.5 text-xs text-white focus:ring-2 focus:ring-sky-500/60 focus:outline-none"
                    />
                  </div>
                  <div className="col-span-2 space-y-1">
                    <label
                      htmlFor="ingest-session-name"
                      className="block text-xs font-medium text-slate-200"
                    >
                      Session Name
                    </label>
                    <input
                      id="ingest-session-name"
                      type="text"
                      value={sessionNameInput}
                      onChange={(e) => setSessionNameInput(e.target.value)}
                      placeholder="Race"
                      className="h-9 w-full rounded-md border border-[#334155] bg-[#161D29] px-2.5 text-xs text-white focus:ring-2 focus:ring-sky-500/60 focus:outline-none"
                    />
                  </div>
                </div>

                <div className="space-y-1">
                  <label
                    htmlFor="ingest-country"
                    className="block text-xs font-medium text-slate-200"
                  >
                    Country Name
                  </label>
                  <input
                    id="ingest-country"
                    type="text"
                    value={countryInput}
                    onChange={(e) => setCountryInput(e.target.value)}
                    placeholder="United Arab Emirates"
                    className="h-9 w-full rounded-md border border-[#334155] bg-[#161D29] px-3 text-xs text-white focus:ring-2 focus:ring-sky-500/60 focus:outline-none"
                  />
                </div>
              </div>
            )}

            <div className="space-y-1.5">
              <label htmlFor="ingest-drivers" className="block text-xs font-medium text-slate-200">
                Target Driver Acronyms (optional)
              </label>
              <input
                id="ingest-drivers"
                type="text"
                value={driversInput}
                onChange={(e) => setDriversInput(e.target.value)}
                placeholder="Default: VER, HAD, PIA, NOR, ANT, RUS, HAM, LEC"
                className="telemetry-num h-9 w-full rounded-md border border-[#334155] bg-[#161D29] px-3 text-xs text-white placeholder:text-slate-500 focus:ring-2 focus:ring-sky-500/60 focus:outline-none"
              />
              <p className="text-[11px] text-slate-400">
                Leave blank for top 4 teams. Race control and weather are always ingested full
                session.
              </p>
            </div>

            <label className="flex cursor-pointer items-start gap-2.5 rounded-md border border-[#243042] bg-[#11161F] p-3 text-xs">
              <input
                type="checkbox"
                checked={includeCarData}
                onChange={(e) => setIncludeCarData(e.target.checked)}
                className="mt-0.5 h-3.5 w-3.5 rounded border-[#334155] bg-[#161D29] accent-sky-500"
              />
              <span>
                <span className="font-medium text-slate-200">
                  Include car_data (~3.7 Hz telemetry)
                </span>
                <span className="mt-0.5 block text-[11px] text-slate-400">
                  Chunked in 15-minute windows respecting OpenF1 free-tier limits (3 req/s, 30
                  req/min; ~3.5-4 min for 8 drivers).
                </span>
              </span>
            </label>

            {validationError ? (
              <Alert variant="warning" data-testid="ingestion-validation-error">
                <AlertTriangle className="h-4 w-4" />
                <AlertTitle>Invalid Input</AlertTitle>
                <AlertDescription>{validationError}</AlertDescription>
              </Alert>
            ) : null}

            {submitErrorCopy ? (
              <Alert variant="destructive" data-testid="ingestion-submit-error">
                <ShieldAlert className="h-4 w-4" />
                <AlertTitle>Ingestion Request Rejected ({submitErrorCopy.code})</AlertTitle>
                <AlertDescription className="space-y-1">
                  <p>{submitErrorCopy.message}</p>
                  {submitErrorCopy.requestId ? (
                    <p className="telemetry-num text-[11px] text-red-200/80">
                      Request ID: {submitErrorCopy.requestId}
                    </p>
                  ) : null}
                </AlertDescription>
              </Alert>
            ) : null}

            <Button
              type="submit"
              className="w-full"
              disabled={triggerMutation.isPending || isPolling}
            >
              {triggerMutation.isPending ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  <span>Queueing Ingestion...</span>
                </>
              ) : isPolling ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  <span>Ingestion Running...</span>
                </>
              ) : (
                <>
                  <CloudDownload className="h-3.5 w-3.5" />
                  <span>Start Async Ingestion</span>
                </>
              )}
            </Button>
          </form>

          {/* Live Run Polling Status */}
          {activeRunId ? (
            <div
              className="space-y-3 rounded-lg border border-[#243042] bg-[#11161F] p-4"
              data-testid="ingestion-run-card"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-white">Ingestion Run Status</span>
                {effectiveStatus ? getStatusBadge(effectiveStatus) : null}
              </div>

              <div className="telemetry-num space-y-1 text-[11px] text-slate-300">
                <div className="flex justify-between gap-2">
                  <span className="text-slate-400">Run ID</span>
                  <span className="truncate font-medium text-slate-200">{activeRunId}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-400">Session Key</span>
                  <span>
                    {resolvedSessionKey !== null ? `#${resolvedSessionKey}` : "Resolving..."}
                  </span>
                </div>
                {activeRun ? (
                  <>
                    <div className="flex justify-between gap-2">
                      <span className="text-slate-400">Duration</span>
                      <span>
                        {activeRun.duration_ms !== null
                          ? `${(activeRun.duration_ms / 1000).toFixed(1)}s`
                          : "In progress"}
                      </span>
                    </div>
                    <div className="flex justify-between gap-2">
                      <span className="text-slate-400">Retries / Rate-Limit Wait</span>
                      <span>
                        {activeRun.retry_count} / {formatInteger(activeRun.rate_limit_wait_ms)} ms
                      </span>
                    </div>
                  </>
                ) : null}
              </div>

              {rowCountEntries.length > 0 ? (
                <div className="space-y-1.5 border-t border-[#243042] pt-2.5">
                  <div className="text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
                    Upserted Row Counts
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    {rowCountEntries.map(([table, count]) => (
                      <div
                        key={table}
                        className="flex items-center justify-between rounded border border-[#1E293B] bg-[#0D1118] px-2.5 py-1 text-[11px]"
                      >
                        <span className="text-slate-400">{table}</span>
                        <span className="telemetry-num font-semibold text-slate-100">
                          {formatInteger(count)}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              ) : null}

              {activeRun?.status === "failed" ? (
                <Alert variant="destructive" data-testid="ingestion-run-failed">
                  <ShieldAlert className="h-4 w-4" />
                  <AlertTitle>{activeRun.error_code ?? "INGESTION_FAILED"}</AlertTitle>
                  <AlertDescription>
                    {activeRun.error_message ?? "Ingestion run failed on the backend."}
                  </AlertDescription>
                </Alert>
              ) : null}

              {runQuery.isError ? (
                <Alert variant="warning">
                  <AlertTriangle className="h-4 w-4" />
                  <AlertTitle>Polling Interrupted</AlertTitle>
                  <AlertDescription>
                    Unable to refresh run status right now. The backend job may still be running.
                  </AlertDescription>
                </Alert>
              ) : null}

              {activeRun?.status === "succeeded" && resolvedSessionKey !== null ? (
                <Button
                  className="w-full"
                  onClick={() => {
                    setSelectedSessionKey(resolvedSessionKey);
                    onClose();
                    navigate(`/?session=${resolvedSessionKey}`);
                  }}
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  <span>Open Session #{resolvedSessionKey}</span>
                </Button>
              ) : null}
            </div>
          ) : null}
        </div>
      </aside>
    </div>
  );
}

export function IngestionDrawerProvider({ children }: { children: ReactNode }) {
  const [isOpen, setIsOpen] = useState(false);

  const openDrawer = useCallback(() => setIsOpen(true), []);
  const closeDrawer = useCallback(() => setIsOpen(false), []);

  const value = useMemo<IngestionDrawerContextValue>(
    () => ({ isOpen, openDrawer, closeDrawer }),
    [isOpen, openDrawer, closeDrawer],
  );

  return (
    <IngestionDrawerContext.Provider value={value}>
      {children}
      <IngestionDrawer isOpen={isOpen} onClose={closeDrawer} />
    </IngestionDrawerContext.Provider>
  );
}
