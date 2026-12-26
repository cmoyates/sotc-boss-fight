import { COMMON, HEADER } from '../glsl';
import { RECONSTRUCT } from './reconstruct';

/**
 * The picture without the lake, at half size, with the distance in alpha. Of the four pixels under each one the farthest is kept, never a blend:
 * a pixel of dissolving stone, or the rim of whatever stands before the lake, says nothing about the bed behind it.
 */
export const COPY = /* glsl */ `${HEADER}${COMMON}${RECONSTRUCT}
in vec2 vUv; out vec4 outColor;
void main() {
  ivec2 corner = ivec2(gl_FragCoord.xy) * 2, last = textureSize(uDepth, 0) - 1, best = min(corner, last); float depth = -1.0;
  for (int i = 0; i < 4; i++) { ivec2 pixel = min(corner + ivec2(i & 1, i >> 1), last); float d = texelFetch(uDepth, pixel, 0).r; if (d > depth) { depth = d; best = pixel; } }
  outColor = vec4(texelFetch(uColor, best, 0).rgb, distance(worldFromDepth((vec2(best) + 0.5) / vec2(last + 1), depth), uCameraPosition));
}`;
