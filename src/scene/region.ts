import { CircleGeometry, BufferAttribute, Group, Mesh, SphereGeometry, type WebGLRenderer } from 'three';
import { Silhouette } from './bake.ts';
import { createBuildings, fadeBuildings, openBuildings, simplifyBuildings } from './buildings.ts';
import { chooseChunks, chooseEvictions, type Eye } from './chunks.ts';
import { LAND } from './format.ts';
import { createGround, createGroundOnSlopes } from './ground.ts';
import { createHills } from './hills.ts';
import { skyMaterial, uniforms } from './materials.ts';
import type { BaseModel, ChunkModel } from './region-model.ts';
import { Trees } from './trees.ts';

export interface RegionOptions {
  base: BaseModel;
  loadChunk: (key: string) => Promise<ChunkModel>;
  lite: boolean;
  reducedMotion: boolean;
}

interface Chunk {
  group: Group;
  buildings: Mesh;
  model: ChunkModel;
  /** 0 to 1: how far it has taken the place of the melted blocks. */
  risen: number;
}

const PARALLEL_DOWNLOADS = 3;
const RISE_SECONDS = 0.9;
/** How long the last arrival has to settle before the shade is painted again. */
const REPAINT_AFTER_SECONDS = 0.35;
const SHADE_PIXELS = 2_048;
const SHADE_TEXEL = 5.5;
const SHADE_METRES = SHADE_PIXELS * SHADE_TEXEL;
/** After a failed download, how long until it is worth another try. */
const RETRY_MS = 15_000;

/** From higher up than this, details smaller than a pixel are left out. */
const SIMPLER_ABOVE = 1_500;
/** And back only this much lower, or it would switch to and fro at the border. */
const DETAILED_BELOW = 1_300;

/** The ground, the buildings and the trees of the region, in as much detail as the view needs. */
export class Region {
  readonly group = new Group();
  readonly trees: Trees;
  readonly #options: RegionOptions;
  readonly #blocks = new Map<string, Mesh>();
  readonly #chunks = new Map<string, Chunk>();
  readonly #pending = new Set<string>();
  readonly #failedAt = new Map<string, number>();
  readonly #shade: Silhouette;
  readonly #limit: number;
  #shadeAt = { x: Infinity, z: Infinity };
  #repaintIn = 0;
  #far = false;
  #disposed = false;

  constructor(options: RegionOptions) {
    this.#options = options;
    const { base, lite } = options;
    this.#limit = lite ? 7 : 16;
    this.trees = new Trees(lite);
    this.#shade = new Silhouette(SHADE_PIXELS, lite ? [1] : [1, 1.6]);

    const sky = new Mesh(new SphereGeometry(1, 48, 24), skyMaterial());
    sky.renderOrder = -200;
    sky.frustumCulled = false;
    this.group.add(sky, ...createGround(countryside(), -120), ...createGround(base, -110), createHills([{ grid: base.hills.near }, { grid: base.hills.far, except: base.hills.near }], -80), ...createGroundOnSlopes(base.slopes, -79), this.trees.group);
    for (const block of base.blocks) {
      const mesh = createBuildings(block, block.x, block.z);
      this.#blocks.set(block.key, mesh);
      this.group.add(mesh);
    }
  }

