// fpv3d — the drone in 3D of the two motion pages (the replay of a blackbox, the live view): a small whoop whose
// attitude is a quaternion in the page's axes (x right, y up, z towards you), with one column per motor.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/OrbitControls.js';
import { heading } from './pose.js';

export const MOTOR_COL = ['#ff8a5c', '#4cc9f0', '#b388ff', '#3ddc84'];      // rear right, front right, rear left, front left

export function createDrone(view, canvas) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(38, 1, 0.1, 100);
  const orbit = new OrbitControls(camera, canvas);
  orbit.enablePan = false; orbit.minDistance = 3; orbit.maxDistance = 14;
  camera.position.set(0, 2.6, 5.6);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x445044, 2.2));
  const sun = new THREE.DirectionalLight(0xffffff, 1.6); sun.position.set(3, 6, 4); scene.add(sun);
  const world = new THREE.Group();                                  // turned against the nose when the camera follows it
  scene.add(world);
  const grid = new THREE.GridHelper(16, 16, 0x7d8a78, 0x4b5648); grid.position.y = -1.9; world.add(grid);

  const drone = new THREE.Group(); world.add(drone);
  const push = [];                                                    // one column per motor: its height is the motor's work
  {
    const mat = (c, o) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.6, ...o });
    const frame = mat(0xb9c4b4), dark = mat(0x3a423a), nose = mat(0xffd23f);
    const box = (w, h, l, m, x, y, z) => { const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, l), m); b.position.set(x, y, z); drone.add(b); return b; };
    box(0.62, 0.16, 0.95, dark, 0, 0, 0);
    box(0.44, 0.24, 1.0, frame, 0, -0.2, 0.05);                       // the battery, underneath
    box(0.36, 0.34, 0.42, nose, 0, 0.24, -0.24).rotation.x = -0.35;   // the camera's canopy: yellow is the front
    [[1, 1], [1, -1], [-1, 1], [-1, -1]].forEach(([x, z], m) => {     // Betaflight's order: 1 rear right … 4 front left
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.62, 0.055, 10, 40), z < 0 ? nose : frame);
      ring.rotation.x = Math.PI / 2; ring.position.set(x * 0.78, 0, z * 0.78); drone.add(ring);
      const disc = new THREE.Mesh(new THREE.CircleGeometry(0.55, 32), new THREE.MeshBasicMaterial({ color: MOTOR_COL[m], transparent: true, opacity: 0.22, side: THREE.DoubleSide, depthWrite: false }));
      disc.rotation.x = -Math.PI / 2; disc.position.copy(ring.position); drone.add(disc);
      const arm = box(0.1, 0.07, 0.9, dark, x * 0.42, 0, z * 0.42); arm.rotation.y = Math.atan2(x, z);
      const col = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 1, 12).translate(0, 0.5, 0), new THREE.MeshBasicMaterial({ color: MOTOR_COL[m] }));
      col.position.copy(ring.position); drone.add(col); push.push(col);
    });
  }

  let yaw = 0;
  return {
    /** q: the attitude; motors: four values in %, or null (no columns); follow: the camera stays behind the nose */
    show(q, motors, follow) {
      drone.quaternion.set(...q);
      yaw = heading(q) ?? yaw;
      world.rotation.y = follow ? -yaw : 0;
      push.forEach((c, m) => { c.visible = !!motors; c.scale.y = Math.max(0.02, (motors?.[m] ?? 0) / 100 * 1.6); });
    },
    resize() {
      const w = view.clientWidth, h = view.clientHeight;
      if (!w || !h) return false;
      renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2)); renderer.setSize(w, h, false);
      camera.aspect = w / h; camera.updateProjectionMatrix();
      return true;
    },
    render() { orbit.update(); renderer.render(scene, camera); },
  };
}
