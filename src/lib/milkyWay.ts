/**
 * NASA SVS "Deep Star Maps 2020" (SVS 4851, public domain, Gaia DR2 + Hipparcos-2 + Tycho-2)
 * Milky Way background, bundled as public/data/milkyway_4k.webp by scripts/fetch-milkyway.mjs.
 *
 * Projection contract (identical for the TS helpers, the GLSL sampler and the build script):
 *  - plate carrée in J2000 / ICRF equatorial coordinates, 4096 x 2048
 *  - image centre (u = 0.5) is RA 0h, RA increases to the LEFT: u = frac(0.5 - RA / 360)
 *  - top row is Dec +90: v_image = 0.5 - Dec / 180 (row from the top)
 * three.js uploads with flipY = true, so in GLSL the texture v coordinate is 0.5 + Dec / 180.
 * scripts/verify-milkyway.mjs checks this against BRIGHT_STARS / GALACTIC_BASIS_EQ and, when the
 * map is present, that the measured galactic-plane ridge lies within 1 deg of b = 0.
 */

export const MILKY_WAY_URL = './data/milkyway_4k.webp';
export const MILKY_WAY_SIZE = { width: 4096, height: 2048 } as const;

/** Image-space uv (u from the left, v from the TOP) of a J2000 direction */
export function equatorialToMilkyWayUv(raDeg: number, decDeg: number): [number, number] {
  const u = (((0.5 - raDeg / 360) % 1) + 1) % 1;
  const v = 0.5 - decDeg / 180;
  return [u, v];
}

/** Inverse of equatorialToMilkyWayUv */
export function milkyWayUvToEquatorial(u: number, v: number): [number, number] {
  const ra = ((((0.5 - u) * 360) % 360) + 360) % 360;
  return [ra, (0.5 - v) * 180];
}

/**
 * GLSL twin of equatorialToMilkyWayUv for a J2000 unit vector (x -> RA 0h, y -> RA 6h, z -> NCP),
 * returning texture coordinates for a flipY = true upload.
 */
export const MILKY_WAY_UV_GLSL = /* glsl */ `
  vec2 milkyWayUv(vec3 eq) {
    float ra = atan(eq.y, eq.x);              // -PI..PI, RA in radians
    float dec = asin(clamp(eq.z, -1.0, 1.0));
    return vec2(fract(0.5 - ra / 6.28318530718), 0.5 + dec / 3.14159265359);
  }
`;
