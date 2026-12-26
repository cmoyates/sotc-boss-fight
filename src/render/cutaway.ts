/**
 * How much of a fragment to dissolve so that the Ringer stays in sight: a soft window around them in whatever stands in front, and everything that brushes the lens.
 * The part keeps its shape, so the Ringer is still seen to hang from something. The dither changes every frame and the temporal filter turns it into smooth transparency.
 * When a limb stays in the way, uSeeThrough opens the window over the whole picture: nothing of it is left, in front of the Ringer or closely behind, but the place they hold on to.
 */
export const CUTAWAY = /* glsl */ `uniform vec3 uPlayerPosition; uniform float uSeeThrough;
bool cutAway(vec3 world, float amount, float width) {
  amount = max(amount, uSeeThrough);
  vec3 sight = uPlayerPosition + vec3(0.0, 0.95, 0.0) - uCameraPosition, from = world - uCameraPosition; float reach = length(sight); sight /= max(reach, 0.01);
  float along = dot(from, sight), beside = length(from - sight * along), opening = 0.35 + (width + 26.0 * uSeeThrough * uSeeThrough) * clamp(along / max(reach, 0.01), 0.0, 1.0);
  float window = (1.0 - smoothstep(opening * 0.62, opening, beside)) * (1.0 - smoothstep(reach - 0.75, reach - 0.35, along - 5.5 * uSeeThrough)) * mix(1.0, smoothstep(1.1, 1.7, distance(world, uPlayerPosition + vec3(0.0, 0.95, 0.0))), smoothstep(reach - 0.9, reach - 0.5, along)); window = max(window * mix(0.97, 1.0, uSeeThrough), 1.0 - smoothstep(0.7, 1.9, length(from)));
  vec2 cell = gl_FragCoord.xy + 5.588238 * mod(uFrame, 64.0); return fract(52.9829189 * fract(dot(cell, vec2(0.06711056, 0.00583715)))) < window * amount;
}
`;
