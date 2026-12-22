import {
  AdditiveBlending,
  BufferGeometry,
  Color,
  DoubleSide,
  Float32BufferAttribute,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  NormalBlending,
  type PlaneGeometry,
  Points,
  Quaternion,
  ShaderMaterial,
  SphereGeometry,
  Vector3,
  type Scene,
} from "three";
import { hash, type MapStyle } from "./model";

/** Base planet radius matching foreground page nodes in MapCanvas (radius 5). */
export const PLANET_BASE_RADIUS = 5;

export interface CosmosLayers {
  setTheme: (isDark: boolean, style: MapStyle) => void;
  dispose: () => void;
}

export interface StarfieldData {
  count: number;
  positions: Float32Array;
  sizes: Float32Array;
  tints: Float32Array;
  spikes: Float32Array;
}

export type PlanetKind = "terrestrial" | "ocean" | "ice" | "gas";

export interface PlanetSpec {
  x: number;
  y: number;
  z: number;
  radius: number;
  kind: PlanetKind;
  isMoon: boolean;
  colorA: [number, number, number];
  colorB: [number, number, number];
  rimColor: [number, number, number];
  seed: number;
  bandFreq: number;
  atmoStrength: number;
}

export interface RingSpec {
  x: number;
  y: number;
  z: number;
  radius: number;
  tilt: number;
  spin: number;
  color: [number, number, number];
}

