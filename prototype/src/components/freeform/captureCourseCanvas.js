import { getViewportForBounds } from "@xyflow/react";
import { toCanvas } from "html-to-image";
import { blueprintOf } from "../../labs/freeform/devices.js";

export async function captureCourseCanvas(workspace, circuit) {
  const viewport = workspace?.querySelector(".react-flow__viewport");
  if (!viewport || !circuit.components.length) throw new Error("画布还未绘制完成，请稍后重试。");
  await document.fonts?.ready;
  const bounds = circuit.components.map(device => ({ ...device, ...blueprintOf(device.type) }));
  const left = Math.min(...bounds.map(device => device.x)) - 34;
  const top = Math.min(...bounds.map(device => device.y)) - 34;
  const right = Math.max(...bounds.map(device => device.x + device.w)) + 118;
  const bottom = Math.max(...bounds.map(device => device.y + device.h)) + 36;
  const width = right - left;
  const height = bottom - top;
  const scale = Math.min(1800 / width, 1200 / height, 1.7);
  const imageWidth = Math.ceil(width * scale);
  const imageHeight = Math.ceil(height * scale);
  const view = getViewportForBounds({ x: left, y: top, width, height }, imageWidth, imageHeight, 0.015, 2, 0);
  const canvas = await toCanvas(viewport, {
    width: imageWidth, height: imageHeight, pixelRatio: 1, skipFonts: true,
    backgroundColor: "#f7fafc",
    style: { transform: `translate(${view.x}px, ${view.y}px) scale(${view.zoom})`, transformOrigin: "0 0" },
    filter: node => !node.classList?.contains("react-flow__edge-interaction"),
  });
  const screenshot = canvas.toDataURL("image/jpeg", 0.88);
  return screenshot.length < 600000 ? screenshot : canvas.toDataURL("image/jpeg", 0.75);
}
