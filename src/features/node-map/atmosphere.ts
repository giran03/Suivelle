import {
  AdditiveBlending,
  BufferGeometry,
  Color,
  Float32BufferAttribute,
  InstancedMesh,
  Matrix4,
  NormalBlending,
  PlaneGeometry,
  Points,
  Quaternion,
  ShaderMaterial,
  Vector3,
  type Scene,
} from "three";
import { hash, type MapData, type MapStyle, type Position } from "./model";

export interface AtmosphereLayers {
  update: (
    data: MapData,
    positions: Record<string, Position>,
    workspaceColors: Record<string, string>,
    hiddenWorkspaces: string[],
    focus: Set<string> | null,
    showAll: boolean,
    style: MapStyle,
    flat: boolean,
    isDark: boolean,
    colorOf: (token: string) => Color,
  ) => void;
  setTheme: (isDark: boolean, style: MapStyle) => void;
  dispose: () => void;
}

/** Deterministic unit PRNG derived from the existing FNV hash. */
function seeded(seed: number) {
  let state = seed >>> 0 || 1;
  return () => {
    state = Math.imul(state ^ (state >>> 15), 2246822507);
    state = Math.imul(state ^ (state >>> 13), 3266489909);
    return ((state ^ (state >>> 16)) >>> 0) / 4294967296;
  };
}

