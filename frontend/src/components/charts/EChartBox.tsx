import { useEffect, useRef } from "react";
import * as echarts from "echarts";
import type { ECharts, EChartsCoreOption } from "echarts";

import { getChartTheme } from "@/lib/f1Theme";
import { cn } from "@/lib/utils";
import { useTheme } from "@/theme/ThemeContext";

export interface EChartBoxProps {
  option: EChartsCoreOption;
  className?: string;
  height?: number | string;
  group?: string;
  loading?: boolean;
  notMerge?: boolean;
  ariaLabel?: string;
  onChartReady?: (instance: ECharts) => void;
}

export function EChartBox({
  option,
  className,
  height = 320,
  group,
  loading = false,
  notMerge = true,
  ariaLabel = "Telemetry chart",
  onChartReady,
}: EChartBoxProps) {
  const { theme } = useTheme();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const instanceRef = useRef<ECharts | null>(null);
  const onChartReadyRef = useRef(onChartReady);
  onChartReadyRef.current = onChartReady;

  useEffect(() => {
    const container = containerRef.current;
    if (!container) {
      return;
    }

    const chart = echarts.init(container, undefined, { renderer: "canvas" });
    instanceRef.current = chart;

    if (group) {
      chart.group = group;
      echarts.connect(group);
    }

    onChartReadyRef.current?.(chart);

    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      observer = new ResizeObserver(() => {
        if (!chart.isDisposed()) {
          chart.resize();
        }
      });
      observer.observe(container);
    }

    const handleWindowResize = () => {
      if (!chart.isDisposed()) {
        chart.resize();
      }
    };
    window.addEventListener("resize", handleWindowResize);

    return () => {
      window.removeEventListener("resize", handleWindowResize);
      observer?.disconnect();
      if (!chart.isDisposed()) {
        chart.dispose();
      }
      instanceRef.current = null;
    };
  }, [group]);

  useEffect(() => {
    const chart = instanceRef.current;
    if (!chart || chart.isDisposed()) {
      return;
    }

    const chartTheme = getChartTheme(theme);
    const mergedOption: EChartsCoreOption = {
      backgroundColor: chartTheme.backgroundColor,
      color: [...chartTheme.seriesPalette],
      textStyle: chartTheme.textStyle,
      ...option,
    };

    chart.setOption(mergedOption, { notMerge });
  }, [option, notMerge, theme]);

  useEffect(() => {
    const chart = instanceRef.current;
    if (!chart || chart.isDisposed()) {
      return;
    }
    const chartTheme = getChartTheme(theme);
    if (loading) {
      chart.showLoading("default", {
        text: "Loading telemetry...",
        color: "#E10600",
        textColor: chartTheme.textPrimary,
        maskColor: chartTheme.loadingMaskBg,
      });
    } else {
      chart.hideLoading();
    }
  }, [loading, theme]);

  return (
    <div
      ref={containerRef}
      role="img"
      aria-label={ariaLabel}
      style={{ height: typeof height === "number" ? `${height}px` : height }}
      className={cn("w-full overflow-hidden", className)}
    />
  );
}
