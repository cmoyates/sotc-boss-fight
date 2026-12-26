/**
 * How much of a fragment to dissolve so that the Ringer stays in sight: a soft window around them in whatever stands in front, and everything that brushes the lens.
 * The part keeps its shape, so the Ringer is still seen to hang from something. The dither is even over any three by three pixels; what survives it is marked (dissolved), and the temporal filter averages there, so that it reads as smooth glass and never as a sieve.
 * When a limb stays in the way, uSeeThrough turns all of it to clouded glass, near and far ends alike: enough of it is left to see that they are still on a giant, and only the place they hold on to stays stone.
 */
/** The same for the Ringer: what comes too near to the lens is smoothed as it goes. */
export const KEEP_OUT_OF_LENS = /* glsl */ `void keepOutOfLens(vec3 world) { float near = distance(uCameraPosition, world); if (near < 0.30 + 0.35 * ditherNoise(gl_FragCoord.xy)) discard; dissolved = 1.0 - smoothstep(0.60, 0.70, near); }
`;
export const CUTAWAY = /* glsl */ `uniform vec3 uPlayerPosition; uniform float uSeeThrough; uniform float uHolding; // 1 while the Ringer stands on the creature or hangs from it
bool cutAway(vec3 world, float amount, float width) {
  vec3 chest = uPlayerPosition + vec3(0.0, 0.95, 0.0), sight = chest - uCameraPosition, from = world - uCameraPosition; float reach = length(sight); sight /= max(reach, 0.01);
  float along = dot(from, sight), beside = length(from - sight * along), opening = 0.35 + width * clamp(along / max(reach, 0.01), 0.0, 1.0), close = distance(world, chest), before = 1.0 - smoothstep(reach - 0.9, reach - 0.5, along);
  float window = 0.97 * (1.0 - smoothstep(opening * 0.62, opening, beside)) * (1.0 - smoothstep(reach - 0.75, reach - 0.35, along));
  window = max(window, uSeeThrough * max(0.86 * before, 0.80 * smoothstep(0.9 * uHolding, mix(1.0, 4.0, uHolding), close)) * (1.0 - smoothstep(16.0, 22.0, close)));
  window = max(window, 1.0 - smoothstep(0.7, 1.9, length(from)));
  // Whatever the Ringer stands on stays: seen from below it hides the boots, but without it they would run on air.
  vec3 below = world - uPlayerPosition; window *= 1.0 - 0.8 * uHolding * (1.0 - smoothstep(0.9, 2.4, length(below * vec3(1.0, 0.7, 1.0)))) * (1.0 - smoothstep(0.05, 0.3, below.y)) * smoothstep(1.2, 2.4, length(from));
  dissolved = window * amount; dissolved += 0.06 * smoothstep(0.88, 0.96, dissolved); // the last few in a hundred go too: single pixels, far apart, are dots and not glass
  vec2 cell = gl_FragCoord.xy + 5.588238 * mod(uFrame, 64.0); return fract(52.9829189 * fract(dot(cell, vec2(0.06711056, 0.00583715)))) < dissolved;
}
`;
