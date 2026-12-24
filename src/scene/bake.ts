import {
  LinearFilter,
  Mesh,
  MeshBasicMaterial,
  NoBlending,
  OrthographicCamera,
  PlaneGeometry,
  Scene,
  ShaderMaterial,
  Vector2,
  WebGLRenderTarget,
  DoubleSide,
  type IUniform,
  type Object3D,
  type Texture,
  type WebGLRenderer,
} from 'three';

export interface Area {
  minX: number;
  minZ: number;
  size: number;
}

/**
 * Paints things from above in white and blurs the picture. Done with the buildings, it gives
 * every street and courtyard a soft contact shade; done with the sea, it says how far the
 * coast is. Both are painted when the model changes, so no frame pays for post-processing.
 */
export class Silhouette {
  readonly #targets: [WebGLRenderTarget, WebGLRenderTarget];
  readonly #camera = new OrthographicCamera(-1, 1, 1, -1, 1, 1_000);
  readonly #paint = new MeshBasicMaterial({ color: '#ffffff', side: DoubleSide, depthTest: false, toneMapped: false });
  readonly #scene = new Scene();
  readonly #screen = new Scene();
  readonly #blur: ShaderMaterial;
  readonly #size: number;
  readonly #steps: readonly number[];
  #last: WebGLRenderTarget | null = null;

  /** `samples` places the edge more finely than the pixels of the picture. */
  constructor(size: number, blurSteps: readonly number[], samples = 0) {
    this.#size = size;
    this.#steps = blurSteps;
    const target = () => new WebGLRenderTarget(size, size, { depthBuffer: false, minFilter: LinearFilter, magFilter: LinearFilter });
    this.#targets = [target(), target()];
    this.#targets[0].samples = samples;
    this.#camera.up.set(0, 0, -1);
    this.#scene.overrideMaterial = this.#paint;
    this.#scene.matrixWorldAutoUpdate = false;
    this.#blur = new ShaderMaterial({
      blending: NoBlending,
      depthTest: false,
      uniforms: { image: { value: null }, step: { value: new Vector2() } },
      vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: /* glsl */ `
        uniform sampler2D image; uniform vec2 step; varying vec2 vUv;
        void main() {
          vec4 sum = texture2D(image, vUv) * 0.227;
          sum += (texture2D(image, vUv + step * 1.385) + texture2D(image, vUv - step * 1.385)) * 0.316;
          sum += (texture2D(image, vUv + step * 3.231) + texture2D(image, vUv - step * 3.231)) * 0.0703;
          gl_FragColor = sum;
        }
      `,
    });
    const quad = new Mesh(new PlaneGeometry(2, 2), this.#blur);
    quad.frustumCulled = false;
    this.#screen.add(quad);
  }

  paint(renderer: WebGLRenderer, objects: readonly Object3D[], { minX, minZ, size }: Area, into: { image: IUniform<Texture | null>; area: IUniform<number[]> }): void {
    const camera = this.#camera;
    Object.assign(camera, { left: -size / 2, right: size / 2, top: size / 2, bottom: -size / 2 });
    camera.position.set(minX + size / 2, 900, minZ + size / 2);
    camera.lookAt(minX + size / 2, 0, minZ + size / 2);
    camera.updateProjectionMatrix();

    // Lent for one picture: they stay the children of their own parents.
    this.#scene.children = [...objects];
    const [first, second] = this.#targets;
    const autoClear = renderer.autoClear;
    renderer.autoClear = true;
    renderer.setClearColor('#000000', 1);
    renderer.setRenderTarget(first);
    renderer.render(this.#scene, camera);
    this.#scene.children = [];

    let [from, to] = [first, second];
    for (const reach of this.#steps) {
      for (const [x, y] of [[reach, 0], [0, reach]] as const) {
        this.#blur.uniforms.image!.value = from.texture;
        this.#blur.uniforms.step!.value.set(x / this.#size, y / this.#size);
        renderer.setRenderTarget(to);
        renderer.render(this.#screen, camera);
        [from, to] = [to, from];
      }
    }
    renderer.setRenderTarget(null);
    renderer.autoClear = autoClear;
    this.#last = from;
    into.image.value = from.texture;
    // The camera looks down with north up, so v grows towards the north.
    into.area.value = [minX, minZ + size, 1 / size, -1 / size];
  }

  /** For a picture that is painted only once: gives back all the memory but the picture. */
  finish(): void {
    for (const target of this.#targets) if (target !== this.#last) target.dispose();
    this.#paint.dispose();
    this.#blur.dispose();
  }

  dispose(): void {
    for (const target of this.#targets) target.dispose();
    this.#paint.dispose();
    this.#blur.dispose();
  }
}
