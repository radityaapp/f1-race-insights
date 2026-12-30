import { useCallback, useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react";
import { AlertTriangle, CloudDownload, ExternalLink, Loader2, ShieldAlert, X } from "lucide-react";
import { useNavigate } from "react-router-dom";

import { ApiError, type IngestSessionRequest, type IngestionStatus } from "@/api/client";
import { isTerminalIngestionStatus, useIngestionRun, useTriggerIngestion } from "@/api/queries";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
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

const INPUT_CLASS =
  "h-9 w-full rounded-sm border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-faint)] transition-colors hover:border-[var(--border-hover)] focus:outline-none focus-visible:border-[var(--border-focus)]";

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

function renderStatusIndicator(status: IngestionStatus) {
  if (status === "succeeded") {
    return (
      <span
        data-testid="ingestion-status-badge"
        className="inline-flex items-center gap-1.5 rounded-sm border border-[var(--status-positive-border)] bg-[var(--status-positive-bg)] px-2 py-0.5 text-[10px] font-semibold tracking-wider text-[var(--status-positive)] uppercase"
      >
        <span
          className="h-1.5 w-1.5 rounded-full bg-[var(--status-positive-dot)]"
          aria-hidden="true"
        />
        <span>succeeded</span>
      </span>
    );
  }
  if (status === "failed") {
    return (
      <span
        data-testid="ingestion-status-badge"
        className="inline-flex items-center gap-1.5 rounded-sm border border-[var(--status-danger-border)] bg-[var(--status-danger-tint)] px-2 py-0.5 text-[10px] font-semibold tracking-wider text-[var(--status-danger)] uppercase"
      >
        <span className="h-1.5 w-1.5 rounded-full bg-[#E10600]" aria-hidden="true" />
        <span>failed</span>
      </span>
    );
  }
  return (
    <span
      data-testid="ingestion-status-badge"
      className="inline-flex items-center gap-1.5 rounded-sm border border-[var(--border-strong)] bg-[var(--bg-surface-elevated)] px-2 py-0.5 text-[10px] font-semibold tracking-wider text-[var(--text-primary)] uppercase"
    >
      <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[#E10600]" aria-hidden="true" />
      <span>{status}</span>
    </span>
  );
}

function getProgressBarClass(status: IngestionStatus | null): string {
  if (status === "succeeded") {
    return "w-full bg-[var(--status-positive-dot)]";
  }
  if (status === "failed") {
    return "w-full bg-[#E10600]";
  }
  if (status === "running") {
    return "w-2/3 animate-pulse bg-[#E10600]";
  }
  return "w-1/4 animate-pulse bg-[#E10600]";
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
    <div className="fixed inset-0 z-50 flex justify-end bg-[var(--bg-overlay)] backdrop-blur-[2px]">
      <div className="flex-1" onClick={onClose} aria-hidden="true" />
      <aside
        role="dialog"
        aria-modal="true"
        aria-label="Ingest OpenF1 Session"
        className="flex h-full w-full max-w-md flex-col border-t-2 border-l border-[var(--border-hairline)] border-t-[#E10600] bg-[var(--bg-canvas)] text-[var(--text-primary)] shadow-2xl"
      >
        <div className="flex items-start justify-between gap-3 border-b border-[var(--border-hairline)] bg-[var(--bg-surface)] px-5 py-4">
          <div className="min-w-0">
            <div className="text-[10px] font-semibold tracking-[0.12em] text-[var(--text-muted)] uppercase">
              <span className="mr-1.5 text-[#E10600]" aria-hidden="true">
                /
              </span>
              Async Session Loader
            </div>
            <h2 className="font-display mt-0.5 text-lg font-bold tracking-tight text-[var(--text-primary)]">
              OpenF1 Ingestion
            </h2>
            <p className="mt-0.5 text-[11px] text-[var(--text-faint)]">
              Idempotent UPSERT pipeline with rate-limited chunked car_data sync.
            </p>
          </div>
          <Button
            variant="ghost"
            size="icon"
            onClick={onClose}
            aria-label="Close ingestion drawer"
            className="h-8 w-8 shrink-0 text-[var(--text-muted)] hover:bg-[var(--bg-surface-elevated)] hover:text-[var(--text-primary)]"
          >
            <X className="h-4 w-4" />
          </Button>
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto px-5 py-5">
          <form onSubmit={handleSubmit} className="space-y-4" noValidate>
            <div className="space-y-2">
              <span className="block text-[10px] font-semibold tracking-[0.1em] text-[var(--text-faint)] uppercase">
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
                  className="block text-xs font-medium text-[var(--text-secondary)]"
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
                  className={`telemetry-num ${INPUT_CLASS}`}
                />
                <p className="text-[11px] text-[var(--text-faint)]">
                  Re-ingesting an existing session is 100% idempotent with zero duplicate rows.
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                <div className="grid grid-cols-3 gap-2.5">
                  <div className="space-y-1">
                    <label
                      htmlFor="ingest-year"
                      className="block text-xs font-medium text-[var(--text-secondary)]"
                    >
                      Year
                    </label>
                    <input
                      id="ingest-year"
                      type="text"
                      inputMode="numeric"
                      value={yearInput}
                      onChange={(e) => setYearInput(e.target.value)}
                      className={`telemetry-num ${INPUT_CLASS}`}
                    />
                  </div>
                  <div className="col-span-2 space-y-1">
                    <label
                      htmlFor="ingest-session-name"
                      className="block text-xs font-medium text-[var(--text-secondary)]"
                    >
                      Session Name
                    </label>
                    <input
                      id="ingest-session-name"
                      type="text"
                      value={sessionNameInput}
                      onChange={(e) => setSessionNameInput(e.target.value)}
                      placeholder="Race"
                      className={INPUT_CLASS}
                    />
                  </div>
                </div>

                <div className="space-y-1">
                  <label
                    htmlFor="ingest-country"
                    className="block text-xs font-medium text-[var(--text-secondary)]"
                  >
                    Country Name
                  </label>
                  <input
                    id="ingest-country"
                    type="text"
                    value={countryInput}
                    onChange={(e) => setCountryInput(e.target.value)}
                    placeholder="United Arab Emirates"
                    className={INPUT_CLASS}
                  />
                </div>
              </div>
            )}

            <div className="space-y-1.5">
              <label
                htmlFor="ingest-drivers"
                className="block text-xs font-medium text-[var(--text-secondary)]"
              >
                Target Driver Acronyms (optional)
              </label>
              <input
                id="ingest-drivers"
                type="text"
                value={driversInput}
                onChange={(e) => setDriversInput(e.target.value)}
                placeholder="Default: VER, HAD, PIA, NOR, ANT, RUS, HAM, LEC"
                className={`telemetry-num ${INPUT_CLASS}`}
              />
              <p className="text-[11px] text-[var(--text-faint)]">
                Leave blank for top 4 teams. Race control and weather are always ingested full
                session.
              </p>
            </div>

            <label className="flex cursor-pointer items-start gap-2.5 rounded-sm border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3 text-xs transition-colors hover:border-[var(--border-strong)]">
              <input
                type="checkbox"
                checked={includeCarData}
                onChange={(e) => setIncludeCarData(e.target.checked)}
                className="mt-0.5 h-3.5 w-3.5 rounded-sm border-[var(--border-strong)] bg-[var(--bg-control)] accent-[#E10600]"
              />
              <span>
                <span className="font-medium text-[var(--text-primary)]">
                  Include car_data (~3.7 Hz telemetry)
                </span>
                <span className="mt-0.5 block text-[11px] text-[var(--text-faint)]">
                  Chunked in 15-minute windows respecting OpenF1 free-tier limits (3 req/s, 30
                  req/min; ~3.5-4 min for 8 drivers).
                </span>
              </span>
            </label>

            {validationError ? (
              <Alert variant="warning" data-testid="ingestion-validation-error">
                <AlertTriangle className="h-4 w-4" />
                <AlertTitle>Invalid Input</AlertTitle>
                <AlertDescription className="text-[var(--status-warning-body)]">
                  {validationError}
                </AlertDescription>
              </Alert>
            ) : null}

            {submitErrorCopy ? (
              <Alert variant="destructive" data-testid="ingestion-submit-error">
                <ShieldAlert className="h-4 w-4" />
                <AlertTitle>Ingestion Request Rejected ({submitErrorCopy.code})</AlertTitle>
                <AlertDescription className="space-y-1 text-[var(--status-danger-body)]">
                  <p>{submitErrorCopy.message}</p>
                  {submitErrorCopy.requestId ? (
                    <p className="telemetry-num text-[11px] opacity-85">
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
            <section
              aria-label="Ingestion Job Status"
              className="overflow-hidden rounded-sm border border-[var(--border-hairline)] bg-[var(--bg-surface)]"
              data-testid="ingestion-run-card"
            >
              <div className="flex items-center justify-between gap-2 border-b border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] px-4 py-2.5">
                <span className="text-[10px] font-semibold tracking-[0.1em] text-[var(--text-muted)] uppercase">
                  <span className="mr-1.5 text-[#E10600]" aria-hidden="true">
                    /
                  </span>
                  Ingestion Job Status
                </span>
                {effectiveStatus ? renderStatusIndicator(effectiveStatus) : null}
              </div>

              {/* Precision Progress Bar */}
              <div className="h-[2px] w-full bg-[var(--bg-surface-elevated)]" aria-hidden="true">
                <div
                  className={`h-full transition-all duration-300 ${getProgressBarClass(effectiveStatus)}`}
                />
              </div>

              <div className="space-y-3 p-4">
                <div className="divide-y divide-[var(--border-hairline)] rounded-sm border border-[var(--border-hairline)] bg-[var(--bg-control)] text-[11px]">
                  <div className="flex justify-between gap-3 px-3 py-1.5">
                    <span className="text-[var(--text-faint)]">Run ID</span>
                    <span className="telemetry-num truncate font-medium text-[var(--text-primary)]">
                      {activeRunId}
                    </span>
                  </div>
                  <div className="flex justify-between gap-3 px-3 py-1.5">
                    <span className="text-[var(--text-faint)]">Session Key</span>
                    <span className="telemetry-num text-[var(--text-secondary)]">
                      {resolvedSessionKey !== null ? `#${resolvedSessionKey}` : "Resolving..."}
                    </span>
                  </div>
                  {activeRun ? (
                    <>
                      <div className="flex justify-between gap-3 px-3 py-1.5">
                        <span className="text-[var(--text-faint)]">Duration</span>
                        <span className="telemetry-num text-[var(--text-secondary)]">
                          {activeRun.duration_ms !== null
                            ? `${(activeRun.duration_ms / 1000).toFixed(1)}s`
                            : "In progress"}
                        </span>
                      </div>
                      <div className="flex justify-between gap-3 px-3 py-1.5">
                        <span className="text-[var(--text-faint)]">Retries / Rate-Limit Wait</span>
                        <span className="telemetry-num text-[var(--text-secondary)]">
                          {activeRun.retry_count} / {formatInteger(activeRun.rate_limit_wait_ms)} ms
                        </span>
                      </div>
                    </>
                  ) : null}
                </div>

                {rowCountEntries.length > 0 ? (
                  <div className="space-y-1.5">
                    <div className="text-[10px] font-semibold tracking-[0.1em] text-[var(--text-faint)] uppercase">
                      Upserted Row Counts
                    </div>
                    <div className="overflow-hidden rounded-sm border border-[var(--border-hairline)] bg-[var(--bg-control)]">
                      <div className="-mr-px -mb-px grid grid-cols-2">
                        {rowCountEntries.map(([table, count]) => (
                          <div
                            key={table}
                            className="flex items-center justify-between border-r border-b border-[var(--border-hairline)] px-2.5 py-1.5 text-[11px]"
                          >
                            <span className="text-[var(--text-muted)]">{table}</span>
                            <span className="telemetry-num font-semibold text-[var(--text-primary)]">
                              {formatInteger(count)}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                ) : null}

                {activeRun?.status === "failed" ? (
                  <Alert variant="destructive" data-testid="ingestion-run-failed">
                    <ShieldAlert className="h-4 w-4" />
                    <AlertTitle>{activeRun.error_code ?? "INGESTION_FAILED"}</AlertTitle>
                    <AlertDescription className="text-[var(--status-danger-body)]">
                      {activeRun.error_message ?? "Ingestion run failed on the backend."}
                    </AlertDescription>
                  </Alert>
                ) : null}

                {runQuery.isError ? (
                  <Alert variant="warning">
                    <AlertTriangle className="h-4 w-4" />
                    <AlertTitle>Polling Interrupted</AlertTitle>
                    <AlertDescription className="text-[var(--status-warning-body)]">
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
            </section>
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
