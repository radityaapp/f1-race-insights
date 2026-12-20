import { render, screen } from "@testing-library/react";
import * as echarts from "echarts";
import { afterEach, describe, expect, it, vi } from "vitest";

import { EChartBox } from "@/components/charts/EChartBox";

vi.mock("echarts", () => {
  const mockChart = {
    group: "",
    setOption: vi.fn(),
    resize: vi.fn(),
    dispose: vi.fn(),
    showLoading: vi.fn(),
    hideLoading: vi.fn(),
    isDisposed: vi.fn(() => false),
  };
  return {
    init: vi.fn(() => mockChart),
    connect: vi.fn(),
    __mockChart: mockChart,
  };
});

describe("EChartBox", () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  it("initializes ECharts with pit-wall theme defaults, connects group, and disposes on unmount", () => {
    const { unmount } = render(
      <EChartBox
        ariaLabel="Speed trace chart"
        group="telemetry-workbench"
        height={260}
        option={{ series: [{ type: "line", data: [280, 315] }] }}
      />,
    );

    expect(screen.getByRole("img", { name: "Speed trace chart" })).toBeInTheDocument();
    expect(echarts.init).toHaveBeenCalledTimes(1);
    expect(echarts.connect).toHaveBeenCalledWith("telemetry-workbench");

    const instance = vi.mocked(echarts.init).mock.results[0]?.value as {
      setOption: ReturnType<typeof vi.fn>;
      resize: ReturnType<typeof vi.fn>;
      dispose: ReturnType<typeof vi.fn>;
      group: string;
    };

    expect(instance.group).toBe("telemetry-workbench");
    expect(instance.setOption).toHaveBeenCalledWith(
      expect.objectContaining({
        backgroundColor: "transparent",
        series: [{ type: "line", data: [280, 315] }],
      }),
      { notMerge: true },
    );
    expect(instance.resize).toHaveBeenCalled();

    unmount();
    expect(instance.dispose).toHaveBeenCalledTimes(1);
  });
});
