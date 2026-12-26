import {
  BackSide, BoxGeometry, CapsuleGeometry, Color, CylinderGeometry, DirectionalLight, FogExp2, Group, HemisphereLight,
  IcosahedronGeometry, InstancedMesh, Mesh, MeshBasicMaterial, MeshStandardMaterial, Object3D,
  PlaneGeometry, Scene, ShaderMaterial, SphereGeometry, Vector3,
} from 'three';
import type { PlayerView } from '../../contracts';
import type { Creature } from '../../creature';
import { EYES, BONE_BY_NAME } from '../../creature/anatomy';
import { World } from '../../physics/world';

const limestone = new MeshStandardMaterial({ color: 0xb5ab91 });
const graphite = new MeshStandardMaterial({ color: 0x242723 });
const gold = new MeshBasicMaterial({ color: 0xffc46a });
const cloth = new MeshStandardMaterial({ color: 0xbc3621 });

export function lamps(creature: Creature) {
  const face = creature.debug.rig.bones.head.node;
  const lamps = EYES.map(eye => {
    const socket = new Group();
    socket.position.fromArray(eye).sub(new Vector3().fromArray(BONE_BY_NAME.head.head));
    face.add(socket);
    const recess = new Mesh(new SphereGeometry(1, 24, 14), graphite);
    recess.scale.set(1.05, 0.98, 0.37);
    const lid = new Mesh(new SphereGeometry(1.1, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2), limestone);
    lid.scale.z = 0.6;
    const light = new Mesh(new SphereGeometry(0.29, 16, 10), gold);
    socket.add(recess, light, lid);
    return { socket, lid, light };
  });
  return () => {
    const { eyes } = creature;
    const sculpted = !!creature.debug.rig.bones.head.mesh.geometry.attributes.surface;
    lamps.forEach(({ socket, lid, light }, index) => {
      socket.position.z = sculpted ? 3.65 : 4.2;
      socket.scale.setScalar(sculpted ? 0.65 : 1);
      light.visible = eyes.openness > 0.05 && creature.view.mood !== 'dead';
      lid.rotation.x = (0.5 - eyes.openness) * Math.PI;
      light.position.copy(eyes.targets[index]).multiplyScalar(0.63);
      light.position.z = 0.39;
      light.scale.setScalar(eyes.aperture);
    });
  };
}

export function stage(scene: Scene, world: World) {
  scene.fog = new FogExp2(0xe4d8bd, 0.00335);
  const sky = new Mesh(new SphereGeometry(1200, 32, 16), new ShaderMaterial({
    side: BackSide, depthWrite: false,
    vertexShader: 'varying vec3 v; void main(){v=position; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
    fragmentShader: `varying vec3 v;
      void main(){
        vec3 dir=normalize(v);
        float cloud=smoothstep(-.06,.63,dir.y);
        vec3 color=mix(vec3(.97,.83,.65),vec3(.30,.55,.63),pow(cloud,.65));
        color+=vec3(.95,.66,.35)*pow(max(0.,dot(dir,normalize(vec3(-.64,.32,-.75)))),18.);
        gl_FragColor=vec4(color,1.);
        #include <colorspace_fragment>
      }`,
  }));
  const sun = new DirectionalLight(0xffe3ac, 2.45);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -85, right: 85, top: 95, bottom: -68, near: 1, far: 350 });
  sun.shadow.camera.updateProjectionMatrix();
  sun.shadow.bias = -0.00024;
  sun.shadow.normalBias = 0.08;
  scene.add(sky, sun, sun.target, new HemisphereLight(0xd2e1ff, 0xb3a498, 1.65));
  const terrain = new PlaneGeometry(1600, 1600, 400, 400).rotateX(-Math.PI / 2);
  const floor = new Mesh(terrain, new MeshStandardMaterial({ color: 0xada87a }));
  floor.receiveShadow = true;
  scene.add(floor);
  const trees = new InstancedMesh(new IcosahedronGeometry(1, 1), new MeshStandardMaterial(), 620);
  const trunks = new InstancedMesh(new CylinderGeometry(0.11, 0.38, 1, 8), graphite, 155);
  trees.castShadow = trunks.castShadow = true;
  scene.add(trees, trunks);
  const figure = new Group();
  const coat = new Mesh(new CylinderGeometry(0.18, 0.37, 0.88, 9), cloth);
  coat.position.y = 1.08;
  figure.add(coat);
  for (const sign of [-1, 1]) {
    const leg = new Mesh(new CapsuleGeometry(0.089, 0.7), graphite);
    leg.position.set(0.13 * sign, 0.43, 0);
    figure.add(leg);
  }
  const hood = new Mesh(new SphereGeometry(0.17), graphite);
  hood.position.y = 1.58;
  figure.add(hood);
  figure.traverse(child => child.castShadow = true);
  figure.position.set(1, 0, 34);
  const player: PlayerView = {
    mode: 'ground', position: figure.position, renderPosition: figure.position, headPosition: new Vector3(),
    facing: new Vector3(0, 0, -1), up: new Vector3(0, 1, 0), velocity: new Vector3(), relativeVelocity: new Vector3(),
    object: figure, support: null, stamina: 1, strain: 0, heightAboveGround: 0, modeTime: 0,
  };
  const tower = new Mesh(new BoxGeometry(13, 52, 13), limestone);
  tower.position.set(-125, 26, -98);
  tower.castShadow = true;
  scene.add(figure, tower);
  const place = (x: number, z: number) => {
    figure.position.set(x, world.terrainHeight(x, z), z);
    player.headPosition.copy(figure.position).y += 1.58;
  };
  function landscape(bumpy: boolean) {
    const height = (x: number, z: number) => bumpy ? Math.sin(x * 0.065) * 1.85 + Math.sin(z * 0.092) * 1.64 : 0;
    world.terrain = { height, material: () => 'grass', water: () => -Infinity };
    const position = terrain.attributes.position;
    for (let index = 0; index < position.count; index++)
      position.setY(index, height(position.getX(index), position.getZ(index)));
    position.needsUpdate = true;
    terrain.computeVertexNormals();
    let seed = 173;
    const random = () => (seed = seed * 16807 % 2147483647) / 2147483647;
    const tree = new Object3D();
    for (let index = 0; index < trunks.count; index++) {
      const x = (random() > 0.5 ? 1 : -1) * (40 + random() ** 1.3 * 190), z = random() * 460 - 150;
      const size = 4 + random() * 7, base = height(x, z);
      tree.position.set(x, base + size * 0.32, z);
      tree.scale.set(1, size * 0.64, 1);
      tree.updateMatrix();
      trunks.setMatrixAt(index, tree.matrix);
      for (let cluster = 0; cluster < 4; cluster++) {
        tree.position.set(x + random() * 4 - 2, base + size * (0.57 + random() * 0.33), z + random() * 4 - 2);
        tree.scale.set(size * 0.24, size * 0.28, size * 0.23);
        tree.updateMatrix();
        trees.setMatrixAt(index * 4 + cluster, tree.matrix);
        trees.setColorAt(index * 4 + cluster, new Color().setHSL(0.21, 0.16, 0.13 + random() * 0.11));
      }
    }
    trunks.instanceMatrix.needsUpdate = trees.instanceMatrix.needsUpdate = true;
    place(figure.position.x, figure.position.z);
  }
  landscape(false);
  return { landscape, place, floor, player, follow(centre: Vector3, camera: Vector3) {
    sky.position.copy(camera);
    sun.target.position.copy(centre);
    sun.position.set(centre.x - 105, centre.y + 84, centre.z - 68);
  } };
}
