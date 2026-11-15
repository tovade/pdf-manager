import { getStroke } from "perfect-freehand";

import type { Point } from "./geometry";

export type StrokePoint = [number, number, number];

/**
 * Filled outline polygon for a pen stroke. Mouse input has constant pressure (0.5), so the
 * pressure curve is simulated from speed; pens/styluses use their real pressure.
 */
export function penOutline(points: readonly StrokePoint[], width: number): [number, number][] {
  const realPressure = points.some(([, , p]) => p !== 0.5 && p > 0);
  return getStroke(
    points.map(([x, y, p]) => [x, y, p]),
    {
      size: width * 1.6,
      thinning: 0.55,
      smoothing: 0.5,
      streamline: 0.45,
      simulatePressure: !realPressure,
      last: true,
    },
  ).map(([x, y]) => [round(x), round(y)]);
}

const round = (v: number) => Math.round(v * 100) / 100;

/** SVG path for a closed polygon. */
export function polygonPath(points: readonly Point[]): string {
  const [first, ...rest] = points;
  if (!first) return "";
  return `M${first[0]} ${first[1]}${rest.map(([x, y]) => `L${x} ${y}`).join("")}Z`;
}

/** SVG path for an open polyline. */
export function polylinePath(points: readonly (readonly [number, number, ...number[]])[]): string {
  const [first, ...rest] = points;
  if (!first) return "";
  if (!rest.length) return `M${first[0]} ${first[1]}l0.01 0`;
  return `M${first[0]} ${first[1]}${rest.map(([x, y]) => `L${x} ${y}`).join("")}`;
}

/** Drops points closer than `minDist` to the previous kept one (keeps payloads small). */
export function simplify(points: readonly StrokePoint[], minDist: number): StrokePoint[] {
  const out: StrokePoint[] = [];
  for (const p of points) {
    const last = out[out.length - 1];
    if (!last || Math.hypot(p[0] - last[0], p[1] - last[1]) >= minDist) out.push(p);
  }
  const final = points[points.length - 1];
  if (final && out[out.length - 1] !== final) out.push(final);
  return out;
}