export interface PlanetSystemData {
  bodies: PlanetSpec[];
  rings: RingSpec[];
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

// Astronomical spectral star colors (O/B blue-white, A white, F cream, G warm gold, K amber, M soft rose).
const STAR_SPECTRA: readonly [number, number, number][] = [
  [0.66, 0.80, 1.00], // O/B blue-white
  [0.78, 0.88, 1.00], // B/A ice-blue
  [0.95, 0.96, 1.00], // A crisp white
  [1.00, 0.97, 0.90], // F cream
  [1.00, 0.91, 0.72], // G solar gold
  [1.00, 0.78, 0.56], // K warm amber
  [1.00, 0.68, 0.62], // M soft rose
];

// Diverse planet surface & atmosphere palettes.
const PLANET_PALETTES: Record<
  PlanetKind,
  readonly { a: [number, number, number]; b: [number, number, number]; rim: [number, number, number] }[]
> = {
  terrestrial: [
    { a: [0.76, 0.38, 0.24], b: [0.46, 0.22, 0.16], rim: [0.95, 0.58, 0.42] }, // Terracotta Mars
    { a: [0.54, 0.56, 0.62], b: [0.32, 0.34, 0.39], rim: [0.75, 0.80, 0.90] }, // Lunar slate
    { a: [0.68, 0.48, 0.54], b: [0.38, 0.26, 0.34], rim: [0.88, 0.66, 0.76] }, // Dusty rose
    { a: [0.30, 0.26, 0.32], b: [0.88, 0.42, 0.18], rim: [1.00, 0.56, 0.24] }, // Ember obsidian
  ],
  ocean: [
    { a: [0.18, 0.46, 0.86], b: [0.86, 0.92, 0.98], rim: [0.48, 0.78, 1.00] }, // Cerulean ocean
    { a: [0.14, 0.62, 0.64], b: [0.72, 0.94, 0.88], rim: [0.42, 0.90, 0.86] }, // Exoplanet teal
    { a: [0.44, 0.38, 0.78], b: [0.78, 0.74, 0.96], rim: [0.70, 0.64, 1.00] }, // Twilight lavender
  ],
  ice: [
    { a: [0.58, 0.86, 0.94], b: [0.34, 0.62, 0.78], rim: [0.76, 0.96, 1.00] }, // Ice-cyan Uranus
    { a: [0.80, 0.86, 0.94], b: [0.54, 0.64, 0.76], rim: [0.90, 0.95, 1.00] }, // Frosted Pluto
    { a: [0.64, 0.74, 0.92], b: [0.38, 0.48, 0.72], rim: [0.78, 0.86, 1.00] }, // Glacial sapphire
  ],
  gas: [
    { a: [0.84, 0.60, 0.40], b: [0.62, 0.36, 0.24], rim: [0.96, 0.76, 0.56] }, // Ochre Jupiter
    { a: [0.88, 0.78, 0.58], b: [0.68, 0.56, 0.38], rim: [0.98, 0.90, 0.72] }, // Pale-gold Saturn
    { a: [0.24, 0.52, 0.92], b: [0.14, 0.32, 0.70], rim: [0.46, 0.74, 1.00] }, // Deep Neptune
    { a: [0.70, 0.48, 0.82], b: [0.46, 0.28, 0.62], rim: [0.86, 0.68, 0.98] }, // Violet giant
  ],
};

/** Generates 4,200 static stars spanning r = 1,600..38,000 with a tilted galactic band. */
export function generateStarfieldData(): StarfieldData {
  const count = 4200;
  const rng = seeded(hash("suivelle:starfield:v2"));
  const positions = new Float32Array(count * 3);
  const sizes = new Float32Array(count);
  const tints = new Float32Array(count * 3);
  const spikes = new Float32Array(count);

  // Tilt the galactic plane ~28 degrees around X and ~18 degrees around Z.
  const tilt = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0.35).normalize(), 0.49);
  const dir = new Vector3();

  for (let i = 0; i < count; i++) {
    const inBand = i < count * 0.35;
    const theta = rng() * Math.PI * 2;
    const u = inBand ? (rng() + rng() - 1) * 0.22 : rng() * 2 - 1;
    const s = Math.sqrt(Math.max(0, 1 - u * u));

    // Stratified shells from 1,600 (near foreground) out to 38,000 (deep sky past maxDistance 30,000).
    const shell = rng();
    const r = shell < 0.2
      ? 1600 + rng() * 4400
      : shell < 0.6
        ? 6000 + rng() * 14000
        : 20000 + rng() * 18000;

    dir.set(s * Math.cos(theta), u, s * Math.sin(theta));
    if (inBand) dir.applyQuaternion(tilt);

    positions[i * 3] = dir.x * r;
    positions[i * 3 + 1] = dir.y * r;
    positions[i * 3 + 2] = dir.z * r;

    const bright = rng();
    const isHero = bright > 0.94;
    sizes[i] = isHero ? 4.4 + rng() * 2.8 : 1.3 + bright * bright * 3.4;
    spikes[i] = isHero ? 0.65 + rng() * 0.35 : 0;

    const spec = STAR_SPECTRA[Math.floor(rng() * STAR_SPECTRA.length)];
    const jitter = 0.92 + rng() * 0.12;
    tints[i * 3] = Math.min(1, spec[0] * jitter);
    tints[i * 3 + 1] = Math.min(1, spec[1] * jitter);
    tints[i * 3 + 2] = Math.min(1, spec[2] * jitter);
  }

  return { count, positions, sizes, tints, spikes };
}