  /** How blurred the sea is over the land says how close the coast is. Once is enough. */
  paintShore(renderer: WebGLRenderer): void {
    const { near } = this.#options.base.hills;
    const size = Math.max((near.columns - 1) * near.step, (near.rows - 1) * near.step);
    const water = this.group.children.filter((child) => child.renderOrder === -109);
    this.group.updateMatrixWorld(true);
    const shore = new Silhouette(this.#options.lite ? 1024 : 2048, [1, 1.6, 2.2, 2.6], 4);
    shore.paint(renderer, water, { minX: near.minX, minZ: near.minZ, size }, { image: uniforms.shore, area: uniforms.shoreArea });
    shore.finish();
  }

  /** Call on every frame. Says whether anything that casts a shadow has changed. */
  tick(seconds: number, eye: Eye, renderer: WebGLRenderer): boolean {
    this.#request(eye);
    const far = (this.#far = eye.distance > (this.#far ? DETAILED_BELOW : SIMPLER_ABOVE));
    openBuildings([...this.#blocks.values(), ...[...this.#chunks.values()].map((chunk) => chunk.buildings)], uniforms.subject.value.w > 0);
    simplifyBuildings(far);
    this.trees.simplify(far);
    this.trees.tick(eye.eye);
    let moved = false;
    for (const chunk of this.#chunks.values()) {
      if (chunk.risen >= 1) continue;
      chunk.risen = this.#options.reducedMotion ? 1 : Math.min(1, chunk.risen + seconds / RISE_SECONDS);
      // First the detail comes in over the melted blocks, then those go: never a hole in the city.
      fadeBuildings(chunk.buildings, Math.min(1, chunk.risen * 2));
      const block = this.#blocks.get(chunk.model.key);
      if (block) {
        fadeBuildings(block, chunk.risen >= 1 ? 1 : Math.min(1, 2 - chunk.risen * 2));
        block.visible = chunk.risen < 1;
      }
      moved = true;
    }

    const { target, distance } = eye;
    const strayed = distance < SHADE_METRES && Math.hypot(target.x - this.#shadeAt.x, target.z - this.#shadeAt.z) > SHADE_METRES * 0.2;
    if (strayed && this.#repaintIn <= 0) this.#repaintIn = REPAINT_AFTER_SECONDS;
    if (this.#repaintIn > 0 && (this.#repaintIn -= seconds) <= 0) {
      this.#shadeAt = { ...target };
      // On whole texels: painted again from a little farther on, every street keeps its shade.
      const snap = (metres: number) => Math.round(metres / SHADE_TEXEL) * SHADE_TEXEL;
      const area = { minX: snap(target.x - SHADE_METRES / 2), minZ: snap(target.z - SHADE_METRES / 2), size: SHADE_METRES };
      this.group.updateMatrixWorld(true);
      this.#shade.paint(renderer, this.#casters(), area, { image: uniforms.occlusion, area: uniforms.occlusionArea });
      moved = true;
    }
    return moved;
  }

  get loadedKeys(): string[] {
    return [...this.#chunks.keys()];
  }

  /** True while something the current view needs is still on its way. */
  get busy(): boolean {
    return this.#pending.size > 0;
  }

  dispose(): void {
    this.#disposed = true;
    for (const key of this.loadedKeys) this.#remove(key);
    this.#shade.dispose();
  }

  #casters(): Mesh[] {
    return [...[...this.#blocks.values()].filter((mesh) => mesh.visible), ...[...this.#chunks.values()].map((chunk) => chunk.buildings)];
  }

  #request(eye: Eye): void {
    const { base } = this.#options;
    const wanted = chooseChunks(base.chunks, base.chunkMetres, eye, eye.distance > 3_500 ? Math.ceil(this.#limit * 0.75) : this.#limit);
    const keys = new Set(wanted.map(({ key }) => key));
    for (const key of chooseEvictions(this.loadedKeys, keys, this.#limit + 4, (k) => this.#farness(k, eye))) this.#remove(key);

    for (const { key } of wanted) {
      if (this.#pending.size >= PARALLEL_DOWNLOADS) break;
      if (this.#chunks.has(key) || this.#pending.has(key)) continue;
      if (performance.now() - (this.#failedAt.get(key) ?? -Infinity) < RETRY_MS) continue;
      this.#pending.add(key);
      this.#options
        .loadChunk(key)
        .then((model) => !this.#disposed && this.#add(model))
        // The melted blocks stay in its place, which is what they are for.
        .catch(() => this.#failedAt.set(key, performance.now()))
        .finally(() => this.#pending.delete(key));
    }
  }

  #farness(key: string, { target }: Eye): number {
    const chunk = this.#chunks.get(key)!;
    return Math.hypot(chunk.model.x - target.x, chunk.model.z - target.z);
  }

  #add(model: ChunkModel): void {
    const group = new Group();
    const ground = [...createGround(model, -90), ...createGroundOnSlopes(model.slopes, -76)];
    for (const mesh of ground) mesh.position.set(model.x, 0, model.z);
    const buildings = createBuildings(model.buildings, model.x, model.z);
    group.add(...ground, buildings);
    this.group.add(group);
    if (!this.#options.reducedMotion) fadeBuildings(buildings, 0);
    this.#chunks.set(model.key, { group, buildings, model, risen: 0 });
    this.trees.add(model.key, model.trees);
    this.#repaintIn = REPAINT_AFTER_SECONDS;
  }

  #remove(key: string): void {
    const chunk = this.#chunks.get(key);
    if (!chunk) return;
    fadeBuildings(chunk.buildings, 1);
    chunk.group.removeFromParent();
    chunk.group.traverse((child) => child instanceof Mesh && child.geometry.dispose());
    this.#chunks.delete(key);
    this.trees.remove(key);
    const block = this.#blocks.get(key);
    if (block) {
      block.visible = true;
      fadeBuildings(block, 1);
    }
    this.#repaintIn = REPAINT_AFTER_SECONDS;
  }
}

/** The plain goes on beyond the edge of the map, all the way to the haze. */
function countryside() {
  const circle = new CircleGeometry(180_000, 48).rotateX(-Math.PI / 2);
  const positions = (circle.getAttribute('position') as BufferAttribute).array as Float32Array;
  const empty = { positions: new Float32Array(), indices: new Uint32Array() };
  return {
    x: 0,
    z: 0,
    land: { positions, kinds: new Uint8Array(positions.length / 3).fill(LAND), indices: Uint32Array.from(circle.index!.array) },
    water: { ...empty, kinds: new Uint8Array() },
    roads: { ...empty, strip: new Float32Array() },
    slopes: { land: null, water: null, roads: null },
  };
}
