// Runs INSIDE the sandboxed preview iframe (no access to the app, its login or
// the network). Provides THREE for AI-written code, a 3D viewer for models and
// STL export. Talks to the app only via postMessage.
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { STLExporter } from "three/examples/jsm/exporters/STLExporter.js";

declare global {
  interface Window {
    THREE: typeof THREE;
    ZW: { view3d(code: string, theme?: "light" | "dark"): void; reportError(e: unknown): void };
  }
}

const post = (msg: unknown, transfer?: Transferable[]) => parent.postMessage(msg, "*", transfer ?? []);

function reportError(e: unknown) {
  const message = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
  post({ type: "error", message: message.slice(0, 2000) });
}

window.THREE = THREE;
window.addEventListener("error", (ev) => reportError(ev.error ?? ev.message));
window.addEventListener("unhandledrejection", (ev) => reportError(ev.reason));

/** 3D viewer: the AI code is a function body that receives (THREE, model) and adds meshes to model. */
function view3d(code: string, theme: "light" | "dark" = "light") {
  const dark = theme === "dark";
  const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.setSize(innerWidth, innerHeight);
  document.body.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(dark ? 0x1d2126 : 0xf5f6f8);
  const camera = new THREE.PerspectiveCamera(45, innerWidth / innerHeight, 0.1, 1e7);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;

  scene.add(new THREE.HemisphereLight(0xffffff, 0x8899aa, 1.2));
  const sun = new THREE.DirectionalLight(0xffffff, 1.6);
  sun.position.set(1, 2, 1.5);
  scene.add(sun);

  const model = new THREE.Group();
  try {
    const build = new Function("THREE", "model", "scene", "camera", `"use strict";\n${code}`);
    const result = build(THREE, model, scene, camera);
    if (result instanceof THREE.Object3D && result !== model && !result.parent) model.add(result);
  } catch (e) {
    reportError(e);
  }
  scene.add(model);

  // Frame the model: camera distance from its size, grid sized to fit.
  const box = new THREE.Box3().setFromObject(model);
  const size = box.isEmpty() ? new THREE.Vector3(100, 100, 100) : box.getSize(new THREE.Vector3());
  const center = box.isEmpty() ? new THREE.Vector3() : box.getCenter(new THREE.Vector3());
  const radius = Math.max(size.x, size.y, size.z, 1);
  camera.position.copy(center).add(new THREE.Vector3(radius * 1.6, radius * 1.2, radius * 1.9));
  camera.near = radius / 1000;
  camera.far = radius * 100;
  camera.updateProjectionMatrix();
  controls.target.copy(center);
  sun.position.copy(center).add(new THREE.Vector3(radius, radius * 2, radius * 1.5));

  const gridSize = Math.pow(10, Math.ceil(Math.log10(radius * 2)));
  const grid = new THREE.GridHelper(gridSize, 20, dark ? 0x4a525c : 0xb0b7c3, dark ? 0x30363d : 0xd8dde5);
  grid.position.set(center.x, box.isEmpty() ? 0 : box.min.y, center.z);
  scene.add(grid);

  post({
    type: "ready",
    size: { x: +size.x.toFixed(2), y: +size.y.toFixed(2), z: +size.z.toFixed(2) },
    meshes: countMeshes(model),
  });

  addEventListener("resize", () => {
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(innerWidth, innerHeight);
  });
  renderer.setAnimationLoop(() => {
    controls.update();
    renderer.render(scene, camera);
  });

  // Requests from the app.
  addEventListener("message", (ev) => {
    if (ev.source !== parent) return;
    if (ev.data?.type === "export-stl") {
      try {
        model.updateMatrixWorld(true);
        const data = new STLExporter().parse(model, { binary: true }) as DataView;
        const buffer = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer;
        post({ type: "stl", buffer }, [buffer]);
      } catch (e) {
        reportError(e);
      }
    } else if (ev.data?.type === "reset-view") {
      camera.position.copy(center).add(new THREE.Vector3(radius * 1.6, radius * 1.2, radius * 1.9));
      controls.target.copy(center);
    }
  });
}

function countMeshes(o: THREE.Object3D): number {
  let n = 0;
  o.traverse((c) => {
    if ((c as THREE.Mesh).isMesh) n++;
  });
  return n;
}

window.ZW = { view3d, reportError };