/** Generates ~52 planets, ~16 orbiting moons, and ~18 planetary ring systems. */
export function generatePlanetData(): PlanetSystemData {
  const planetCount = 52;
  const rng = seeded(hash("suivelle:planets:v1"));
  const bodies: PlanetSpec[] = [];
  const rings: RingSpec[] = [];
  const kinds: PlanetKind[] = ["terrestrial", "ocean", "ice", "gas"];

  for (let i = 0; i < planetCount; i++) {
    const u = rng() * 2 - 1;
    const theta = rng() * Math.PI * 2;
    const s = Math.sqrt(Math.max(0, 1 - u * u));
    // Place planets outside the workspace core (r >= 1400) up to mid-deep space (r <= 14000).
    const r = 1400 + Math.pow(rng(), 0.85) * 12600;
    const x = s * Math.cos(theta) * r;
    const y = u * r;
    const z = s * Math.sin(theta) * r;

    const kindRoll = rng();
    const kind: PlanetKind =
      kindRoll < 0.32 ? "terrestrial" : kindRoll < 0.54 ? "ocean" : kindRoll < 0.72 ? "ice" : "gas";

    let radius: number;
    if (kind === "terrestrial") radius = PLANET_BASE_RADIUS * (0.85 + rng() * 0.6);
    else if (kind === "ocean") radius = PLANET_BASE_RADIUS * (1.25 + rng() * 0.75);
    else if (kind === "ice") radius = PLANET_BASE_RADIUS * (0.85 + rng() * 0.75);
    else radius = PLANET_BASE_RADIUS * (2.1 + rng() * 1.5);

    const choices = PLANET_PALETTES[kind];
    const pal = choices[Math.floor(rng() * choices.length)];
    const seed = rng() * 100;
    const bandFreq = kind === "gas" ? 7 + rng() * 9 : kind === "ocean" ? 3 + rng() * 3 : 4 + rng() * 5;
    const atmoStrength = kind === "terrestrial" ? 0.25 + rng() * 0.35 : 0.6 + rng() * 0.4;

    bodies.push({
      x,
      y,
      z,
      radius,
      kind,
      isMoon: false,
      colorA: pal.a,
      colorB: pal.b,
      rimColor: pal.rim,
      seed,
      bandFreq,
      atmoStrength,
    });

    // ~18 ringed worlds (mostly gas giants and a few ice worlds).
    if ((kind === "gas" && rng() < 0.78) || (kind === "ice" && rng() < 0.35)) {
      if (rings.length < 18) {
        rings.push({
          x,
          y,
          z,
          radius: radius * (2.1 + rng() * 0.85),
          tilt: 0.35 + rng() * 1.1,
          spin: rng() * Math.PI * 2,
          color: [
            Math.min(1, pal.rim[0] * 0.92 + 0.08),
            Math.min(1, pal.rim[1] * 0.92 + 0.08),
            Math.min(1, pal.rim[2] * 0.92 + 0.08),
          ],
        });
      }
    }

    // ~16 orbiting moons around larger worlds, sharing the same InstancedMesh.
    if ((kind === "gas" || kind === "ocean") && rng() < 0.6 && bodies.length < planetCount + 16) {
      const mAngle = rng() * Math.PI * 2;
      const mElev = (rng() - 0.5) * 0.8;
      const mDist = radius * (1.85 + rng() * 1.1);
      const moonPal = PLANET_PALETTES[kinds[Math.floor(rng() * 3)]][0];
      const moonRadius = Math.max(2.0, radius * (0.28 + rng() * 0.14));
      bodies.push({
        x: x + Math.cos(mAngle) * mDist,
        y: y + mElev * mDist * 0.5,
        z: z + Math.sin(mAngle) * mDist,
        radius: moonRadius,
        kind: "terrestrial",
        isMoon: true,
        colorA: moonPal.a,
        colorB: moonPal.b,
        rimColor: moonPal.rim,
        seed: rng() * 100,
        bandFreq: 4 + rng() * 4,
        atmoStrength: 0.15,
      });
    }
  }

  return { bodies, rings };
}

