import {
  AdditiveBlending,
  Color,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  NormalBlending,
  PlaneGeometry,
  Quaternion,
  ShaderMaterial,
  Vector3,
  type Scene,
} from "three";
import { hash, type MapStyle } from "./model";

/** Deterministic PRNG matching atmosphere.ts so distant sky landmarks stay stable per session. */
function seeded(seed: number) {
  let state = seed >>> 0 || 1;
  return () => {
    state = Math.imul(state ^ (state >>> 15), 2246822507);
    state = Math.imul(state ^ (state >>> 13), 3266489909);
    return ((state ^ (state >>> 16)) >>> 0) / 4294967296;
  };
}

/**
 * Analytic impostor material for distant celestial bodies (1 draw call, 0 textures, 0 per-frame CPU work).
 * Instanced attributes:
 * - aKind: 0 = ringed gas giant, 1 = crescent planet/moon, 2 = faint edge-on spiral galaxy
 * - aParams: (phaseAngle, ringTilt, unused, seed)
 */
function createBodiesMaterial(isDark: boolean): ShaderMaterial {
  return new ShaderMaterial({
    uniforms: {
      uDark: { value: isDark ? 1 : 0 },
      uOpacity: { value: isDark ? 0.82 : 0.3 },
    },
    vertexShader: /* glsl */ `
      attribute float aKind;
      attribute vec4 aParams;
      varying vec2 vUv;
      varying vec3 vTint;
      varying float vKind;
      varying vec4 vParams;

      void main() {
        vUv = uv;
        vKind = aKind;
        vParams = aParams;
        #ifdef USE_INSTANCING_COLOR
          vTint = instanceColor;
        #else
          vTint = vec3(0.75, 0.82, 0.96);
        #endif

        vec3 center = (instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
        float scale = length(instanceMatrix[0].xyz);
        vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
        vec3 up    = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
        vec3 worldPos = center + (right * position.x + up * position.y) * scale;
        gl_Position = projectionMatrix * viewMatrix * vec4(worldPos, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uDark;
      uniform float uOpacity;
      varying vec2 vUv;
      varying vec3 vTint;
      varying float vKind;
      varying vec4 vParams;

      void main() {
        vec2 p = vUv * 2.0 - 1.0;

        // Kind 2: distant tilted spiral galaxy / dust streak
        if (vKind > 1.5) {
          float ca = cos(vParams.y);
          float sa = sin(vParams.y);
          vec2 rp = vec2(p.x * ca - p.y * sa, p.x * sa + p.y * ca);
          vec2 ep = vec2(rp.x, rp.y * 3.1);
          float r2 = dot(ep, ep);
          if (r2 > 1.0) discard;
          float r = sqrt(r2);
          float ang = atan(ep.y, ep.x);
          float arms = 0.72 + 0.28 * sin(ang * 2.0 - r * 7.5 + vParams.w * 6.2831);
          float core = exp(-r2 * 12.0);
          float disk = exp(-r2 * 3.4) * arms * (1.0 - smoothstep(0.68, 1.0, r));
          float alpha = clamp((core * 0.52 + disk * 0.28) * uOpacity, 0.0, 1.0);
          if (alpha < 0.004) discard;
          vec3 col = mix(vTint, vec3(1.0, 0.94, 0.84), core * 0.65 * uDark);
          gl_FragColor = vec4(col, alpha);
          return;
        }

        // Kinds 0 & 1: analytic lit sphere with crescent terminator + atmosphere rim
        float radius = vKind < 0.5 ? 0.38 : 0.62;
        vec2 sp = p / radius;
        float r2 = dot(sp, sp);

        // Optional planetary ring (Kind 0): compute ring once, composite back half behind planet and front half over it.
        vec3 col = vec3(0.0);
        float alpha = 0.0;
        vec3 ringCol = vec3(0.0);
        float ringAlpha = 0.0;
        bool frontRing = false;
        if (vKind < 0.5) {
          float ca = cos(vParams.y);
          float sa = sin(vParams.y);
          vec2 rp = vec2(p.x * ca - p.y * sa, (p.x * sa + p.y * ca) * 3.4);
          float rr = length(rp);
          frontRing = rp.y < 0.0;
          bool behind = rp.y >= 0.0 && r2 < 1.0;
          if (!behind && rr > 0.48 && rr < 0.96) {
            float band = smoothstep(0.48, 0.54, rr) * (1.0 - smoothstep(0.88, 0.96, rr));
            float gap = 1.0 - 0.62 * exp(-pow((rr - 0.73) * 18.0, 2.0));
            float micro = 0.82 + 0.18 * sin(rr * 64.0);
            ringAlpha = band * gap * micro * 0.46 * uOpacity;
            ringCol = mix(vTint, vec3(0.96, 0.92, 0.86), 0.38 * uDark);
            if (!frontRing) {
              col = ringCol;
              alpha = ringAlpha;
            }
          }
        }

        if (r2 <= 1.0) {
          float z = sqrt(1.0 - r2);
          vec3 n = vec3(sp, z);
          float pa = vParams.x;
          vec3 lightDir = normalize(vec3(cos(pa), 0.38, sin(pa)));
          float ndl = smoothstep(-0.14, 0.68, dot(n, lightDir));
          float bands = 0.9 + 0.1 * sin(sp.y * (vKind < 0.5 ? 14.0 : 5.0) + vParams.w * 6.2831);
          float rim = pow(1.0 - z, 3.0) * max(0.2, ndl + 0.25);
          vec3 lit = vTint * bands * (0.14 + 0.86 * ndl);
          vec3 bodyCol = lit + mix(vTint, vec3(0.88, 0.94, 1.0), 0.55) * rim * 0.55;
          float edge = 1.0 - smoothstep(0.92, 1.0, sqrt(r2));
          float ba = edge * uOpacity;
          col = mix(col, bodyCol, edge);
          alpha = max(alpha, ba);
        } else {
          // Faint atmospheric halo just outside the disc
          float d = sqrt(r2) - 1.0;
          float halo = exp(-d * 7.5) * 0.16 * uOpacity;
          if (halo > 0.004) {
            col += vTint * halo;
            alpha = max(alpha, halo);
          }
        }

        if (frontRing && ringAlpha > 0.004) {
          // Composite the front arc of the ring over the planet surface.
          float frontBlend = clamp(ringAlpha / max(uOpacity, 0.001) * 1.4, 0.0, 0.92);
          col = mix(col, ringCol, r2 <= 1.0 ? frontBlend : 1.0);
          alpha = max(alpha, ringAlpha);
        }

        if (alpha < 0.004) discard;
        gl_FragColor = vec4(col, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: isDark ? AdditiveBlending : NormalBlending,
    fog: false,
  });
}

/**
 * Single instanced shader for transient celestial events (shooting stars, comet, star glint).
 * Instanced attributes:
 * - aEvent: (progress 0..1, kind [0=meteor, 1=comet, 2=glint], intensity, unused)
 */
function createEventsMaterial(isDark: boolean): ShaderMaterial {
  return new ShaderMaterial({
    uniforms: {
      uDark: { value: isDark ? 1 : 0 },
    },
    vertexShader: /* glsl */ `
      attribute vec4 aEvent;
      varying vec2 vUv;
      varying vec3 vTint;
      varying vec4 vEvent;

      void main() {
        vUv = uv;
        vEvent = aEvent;
        #ifdef USE_INSTANCING_COLOR
          vTint = instanceColor;
        #else
          vTint = vec3(0.92, 0.96, 1.0);
        #endif
        gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uDark;
      varying vec2 vUv;
      varying vec3 vTint;
      varying vec4 vEvent;

      void main() {
        float life = vEvent.x;
        float kind = vEvent.y;
        float strength = vEvent.z;
        if (strength <= 0.001) discard;

        vec2 p = vUv * 2.0 - 1.0;
        float fade = smoothstep(0.0, 0.12, life) * (1.0 - smoothstep(0.72, 1.0, life));

        // Kind 2: 4-point diffraction star glint / distant supernova pulse
        if (kind > 1.5) {
          float r = length(p);
          if (r > 1.0) discard;
          float core = exp(-r * r * 28.0);
          float spikeX = exp(-abs(p.y) * 38.0) * exp(-abs(p.x) * 3.4);
          float spikeY = exp(-abs(p.x) * 38.0) * exp(-abs(p.y) * 3.4);
          float pulse = sin(life * 3.14159265);
          float a = clamp((core * 0.95 + (spikeX + spikeY) * 0.55) * pulse * strength, 0.0, 1.0);
          if (a < 0.004) discard;
          vec3 col = mix(vTint, vec3(1.0, 0.98, 0.94), core * 0.8 * uDark);
          gl_FragColor = vec4(col, a);
          return;
        }

        // Kinds 0 (shooting star) & 1 (comet): travel left -> right (+X in local quad space)
        float along = vUv.x; // 0 = tail end, 1 = leading head
        float across = abs(p.y);
        float isComet = step(0.5, kind);

        float tailPow = mix(2.2, 1.65, isComet);
        float tailWidth = mix(0.14 + (1.0 - along) * 0.08, 0.22 + (1.0 - along) * 0.48, isComet);
        float streak = pow(clamp(along, 0.0, 1.0), tailPow) * exp(-pow(across / tailWidth, 2.0));

        vec2 headD = vec2((along - 0.92) * 5.2, p.y * 1.4);
        float head = exp(-dot(headD, headD) * mix(5.5, 3.0, isComet));

        float a = clamp((streak * mix(0.62, 0.42, isComet) + head * 0.95) * fade * strength, 0.0, 1.0);
        if (a < 0.004) discard;
        vec3 col = mix(vTint, vec3(1.0, 0.98, 0.95), head * 0.78 * uDark);
        gl_FragColor = vec4(col, a);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: isDark ? AdditiveBlending : NormalBlending,
    side: 2, // DoubleSide so streaks stay visible from any orbit angle
    fog: false,
  });
}

type EventKind = 0 | 1 | 2; // 0 = shooting star, 1 = comet, 2 = star glint

interface CelestialEventSlot {
  active: boolean;
  kind: EventKind;
  start: number;
  duration: number;
  origin: Vector3;
  travel: Vector3;
  width: number;
  height: number;
  tint: Color;
  intensity: number;
}

export interface CelestialLayers {
  update: (style: MapStyle, isDark: boolean) => void;
  setTheme: (isDark: boolean, style: MapStyle) => void;
  setMotionAllowed: (allowed: boolean) => void;
  /** Advances any active events by `now` ms; returns true if anything changed and needs a render. */
  tick: (now: number) => boolean;
  hasActiveEvents: () => boolean;
  dispose: () => void;
}

const MAX_EVENTS = 6;

const BODY_SPECS: {
  dir: [number, number, number];
  dist: number;
  size: number;
  kind: 0 | 1 | 2;
  phase: number;
  tilt: number;
  tint: string;
}[] = [
  // Distant ringed gas giant (upper right quadrant)
  { dir: [0.68, 0.34, -0.65], dist: 4100, size: 420, kind: 0, phase: 0.72, tilt: -0.34, tint: "#b7c4e8" },
  // Pale crescent ice moon (lower left far background)
  { dir: [-0.74, -0.18, -0.65], dist: 4300, size: 170, kind: 1, phase: 2.35, tilt: 0, tint: "#cad8f0" },
  // Warm amber distant exoplanet (front-right high sky)
  { dir: [0.42, 0.56, 0.71], dist: 4600, size: 145, kind: 1, phase: -0.65, tilt: 0, tint: "#e6c3a1" },
  // Faint edge-on distant spiral galaxy (upper left sky)
  { dir: [-0.56, 0.44, -0.7], dist: 5000, size: 680, kind: 2, phase: 0, tilt: 0.42, tint: "#c6b7ef" },
];

export function createCelestial(scene: Scene, onWake: () => void): CelestialLayers {
  const quad = new PlaneGeometry(1, 1);
  let bodies: InstancedMesh<PlaneGeometry, ShaderMaterial> | null = null;
  let eventsMesh: InstancedMesh<PlaneGeometry, ShaderMaterial> | null = null;
  let eventAttr: InstancedBufferAttribute | null = null;

  let activeStyle: MapStyle = "galaxy";
  let isDark = true;
  let motionAllowed = true;
  let disposed = false;
  let scheduleTimer: ReturnType<typeof setTimeout> | undefined;
  let spawnCounter = 0;

  // Fixed pool of event slots (zero allocations during runtime bursts).
  const slots: CelestialEventSlot[] = Array.from({ length: MAX_EVENTS }, () => ({
    active: false,
    kind: 0,
    start: 0,
    duration: 1000,
    origin: new Vector3(),
    travel: new Vector3(),
    width: 1,
    height: 1,
    tint: new Color(1, 1, 1),
    intensity: 0,
  }));

  // Scratch objects reused on every tick/spawn.
  const matrix = new Matrix4();
  const pos = new Vector3();
  const dir = new Vector3();
  const right = new Vector3(1, 0, 0);
  const quat = new Quaternion();
  const scale = new Vector3();
  const lookUp = new Vector3(0, 1, 0);
  const side = new Vector3();
  const basis = new Matrix4();
  const xBasis = new Vector3();
  const yBasis = new Vector3();
  const zBasis = new Vector3();

  const canRunEvents = () => !disposed && motionAllowed && activeStyle !== "clean" && !document.hidden;

  const ensureBodies = () => {
    if (bodies) return bodies;
    const mat = createBodiesMaterial(isDark);
    const bodyGeo = quad.clone();
    const kinds = new Float32Array(BODY_SPECS.length);
    const params = new Float32Array(BODY_SPECS.length * 4);
    const rng = seeded(hash("suivelle:celestial-bodies"));
    const tint = new Color();

    BODY_SPECS.forEach((spec, i) => {
      dir.set(spec.dir[0], spec.dir[1], spec.dir[2]).normalize().multiplyScalar(spec.dist);
      scale.set(spec.size, spec.size, 1);
      quat.identity();
      matrix.compose(dir, quat, scale);
      kinds[i] = spec.kind;
      params[i * 4] = spec.phase;
      params[i * 4 + 1] = spec.tilt;
      params[i * 4 + 2] = 0;
      params[i * 4 + 3] = rng();
    });

    bodyGeo.setAttribute("aKind", new InstancedBufferAttribute(kinds, 1));
    bodyGeo.setAttribute("aParams", new InstancedBufferAttribute(params, 4));
    const mesh = new InstancedMesh(bodyGeo, mat, BODY_SPECS.length);
    BODY_SPECS.forEach((spec, i) => {
      dir.set(spec.dir[0], spec.dir[1], spec.dir[2]).normalize().multiplyScalar(spec.dist);
      scale.set(spec.size, spec.size, 1);
      quat.identity();
      matrix.compose(dir, quat, scale);
      mesh.setMatrixAt(i, matrix);
      tint.set(spec.tint);
      mesh.setColorAt(i, tint);
    });
    mesh.frustumCulled = false;
    mesh.renderOrder = -9;
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    scene.add(mesh);
    bodies = mesh;
    return mesh;
  };

  const ensureEvents = () => {
    if (eventsMesh && eventAttr) return eventsMesh;
    const mat = createEventsMaterial(isDark);
    const geo = quad.clone();
    const data = new Float32Array(MAX_EVENTS * 4);
    eventAttr = new InstancedBufferAttribute(data, 4);
    geo.setAttribute("aEvent", eventAttr);

    const mesh = new InstancedMesh(geo, mat, MAX_EVENTS);
    mesh.frustumCulled = false;
    mesh.renderOrder = -7;
    mesh.visible = false;
    scene.add(mesh);
    eventsMesh = mesh;
    return mesh;
  };

  const clearTimer = () => {
    if (scheduleTimer !== undefined) {
      clearTimeout(scheduleTimer);
      scheduleTimer = undefined;
    }
  };

  const randomSphereDir = (out: Vector3) => {
    const u = Math.random() * 2 - 1;
    const theta = Math.random() * Math.PI * 2;
    const s = Math.sqrt(Math.max(0, 1 - u * u));
    return out.set(s * Math.cos(theta), u * 0.78 + 0.14, s * Math.sin(theta)).normalize();
  };

  const allocSlot = (): CelestialEventSlot | null => slots.find(s => !s.active) ?? null;

  const spawnMeteor = (now: number, delayMs: number, sharedDir?: Vector3, sharedOrigin?: Vector3) => {
    const slot = allocSlot();
    if (!slot) return;
    const r = 2400 + Math.random() * 1400;
    if (sharedOrigin) {
      slot.origin.copy(sharedOrigin).addScaledVector(
        side.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5),
        480,
      );
    } else {
      randomSphereDir(slot.origin).multiplyScalar(r);
    }
    if (sharedDir) {
      slot.travel.copy(sharedDir).normalize().multiplyScalar(1150 + Math.random() * 550);
    } else {
      // Tangent direction across the sky dome so streaks read naturally instead of flying head-on.
      side.crossVectors(slot.origin, Math.abs(slot.origin.y / r) > 0.85 ? right : lookUp).normalize();
      const angle = (Math.random() - 0.5) * 1.4;
      const ca = Math.cos(angle);
      const sa = Math.sin(angle);
      xBasis.crossVectors(slot.origin, side).normalize();
      slot.travel
        .copy(side)
        .multiplyScalar(ca)
        .addScaledVector(xBasis, sa)
        .normalize()
        .multiplyScalar(1200 + Math.random() * 750);
    }
    slot.active = true;
    slot.kind = 0;
    slot.start = now + delayMs;
    slot.duration = 850 + Math.random() * 650;
    slot.width = 240 + Math.random() * 190;
    slot.height = 10 + Math.random() * 7;
    const warm = Math.random();
    slot.tint.set(warm > 0.72 ? "#ffd9a8" : warm < 0.28 ? "#b8ecff" : "#e6f0ff");
    slot.intensity = isDark ? (activeStyle === "galaxy" ? 0.92 : 0.65) : 0.34;
  };

  const spawnComet = (now: number) => {
    const slot = allocSlot();
    if (!slot) return;
    const r = 3200 + Math.random() * 900;
    randomSphereDir(slot.origin).multiplyScalar(r);
    side.crossVectors(slot.origin, Math.abs(slot.origin.y / r) > 0.85 ? right : lookUp).normalize();
    slot.travel.copy(side).multiplyScalar(1550 + Math.random() * 450);
    slot.active = true;
    slot.kind = 1;
    slot.start = now;
    slot.duration = 6500 + Math.random() * 2500;
    slot.width = 420 + Math.random() * 160;
    slot.height = 56 + Math.random() * 22;
    slot.tint.set("#a8e4ff");
    slot.intensity = isDark ? (activeStyle === "galaxy" ? 0.72 : 0.45) : 0.24;
  };

  const spawnGlint = (now: number) => {
    const slot = allocSlot();
    if (!slot) return;
    const r = 3400 + Math.random() * 1200;
    randomSphereDir(slot.origin).multiplyScalar(r);
    slot.travel.set(0, 0, 0);
    slot.active = true;
    slot.kind = 2;
    slot.start = now;
    slot.duration = 2000 + Math.random() * 900;
    slot.width = 160 + Math.random() * 90;
    slot.height = slot.width;
    slot.tint.set(Math.random() > 0.5 ? "#d6e4ff" : "#ffe6c4");
    slot.intensity = isDark ? (activeStyle === "galaxy" ? 0.85 : 0.52) : 0.28;
  };

  const scheduleNext = () => {
    clearTimer();
    if (!canRunEvents()) return;
    // First event appears relatively soon (3.5-6.5s) so users actually notice the living sky;
    // subsequent events are rarer (8-19s) to keep the map calm.
    const delay = spawnCounter === 0 ? 3500 + Math.random() * 3000 : 8000 + Math.random() * 11000;
    scheduleTimer = setTimeout(() => {
      scheduleTimer = undefined;
      if (!canRunEvents()) return;
      spawnCounter++;
      const now = performance.now();
      const roll = Math.random();
      if (roll < 0.16) {
        // Rare meteor shower burst (3 staggered parallel meteors)
        const sharedOrigin = randomSphereDir(new Vector3()).multiplyScalar(2700 + Math.random() * 900);
        const tangent = side.crossVectors(sharedOrigin, Math.abs(sharedOrigin.y) > 2200 ? right : lookUp).clone().normalize();
        spawnMeteor(now, 0, tangent, sharedOrigin);
        spawnMeteor(now, 280 + Math.random() * 180, tangent, sharedOrigin);
        spawnMeteor(now, 640 + Math.random() * 240, tangent, sharedOrigin);
      } else if (roll < 0.34) {
        spawnComet(now);
      } else if (roll < 0.52) {
        spawnGlint(now);
      } else {
        spawnMeteor(now, 0);
      }
      ensureEvents();
      onWake();
      scheduleNext();
    }, delay);
  };

  const hasActiveEvents = () => {
    for (let i = 0; i < MAX_EVENTS; i++) if (slots[i].active) return true;
    return false;
  };

  const tick = (now: number): boolean => {
    if (!eventsMesh || !eventAttr || !canRunEvents()) return false;
    let anyActive = false;
    let changed = false;
    const arr = eventAttr.array as Float32Array;

    for (let i = 0; i < MAX_EVENTS; i++) {
      const slot = slots[i];
      if (!slot.active) {
        arr[i * 4 + 2] = 0;
        continue;
      }
      changed = true;
      const elapsed = now - slot.start;
      if (elapsed < 0) {
        arr[i * 4 + 2] = 0;
        anyActive = true;
        continue;
      }
      const life = elapsed / slot.duration;
      if (life >= 1) {
        slot.active = false;
        arr[i * 4 + 2] = 0;
        scale.set(0, 0, 0);
        pos.set(0, 0, 0);
        quat.identity();
        matrix.compose(pos, quat, scale);
        eventsMesh.setMatrixAt(i, matrix);
        continue;
      }

      anyActive = true;
      pos.copy(slot.origin).addScaledVector(slot.travel, life);

      if (slot.kind === 2) {
        // Face outward toward origin (camera sits well inside the sky shell).
        zBasis.copy(pos).negate().normalize();
        xBasis.crossVectors(lookUp, zBasis);
        if (xBasis.lengthSq() < 1e-4) xBasis.set(1, 0, 0);
        xBasis.normalize();
        yBasis.crossVectors(zBasis, xBasis).normalize();
        basis.makeBasis(xBasis, yBasis, zBasis);
        quat.setFromRotationMatrix(basis);
        const pulseScale = 0.75 + 0.55 * Math.sin(life * Math.PI);
        scale.set(slot.width * pulseScale, slot.height * pulseScale, 1);
      } else {
        // Align quad +X with travel vector, facing inward toward origin.
        xBasis.copy(slot.travel).normalize();
        zBasis.copy(pos).negate().normalize();
        yBasis.crossVectors(zBasis, xBasis);
        if (yBasis.lengthSq() < 1e-4) yBasis.set(0, 1, 0);
        yBasis.normalize();
        zBasis.crossVectors(xBasis, yBasis).normalize();
        basis.makeBasis(xBasis, yBasis, zBasis);
        quat.setFromRotationMatrix(basis);
        scale.set(slot.width, slot.height, 1);
      }

      matrix.compose(pos, quat, scale);
      eventsMesh.setMatrixAt(i, matrix);
      eventsMesh.setColorAt(i, slot.tint);
      arr[i * 4] = life;
      arr[i * 4 + 1] = slot.kind;
      arr[i * 4 + 2] = slot.intensity;
    }

    if (changed) {
      eventsMesh.visible = anyActive;
      eventsMesh.instanceMatrix.needsUpdate = true;
      if (eventsMesh.instanceColor) eventsMesh.instanceColor.needsUpdate = true;
      eventAttr.needsUpdate = true;
    }
    return anyActive || changed;
  };

  const applyTheme = () => {
    const showBodies = activeStyle === "galaxy";
    if (bodies) {
      const m = bodies.material;
      const nextBlend = isDark ? AdditiveBlending : NormalBlending;
      if (m.blending !== nextBlend) {
        m.blending = nextBlend;
        m.needsUpdate = true;
      }
      m.uniforms.uDark.value = isDark ? 1 : 0;
      m.uniforms.uOpacity.value = isDark ? 0.82 : 0.3;
      bodies.visible = showBodies;
    }
    if (eventsMesh) {
      const m = eventsMesh.material;
      const nextBlend = isDark ? AdditiveBlending : NormalBlending;
      if (m.blending !== nextBlend) {
        m.blending = nextBlend;
        m.needsUpdate = true;
      }
      m.uniforms.uDark.value = isDark ? 1 : 0;
      if (activeStyle === "clean" || !motionAllowed) eventsMesh.visible = false;
    }
  };

  const disposeBuffers = () => {
    clearTimer();
    for (let i = 0; i < MAX_EVENTS; i++) slots[i].active = false;
    if (bodies) {
      scene.remove(bodies);
      bodies.geometry.dispose();
      bodies.material.dispose();
      bodies.dispose();
      bodies = null;
    }
    if (eventsMesh) {
      scene.remove(eventsMesh);
      eventsMesh.geometry.dispose();
      eventsMesh.material.dispose();
      eventsMesh.dispose();
      eventsMesh = null;
      eventAttr = null;
    }
  };

  const update = (style: MapStyle, dark: boolean) => {
    activeStyle = style;
    isDark = dark;
    if (style === "clean") {
      disposeBuffers();
      return;
    }
    if (style === "galaxy") {
      ensureBodies();
    } else if (bodies) {
      scene.remove(bodies);
      bodies.geometry.dispose();
      bodies.material.dispose();
      bodies.dispose();
      bodies = null;
    }
    applyTheme();
    if (canRunEvents()) {
      if (scheduleTimer === undefined && !hasActiveEvents()) scheduleNext();
    } else {
      clearTimer();
    }
  };

  const setTheme = (dark: boolean, style: MapStyle) => {
    isDark = dark;
    activeStyle = style;
    if (style === "clean") {
      disposeBuffers();
      return;
    }
    applyTheme();
    if (canRunEvents()) {
      if (scheduleTimer === undefined) scheduleNext();
    } else {
      clearTimer();
    }
  };

  const setMotionAllowed = (allowed: boolean) => {
    motionAllowed = allowed;
    if (!allowed) {
      clearTimer();
      for (let i = 0; i < MAX_EVENTS; i++) slots[i].active = false;
      if (eventsMesh) eventsMesh.visible = false;
    } else {
      scheduleNext();
    }
  };

  const dispose = () => {
    disposed = true;
    disposeBuffers();
    quad.dispose();
  };

  return { update, setTheme, setMotionAllowed, tick, hasActiveEvents, dispose };
}
