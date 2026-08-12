import { useEffect, useRef, useState } from "react";
import { canUseWebGL } from "../webglSupport.js";
import { createNativeComputerScene } from "./nativeComputerScene.js";

export function NativeComputerScene({ viewState, onPartSelect, fallback }) {
  const containerRef = useRef(null);
  const controllerRef = useRef(null);
  const latestSelectRef = useRef(onPartSelect);
  const [failed, setFailed] = useState(() => !canUseWebGL());
  latestSelectRef.current = onPartSelect;

  useEffect(() => {
    if (failed || !containerRef.current) return undefined;
    try {
      controllerRef.current = createNativeComputerScene(containerRef.current, {
        onPartSelect: (partId) => latestSelectRef.current?.(partId),
        onFailure: () => setFailed(true),
      });
      controllerRef.current.setViewState(viewState);
    } catch {
      controllerRef.current?.dispose();
      controllerRef.current = null;
      setFailed(true);
    }
    return () => {
      controllerRef.current?.dispose();
      controllerRef.current = null;
    };
  }, [failed]);

  useEffect(() => controllerRef.current?.setViewState(viewState), [viewState]);
  if (failed) return fallback;
  return (
    <div
      className="computer-exploded"
      data-renderer="native-three"
      ref={containerRef}
      style={{ width: "100%", height: "100%", minHeight: 480, background: "#08090a", position: "relative" }}
    />
  );
}
