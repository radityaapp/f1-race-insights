import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach } from "vitest";

afterEach(() => {
  cleanup();
});

class MockResizeObserver implements ResizeObserver {
  private readonly callback: ResizeObserverCallback;

  constructor(callback: ResizeObserverCallback) {
    this.callback = callback;
  }

  observe(target: Element): void {
    this.callback(
      [
        {
          target,
          contentRect: target.getBoundingClientRect(),
          borderBoxSize: [],
          contentBoxSize: [],
          devicePixelContentBoxSize: [],
        },
      ],
      this,
    );
  }

  unobserve(): void {}
  disconnect(): void {}
}

if (typeof globalThis.ResizeObserver === "undefined") {
  globalThis.ResizeObserver = MockResizeObserver;
}

if (typeof Element !== "undefined" && !Element.prototype.hasPointerCapture) {
  Element.prototype.hasPointerCapture = () => false;
  Element.prototype.setPointerCapture = () => {};
  Element.prototype.releasePointerCapture = () => {};
}

if (typeof Element !== "undefined" && !Element.prototype.scrollIntoView) {
  Element.prototype.scrollIntoView = () => {};
}

// Provide a minimal 2D text-measurement stub for jsdom so real ECharts SVG render tests
// do not spam "Not implemented: HTMLCanvasElement.prototype.getContext" stderr warnings.
if (typeof HTMLCanvasElement !== "undefined") {
  const measureTextStub = (text: string): TextMetrics =>
    ({
      width: text.length * 7,
      actualBoundingBoxAscent: 9,
      actualBoundingBoxDescent: 3,
      actualBoundingBoxLeft: 0,
      actualBoundingBoxRight: text.length * 7,
      alphabeticBaseline: 0,
      emHeightAscent: 9,
      emHeightDescent: 3,
      fontBoundingBoxAscent: 10,
      fontBoundingBoxDescent: 3,
      hangingBaseline: 8,
      ideographicBaseline: -2,
    }) as TextMetrics;

  const stub2dContext = {
    font: "12px sans-serif",
    measureText: measureTextStub,
  } as unknown as CanvasRenderingContext2D;

  Object.defineProperty(HTMLCanvasElement.prototype, "getContext", {
    configurable: true,
    writable: true,
    value: (contextId: string) => (contextId === "2d" ? stub2dContext : null),
  });
}
