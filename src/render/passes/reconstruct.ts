/** Reading the drawn frame back: shared by every pass over the whole picture. */
export const RECONSTRUCT = /* glsl */ `
uniform sampler2D uDepth; uniform sampler2D uColor; uniform sampler2D uNormalVelocity;
vec3 worldFromDepth(vec2 uv, float depth) { vec4 p = uInverseViewProjection * vec4(uv * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0); return p.xyz / p.w; }
`;
