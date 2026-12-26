import { Vector3 } from 'three';
import { keyLight, type WeatherState } from '../world/weather';
import { globals, MOON_DIRECTION, SUN_DIRECTION } from './globals';
import type { Pipeline } from './pipeline';

/** Metres per second. */
const FALL_SPEED = 9.5;
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const smooth = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

/** Turns the state of the weather into light, air and water on the screen. Owns no state that matters: only how far the rain has fallen. */
export class Atmosphere {
  private readonly light = new Vector3();
  constructor(private readonly pipeline: Pipeline) {}

  update(dt: number, weather: WeatherState, windStrength: number): void {
    const { sky, shadows } = this.pipeline, { cloud, haze, rain, fall, squall, wetness, puddles, sun, eye, warmth } = weather;
    globals.uWeather.value.set(cloud, rain, wetness, puddles);
    const motion = globals.uRainMotion.value;
    motion.x += dt * FALL_SPEED * fall; motion.y += dt * windStrength * fall * mix(3.5, 7.5, squall); motion.z = fall; motion.w = squall;

    // Follow the eased encounter, including partial clearing between the last bell strikes.
    this.pipeline.grade.set(
      mix(1.17, 1.12, cloud) - 0.20 * eye,
      mix(1.09, 1.22, cloud),
      warmth, eye,
    );

    // One key light at a time, and it changes hands in the dark.
    const direction = eye > 0 ? MOON_DIRECTION : SUN_DIRECTION;
    if (!globals.uSunDirection.value.equals(direction)) { globals.uSunDirection.value.copy(direction); shadows.invalidate(); }
    keyLight(weather, this.light); globals.uSunColor.value.copy(this.light);

    sky.uniforms.uDeck.value = cloud; sky.uniforms.uEyeHole.value = eye;
    (sky.uniforms.uSkySunColor.value as Vector3).set(8.6, 6.5, 4.25).lerp(this.light.set(7.6, 6.6, 5.4), 1 - warmth).multiplyScalar(mix(1, 0.15, eye));
    // Once the eye is open the day goes out behind it.
    const day = mix(1, 0.34, smooth(0.0, 0.8, eye));
    globals.uSkyTint.value.set(mix(1, 0.80, 1 - sun) * day, mix(1, 0.88, 1 - sun) * day, mix(1, 0.90, 1 - sun) * day);
    globals.uCloudShadowMap.value.w = mix(mix(0.72, 0.96, smooth(0.1, 0.5, cloud)), 0.0, eye);

    // Light thrown back by the ground follows the light that falls on it.
    const { x, y, z } = globals.uSunColor.value, lit = (1 - 0.86 * smooth(0.15, 0.95, cloud)) * (1 - eye) + eye;
    globals.uGroundBounce.value.set(0.094 + (x * 0.37 * lit) / 8.6, 0.082 + (y * 0.269 * lit) / 6.5, 0.066 + (z * 0.155 * lit) / 4.25).multiplyScalar(mix(1, 0.55, eye));
    // What the shade lives on: a low sun leaves half of all light to the sky and the lit slopes around.
    globals.uAmbientScale.value = mix(mix(1.45, 1.15, cloud), 1, eye);
    globals.uFog.value.set(0.00016 * mix(1, 1.5, rain), 0.00085 * haze * (1 + 0.55 * rain + 0.2 * squall), mix(0.028, 0.016, rain), 1 + 0.6 * wetness);
  }
}
