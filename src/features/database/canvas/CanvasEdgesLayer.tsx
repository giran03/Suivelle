import { memo } from "react";
import type { CanvasEdge } from "../../../types";
import { edgeMarkerKey, edgeStyle, resolveEdgeColor } from "./CanvasNode";
import type { SmartEdgeResult } from "./smartEdge";
import type { Guide } from "./viewport";

export const CanvasEdgesLayer = memo(function CanvasEdgesLayer({
  scopeId,
  visibleEdges,
  routedEdges,
  edgeSel,
  handMode,
  ghost,
  guides,
  onSelectEdge,
}: {
  scopeId: string;
  visibleEdges: readonly CanvasEdge[];
  routedEdges: ReadonlyMap<string, SmartEdgeResult>;
  edgeSel: string | null;
  handMode: boolean;
  ghost: { from: string; ax: number; ay: number; x: number; y: number } | null;
  guides: readonly Guide[];
  onSelectEdge: (edgeId: string) => void;
}) {
  return (
    <svg className="cv-edges" width="1" height="1" aria-hidden="true">
      <defs>
        <marker id={`cv-arrow-${scopeId}`} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse">
          <path d="M0 0L10 5L0 10z" className="cv-arrowhead" />
        </marker>
        <marker id={`cv-arrow-sel-${scopeId}`} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse">
          <path d="M0 0L10 5L0 10z" className="cv-arrowhead sel" />
        </marker>
        {Array.from(
          new Set(visibleEdges.map((x) => edgeStyle(x).color).filter((c): c is string => !!c)),
        ).map((c) => (
          <marker
            key={c}
            id={`cv-arrow-c-${scopeId}-${edgeMarkerKey(c)}`}
            viewBox="0 0 10 10"
            refX="9"
            refY="5"
            markerWidth="8"
            markerHeight="8"
            orient="auto-start-reverse"
          >
            <path d="M0 0L10 5L0 10z" style={{ fill: resolveEdgeColor(c) }} />
          </marker>
        ))}
      </defs>
      {visibleEdges.map((x) => {
        const route = routedEdges.get(x.id);
        if (!route) return null;
        const st = edgeStyle(x);
        const { d, mid } = route;
        const isSel = x.id === edgeSel;
        const strokeColor = resolveEdgeColor(st.color);
        const markerId = isSel
          ? `cv-arrow-sel-${scopeId}`
          : st.color
            ? `cv-arrow-c-${scopeId}-${edgeMarkerKey(st.color)}`
            : `cv-arrow-${scopeId}`;
        const dashArray =
          st.lineStyle === "dashed"
            ? "6 4"
            : st.lineStyle === "dotted"
              ? `${Math.max(1, st.width * 0.4)} ${Math.max(4, st.width * 1.9)}`
              : undefined;
        return (
          <g key={x.id} data-edge-id={x.id} className={isSel ? "cv-edge sel" : "cv-edge"}>
            <path
              d={d}
              fill="none"
              strokeDasharray={dashArray}
              strokeLinecap={st.lineStyle === "dotted" ? "round" : undefined}
              style={{
                ...(strokeColor && !isSel ? { stroke: strokeColor } : undefined),
                ...(st.width !== 1.5 ? { strokeWidth: isSel ? Math.max(st.width, 2.5) : st.width } : undefined),
              }}
              markerStart={st.heads === "both" ? `url(#${markerId})` : undefined}
              markerEnd={st.heads !== "none" ? `url(#${markerId})` : undefined}
            />
            <path
              className="cv-edge-hit"
              d={d}
              fill="none"
              onPointerDown={(e) => {
                if (handMode) return;
                e.stopPropagation();
                onSelectEdge(x.id);
              }}
            />
            {x.label && (
              <text
                x={mid.x}
                y={mid.y - 6}
                textAnchor="middle"
                className="cv-edge-label"
                style={strokeColor ? { fill: strokeColor } : undefined}
                onPointerDown={(e) => {
                  if (handMode) return;
                  e.stopPropagation();
                  onSelectEdge(x.id);
                }}
              >
                {x.label}
              </text>
            )}
          </g>
        );
      })}
      {ghost && (
        <line className="cv-ghost" x1={ghost.ax} y1={ghost.ay} x2={ghost.x} y2={ghost.y} />
      )}
      {guides.map((g, n) => (
        <line key={`${g.axis}${g.at}${n}`} className="cv-guide" x1={g.axis === "x" ? g.at : g.from} y1={g.axis === "x" ? g.from : g.at} x2={g.axis === "x" ? g.at : g.to} y2={g.axis === "x" ? g.to : g.at} />
      ))}
    </svg>
  );
});
