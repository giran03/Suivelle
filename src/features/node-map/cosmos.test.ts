// @vitest-environment jsdom
import { PlaneGeometry, Scene } from "three";
import { describe, expect, it, vi } from "vitest";
import { createCosmos, generatePlanetData, generateStarfieldData, PLANET_BASE_RADIUS } from "./cosmos";

describe("cosmos background layers", () => {
  it("matches page-node base planet radius and generates varied sizes, colors, moons, and rings", () => {
    expect(PLANET_BASE_RADIUS).toBe(5);

    const { bodies, rings } = generatePlanetData();
    const planets = bodies.filter(b => !b.isMoon);
    const moons = bodies.filter(b => b.isMoon);

    expect(planets.length).toBeGreaterThanOrEqual(45);
    expect(moons.length).toBeGreaterThan(0);
    expect(rings.length).toBeGreaterThan(0);

    const radii = planets.map(p => p.radius);
    expect(Math.min(...radii)).toBeGreaterThanOrEqual(PLANET_BASE_RADIUS * 0.85);
    expect(Math.min(...radii)).toBeLessThanOrEqual(PLANET_BASE_RADIUS * 1.1);
    expect(Math.max(...radii)).toBeGreaterThanOrEqual(PLANET_BASE_RADIUS * 2.8);

    const kinds = new Set(planets.map(p => p.kind));
    expect(kinds.size).toBe(4);

    const colors = new Set(planets.map(p => p.colorA.join(",")));
    expect(colors.size).toBeGreaterThanOrEqual(8);

    for (const b of bodies) {
      const dist = Math.hypot(b.x, b.y, b.z);
      expect(dist).toBeGreaterThanOrEqual(1300);
      expect(dist).toBeLessThanOrEqual(16000);
    }
  });

  it("generates an expanded starfield reaching beyond max camera distance within far plane", () => {
    const stars = generateStarfieldData();
    expect(stars.count).toBeGreaterThanOrEqual(4000);

    let minR = Infinity;
    let maxR = 0;
    let heroCount = 0;
    for (let i = 0; i < stars.count; i++) {
      const r = Math.hypot(stars.positions[i * 3], stars.positions[i * 3 + 1], stars.positions[i * 3 + 2]);
      if (r < minR) minR = r;
      if (r > maxR) maxR = r;
      if (stars.spikes[i] > 0) heroCount++;
    }

    expect(minR).toBeGreaterThanOrEqual(1500);
    expect(maxR).toBeGreaterThan(30000);
    expect(maxR).toBeLessThan(50000);
    expect(heroCount).toBeGreaterThan(100);
  });

  it("adds layers to the scene, toggles visibility by style, and disposes without disposing shared quad", () => {
    const scene = new Scene();
    const quad = new PlaneGeometry(1, 1);
    const quadDispose = vi.spyOn(quad, "dispose");

    const cosmos = createCosmos(scene, quad);
    // Starfield, planets, rings, galaxies, deep nebulas, comets
    expect(scene.children).toHaveLength(6);

    cosmos.setTheme(true, "clean");
    expect(scene.children.every(c => !c.visible)).toBe(true);

    cosmos.setTheme(true, "constellation");
    expect(scene.children.filter(c => c.visible)).toHaveLength(4);

    cosmos.setTheme(false, "galaxy");
    expect(scene.children.every(c => c.visible)).toBe(true);

    cosmos.dispose();
    expect(scene.children).toHaveLength(0);
    expect(quadDispose).not.toHaveBeenCalled();
    quad.dispose();
  });
});
