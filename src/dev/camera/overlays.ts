import {
  BufferAttribute,
  BufferGeometry,
  Color,
  Group,
  LineBasicMaterial,
  LineSegments,
  Mesh,
  MeshBasicMaterial,
  OctahedronGeometry,
  SphereGeometry,
} from 'three';
import type { CameraDebugState } from '../../camera';
import { RAD2DEG } from '../../camera';

export interface LabOverlays {
  readonly group: Group;
  readonly hudElement: HTMLElement;
  visible: boolean;
  setVisible(on: boolean): void;
  update(
    debug: CameraDebugState,
    extra: {
      scenario: string;
      phase: string;
      time: number;
      maxAngleDeltaDeg: number;
      penetrations: number;
      hapticsStrong: number;
      hapticsWeak: number;
      photoMode: boolean;
      device: string;
    },
  ): void;
  dispose(): void;
}

const COLOR_CLEAR = new Color(0x61b878);
const COLOR_PREDICTIVE = new Color(0xd8a84e);
const COLOR_STATIC = new Color(0xd64833);
const COLOR_MOVING = new Color(0x4cb8d6);

export function createLabOverlays(probeCount: number, host: HTMLElement = document.body): LabOverlays {
  const group = new Group();
  group.name = 'CameraDebugOverlays';

  // Whisker probe lines (2 vertices per probe + 1 desired-to-resolved tether)
  const segCount = probeCount + 1;
  const positions = new Float32Array(segCount * 2 * 3);
  const colors = new Float32Array(segCount * 2 * 3);
  const lineGeo = new BufferGeometry();
  lineGeo.setAttribute('position', new BufferAttribute(positions, 3));
  lineGeo.setAttribute('color', new BufferAttribute(colors, 3));
  const lineMat = new LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.85, depthTest: false });
  const lines = new LineSegments(lineGeo, lineMat);
  lines.frustumCulled = false;
  lines.renderOrder = 999;
  group.add(lines);

  // Smoothed pivot marker
  const pivotMesh = new Mesh(
    new OctahedronGeometry(0.14, 0),
    new MeshBasicMaterial({ color: 0xe9e1cf, wireframe: true, depthTest: false }),
  );
  pivotMesh.renderOrder = 999;
  group.add(pivotMesh);

  // Desired camera ghost sphere
  const desiredMesh = new Mesh(
    new SphereGeometry(0.18, 8, 6),
    new MeshBasicMaterial({ color: 0xd8a84e, wireframe: true, transparent: true, opacity: 0.7, depthTest: false }),
  );
  desiredMesh.renderOrder = 999;
  group.add(desiredMesh);

  // Minimal camera-lab-only dev readout (hidden outside overlay mode & hidden in photo mode)
  const hud = document.createElement('div');
  hud.style.cssText = [
    'position:fixed',
    'top:14px',
    'right:14px',
    'z-index:500',
    'padding:10px 14px',
    'background:rgba(16,18,22,0.8)',
    'border:1px solid rgba(233,225,207,0.18)',
    'color:#e9e1cf',
    'font:11.5px/1.5 ui-monospace,SFMono-Regular,Menlo,monospace',
    'white-space:pre',
    'letter-spacing:0.02em',
    'pointer-events:none',
    'backdrop-filter:blur(4px)',
  ].join(';');
  host.appendChild(hud);

  let visible = true;
  group.visible = true;

  const setVisible = (on: boolean) => {
    visible = on;
    group.visible = on;
    hud.style.display = on ? 'block' : 'none';
  };

  return {
    group,
    hudElement: hud,
    get visible(): boolean {
      return visible;
    },
    setVisible,
    update(debug, extra): void {
      if (!visible) return;

      const posAttr = lineGeo.attributes.position as BufferAttribute;
      const colAttr = lineGeo.attributes.color as BufferAttribute;
      const probes = debug.probes;

      for (let i = 0; i < probes.length && i < probeCount; i++) {
        const p = probes[i]!;
        const v0 = i * 2;
        const v1 = v0 + 1;
        posAttr.setXYZ(v0, p.origin.x, p.origin.y, p.origin.z);
        posAttr.setXYZ(v1, p.end.x, p.end.y, p.end.z);

        const col =
          p.status === 'static'
            ? COLOR_STATIC
            : p.status === 'moving'
              ? COLOR_MOVING
              : p.status === 'predictive'
                ? COLOR_PREDICTIVE
                : COLOR_CLEAR;
        colAttr.setXYZ(v0, col.r, col.g, col.b);
        colAttr.setXYZ(v1, col.r, col.g, col.b);
      }

      // Tether from desired to resolved camera position
      const tv0 = probeCount * 2;
      const tv1 = tv0 + 1;
      posAttr.setXYZ(tv0, debug.desiredPos.x, debug.desiredPos.y, debug.desiredPos.z);
      posAttr.setXYZ(tv1, debug.resolvedPos.x, debug.resolvedPos.y, debug.resolvedPos.z);
      colAttr.setXYZ(tv0, 0.91, 0.88, 0.81);
      colAttr.setXYZ(tv1, 0.79, 0.25, 0.17);

      posAttr.needsUpdate = true;
      colAttr.needsUpdate = true;

      pivotMesh.position.copy(debug.pivot);
      desiredMesh.position.copy(debug.desiredPos);

      const fadedList = debug.fadedCreatureParts.length > 0 ? debug.fadedCreatureParts.join(', ') : 'none';
      hud.textContent = [
        `CAMERA LAB · ${extra.scenario.toUpperCase()} (${extra.phase})  t=${extra.time.toFixed(2)}s`,
        `dist: ${debug.distance.toFixed(2)}m / ${debug.desiredDistance.toFixed(2)}m   fov: ${debug.fov.toFixed(1)}°`,
        `yaw: ${(debug.yaw * RAD2DEG).toFixed(1)}°  pitch: ${(debug.pitch * RAD2DEG).toFixed(1)}°  roll: ${(debug.roll * RAD2DEG).toFixed(2)}°`,
        `fade: player=${debug.playerFade.toFixed(2)}  parts=[${fadedList}]`,
        `autoHelp=${debug.autoHelpActive ? 'ON' : 'off'}  focus=${debug.focusWeight.toFixed(2)}  under=${debug.underCreature ? 'Y' : 'n'}`,
        `maxΔang=${extra.maxAngleDeltaDeg.toFixed(2)}°  penetrations=${extra.penetrations}`,
        `haptics: L=${extra.hapticsStrong.toFixed(2)} R=${extra.hapticsWeak.toFixed(2)}  dev=${extra.device}`,
        `keys: [1-8] scene  [O] overlay  [P] photo  [Esc] pause`,
      ].join('\n');
    },
    dispose(): void {
      lineGeo.dispose();
      lineMat.dispose();
      hud.remove();
    },
  };
}
