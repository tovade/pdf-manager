import { memo } from "react";

import type { AnnotationPayload } from "@/lib/api";

import { polygonPath, polylinePath } from "./freehand";
import { arrowHead, userToDisplay, type PageBox } from "./geometry";
import { HIGHLIGHTER_OPACITY, type PayloadOf } from "./shapes";
import { baselineOffset, TEXT_FONT_FAMILY, TEXT_PADDING } from "./text-layout";

/** Draws a non-text annotation in user space (inside the user→display transform group). */
export const UserSpaceShape = memo(function UserSpaceShape({ payload }: { payload: AnnotationPayload }) {
  switch (payload.kind) {
    case "pen":
      return payload.outline?.length ? (
        <path d={polygonPath(payload.outline)} fill={payload.color} />
      ) : (
        <path
          d={polylinePath(payload.points)}
          fill="none"
          stroke={payload.color}
          strokeWidth={payload.width}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      );
    case "highlighter":
      return (
        <path
          d={polylinePath(payload.points)}
          fill="none"
          stroke={payload.color}
          strokeWidth={payload.width}
          strokeLinecap="round"
          strokeLinejoin="round"
          opacity={HIGHLIGHTER_OPACITY}
          style={{ mixBlendMode: "multiply" }}
        />
      );
    case "rect":
      return (
        <rect
          x={payload.x}
          y={payload.y}
          width={payload.width}
          height={payload.height}
          fill={payload.fill ?? "none"}
          stroke={payload.stroke}
          strokeWidth={payload.strokeWidth}
          strokeLinejoin="miter"
        />
      );
    case "ellipse":
      return (
        <ellipse
          cx={payload.x + payload.width / 2}
          cy={payload.y + payload.height / 2}
          rx={payload.width / 2}
          ry={payload.height / 2}
          fill={payload.fill ?? "none"}
          stroke={payload.stroke}
          strokeWidth={payload.strokeWidth}
        />
      );
    case "line":
      return (
        <line
          x1={payload.x1}
          y1={payload.y1}
          x2={payload.x2}
          y2={payload.y2}
          stroke={payload.color}
          strokeWidth={payload.width}
          strokeLinecap="round"
        />
      );
    case "arrow": {
      const tip: [number, number] = [payload.x2, payload.y2];
      const [l, r] = arrowHead([payload.x1, payload.y1], tip, payload.width);
      return (
        <g stroke={payload.color} strokeWidth={payload.width} strokeLinecap="round" strokeLinejoin="round">
          <line x1={payload.x1} y1={payload.y1} x2={tip[0]} y2={tip[1]} />
          <path d={`M${l[0]} ${l[1]}L${tip[0]} ${tip[1]}L${r[0]} ${r[1]}Z`} fill={payload.color} />
        </g>
      );
    }
    case "text":
      return null;
  }
});

/** Draws a text box in display space (reads upright on rotated pages). */
export const DisplayText = memo(function DisplayText({
  payload,
  box,
}: {
  payload: PayloadOf<"text">;
  box: PageBox;
}) {
  const [x, y] = userToDisplay(box, [payload.x, payload.y]);
  return (
    <text
      fill={payload.color}
      fontSize={payload.fontSize}
      fontFamily={`"${TEXT_FONT_FAMILY}", sans-serif`}
      style={{ whiteSpace: "pre" }}
    >
      {payload.lines.map((line, i) => (
        <tspan key={i} x={x + TEXT_PADDING} y={y + baselineOffset(i, payload.fontSize)}>
          {line || " "}
        </tspan>
      ))}
    </text>
  );
});
