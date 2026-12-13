import { BaseEdge } from "@xyflow/react";

/**
 * 按讲义版式绘制的正交折线。
 * 折点由 physicalLayout.planPhysicalRoutes 计算，这里只负责把点串成 path。
 */
export function PhysicalWire({ id, data, style }) {
  const points = data?.points ?? [];
  if (points.length < 2) return null;
  const path = points.map(([x, y], index) => `${index ? "L" : "M"}${x},${y}`).join(" ");
  return (
    <>
      <path className="ff-wire-clearance" d={path} strokeWidth={(style?.strokeWidth ?? 2) + 2.5} opacity={style?.opacity ?? 1} />
      <BaseEdge id={id} path={path} style={style} interactionWidth={12} />
    </>
  );
}