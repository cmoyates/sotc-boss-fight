/**
 * Placeholder materials; the lead replaces these with the game's pipeline. All colour is in vertex colours (linear), so any
 * replacement only needs position, normal, color, skinIndex and skinWeight.
 */
import { Color, DoubleSide, FrontSide, MeshStandardMaterial } from 'three';

/** Linear-space palette. Vermilion is reserved for the player and the ribbons. */
export const PALETTE = {
  wrap: new Color('#a8997f'), wrapGroove: new Color('#4a3d30'),
  tunic: new Color('#4b4a4b'), tunicGroove: new Color('#1f1e20'),
  trouser: new Color('#57483a'), trouserGroove: new Color('#2c2319'),
  boot: new Color('#4d3a2b'), bootGroove: new Color('#1f1712'), sole: new Color('#2a201a'), soleGroove: new Color('#120d0a'),
  /** Settles on boots and hems. */
  dust: new Color('#a38d6c'),
  skin: new Color('#a87e64'), skinGroove: new Color('#3f2a21'),
  sash: new Color('#a8301b'), sashGroove: new Color('#4c120c'),
  vermilion: new Color('#dd4426'), vermilionGroove: new Color('#8c2113'), vermilionLining: new Color('#6a1a12'), ribbonTip: new Color('#dc4a2c'),
  bone: new Color('#e9dfcc'), slit: new Color('#050406'),
  bronze: new Color('#a8763c'), bronzeGroove: new Color('#3a2a1a'),
};
export const createPlayerMaterials = () => ({
  body: new MeshStandardMaterial({ vertexColors: true, roughness: 0.88, metalness: 0, side: FrontSide }),
  cloth: new MeshStandardMaterial({ vertexColors: true, roughness: 0.92, metalness: 0, side: DoubleSide }),
  metal: new MeshStandardMaterial({ vertexColors: true, roughness: 0.42, metalness: 0.75, side: FrontSide }),
});
export type PlayerMaterials = ReturnType<typeof createPlayerMaterials>;
