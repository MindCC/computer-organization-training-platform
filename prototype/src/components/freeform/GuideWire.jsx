import { BaseEdge, getSmoothStepPath } from "@xyflow/react";

/** 指引虚影线：只用来告诉学生“这根线该从哪连到哪”，点不中、删不掉、不参与电路。 */
export function GuideWire({ id, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition }) {
  const [path] = getSmoothStepPath({
    sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition,
    borderRadius: 10, offset: 18,
  });
  return (
    <BaseEdge
      className="ff-guide-wire"
      id={id}
      interactionWidth={0}
      path={path}
      style={{ stroke: "#d9480f", strokeWidth: 2.4, strokeDasharray: "7 5", opacity: 0.85 }}
    />
  );
}

export default GuideWire;
