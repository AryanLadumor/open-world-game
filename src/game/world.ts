import * as THREE from 'three';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { acceleratedRaycast, computeBoundsTree } from 'three-mesh-bvh';
import { ASSET_PATHS, CAMERA_CONFIG, WORLD_CONFIG } from './config';

type GeometryWithBVH = THREE.BufferGeometry & {
  computeBoundsTree?: typeof computeBoundsTree;
};

const DOWN = new THREE.Vector3(0, -1, 0);

export class World {
  readonly scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;
  readonly renderer: THREE.WebGLRenderer;
  readonly colliders: THREE.Mesh[] = [];
  mapLoaded = false;

  private readonly sun: THREE.DirectionalLight;
  private readonly sunOffset = new THREE.Vector3(...WORLD_CONFIG.sunOffset);
  private readonly sunForward = new THREE.Vector3();
  private readonly sunRight = new THREE.Vector3();
  private readonly sunUp = new THREE.Vector3();
  private readonly snappedTarget = new THREE.Vector3();
  private readonly shadowTexelSize = (WORLD_CONFIG.shadowBounds * 2) / WORLD_CONFIG.shadowMapSize;
  private readonly groundRay = new THREE.Raycaster();
  private readonly wallRay = new THREE.Raycaster();
  private readonly probeOrigin = new THREE.Vector3();
  private readonly stepDir = new THREE.Vector3();

  constructor(initialBrightness: number = WORLD_CONFIG.exposure) {
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(WORLD_CONFIG.skyColor);
    this.scene.fog = new THREE.Fog(WORLD_CONFIG.skyColor, WORLD_CONFIG.fogNear, WORLD_CONFIG.fogFar);

    this.camera = new THREE.PerspectiveCamera(
      CAMERA_CONFIG.fov,
      innerWidth / innerHeight,
      CAMERA_CONFIG.near,
      CAMERA_CONFIG.far,
    );
    this.camera.position.set(0, 2.5, -4);

    try {
      this.renderer = new THREE.WebGLRenderer({
        antialias: true,
        powerPreference: 'high-performance',
      });
    } catch (error) {
      console.error(error);
      this.showError(
        'This browser cannot start WebGL. Enable hardware acceleration or open the scene in a browser with WebGL support.',
      );
      throw error;
    }

    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.renderer.setSize(innerWidth, innerHeight);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = initialBrightness;

    document.body.prepend(this.renderer.domElement);
    this.renderer.domElement.tabIndex = 0;
    this.renderer.domElement.style.outline = 'none';
    this.renderer.domElement.focus({ preventScroll: true });

    this.scene.add(new THREE.HemisphereLight('#f5ffff', '#9bb593', 2.2));
    this.sun = new THREE.DirectionalLight('#fff7df', 3.2);
    this.sun.position.copy(this.sunOffset);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(WORLD_CONFIG.shadowMapSize, WORLD_CONFIG.shadowMapSize);
    this.sun.shadow.camera.left = -WORLD_CONFIG.shadowBounds;
    this.sun.shadow.camera.right = WORLD_CONFIG.shadowBounds;
    this.sun.shadow.camera.top = WORLD_CONFIG.shadowBounds;
    this.sun.shadow.camera.bottom = -WORLD_CONFIG.shadowBounds;
    this.sun.shadow.camera.near = WORLD_CONFIG.shadowNear;
    this.sun.shadow.camera.far = WORLD_CONFIG.shadowFar;
    this.sun.shadow.bias = WORLD_CONFIG.shadowBias;
    this.sun.shadow.normalBias = WORLD_CONFIG.shadowNormalBias;
    this.scene.add(this.sun);
    this.scene.add(this.sun.target);

    // Precompute light-space axes so moving the sun snaps cleanly to shadow texels.
    this.sunForward.copy(this.sunOffset).normalize();
    this.sunRight.crossVectors(THREE.Object3D.DEFAULT_UP, this.sunForward).normalize();
    this.sunUp.crossVectors(this.sunForward, this.sunRight);

    // Enable fast BVH raycasting for street collisions and line-of-sight checks.
    THREE.Mesh.prototype.raycast = acceleratedRaycast;
    (THREE.BufferGeometry.prototype as GeometryWithBVH).computeBoundsTree = computeBoundsTree;
  }

  loadStreet(onLoaded: () => void): void {
    new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).load(
      ASSET_PATHS.street,
      (gltf) => {
        const street = gltf.scene;
        street.scale.setScalar(WORLD_CONFIG.streetScale);
        street.position.set(...WORLD_CONFIG.streetPosition);
        street.updateMatrixWorld(true);

        const builtGeometries = new Set<THREE.BufferGeometry>();
        street.traverse((node) => {
          if (!(node instanceof THREE.Mesh)) return;
          if (!builtGeometries.has(node.geometry)) {
            (node.geometry as GeometryWithBVH).computeBoundsTree?.();
            builtGeometries.add(node.geometry);
          }
          const materials = Array.isArray(node.material) ? node.material : [node.material];
          let hasOpaqueMaterial = false;
          for (const material of materials) {
            material.side = THREE.DoubleSide;
            if (!material.transparent) hasOpaqueMaterial = true;
          }
          node.castShadow = hasOpaqueMaterial;
          node.receiveShadow = true;
          this.colliders.push(node);
        });

        this.scene.add(street);
        this.mapLoaded = true;
        onLoaded();

        const mapStateEl = document.getElementById('map-state');
        if (mapStateEl) mapStateEl.textContent = 'West Street';
      },
      undefined,
      (error) => {
        console.error(error);
        this.showError('The street map could not load. Please refresh the page.');
      },
    );
  }

  findGroundHeight(x: number, z: number, currentY: number): number | undefined {
    this.groundRay.set(this.probeOrigin.set(x, currentY + 2, z), DOWN);
    this.groundRay.far = 4;
    return this.groundRay
      .intersectObjects(this.colliders, false)
      .find((hit) => Math.abs(hit.point.y - currentY) < 0.48)?.point.y;
  }

  canStepHorizontally(origin: THREE.Vector3, step: THREE.Vector3): boolean {
    const length = step.length();
    if (length === 0) return false;
    this.stepDir.copy(step).normalize();
    for (const height of [0.35, 1.1]) {
      this.wallRay.set(this.probeOrigin.set(origin.x, origin.y + height, origin.z), this.stepDir);
      this.wallRay.far = length + 0.3;
      if (this.wallRay.intersectObjects(this.colliders, false).length > 0) return false;
    }
    return true;
  }

  showError(message: string): void {
    const errorEl = document.getElementById('error');
    if (errorEl) {
      errorEl.textContent = message;
      errorEl.style.display = 'grid';
    }
  }

  setBrightness(exposure: number): void {
    this.renderer.toneMappingExposure = exposure;
  }

  updateSunFollow(target: THREE.Vector3): void {
    const step = this.shadowTexelSize;
    const rightCoord = Math.round(target.dot(this.sunRight) / step) * step;
    const upCoord = Math.round(target.dot(this.sunUp) / step) * step;
    const forwardCoord = target.dot(this.sunForward);

    this.snappedTarget
      .set(0, 0, 0)
      .addScaledVector(this.sunRight, rightCoord)
      .addScaledVector(this.sunUp, upCoord)
      .addScaledVector(this.sunForward, forwardCoord);

    this.sun.target.position.copy(this.snappedTarget);
    this.sun.position.copy(this.snappedTarget).add(this.sunOffset);
    this.sun.target.updateMatrixWorld();
  }

  resize(): void {
    this.camera.aspect = innerWidth / innerHeight;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(innerWidth, innerHeight);
  }
}