/** Opaque instanced node material with hierarchy-aware lighting, Fresnel rim, and subtle micro-variation. */
export function createNodeMaterial(isDark: boolean, luminous: boolean, isHub = false): ShaderMaterial {
  return new ShaderMaterial({
    uniforms: {
      uDark: { value: isDark ? 1 : 0 },
      uRimStrength: { value: isHub ? (luminous ? 0.98 : 0.66) : luminous ? 0.68 : 0.36 },
      uCoreLift: { value: isHub ? (luminous ? 0.56 : 0.4) : luminous ? 0.24 : 0.1 },
      uIsHub: { value: isHub ? 1 : 0 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vNormalView;
      varying vec3 vViewDir;
      varying vec3 vNodeColor;
      varying vec3 vLocalPos;
      varying float vSeed;

      void main() {
        #ifdef USE_INSTANCING_COLOR
          vNodeColor = instanceColor;
        #else
          vNodeColor = vec3(0.65, 0.72, 0.85);
        #endif

        vLocalPos = position;
        vec4 worldPos = modelMatrix * instanceMatrix * vec4(position, 1.0);
        vSeed = fract(sin(dot(instanceMatrix[3].xz, vec2(12.9898, 78.233))) * 43758.5453);
        vec4 mvPos = viewMatrix * worldPos;
        vViewDir = normalize(-mvPos.xyz);

        // Uniform scaling per instance lets us skip expensive inverse-transpose on the GPU.
        mat3 nMat = mat3(viewMatrix) * mat3(modelMatrix) * mat3(instanceMatrix);
        vNormalView = normalize(nMat * normal);

        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uDark;
      uniform float uRimStrength;
      uniform float uCoreLift;
      uniform float uIsHub;
      varying vec3 vNormalView;
      varying vec3 vViewDir;
      varying vec3 vNodeColor;
      varying vec3 vLocalPos;
      varying float vSeed;

      void main() {
        vec3 n = normalize(vNormalView);
        vec3 v = normalize(vViewDir);
        float ndv = clamp(dot(n, v), 0.0, 1.0);
        float rim = (1.0 - ndv) * (1.0 - ndv);
        float core = ndv * ndv;

        // Lightweight procedural surface variation (zero texture reads).
        float wave = sin(vLocalPos.x * 5.2 + vSeed * 6.2831) * cos(vLocalPos.y * 5.2 - vLocalPos.z * 4.7);
        float grain = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5;
        vec3 hueShift = mix(vec3(-0.025, 0.005, 0.03), vec3(0.03, 0.015, -0.02), wave * 0.5 + 0.5);

        // Soft directional lift so spheres and crystals keep legible depth.
        vec3 keyDir = normalize(vec3(0.35, 0.65, 0.7));
        float ndl = clamp(dot(n, keyDir), 0.0, 1.0);
        float light = 0.72 + 0.28 * ndl;
        float spec = pow(clamp(dot(reflect(-keyDir, n), v), 0.0, 1.0), 18.0) * (0.14 + uIsHub * 0.12);

        vec3 tinted = clamp(vNodeColor + hueShift * (0.45 + 0.35 * uIsHub), 0.0, 1.0);
        vec3 base = tinted * mix(0.94, light, mix(0.75, 0.42, uIsHub));

        // Workspace hubs ("suns") get a bright, subtly warm incandescent core.
        vec3 sunCore = mix(vec3(1.0), vec3(1.0, 0.94, 0.82), 0.45) * (core * uCoreLift * (0.42 + 0.58 * uIsHub));
        vec3 halo = mix(tinted * 0.85, mix(tinted, vec3(1.0, 0.97, 0.9), 0.52 + 0.18 * uIsHub), uDark);
        vec3 finalColor = base + halo * (rim * uRimStrength) + mix(vec3(0.0), sunCore + vec3(1.0) * spec, uDark);
        finalColor += grain * (1.0 / 255.0);

        gl_FragColor = vec4(finalColor, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
}

/** Builds a static 700-star spherical shell (1 draw call, zero per-frame CPU work). */
function createStarfield(): { points: Points<BufferGeometry, ShaderMaterial> } {
  const count = 700;
  const rng = seeded(hash("suivelle:starfield"));
  const positions = new Float32Array(count * 3);
  const sizes = new Float32Array(count);
  const tints = new Float32Array(count * 3);

  for (let i = 0; i < count; i++) {
    const u = rng() * 2 - 1;
    const theta = rng() * Math.PI * 2;
    const s = Math.sqrt(Math.max(0, 1 - u * u));
    const r = 2800 + rng() * 3400;
    positions[i * 3] = s * Math.cos(theta) * r;
    positions[i * 3 + 1] = u * r;
    positions[i * 3 + 2] = s * Math.sin(theta) * r;

    const bright = rng();
    sizes[i] = 1.6 + bright * bright * 4.2;

    // Subtle cool-to-warm star temperature spread.
    const temp = rng();
    tints[i * 3] = temp < 0.3 ? 0.78 : temp > 0.78 ? 1.0 : 0.92;
    tints[i * 3 + 1] = temp < 0.3 ? 0.86 : temp > 0.78 ? 0.92 : 0.95;
    tints[i * 3 + 2] = temp < 0.3 ? 1.0 : temp > 0.78 ? 0.82 : 0.99;
  }

  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(positions, 3));
  geometry.setAttribute("aSize", new Float32BufferAttribute(sizes, 1));
  geometry.setAttribute("aTint", new Float32BufferAttribute(tints, 3));

  const material = new ShaderMaterial({
    uniforms: {
      uOpacity: { value: 0.55 },
      uDark: { value: 1 },
      uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 1.5) },
    },
    vertexShader: /* glsl */ `
      attribute float aSize;
      attribute vec3 aTint;
      uniform float uPixelRatio;
      varying vec3 vTint;

      void main() {
        vTint = aTint;
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mvPos;
        gl_PointSize = clamp(aSize * uPixelRatio * (1800.0 / max(400.0, -mvPos.z)), 1.0, 5.5);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uOpacity;
      uniform float uDark;
      varying vec3 vTint;

      void main() {
        vec2 d = gl_PointCoord - 0.5;
        float distSq = dot(d, d);
        if (distSq > 0.25) discard;
        float alpha = smoothstep(0.25, 0.02, distSq) * uOpacity;
        vec3 color = mix(vec3(0.25, 0.3, 0.42), vTint, uDark);
        gl_FragColor = vec4(color, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    fog: false,
  });

  const points = new Points(geometry, material);
  points.frustumCulled = false;
  points.renderOrder = -10;
  return { points };
}

/** GPU-billboarded radial nebula halo shader (1 draw call for all workspaces). */
function createNebulaMaterial(isDark: boolean): ShaderMaterial {
  return new ShaderMaterial({
    uniforms: {
      uOpacity: { value: isDark ? 0.24 : 0.1 },
      uDark: { value: isDark ? 1 : 0 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vTint;
      varying float vSeed;

      void main() {
        vUv = uv;
        #ifdef USE_INSTANCING_COLOR
          vTint = instanceColor;
        #else
          vTint = vec3(0.45, 0.6, 0.9);
        #endif

        vec3 center = (instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
        float scale = length(instanceMatrix[0].xyz);
        vSeed = fract(sin(dot(center.xz, vec2(12.9898, 78.233))) * 43758.5453);

        // Camera-aligned billboard vectors directly from viewMatrix (zero CPU updates on orbit).
        vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
        vec3 up    = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
        vec3 worldPos = center + (right * position.x + up * position.y) * scale;

        gl_Position = projectionMatrix * viewMatrix * vec4(worldPos, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uOpacity;
      uniform float uDark;
      varying vec2 vUv;
      varying vec3 vTint;
      varying float vSeed;

      void main() {
        vec2 p = vUv * 2.0 - 1.0;
        float r2 = dot(p, p);
        if (r2 > 1.0) discard;

        float r = sqrt(r2);
        float angle = atan(p.y, p.x);

        // Two-term spiral arm modulation with subtle dust-lane contrast (near-zero ALU cost).
        float swirl = 0.76 + 0.16 * sin(angle * 2.0 - r * 5.2 + vSeed * 6.2831) + 0.08 * cos(angle * 3.0 + r * 3.7 - vSeed * 4.1);
        float soft = exp(-r2 * 2.85) * (1.0 - smoothstep(0.66, 1.0, r));
        float dither = (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) * 0.012;

        // Warm brighter core near the hub, gently cooler and deeper toward outer arms.
        vec3 innerColor = mix(vTint, vec3(1.0, 0.94, 0.84), 0.28 * uDark);
        vec3 outerColor = mix(vTint, vec3(vTint.r * 0.75, vTint.g * 0.88, min(1.0, vTint.b * 1.18)), 0.55);
        vec3 color = mix(innerColor, outerColor, smoothstep(0.08, 0.78, r));

        float alpha = clamp(soft * swirl * uOpacity + dither * soft, 0.0, 1.0);
        gl_FragColor = vec4(color, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: isDark ? AdditiveBlending : NormalBlending,
    fog: false,
  });
}

/** Tight GPU-billboarded solar corona around workspace hubs (replaces costly fullscreen bloom). */
function createCoronaMaterial(isDark: boolean): ShaderMaterial {
  return new ShaderMaterial({
    uniforms: {
      uOpacity: { value: isDark ? 0.58 : 0.22 },
      uDark: { value: isDark ? 1 : 0 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vTint;

      void main() {
        vUv = uv;
        #ifdef USE_INSTANCING_COLOR
          vTint = instanceColor;
        #else
          vTint = vec3(0.6, 0.75, 1.0);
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
      uniform float uOpacity;
      uniform float uDark;
      varying vec2 vUv;
      varying vec3 vTint;

      void main() {
        vec2 p = vUv * 2.0 - 1.0;
        float r2 = dot(p, p);
        if (r2 > 1.0) discard;

        float r = sqrt(r2);
        float tight = exp(-r2 * 14.0);
        float wide = exp(-r2 * 3.8) * (1.0 - smoothstep(0.65, 1.0, r));
        float alpha = (tight * 0.85 + wide * 0.35) * uOpacity;
        if (alpha < 0.004) discard;

        vec3 core = mix(vTint, vec3(1.0, 0.96, 0.86), 0.72 * uDark);
        vec3 color = mix(core, vTint, smoothstep(0.08, 0.55, r));
        gl_FragColor = vec4(color, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: isDark ? AdditiveBlending : NormalBlending,
    fog: false,
  });
}

/** Anti-aliased concentric orbital ring shader (1 draw call for all workspaces). */
function createRingMaterial(isDark: boolean): ShaderMaterial {
  return new ShaderMaterial({
    uniforms: {
      uOpacity: { value: isDark ? 0.22 : 0.14 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vTint;

      void main() {
        vUv = uv;
        #ifdef USE_INSTANCING_COLOR
          vTint = instanceColor;
        #else
          vTint = vec3(0.5, 0.58, 0.72);
        #endif
        gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uOpacity;
      varying vec2 vUv;
      varying vec3 vTint;

      void main() {
        vec2 p = vUv * 2.0 - 1.0;
        float r = length(p);
        if (r > 1.0) discard;

        float fw = max(0.008, fwidth(r) * 1.4);
        float outer = 1.0 - smoothstep(0.0, fw, abs(r - 0.92));
        float inner = (1.0 - smoothstep(0.0, fw, abs(r - 0.58))) * 0.6;
        float glow = exp(-abs(r - 0.58) * 12.0) * 0.12;
        float sheen = 0.72 + 0.28 * clamp(dot(normalize(p + vec2(1e-4)), normalize(vec2(0.55, 0.8))), -1.0, 1.0);
        float alpha = (outer + inner + glow) * uOpacity * sheen;
        if (alpha < 0.004) discard;
        gl_FragColor = vec4(vTint, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    side: 2, // DoubleSide
    fog: false,
  });
}

export function createAtmosphere(scene: Scene): AtmosphereLayers {
  const quad = new PlaneGeometry(1, 1);
  let starfield: ReturnType<typeof createStarfield> | null = null;
  let nebulas: InstancedMesh<PlaneGeometry, ShaderMaterial> | null = null;
  let coronas: InstancedMesh<PlaneGeometry, ShaderMaterial> | null = null;
  let rings: InstancedMesh<PlaneGeometry, ShaderMaterial> | null = null;
  let nebulaCapacity = 0;
  let coronaCapacity = 0;
  let ringCapacity = 0;

  const ensureStars = () => {
    if (!starfield) {
      starfield = createStarfield();
      scene.add(starfield.points);
    }
    return starfield.points;
  };

  const ensureNebulas = (count: number, isDark: boolean) => {
    if (nebulas && nebulaCapacity >= count) return nebulas;
    if (nebulas) {
      scene.remove(nebulas);
      nebulas.material.dispose();
      nebulas.dispose();
    }
    nebulaCapacity = Math.max(count, 1);
    nebulas = new InstancedMesh(quad, createNebulaMaterial(isDark), nebulaCapacity);
    nebulas.frustumCulled = false;
    nebulas.renderOrder = -5;
    scene.add(nebulas);
    return nebulas;
  };

  const ensureCoronas = (count: number, isDark: boolean) => {
    if (coronas && coronaCapacity >= count) return coronas;
    if (coronas) {
      scene.remove(coronas);
      coronas.material.dispose();
      coronas.dispose();
    }
    coronaCapacity = Math.max(count, 1);
    coronas = new InstancedMesh(quad, createCoronaMaterial(isDark), coronaCapacity);
    coronas.frustumCulled = false;
    coronas.renderOrder = -1;
    scene.add(coronas);
    return coronas;
  };

  const ensureRings = (count: number, isDark: boolean) => {
    if (rings && ringCapacity >= count) return rings;
    if (rings) {
      scene.remove(rings);
      rings.material.dispose();
      rings.dispose();
    }
    ringCapacity = Math.max(count, 1);
    rings = new InstancedMesh(quad, createRingMaterial(isDark), ringCapacity);
    rings.frustumCulled = false;
    rings.renderOrder = -2;
    scene.add(rings);
    return rings;
  };

  const setTheme = (isDark: boolean, style: MapStyle) => {
    if (starfield) {
      const m = starfield.points.material;
      m.uniforms.uDark.value = isDark ? 1 : 0;
      m.uniforms.uOpacity.value = isDark ? (style === "galaxy" ? 0.62 : 0.45) : style === "galaxy" ? 0.24 : 0.16;
      starfield.points.visible = style !== "clean";
    }
    if (nebulas) {
      const m = nebulas.material;
      const nextBlend = isDark ? AdditiveBlending : NormalBlending;
      if (m.blending !== nextBlend) {
        m.blending = nextBlend;
        m.needsUpdate = true;
      }
      m.uniforms.uDark.value = isDark ? 1 : 0;
      m.uniforms.uOpacity.value = isDark ? 0.24 : 0.1;
      nebulas.visible = style === "galaxy";
    }
    if (coronas) {
      const m = coronas.material;
      const nextBlend = isDark ? AdditiveBlending : NormalBlending;
      if (m.blending !== nextBlend) {
        m.blending = nextBlend;
        m.needsUpdate = true;
      }
      m.uniforms.uDark.value = isDark ? 1 : 0;
      m.uniforms.uOpacity.value = isDark ? (style === "galaxy" ? 0.6 : 0.34) : style === "galaxy" ? 0.22 : 0.12;
      coronas.visible = style !== "clean";
    }
    if (rings) {
      rings.material.uniforms.uOpacity.value = isDark ? (style === "galaxy" ? 0.22 : 0.18) : 0.12;
      rings.visible = style !== "clean";
    }
  };

  const matrix = new Matrix4();
  const pos = new Vector3();
  const quat = new Quaternion();
  const scale = new Vector3();
  const xAxis = new Vector3(1, 0, 0);
  const zAxis = new Vector3(0, 0, 1);
  const tiltQ = new Quaternion();
  const spinQ = new Quaternion();
  const dimTint = new Color();

  const update: AtmosphereLayers["update"] = (
    data,
    positions,
    workspaceColors,
    hiddenWorkspaces,
    focus,
    showAll,
    style,
    flat,
    isDark,
    colorOf,
  ) => {
    if (style === "clean") {
      disposeLayers();
      return;
    }

    if (style !== "galaxy" && nebulas) {
      scene.remove(nebulas);
      nebulas.material.dispose();
      nebulas.dispose();
      nebulas = null;
      nebulaCapacity = 0;
    }

    ensureStars();

    const hubs = data.nodes.filter(n => n.kind === "workspace" && positions[n.id] && !hiddenWorkspaces.includes(n.workspaceId));
    if (!hubs.length) {
      if (nebulas) nebulas.visible = false;
      if (coronas) coronas.visible = false;
      if (rings) rings.visible = false;
      setTheme(isDark, style);
      return;
    }

    // Compute approximate bounding radius per workspace so halos wrap each cluster cleanly.
    const hubByWs = new Map(hubs.map(h => [h.workspaceId, h]));
    const radiusByWs = new Map<string, number>();
    for (const node of data.nodes) {
      if (node.kind === "workspace") continue;
      const p = positions[node.id];
      const hub = hubByWs.get(node.workspaceId);
      const hp = hub ? positions[hub.id] : undefined;
      if (!p || !hp) continue;
      const d = Math.hypot(p.x - hp.x, p.y - hp.y, p.z - hp.z);
      const prev = radiusByWs.get(node.workspaceId) ?? 0;
      if (d > prev) radiusByWs.set(node.workspaceId, d);
    }

    const ringMesh = ensureRings(hubs.length, isDark);
    const coronaMesh = ensureCoronas(hubs.length, isDark);
    const nebulaMesh = style === "galaxy" ? ensureNebulas(hubs.length, isDark) : null;
    ringMesh.count = hubs.length;
    coronaMesh.count = hubs.length;
    if (nebulaMesh) nebulaMesh.count = hubs.length;

    const bg = colorOf("--background");

    hubs.forEach((hub, i) => {
      const hp = positions[hub.id];
      const spread = Math.min(900, Math.max(180, radiusByWs.get(hub.workspaceId) ?? 240));
      const baseColor = colorOf(workspaceColors[hub.workspaceId] ?? "--accent-ui");
      const dimmed = !!focus && !focus.has(hub.id) && showAll;
      const tint = dimmed ? dimTint.copy(baseColor).lerp(bg, 0.72) : baseColor;

      // Orbital ring: flat in 2D, gently tilted orbital plane in 3D.
      pos.set(hp.x, hp.y, hp.z);
      if (flat) {
        quat.identity();
      } else {
        const seed = hash(hub.workspaceId);
        const tilt = 0.95 + ((seed % 100) / 100) * 0.55;
        const spin = (((seed >>> 8) % 100) / 100) * Math.PI * 2;
        tiltQ.setFromAxisAngle(xAxis, tilt);
        spinQ.setFromAxisAngle(zAxis, spin);
        quat.multiplyQuaternions(spinQ, tiltQ);
      }
      const ringSize = spread * 2.15;
      scale.set(ringSize, ringSize, 1);
      matrix.compose(pos, quat, scale);
      ringMesh.setMatrixAt(i, matrix);
      ringMesh.setColorAt(i, tint);

      if (nebulaMesh) {
        const nebulaSize = spread * 2.7;
        scale.set(nebulaSize, nebulaSize, 1);
        quat.identity();
        matrix.compose(pos, quat, scale);
        nebulaMesh.setMatrixAt(i, matrix);
        nebulaMesh.setColorAt(i, tint);
      }

      const coronaSize = Math.min(260, Math.max(120, spread * 0.56));
      scale.set(coronaSize, coronaSize, 1);
      quat.identity();
      matrix.compose(pos, quat, scale);
      coronaMesh.setMatrixAt(i, matrix);
      coronaMesh.setColorAt(i, tint);
    });

    ringMesh.instanceMatrix.needsUpdate = true;
    if (ringMesh.instanceColor) ringMesh.instanceColor.needsUpdate = true;
    coronaMesh.instanceMatrix.needsUpdate = true;
    if (coronaMesh.instanceColor) coronaMesh.instanceColor.needsUpdate = true;
    if (nebulaMesh) {
      nebulaMesh.instanceMatrix.needsUpdate = true;
      if (nebulaMesh.instanceColor) nebulaMesh.instanceColor.needsUpdate = true;
    }

    setTheme(isDark, style);
  };

  const disposeLayers = () => {
    if (starfield) {
      scene.remove(starfield.points);
      starfield.points.geometry.dispose();
      starfield.points.material.dispose();
      starfield = null;
    }
    if (nebulas) {
      scene.remove(nebulas);
      nebulas.material.dispose();
      nebulas.dispose();
      nebulas = null;
      nebulaCapacity = 0;
    }
    if (coronas) {
      scene.remove(coronas);
      coronas.material.dispose();
      coronas.dispose();
      coronas = null;
      coronaCapacity = 0;
    }
    if (rings) {
      scene.remove(rings);
      rings.material.dispose();
      rings.dispose();
      rings = null;
      ringCapacity = 0;
    }
  };

  const dispose = () => {
    disposeLayers();
    quad.dispose();
  };

  return { update, setTheme, dispose };
}
