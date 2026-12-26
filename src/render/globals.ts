import { Matrix4, Texture, Vector2, Vector3, Vector4 } from 'three';
import { SCAN_LAYERS } from './scanLayers';

export const SUN_DIRECTION = new Vector3(-0.6, 0.3, -0.74).normalize();
/** Seen from the spawn, the moon stands in the notch between the gate pylons. */
const moonAzimuth = (4 * Math.PI) / 180, moonElevation = (14.5 * Math.PI) / 180;
export const MOON_DIRECTION = new Vector3(
  Math.sin(moonAzimuth) * Math.cos(moonElevation), Math.sin(moonElevation), -Math.cos(moonAzimuth) * Math.cos(moonElevation),
);

const uniform = <T>(value: T) => ({ value });

/** Uniform objects shared by reference between every material, so one write updates all of them. */
export const globals = {
  uTime: uniform(0),
  uFrame: uniform(0),
  uResolution: uniform(new Vector2(1, 1)),
  uCameraPosition: uniform(new Vector3()),
  uViewProjection: uniform(new Matrix4()),
  uPreviousViewProjection: uniform(new Matrix4()),
  uInverseViewProjection: uniform(new Matrix4()),
  uSunDirection: uniform(SUN_DIRECTION.clone()),
  uSunColor: uniform(new Vector3(8.6, 6.5, 4.25)),
  /** 0 = afternoon as found, 1 = the moon is open. */
  uDread: uniform(0),
  /** Cloud, rain, wet film, standing water: written by the atmosphere from the weather. */
  uWeather: uniform(new Vector4()),
  /** Metres the rain has fallen and drifted, how fast it falls (0 = it hangs), swell of the squall. */
  uRainMotion: uniform(new Vector4(0, 0, 1, 0)),

  uSkyA: uniform<Texture | null>(null),
  uSkyB: uniform<Texture | null>(null),
  uSkyBlend: uniform(0),
  uSkyClear: uniform<Texture | null>(null),
  uSkyTint: uniform(new Vector3(1, 1, 1)),

  uShadowAtlas: uniform<Texture | null>(null),
  uShadowMatrix: uniform([new Matrix4(), new Matrix4(), new Matrix4(), new Matrix4()]),
  uShadowTexel: uniform(new Vector4()),
  uCloudShadow: uniform<Texture | null>(null),
  uCloudShadowMap: uniform(new Vector4(0, 0, 1 / 6000, 0.72)),

  uGroundBounce: uniform(new Vector3(0.34, 0.3, 0.19)),
  uAmbientScale: uniform(1.0),
  /** Light of the whole sky on a surface, by its direction: written by the sky every frame. Alpha is the share of the view that is ground. */
  uIrradiance: uniform<Texture | null>(null),
  /** 1 while the lake's mirror image is drawn. */
  uMirror: uniform(0),
  uFog: uniform(new Vector4(0.00016, 0.00085, 0.028, 1)),

  uWindTime: uniform(0),
  uWindStrength: uniform(1),
  uGust: uniform(new Vector4()),

  uDetail: uniform<Texture | null>(null),
  uScanColour: uniform<Texture | null>(null),
  uScanRelief: uniform<Texture | null>(null),
  /** How far each scanned layer has faded in. */
  uScanAmount: uniform<number[]>(SCAN_LAYERS.map(() => 0)),
  uHeightCore: uniform<Texture | null>(null),
  uHeightFar: uniform<Texture | null>(null),
  uSplat: uniform<Texture | null>(null),
  uTrampleNear: uniform<Texture | null>(null),
  uTrampleFar: uniform<Texture | null>(null),
  /** xy = centre of the near trample map, z = its half extent, w = half extent of the far map. */
  uTrampleArea: uniform(new Vector4(0, 0, 64, 384)),
  uPlayerPosition: uniform(new Vector3(0, -1000, 0)),
  /** 1 while the camera has to look at the Ringer through a part of the creature. */
  uSeeThrough: uniform(0), uHolding: uniform(1),
};
export type Globals = typeof globals;
