import {
  AmbientLight,
  Color,
  DirectionalLight,
  GridHelper,
  Group,
  Mesh,
  PerspectiveCamera,
  Raycaster,
  Scene,
  Vector2,
  WebGLRenderer,
} from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { COMPUTER_PARTS, MOBO_DETAILS } from "./computerParts.js";
import { createResourceRegistry, normalizeSceneViewState, partPosition } from "./nativeComputerSceneState.js";

export function createNativeComputerScene(container, options = {}) {
  const registry = createResourceRegistry();
  const scene = new Scene();
  scene.background = new Color("#08090a");
  const camera = new PerspectiveCamera(45, 1, 0.1, 100);
  camera.position.fromArray(options.cameraPosition ?? [1.2, 0.8, 2]);
  const renderer = new WebGLRenderer({ antialias: true, powerPreference: "low-power" });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
  container.append(renderer.domElement);

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = false;
  controls.minDistance = 0.8;
  controls.maxDistance = 4;
  controls.target.set(0, 0.05, 0);

  scene.add(new AmbientLight("#ffffff", 0.65));
  const keyLight = new DirectionalLight("#ffffff", 1.5);
  keyLight.position.set(3, 4, 2);
  scene.add(keyLight);
  const fillLight = new DirectionalLight("#ffd9a0", 0.45);
  fillLight.position.set(-2, 1, -1);
  scene.add(fillLight);
  const grid = new GridHelper(3, 30, "#2a2a5e", "#1a1a3e").translateY(-0.45);
  registry.add(grid.geometry);
  for (const material of Array.isArray(grid.material) ? grid.material : [grid.material]) {
    registry.add(material);
  }
  scene.add(grid);

  const partGroups = new Map();
  for (const part of COMPUTER_PARTS) {
    const group = new Group();
    group.userData.partId = part.id;
    for (const subPart of part.subParts ?? []) {
      const material = registry.add(subPart.mat.clone());
      registry.add(subPart.geo);
      const mesh = new Mesh(subPart.geo, material);
      mesh.position.fromArray(subPart.pos ?? [0, 0, 0]);
      mesh.rotation.fromArray(subPart.rot ?? [0, 0, 0]);
      mesh.userData.partId = part.id;
      group.add(mesh);
    }
    scene.add(group);
    partGroups.set(part.id, { part, group });
  }
  const motherboard = partGroups.get("motherboard")?.group;
  for (const detail of MOBO_DETAILS) {
    registry.add(detail.geo);
    const mesh = new Mesh(detail.geo, registry.add(detail.mat.clone()));
    mesh.position.fromArray(detail.pos);
    mesh.userData.partId = "motherboard";
    motherboard?.add(mesh);
  }

  const pointer = new Vector2();
  const raycaster = new Raycaster();
  function onClick(event) {
    const bounds = renderer.domElement.getBoundingClientRect();
    pointer.set(
      ((event.clientX - bounds.left) / bounds.width) * 2 - 1,
      -((event.clientY - bounds.top) / bounds.height) * 2 + 1,
    );
    raycaster.setFromCamera(pointer, camera);
    const hit = raycaster.intersectObjects([...partGroups.values()].map(({ group }) => group), true)[0];
    const partId = hit?.object?.userData?.partId;
    if (partId) options.onPartSelect?.(partId);
  }
  renderer.domElement.addEventListener("click", onClick);

  let viewState = normalizeSceneViewState();
  let currentDistance = 0;
  let frameId = 0;
  function render() {
    currentDistance += (viewState.targetExplodeDistance - currentDistance)
      * (viewState.reducedMotion ? 1 : 0.08);
    for (const [partId, entry] of partGroups) {
      entry.group.visible = viewState.visiblePartIds.has(partId);
      entry.group.position.fromArray(partPosition(entry.part, currentDistance));
    }
    renderer.render(scene, camera);
    frameId = requestAnimationFrame(render);
  }

  function resize() {
    const width = Math.max(1, container.clientWidth);
    const height = Math.max(1, container.clientHeight);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    renderer.setSize(width, height, false);
  }
  const observer = new ResizeObserver(resize);
  observer.observe(container);
  resize();
  render();

  let disposed = false;
  return {
    setViewState(nextState) { viewState = normalizeSceneViewState(nextState); },
    resize,
    dispose() {
      if (disposed) return;
      disposed = true;
      cancelAnimationFrame(frameId);
      observer.disconnect();
      renderer.domElement.removeEventListener("click", onClick);
      controls.dispose();
      registry.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    },
  };
}
