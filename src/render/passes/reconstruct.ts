/** Reading the drawn frame back: shared by every pass over the whole picture. */
export const RECONSTRUCT = /* glsl */ `
uniform sampler2D uDepth; uniform sampler2D uColor; uniform sampler2D uNormalVelocity; uniform sampler2D uSurface;
uniform mat4 uJitteredViewProjection; uniform mat4 uViewMatrix; uniform vec4 uDepthParams; // near, far, tanHalfFovX, tanHalfFovY
vec3 worldFromDepth(vec2 uv, float depth) { vec4 p = uInverseViewProjection * vec4(uv * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0); return p.xyz / p.w; }
/** Linear distance along the camera axis from a depth buffer sample. Far cheaper than inverting a full matrix. */
float linearDepth(float depth) { float n = uDepthParams.x, f = uDepthParams.y; return (2.0 * n * f) / (f + n - (depth * 2.0 - 1.0) * (f - n)); }
/** The pixel of the full picture that a pixel of a half-size pass stands for. Its own centre lies on the corner between four, where two passes would not agree which one they read. */
vec2 fullPixel(vec2 halfUv) { return halfUv - 0.5 / uResolution; }
vec3 viewFromDepth(vec2 uv, float depth) { float z = linearDepth(depth); return vec3((uv * 2.0 - 1.0) * uDepthParams.zw * z, -z); }
`;
