import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { RouteErrorBoundary } from "@/components/layout/RouteErrorBoundary";

function BoomView({
  shouldThrow,
  throwFlag,
}: {
  readonly shouldThrow?: boolean;
  readonly throwFlag?: { current: boolean };
}) {
  const activeThrow = throwFlag ? throwFlag.current : Boolean(shouldThrow);
  if (activeThrow) {
    throw new TypeError("Cannot read properties of undefined (reading 'coord')");
  }
  return <div data-testid="healthy-view">Telemetry panels rendered cleanly</div>;
}

describe("RouteErrorBoundary", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("catches child render errors while keeping surrounding shell intact, supports Retry and Reload", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const onReload = vi.fn();
    const onError = vi.fn();
    const user = userEvent.setup();
    const throwFlag = { current: true };

    render(
      <div>
        <header data-testid="top-navbar">f1-race-insights Navbar</header>
        <RouteErrorBoundary
          resetKey="/telemetry?session=11436"
          routeLabel="Telemetry (/telemetry)"
          onError={onError}
          onReload={onReload}
        >
          <BoomView throwFlag={throwFlag} />
        </RouteErrorBoundary>
      </div>,
    );

    expect(screen.getByTestId("top-navbar")).toBeInTheDocument();
    expect(screen.getByTestId("route-error-boundary")).toBeInTheDocument();
    expect(screen.getByText("Workbench View Render Error")).toBeInTheDocument();
    expect(screen.getByText("Route: Telemetry (/telemetry)")).toBeInTheDocument();
    expect(screen.getByText("TypeError")).toBeInTheDocument();
    expect(
      screen.getByText("Cannot read properties of undefined (reading 'coord')"),
    ).toBeInTheDocument();
    expect(onError).toHaveBeenCalledTimes(1);

    // Clicking Reload triggers onReload
    await user.click(screen.getByRole("button", { name: /Reload/i }));
    expect(onReload).toHaveBeenCalledTimes(1);

    // Clear failure condition and click Retry -> boundary remounts child cleanly
    throwFlag.current = false;
    await user.click(screen.getByRole("button", { name: /Retry/i }));

    expect(screen.queryByTestId("route-error-boundary")).not.toBeInTheDocument();
    expect(screen.getByTestId("healthy-view")).toBeInTheDocument();
  });

  it("automatically resets when resetKey changes during route or session navigation", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});

    const { rerender } = render(
      <RouteErrorBoundary resetKey="/telemetry?session=11436" routeLabel="Telemetry (/telemetry)">
        <BoomView shouldThrow={true} />
      </RouteErrorBoundary>,
    );

    expect(screen.getByTestId("route-error-boundary")).toBeInTheDocument();

    rerender(
      <RouteErrorBoundary resetKey="/pace?session=11436" routeLabel="Pace & Anomalies (/pace)">
        <BoomView shouldThrow={false} />
      </RouteErrorBoundary>,
    );

    expect(screen.queryByTestId("route-error-boundary")).not.toBeInTheDocument();
    expect(screen.getByTestId("healthy-view")).toBeInTheDocument();
  });
});
