import { BaseEdge, getSmoothStepPath } from "@xyflow/react";
import { memoryRoute } from "../../labs/freeform/memoryWiring.js";

export function MemoryWire({ id, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, data, style }) {
  const route = memoryRoute(data.lane, [sourceX, sourceY], [targetX, targetY]);
  const path = route
    ? route.points.map(([x, y], index) => `${index ? "L" : "M"}${x},${y}`).join(" ")
    : getSmoothStepPath({ sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition,
      borderRadius: 4, offset: 15 + (data.bit ?? 0) * 2 })[0];
  return (
    <>
      <path className="ff-wire-clearance" d={path} strokeWidth={style.strokeWidth + 2.5} opacity={style.opacity} />
      <BaseEdge id={id} path={path} style={style} interactionWidth={12} />
      {route?.junction && <circle className="ff-wire-junction" cx={route.junction[0]} cy={route.junction[1]}
        r={style.strokeWidth + 0.3} fill={style.stroke} opacity={style.opacity} />}
    </>
  );
}
