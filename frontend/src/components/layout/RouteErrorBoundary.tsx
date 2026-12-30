import { Component, type ErrorInfo, type ReactNode } from "react";
import { AlertTriangle, RefreshCw, RotateCcw } from "lucide-react";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

export interface RouteErrorBoundaryProps {
  readonly resetKey: string;
  readonly routeLabel?: string;
  readonly onError?: (error: Error, info: ErrorInfo) => void;
  readonly onReload?: () => void;
  readonly children: ReactNode;
}

interface RouteErrorBoundaryState {
  readonly hasError: boolean;
  readonly error: Error | null;
  readonly retryCount: number;
}

export class RouteErrorBoundary extends Component<
  RouteErrorBoundaryProps,
  RouteErrorBoundaryState
> {
  override state: RouteErrorBoundaryState = {
    hasError: false,
    error: null,
    retryCount: 0,
  };

  static getDerivedStateFromError(error: Error): Partial<RouteErrorBoundaryState> {
    return {
      hasError: true,
      error,
    };
  }

  override componentDidCatch(error: Error, errorInfo: ErrorInfo): void {
    this.props.onError?.(error, errorInfo);
  }

  override componentDidUpdate(prevProps: RouteErrorBoundaryProps): void {
    if (this.state.hasError && prevProps.resetKey !== this.props.resetKey) {
      this.setState({
        hasError: false,
        error: null,
      });
    }
  }

  private readonly handleRetry = () => {
    this.setState((prev) => ({
      hasError: false,
      error: null,
      retryCount: prev.retryCount + 1,
    }));
  };

  private readonly handleReload = () => {
    if (this.props.onReload) {
      this.props.onReload();
      return;
    }
    if (typeof window !== "undefined") {
      window.location.reload();
    }
  };

  override render(): ReactNode {
    if (!this.state.hasError) {
      return (
        <div key={this.state.retryCount} className="contents">
          {this.props.children}
        </div>
      );
    }

    const errorName = this.state.error?.name || "RenderError";
    const errorMessage =
      this.state.error?.message || "An unexpected error occurred while rendering this view.";
    const routeLabel = this.props.routeLabel ?? this.props.resetKey;

    return (
      <Card
        data-testid="route-error-boundary"
        className="border-[var(--border-strong)] border-t-2 border-t-[#E10600] bg-[var(--bg-surface)]"
        role="alert"
      >
        <CardHeader className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle className="flex items-center gap-2 text-base text-[var(--text-primary)]">
              <AlertTriangle className="h-4 w-4 text-[#E10600]" />
              <span>Workbench View Render Error</span>
            </CardTitle>
            <CardDescription className="text-[var(--text-muted)]">
              The active view encountered a runtime rendering error. Navigation and session controls
              remain active so you can switch tabs or retry.
            </CardDescription>
          </div>
          <Badge variant="destructive" className="telemetry-num w-fit">
            Route: {routeLabel}
          </Badge>
        </CardHeader>

        <CardContent className="space-y-4">
          <Alert variant="destructive">
            <AlertTriangle className="h-4 w-4" />
            <AlertTitle>{errorName}</AlertTitle>
            <AlertDescription>
              <p className="telemetry-num break-words text-xs text-[var(--status-danger-body)]">
                {errorMessage}
              </p>
            </AlertDescription>
          </Alert>

          <div className="flex flex-wrap items-center gap-2">
            <Button variant="default" size="sm" onClick={this.handleRetry}>
              <RotateCcw className="h-3.5 w-3.5" />
              <span>Retry</span>
            </Button>
            <Button variant="outline" size="sm" onClick={this.handleReload}>
              <RefreshCw className="h-3.5 w-3.5" />
              <span>Reload</span>
            </Button>
          </div>
        </CardContent>
      </Card>
    );
  }
}
