import { COMMON, HEADER } from '../glsl';
import { RECONSTRUCT } from './reconstruct';

export const COPY = /* glsl */ `${HEADER}${COMMON}${RECONSTRUCT}
in vec2 vUv; out vec4 outColor; void main() { float depth = textureLod(uDepth, vUv, 0.0).r; outColor = vec4(textureLod(uColor, vUv, 0.0).rgb, distance(worldFromDepth(vUv, depth), uCameraPosition)); }`;
