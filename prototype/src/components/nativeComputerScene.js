import {
  AmbientLight,
  Color,
  CylinderGeometry,
  DirectionalLight,
  GridHelper,
  Group,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  PerspectiveCamera,
  Quaternion,
  Raycaster,
  Scene,
  SphereGeometry,
  Vector2,
  Vector3,
  WebGLRenderer,
} from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { COMPUTER_PARTS, CONNECTIONS, getConnectionEndpoint, MOBO_DETAILS } from "./computerParts.js";
import {
  createResourceRegistry,
  explosionInterpolationAlpha,
  normalizeSceneViewState,
  partPosition,
  screenPointFromNdc,
  visiblePartGroups,
} from "./nativeComputerSceneState.js";

export function createNativeComputerScene(container, options = {}) {
  const registry = createResourceRegistry();
  let renderer = null;
  let controls = null;
  let resizeObserver = null;
  let labelLayer = null;
  let frameId = 0;
  let onClick = null;
  let onContextLost = null;
  let onControlsChange = null;
  let resizeHandler = null;
  let usesWindowResize = false;
  let disposed = false;
  function teardown() {
    if (disposed) return;
    disposed = true;
    if (frameId) cancelAnimationFrame(frameId);
    resizeObserver?.disconnect();
    if (usesWindowResize && resizeHandler) window.removeEventListener("resize", resizeHandler);
    if (renderer && onClick) {
      renderer.domElement.removeEventListener("click", onClick);
    }
    if (renderer && onContextLost) {
      renderer.domElement.removeEventListener("webglcontextlost", onContextLost);
    }
    if (controls && onControlsChange) controls.removeEventListener("change", onControlsChange);
    controls?.dispose();
    registry.dispose();
    renderer?.dispose();
    renderer?.domElement.remove();
    labelLayer?.remove();
  }

  try {
    const scene = new Scene();
    scene.background = new Color("#08090a");
    const camera = new PerspectiveCamera(45, 1, 0.1, 100);
    camera.position.fromArray(options.cameraPosition ?? [1.2, 0.8, 2]);
    renderer = new WebGLRenderer({ antialias: true, powerPreference: "low-power" });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    container.append(renderer.domElement);

    labelLayer = document.createElement("div");
    labelLayer.className = "native-bus-label-layer";
    container.append(labelLayer);

    controls = new OrbitControls(camera, renderer.domElement);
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
    const partMeshes = [];
    function createPartMesh(geometry, sourceMaterial, partId) {
      const baseMaterial = registry.add(sourceMaterial.clone());
      const xrayMaterial = registry.add(new MeshStandardMaterial({
        color: baseMaterial.color,
        metalness: baseMaterial.metalness,
        roughness: baseMaterial.roughness,
        transparent: true,
        opacity: 0.22,
        depthWrite: false,
      }));
      const highlightMaterial = registry.add(baseMaterial.clone());
      highlightMaterial.emissive.set("#ffa726");
      highlightMaterial.emissiveIntensity = 0.5;
      registry.add(geometry);
      const mesh = new Mesh(geometry, baseMaterial);
      mesh.userData.partId = partId;
      mesh.userData.materials = {
        base: baseMaterial,
        xray: xrayMaterial,
        highlighted: highlightMaterial,
      };
      partMeshes.push(mesh);
      return mesh;
    }
    for (const part of COMPUTER_PARTS) {
      const group = new Group();
      group.userData.partId = part.id;
      for (const subPart of part.subParts ?? []) {
        const mesh = createPartMesh(subPart.geo, subPart.mat, part.id);
        mesh.position.fromArray(subPart.pos ?? [0, 0, 0]);
        mesh.rotation.fromArray(subPart.rot ?? [0, 0, 0]);
        group.add(mesh);
      }
      scene.add(group);
      partGroups.set(part.id, { part, group });
    }
    const motherboard = partGroups.get("motherboard")?.group;
    for (const detail of MOBO_DETAILS) {
      const mesh = createPartMesh(detail.geo, detail.mat, "motherboard");
      mesh.position.fromArray(detail.pos);
      motherboard?.add(mesh);
    }

    const busGeometry = registry.add(new CylinderGeometry(1, 1, 1, 8));
    const particleGeometry = registry.add(new SphereGeometry(0.035, 8, 8));
    const busMaterials = CONNECTIONS.map((connection) => registry.add(new MeshBasicMaterial({
      color: connection.color,
    })));
    const particleMaterials = [...new Set(CONNECTIONS.map((connection) => connection.color))]
      .map((color) => registry.add(new MeshBasicMaterial({ color })));
    const particleMaterialByColor = new Map(
      particleMaterials.map((material) => [`#${material.color.getHexString()}`, material]),
    );
    const upAxis = new Vector3(0, 1, 0);
    const connectionEntries = CONNECTIONS.map((connection, connectionIndex) => {
      const bus = new Mesh(busGeometry, busMaterials[connectionIndex]);
      scene.add(bus);
      const particleCount = 3;
      const particles = Array.from({ length: particleCount }, (_, particleIndex) => {
        const material = particleMaterialByColor.get(connection.color.toLowerCase());
        const particle = new Mesh(particleGeometry, material);
        scene.add(particle);
        return { index: particleIndex, mesh: particle };
      });
      return {
        bus,
        connection,
        direction: new Vector3(),
        from: new Vector3(),
        midpoint: new Vector3(),
        particles,
        projectedMidpoint: new Vector3(),
        rotation: new Quaternion(),
        to: new Vector3(),
      };
    });
    const labelEntries = [];
    const labelledBuses = new Set();
    for (const entry of connectionEntries) {
      if (labelledBuses.has(entry.connection.label)) continue;
      labelledBuses.add(entry.connection.label);
      const element = document.createElement("span");
      element.className = "native-bus-label";
      element.dataset.busLabel = entry.connection.label;
      element.hidden = true;
      element.style.color = entry.connection.color;
      element.textContent = entry.connection.label;
      labelLayer.append(element);
      labelEntries.push({ element, entry });
    }

    let viewState = normalizeSceneViewState();
    const pointer = new Vector2();
    const raycaster = new Raycaster();
    onClick = (event) => {
      const bounds = renderer.domElement.getBoundingClientRect();
      pointer.set(
        ((event.clientX - bounds.left) / bounds.width) * 2 - 1,
        -((event.clientY - bounds.top) / bounds.height) * 2 + 1,
      );
      raycaster.setFromCamera(pointer, camera);
      const hit = raycaster.intersectObjects(
        visiblePartGroups(partGroups, viewState.visiblePartIds),
        true,
      )[0];
      const partId = hit?.object?.userData?.partId;
      if (partId) options.onPartSelect?.(partId);
    };
    renderer.domElement.addEventListener("click", onClick);
    onContextLost = (event) => {
      event.preventDefault();
      options.onFailure?.(new Error("WebGL context lost"));
    };
    renderer.domElement.addEventListener("webglcontextlost", onContextLost);
    onControlsChange = () => {
      renderer.domElement.dataset.cameraChanged = "true";
    };
    controls.addEventListener("change", onControlsChange);
    renderer.domElement.dataset.partPicking = "enabled";

    let currentDistance = 0;
    let previousTimestamp;
    function applyMaterialState() {
      for (const mesh of partMeshes) {
        const materials = mesh.userData.materials;
        mesh.material = viewState.xray
          ? materials.xray
          : mesh.userData.partId === viewState.selectedPartId
            ? materials.highlighted
            : materials.base;
      }
      for (const material of busMaterials) material.depthTest = !viewState.xray;
    }

    function updateConnections(elapsed) {
      for (const entry of connectionEntries) {
        const { bus, connection, direction, from, midpoint, particles, rotation, to } = entry;
        from.fromArray(getConnectionEndpoint(connection.fromPart, connection.fromOffset, currentDistance));
        to.fromArray(getConnectionEndpoint(connection.toPart, connection.toOffset, currentDistance));
        direction.subVectors(to, from);
        const length = direction.length();
        midpoint.addVectors(from, to).multiplyScalar(0.5);
        bus.position.copy(midpoint);
        if (length > 0) {
          direction.multiplyScalar(1 / length);
          rotation.setFromUnitVectors(upAxis, direction);
          bus.quaternion.copy(rotation);
        }
        bus.scale.set(connection.thickness, length, connection.thickness);
        const endpointsVisible = viewState.visiblePartIds.has(connection.fromPart)
          && viewState.visiblePartIds.has(connection.toPart);
        bus.visible = viewState.showConnections && endpointsVisible;
        const particlesVisible = bus.visible && !viewState.reducedMotion;
        const count = particles.length;
        for (const particle of particles) {
          particle.mesh.visible = particlesVisible;
          if (!particlesVisible) continue;
          const progress = (elapsed * 0.3 + particle.index / count) % 1;
          particle.mesh.position.lerpVectors(from, to, progress);
        }
      }
    }

    function updateLabels() {
      const width = Math.max(1, container.clientWidth);
      const height = Math.max(1, container.clientHeight);
      for (const { element, entry } of labelEntries) {
        if (!viewState.xray || !entry.bus.visible) {
          element.hidden = true;
          continue;
        }
        entry.projectedMidpoint.copy(entry.midpoint).project(camera);
        const point = screenPointFromNdc(entry.projectedMidpoint, width, height);
        element.hidden = !point;
        if (!point) continue;
        element.style.left = `${point.left}px`;
        element.style.top = `${point.top}px`;
      }
    }

    function render(timestamp) {
      const deltaMs = previousTimestamp === undefined ? 1000 / 60 : Math.min(100, timestamp - previousTimestamp);
      previousTimestamp = timestamp;
      const interpolationAlpha = explosionInterpolationAlpha(deltaMs, viewState.reducedMotion);
      currentDistance += (viewState.targetExplodeDistance - currentDistance) * interpolationAlpha;
      for (const [partId, entry] of partGroups) {
        entry.group.visible = viewState.visiblePartIds.has(partId);
        entry.group.position.fromArray(partPosition(entry.part, currentDistance));
      }
      updateConnections((timestamp ?? performance.now()) / 1000);
      renderer.render(scene, camera);
      updateLabels();
      frameId = requestAnimationFrame(render);
    }

    function resize() {
      const width = Math.max(1, container.clientWidth);
      const height = Math.max(1, container.clientHeight);
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
      renderer.setSize(width, height, false);
    }
    resizeHandler = resize;
    resizeObserver = typeof ResizeObserver === "function"
      ? new ResizeObserver(resize)
      : null;
    resizeObserver?.observe(container);
    if (!resizeObserver) {
      usesWindowResize = true;
      window.addEventListener("resize", resizeHandler);
    }
    resize();
    render();

    return {
      setViewState(nextState) {
        viewState = normalizeSceneViewState(nextState);
        applyMaterialState();
      },
      resize,
      dispose: teardown,
    };
  } catch (error) {
    teardown();
    throw error;
  }
}