function createStarfield(): { points: Points<BufferGeometry, ShaderMaterial> } {
  const { positions, sizes, tints, spikes } = generateStarfieldData();
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(positions, 3));
  geometry.setAttribute("aSize", new Float32BufferAttribute(sizes, 1));
  geometry.setAttribute("aTint", new Float32BufferAttribute(tints, 3));
  geometry.setAttribute("aSpike", new Float32BufferAttribute(spikes, 1));

  const material = new ShaderMaterial({
    uniforms: {
      uOpacity: { value: 0.72 },
      uDark: { value: 1 },
      uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 1.5) },
    },
    vertexShader: /* glsl */ `
      attribute float aSize;
      attribute vec3 aTint;
      attribute float aSpike;
      uniform float uPixelRatio;
      varying vec3 vTint;
      varying float vSpike;

      void main() {
        vTint = aTint;
        vSpike = aSpike;
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mvPos;
        float distScale = 2400.0 / max(800.0, -mvPos.z * 0.35);
        gl_PointSize = clamp(aSize * uPixelRatio * distScale, 1.1, aSpike > 0.0 ? 11.0 : 5.5);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uOpacity;
      uniform float uDark;
      varying vec3 vTint;
      varying float vSpike;

      void main() {
        vec2 d = gl_PointCoord - 0.5;
        float distSq = dot(d, d);
        if (distSq > 0.25) discard;

        float core = smoothstep(0.25, 0.015, distSq);
        float flare = 0.0;
        if (vSpike > 0.0) {
          float ax = exp(-abs(d.y) * 26.0) * exp(-abs(d.x) * 6.5);
          float ay = exp(-abs(d.x) * 26.0) * exp(-abs(d.y) * 6.5);
          flare = (ax + ay) * 0.75 * vSpike;
          core = smoothstep(0.18, 0.005, distSq);
        }
        float alpha = clamp((core + flare) * uOpacity, 0.0, 1.0);
        vec3 color = mix(vec3(0.25, 0.30, 0.42), vTint, uDark);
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

function createPlanetMeshes(quad: PlaneGeometry): {
  planets: InstancedMesh<SphereGeometry, ShaderMaterial>;
  rings: InstancedMesh<PlaneGeometry, ShaderMaterial>;
} {
  const { bodies, rings: ringSpecs } = generatePlanetData();
  const count = bodies.length;
  const sphere = new SphereGeometry(1, 16, 12);

  const colorA = new Float32Array(count * 3);
  const colorB = new Float32Array(count * 3);
  const rimColor = new Float32Array(count * 3);
  const params = new Float32Array(count * 4);

  const kindCode: Record<PlanetKind, number> = { terrestrial: 0, ocean: 1, ice: 2, gas: 3 };
  const matrix = new Matrix4();
  const pos = new Vector3();
  const quat = new Quaternion();
  const scale = new Vector3();

  const planetMat = new ShaderMaterial({
    uniforms: {
      uDark: { value: 1 },
      uOpacity: { value: 1 },
    },
    vertexShader: /* glsl */ `
      attribute vec3 aColorA;
      attribute vec3 aColorB;
      attribute vec3 aRimColor;
      attribute vec4 aParams;

      varying vec3 vNormalView;
      varying vec3 vViewDir;
      varying vec3 vLocalPos;
      varying vec3 vColorA;
      varying vec3 vColorB;
      varying vec3 vRimColor;
      varying vec4 vParams;

      void main() {
        vColorA = aColorA;
        vColorB = aColorB;
        vRimColor = aRimColor;
        vParams = aParams;
        vLocalPos = position;

        vec4 worldPos = modelMatrix * instanceMatrix * vec4(position, 1.0);
        vec4 mvPos = viewMatrix * worldPos;
        vViewDir = normalize(-mvPos.xyz);

        mat3 nMat = mat3(viewMatrix) * mat3(modelMatrix) * mat3(instanceMatrix);
        vNormalView = normalize(nMat * normal);

        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uDark;
      uniform float uOpacity;

      varying vec3 vNormalView;
      varying vec3 vViewDir;
      varying vec3 vLocalPos;
      varying vec3 vColorA;
      varying vec3 vColorB;
      varying vec3 vRimColor;
      varying vec4 vParams;

      void main() {
        vec3 n = normalize(vNormalView);
        vec3 v = normalize(vViewDir);
        vec3 p = normalize(vLocalPos);

        float kind = vParams.x;
        float seed = vParams.y;
        float freq = vParams.z;
        float atmo = vParams.w;

        // Procedural surface patterns by planet type (zero textures).
        float t = 0.5;
        if (kind > 2.5) {
          // Gas giant: latitude bands with subtle storm swirl.
          float warp = sin(p.x * 4.0 + seed) * cos(p.z * 3.5 - seed) * 0.14;
          t = 0.5 + 0.5 * sin((p.y + warp) * freq + seed);
        } else if (kind > 1.5) {
          // Ice dwarf: smooth polar cap & subtle bands.
          float bands = sin(p.y * freq + seed) * 0.35;
          float polar = smoothstep(0.55, 0.92, abs(p.y));
          t = clamp(0.45 + bands + polar * 0.45, 0.0, 1.0);
        } else if (kind > 0.5) {
          // Ocean/cloud world: continents & wispy cloud swirls.
          float cont = sin(p.x * 3.2 + seed) * cos(p.z * 3.0 - seed * 0.7) + 0.4 * sin(p.y * 4.5 + seed);
          t = smoothstep(-0.15, 0.55, cont);
        } else {
          // Terrestrial/cratered world: mottled terrain.
          float mott = sin(p.x * freq + seed) * sin(p.y * freq * 0.9 - seed) * cos(p.z * freq * 1.1);
          t = smoothstep(-0.4, 0.45, mott);
        }

        vec3 surface = mix(vColorA, vColorB, t);

        // Directional sunlight with soft terminator shadow + ambient night-side visibility.
        vec3 sunDir = normalize(vec3(0.55, 0.42, 0.72));
        float ndl = dot(n, sunDir);
        float diffuse = smoothstep(-0.18, 0.85, ndl);
        float ambient = mix(0.48, 0.14, uDark);
        vec3 lit = surface * (ambient + (1.0 - ambient) * diffuse);

        // Atmospheric Fresnel rim glow on the lit hemisphere.
        float ndv = clamp(dot(n, v), 0.0, 1.0);
        float rim = pow(1.0 - ndv, 2.8) * atmo * (0.35 + 0.65 * clamp(ndl + 0.35, 0.0, 1.0));
        vec3 finalColor = lit + vRimColor * rim * mix(0.45, 1.0, uDark);

        gl_FragColor = vec4(finalColor, uOpacity);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
    transparent: false,
    depthWrite: true,
    fog: false,
  });

  const planets = new InstancedMesh(sphere, planetMat, count);
  planets.frustumCulled = false;
  planets.renderOrder = -4;

  for (let i = 0; i < count; i++) {
    const b = bodies[i];
    pos.set(b.x, b.y, b.z);
    quat.identity();
    scale.set(b.radius, b.radius, b.radius);
    matrix.compose(pos, quat, scale);
    planets.setMatrixAt(i, matrix);

    colorA.set(b.colorA, i * 3);
    colorB.set(b.colorB, i * 3);
    rimColor.set(b.rimColor, i * 3);
    params[i * 4] = kindCode[b.kind];
    params[i * 4 + 1] = b.seed;
    params[i * 4 + 2] = b.bandFreq;
    params[i * 4 + 3] = b.atmoStrength;
  }

  sphere.setAttribute("aColorA", new InstancedBufferAttribute(colorA, 3));
  sphere.setAttribute("aColorB", new InstancedBufferAttribute(colorB, 3));
  sphere.setAttribute("aRimColor", new InstancedBufferAttribute(rimColor, 3));
  sphere.setAttribute("aParams", new InstancedBufferAttribute(params, 4));
  planets.instanceMatrix.needsUpdate = true;

  // Planetary rings sharing the caller's quad PlaneGeometry(1, 1).
  const ringMat = new ShaderMaterial({
    uniforms: {
      uOpacity: { value: 0.62 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vTint;

      void main() {
        vUv = uv;
        #ifdef USE_INSTANCING_COLOR
          vTint = instanceColor;
        #else
          vTint = vec3(0.85, 0.82, 0.74);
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
        if (r < 0.44 || r > 0.98) discard;

        // Multi-band ring structure with a Cassini-style gap around r = 0.74.
        float outerFade = smoothstep(0.98, 0.90, r) * smoothstep(0.44, 0.50, r);
        float gap = 1.0 - 0.82 * exp(-pow((r - 0.74) / 0.032, 2.0));
        float fineBands = 0.65 + 0.35 * sin(r * 46.0);
        float alpha = outerFade * gap * fineBands * uOpacity;
        if (alpha < 0.01) discard;

        gl_FragColor = vec4(vTint, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    side: DoubleSide,
    fog: false,
  });

  const rings = new InstancedMesh(quad, ringMat, Math.max(1, ringSpecs.length));
  rings.count = ringSpecs.length;
  rings.frustumCulled = false;
  rings.renderOrder = -3;

  const xAxis = new Vector3(1, 0, 0);
  const zAxis = new Vector3(0, 0, 1);
  const tiltQ = new Quaternion();
  const spinQ = new Quaternion();
  const c = new Color();

  for (let i = 0; i < ringSpecs.length; i++) {
    const r = ringSpecs[i];
    pos.set(r.x, r.y, r.z);
    tiltQ.setFromAxisAngle(xAxis, r.tilt);
    spinQ.setFromAxisAngle(zAxis, r.spin);
    quat.multiplyQuaternions(spinQ, tiltQ);
    scale.set(r.radius * 2, r.radius * 2, 1);
    matrix.compose(pos, quat, scale);
    rings.setMatrixAt(i, matrix);
    rings.setColorAt(i, c.setRGB(r.color[0], r.color[1], r.color[2]));
  }
  rings.instanceMatrix.needsUpdate = true;
  if (rings.instanceColor) rings.instanceColor.needsUpdate = true;

  return { planets, rings };
}

function createDistantGalaxies(quad: PlaneGeometry): InstancedMesh<PlaneGeometry, ShaderMaterial> {
  const count = 32;
  const rng = seeded(hash("suivelle:galaxies:v1"));
  const palette: readonly [number, number, number][] = [
    [0.62, 0.56, 0.96], // Violet-indigo
    [0.94, 0.72, 0.68], // Rose-gold
    [0.54, 0.78, 0.98], // Sapphire
    [0.96, 0.84, 0.62], // Pale amber
    [0.58, 0.88, 0.84], // Seafoam
  ];

  const mat = new ShaderMaterial({
    uniforms: {
      uOpacity: { value: 0.38 },
      uDark: { value: 1 },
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
          vTint = vec3(0.7, 0.75, 0.95);
        #endif
        vec3 center = (instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
        vSeed = fract(sin(dot(center, vec3(12.9898, 78.233, 37.719))) * 43758.5453);
        gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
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

        // ~25% elliptical galaxies, ~75% 2-arm or 3-arm spiral galaxies.
        float arms = vSeed < 0.25 ? 0.0 : (vSeed < 0.72 ? 2.0 : 3.0);
        float spiral = arms > 0.0
          ? 0.55 + 0.45 * sin(angle * arms - r * 7.2 + vSeed * 6.2831)
          : 0.85;
        float core = exp(-r2 * 18.0);
        float disk = exp(-r2 * 3.8) * (1.0 - smoothstep(0.62, 1.0, r));
        float alpha = clamp((core * 0.9 + disk * spiral * 0.75) * uOpacity, 0.0, 1.0);
        if (alpha < 0.004) discard;

        vec3 coreColor = mix(vTint, vec3(1.0, 0.94, 0.82), 0.75 * uDark);
        vec3 color = mix(coreColor, vTint, smoothstep(0.05, 0.55, r));
        gl_FragColor = vec4(color, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    side: DoubleSide,
    blending: AdditiveBlending,
    fog: false,
  });

  const mesh = new InstancedMesh(quad, mat, count);
  mesh.frustumCulled = false;
  mesh.renderOrder = -8;

  const matrix = new Matrix4();
  const pos = new Vector3();
  const quat = new Quaternion();
  const scale = new Vector3();
  const axis = new Vector3();
  const c = new Color();

  for (let i = 0; i < count; i++) {
    const u = rng() * 2 - 1;
    const theta = rng() * Math.PI * 2;
    const s = Math.sqrt(Math.max(0, 1 - u * u));
    const r = 6500 + rng() * 23500;
    pos.set(s * Math.cos(theta) * r, u * r, s * Math.sin(theta) * r);

    axis.set(rng() - 0.5, rng() - 0.5, rng() - 0.5).normalize();
    quat.setFromAxisAngle(axis, rng() * Math.PI * 2);

    const size = 320 + rng() * 1180;
    scale.set(size, size * (0.55 + rng() * 0.45), 1);
    matrix.compose(pos, quat, scale);
    mesh.setMatrixAt(i, matrix);

    const tint = palette[Math.floor(rng() * palette.length)];
    mesh.setColorAt(i, c.setRGB(tint[0], tint[1], tint[2]));
  }
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  return mesh;
}

function createDeepNebulas(quad: PlaneGeometry): InstancedMesh<PlaneGeometry, ShaderMaterial> {
  const count = 20;
  const rng = seeded(hash("suivelle:deep-nebulas:v1"));
  const palette: readonly [number, number, number][] = [
    [0.42, 0.36, 0.88], // Deep indigo
    [0.82, 0.42, 0.62], // Nebula rose
    [0.28, 0.62, 0.84], // Orion cyan
    [0.64, 0.48, 0.86], // Amethyst
  ];

  const mat = new ShaderMaterial({
    uniforms: {
      uOpacity: { value: 0.14 },
      uDark: { value: 1 },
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
          vTint = vec3(0.45, 0.55, 0.9);
        #endif
        vec3 center = (instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
        float scale = length(instanceMatrix[0].xyz);
        vSeed = fract(sin(dot(center, vec3(12.9898, 78.233, 37.719))) * 43758.5453);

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
        float wisp = 0.65
          + 0.22 * sin(p.x * 3.8 + vSeed * 6.2831) * cos(p.y * 3.2 - vSeed * 4.1)
          + 0.13 * cos((p.x + p.y) * 5.2 + vSeed * 9.0);
        float soft = exp(-r2 * 2.6) * (1.0 - smoothstep(0.65, 1.0, r));
        float dither = (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) * 0.01;
        float alpha = clamp(soft * wisp * uOpacity + dither * soft, 0.0, 1.0);
        if (alpha < 0.003) discard;

        vec3 color = mix(vTint * 0.85, vTint, uDark);
        gl_FragColor = vec4(color, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    fog: false,
  });

  const mesh = new InstancedMesh(quad, mat, count);
  mesh.frustumCulled = false;
  mesh.renderOrder = -9;

  const matrix = new Matrix4();
  const pos = new Vector3();
  const quat = new Quaternion();
  const scale = new Vector3();
  const c = new Color();

  for (let i = 0; i < count; i++) {
    const u = rng() * 2 - 1;
    const theta = rng() * Math.PI * 2;
    const s = Math.sqrt(Math.max(0, 1 - u * u));
    const r = 8500 + rng() * 23500;
    pos.set(s * Math.cos(theta) * r, u * r, s * Math.sin(theta) * r);

    const size = 2400 + rng() * 3200;
    scale.set(size, size, 1);
    matrix.compose(pos, quat, scale);
    mesh.setMatrixAt(i, matrix);

    const tint = palette[Math.floor(rng() * palette.length)];
    mesh.setColorAt(i, c.setRGB(tint[0], tint[1], tint[2]));
  }
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  return mesh;
}

function createComets(quad: PlaneGeometry): InstancedMesh<PlaneGeometry, ShaderMaterial> {
  const count = 12;
  const rng = seeded(hash("suivelle:comets:v1"));

  const mat = new ShaderMaterial({
    uniforms: {
      uOpacity: { value: 0.72 },
      uDark: { value: 1 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vTint;

      void main() {
        vUv = uv;
        #ifdef USE_INSTANCING_COLOR
          vTint = instanceColor;
        #else
          vTint = vec3(0.75, 0.92, 1.0);
        #endif
        gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uOpacity;
      uniform float uDark;
      varying vec2 vUv;
      varying vec3 vTint;

      void main() {
        // Coma sits at u = 0.14, tail streams along +u toward 1.0.
        vec2 head = vUv - vec2(0.14, 0.5);
        float coma = exp(-dot(head, head) * 140.0);

        float tailProgress = clamp((vUv.x - 0.14) / 0.86, 0.0, 1.0);
        float tailMask = step(0.14, vUv.x);
        float tailHalfWidth = mix(0.06, 0.34, tailProgress);
        float crossDist = abs(vUv.y - 0.5) / tailHalfWidth;
        float tail = tailMask * exp(-crossDist * crossDist * 2.4) * pow(1.0 - tailProgress, 1.7) * 0.68;

        float alpha = clamp((coma + tail) * uOpacity, 0.0, 1.0);
        if (alpha < 0.005) discard;

        vec3 comaColor = mix(vTint, vec3(1.0), 0.7 * uDark);
        vec3 color = mix(vTint, comaColor, clamp(coma * 1.4, 0.0, 1.0));
        gl_FragColor = vec4(color, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    side: DoubleSide,
    blending: AdditiveBlending,
    fog: false,
  });

  const mesh = new InstancedMesh(quad, mat, count);
  mesh.frustumCulled = false;
  mesh.renderOrder = -6;

  const matrix = new Matrix4();
  const pos = new Vector3();
  const quat = new Quaternion();
  const scale = new Vector3();
  const radial = new Vector3();
  const xAxis = new Vector3(1, 0, 0);
  const c = new Color();

  for (let i = 0; i < count; i++) {
    const u = rng() * 2 - 1;
    const theta = rng() * Math.PI * 2;
    const s = Math.sqrt(Math.max(0, 1 - u * u));
    const r = 3200 + rng() * 14800;
    pos.set(s * Math.cos(theta) * r, u * r, s * Math.sin(theta) * r);

    // Orient comet tail radially away from the center (+X in quad space points outward).
    radial.copy(pos).normalize();
    quat.setFromUnitVectors(xAxis, radial);

    const len = 260 + rng() * 340;
    scale.set(len, len * 0.24, 1);
    matrix.compose(pos, quat, scale);
    mesh.setMatrixAt(i, matrix);

    const cool = rng();
    mesh.setColorAt(i, c.setRGB(0.68 + cool * 0.2, 0.88 + cool * 0.08, 1.0));
  }
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  return mesh;
}

export function createCosmos(scene: Scene, quad: PlaneGeometry): CosmosLayers {
  const starfield = createStarfield();
  const { planets, rings } = createPlanetMeshes(quad);
  const galaxies = createDistantGalaxies(quad);
  const deepNebulas = createDeepNebulas(quad);
  const comets = createComets(quad);

  scene.add(starfield.points, planets, rings, galaxies, deepNebulas, comets);

  const setAdditive = (mat: ShaderMaterial, isDark: boolean) => {
    const next = isDark ? AdditiveBlending : NormalBlending;
    if (mat.blending !== next) {
      mat.blending = next;
      mat.needsUpdate = true;
    }
  };

  const setTheme = (isDark: boolean, style: MapStyle) => {
    const visible = style !== "clean";
    const isGalaxy = style === "galaxy";

    starfield.points.visible = visible;
    starfield.points.material.uniforms.uDark.value = isDark ? 1 : 0;
    starfield.points.material.uniforms.uOpacity.value = isDark
      ? isGalaxy
        ? 0.78
        : 0.54
      : isGalaxy
        ? 0.28
        : 0.18;

    planets.visible = visible;
    planets.material.uniforms.uDark.value = isDark ? 1 : 0;

    rings.visible = visible;
    rings.material.uniforms.uOpacity.value = isDark ? (isGalaxy ? 0.62 : 0.45) : 0.34;

    galaxies.visible = visible;
    setAdditive(galaxies.material, isDark);
    galaxies.material.uniforms.uDark.value = isDark ? 1 : 0;
    galaxies.material.uniforms.uOpacity.value = isDark ? (isGalaxy ? 0.42 : 0.22) : isGalaxy ? 0.18 : 0.1;

    deepNebulas.visible = isGalaxy;
    setAdditive(deepNebulas.material, isDark);
    deepNebulas.material.uniforms.uDark.value = isDark ? 1 : 0;
    deepNebulas.material.uniforms.uOpacity.value = isDark ? 0.14 : 0.06;

    comets.visible = isGalaxy;
    setAdditive(comets.material, isDark);
    comets.material.uniforms.uDark.value = isDark ? 1 : 0;
    comets.material.uniforms.uOpacity.value = isDark ? 0.74 : 0.32;
  };

  const dispose = () => {
    scene.remove(starfield.points, planets, rings, galaxies, deepNebulas, comets);

    starfield.points.geometry.dispose();
    starfield.points.material.dispose();

    planets.geometry.dispose();
    planets.material.dispose();
    planets.dispose();

    // Shared `quad` belongs to atmosphere.ts; dispose only our materials and instanced wrappers.
    for (const mesh of [rings, galaxies, deepNebulas, comets]) {
      mesh.material.dispose();
      mesh.dispose();
    }
  };

  return { setTheme, dispose };
}
