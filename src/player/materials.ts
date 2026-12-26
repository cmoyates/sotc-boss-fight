/**
 * Placeholder materials; the lead replaces these with the game's pipeline. All colour is in vertex colours (linear), so any
 * replacement only needs position, normal, color, skinIndex and skinWeight.
 */
import { Color, DoubleSide, FrontSide, MeshStandardMaterial } from 'three';

/** Linear-space palette. Vermilion is reserved for the player and the ribbons. */
export const PALETTE = {
  wrap: new Color('#4a4243'), wrapGroove: new Color('#17151a'),
  tunic: new Color('#2b2a33'), tunicGroove: new Color('#131218'),
  boot: new Color('#3b2f2a'), bootGroove: new Color('#17120f'),
  sash: new Color('#a8301b'), sashGroove: new Color('#4c120c'),
  vermilion: new Color('#dd4426'), vermilionGroove: new Color('#8c2113'), vermilionLining: new Color('#6a1a12'), ribbonTip: new Color('#e8684a'),
  bone: new Color('#e9dfcc'), slit: new Color('#050406'),
  bronze: new Color('#a8763c'), bronzeGroove: new Color('#3a2a1a'),
};
export const createPlayerMaterials = () => ({
  body: new MeshStandardMaterial({ vertexColors: true, roughness: 0.88, metalness: 0, side: FrontSide }),
  cloth: new MeshStandardMaterial({ vertexColors: true, roughness: 0.92, metalness: 0, side: DoubleSide }),
  metal: new MeshStandardMaterial({ vertexColors: true, roughness: 0.42, metalness: 0.75, side: FrontSide }),
});
export type PlayerMaterials = ReturnType<typeof createPlayerMaterials>;
