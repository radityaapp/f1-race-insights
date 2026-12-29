import { render, screen } from "@testing-library/react";
import { AlertTriangle } from "lucide-react";
import { describe, expect, it } from "vitest";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { HERO_CIRCUIT_ALT, HERO_CIRCUIT_IMAGE_URL } from "@/lib/assets";

describe("Alert layout and Swiss Pit-Wall foundation assets", () => {
  it("uses grid columns instead of absolute icon positioning so icons never overlap AlertTitle", () => {
    render(
      <Alert variant="warning">
        <AlertTriangle data-testid="alert-icon" className="h-4 w-4" />
        <AlertTitle>Data Quality Safeguards</AlertTitle>
        <AlertDescription>Weather dropout records were filtered safely.</AlertDescription>
      </Alert>,
    );

    const alert = screen.getByRole("alert");
    expect(alert.className).toContain("grid");
    expect(alert.className).toContain("has-[>svg]:grid-cols-[1rem_1fr]");
    expect(alert.className).not.toContain("[&>svg]:absolute");
    expect(screen.getByTestId("alert-icon")).toBeInTheDocument();
    expect(screen.getByText("Data Quality Safeguards")).toBeInTheDocument();
    expect(screen.getByText("Weather dropout records were filtered safely.")).toBeInTheDocument();
  });

  it("exports typed self-hosted hero circuit image asset URL", () => {
    expect(typeof HERO_CIRCUIT_IMAGE_URL).toBe("string");
    expect(HERO_CIRCUIT_IMAGE_URL.length).toBeGreaterThan(0);
    expect(HERO_CIRCUIT_ALT.length).toBeGreaterThan(0);
  });
});
