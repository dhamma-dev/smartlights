// The simulator's camera: what turns the 3D scene into something like a phone's picture of it.
//
// The scene is drawn in real brightness (a lit bulb is many times brighter than anything else in
// the room, far beyond what a screen can show), and then put through what a phone does to it:
//
//   - every bulb lights whatever is near it, each with its own pool of colour (so patterned and
//     shiny things near the lights pick up red and blue patches, as they do in a real room);
//   - the shutter stays open a while, so a moving camera smears and a light caught changing
//     colour shows a mix of both;
//   - the lens spreads a little of every bright thing over its surroundings;
//   - the exposure follows the scene, slowly, as a phone's does;
//   - the sensor's colours leak into one another and then clip, which is why a bright red or blue
//     bulb has a white middle, and why blue washes out paler than red;
//   - the sensor adds grain, more of it the darker the room.
//
// createCamera(renderer) -> null where the graphics card cannot do it (the scene is then drawn
// plainly), or { setSize(w, h), render(world, camera, lights, dt), settings, exposure() }.
// `lights` is { n, at: Float32Array (x, y, z each), tint: Float32Array (r, g, b each, 0..1) }.
// It is all done by the graphics card in a handful of passes over the picture, which costs far
// less than lighting the scene with hundreds of real lamps would.

import * as THREE from 'three';

const REACH = 0.6; // how far, in metres, one bulb's pool of light is followed
const POOL = 0.0025; // how strongly a bulb lights what is near it

const PASS_VERTEX = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }`;

const material = (fragmentShader, uniforms, more = {}) => new THREE.ShaderMaterial({
  vertexShader: PASS_VERTEX, fragmentShader, uniforms, depthTest: false, depthWrite: false, toneMapped: false, ...more,
});

export function createCamera(renderer) {
  const has = (name) => renderer.extensions.has(name);
  if (!renderer.capabilities.isWebGL2 || !(has('EXT_color_buffer_float') || has('EXT_color_buffer_half_float'))) return null;

  const settings = {
    phone: true, // false: a clean picture, with no grain, smear or drifting exposure
    shutter: 0.014, // seconds the picture is gathered over
    glare: [0.012, 0.008], // how much of the picture's light the lens spreads, near and wide
    aim: 0.05, // the average brightness the exposure settles the picture at
    range: [0.15, 7], // the least and most the exposure can be
    grain: 0.011, // sensor noise at an exposure of 1
    pool: POOL, // how strongly a bulb lights what is near it
    leak: 1, // how much the sensor's colours leak into one another
  };
  let exposure = 2;

  const target = (w, h, depth = false) => new THREE.WebGLRenderTarget(Math.max(1, w), Math.max(1, h), {
    type: THREE.HalfFloatType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter,
    depthBuffer: depth, depthTexture: depth ? new THREE.DepthTexture(Math.max(1, w), Math.max(1, h)) : null,
  });
  let T = null; // the pictures along the way
  const meter = new THREE.WebGLRenderTarget(4, 4, { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: false });
  const metered = new Uint8Array(4 * 4 * 4);

  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
  quad.frustumCulled = false;
  const flat = new THREE.Scene();
  flat.add(quad);
  const still = new THREE.Camera();
  const pass = (mat, to) => {
    quad.material = mat;
    renderer.setRenderTarget(to);
    renderer.render(flat, still);
  };

  // ---- each bulb's pool of light on what is near it ----
  const pools = new THREE.Scene();
  const poolUniforms = {
    tDepth: { value: null }, tScene: { value: null }, unproject: { value: new THREE.Matrix4() },
    size: { value: new THREE.Vector2(1, 1) }, reach: { value: REACH }, power: { value: POOL },
  };
  const poolMaterial = new THREE.ShaderMaterial({
    uniforms: poolUniforms, depthTest: false, depthWrite: false, toneMapped: false,
    transparent: true, blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */ `
      attribute vec3 centre;
      attribute vec3 tint;
      uniform float reach;
      varying vec3 vCentre;
      varying vec3 vTint;
      void main() {
        vCentre = centre;
        vTint = tint;
        // A square facing the camera, big enough to cover everything within reach of the bulb.
        vec4 seen = viewMatrix * vec4(centre, 1.0);
        seen.xy += position.xy * reach * 2.4;
        gl_Position = projectionMatrix * seen;
      }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D tDepth;
      uniform sampler2D tScene;
      uniform mat4 unproject;
      uniform vec2 size;
      uniform float reach;
      uniform float power;
      varying vec3 vCentre;
      varying vec3 vTint;
      void main() {
        vec2 uv = gl_FragCoord.xy / size;
        float depth = texture2D(tDepth, uv).x;
        if (depth >= 1.0) discard;
        // Where in the room this pixel's surface is, and how far that is from the bulb.
        vec4 where = unproject * vec4(uv * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0);
        vec3 gap = where.xyz / where.w - vCentre;
        float d2 = dot(gap, gap);
        float fade = max(0.0, 1.0 - d2 / (reach * reach));
        if (fade <= 0.0) discard;
        // The surface's own colour, near enough: how it looks in the room's plain light.
        vec3 surface = min(texture2D(tScene, uv).rgb * 14.0, vec3(1.0));
        gl_FragColor = vec4(vTint * surface * power * fade * fade / (d2 + 0.0012), 1.0);
      }`,
  });
  let poolMesh = null;
  let room = 0;
  const fitPools = (n) => {
    if (poolMesh && room >= n) return;
    if (poolMesh) {
      pools.remove(poolMesh);
      poolMesh.geometry.dispose();
    }
    room = Math.max(64, n * 2);
    const geom = new THREE.InstancedBufferGeometry();
    const plane = new THREE.PlaneGeometry(1, 1);
    geom.setAttribute('position', plane.getAttribute('position'));
    geom.setIndex(plane.getIndex());
    geom.setAttribute('centre', new THREE.InstancedBufferAttribute(new Float32Array(room * 3), 3));
    geom.setAttribute('tint', new THREE.InstancedBufferAttribute(new Float32Array(room * 3), 3));
    poolMesh = new THREE.Mesh(geom, poolMaterial);
    poolMesh.frustumCulled = false;
    pools.add(poolMesh);
  };

  // ---- the shutter: this picture mixed with what was gathered before ----
  const gather = material(/* glsl */ `
    uniform sampler2D tScene;
    uniform sampler2D tPools;
    uniform sampler2D tBefore;
    uniform float keep;
    varying vec2 vUv;
    void main() {
      vec3 now = texture2D(tScene, vUv).rgb + texture2D(tPools, vUv).rgb;
      gl_FragColor = vec4(mix(now, texture2D(tBefore, vUv).rgb, keep), 1.0);
    }`, { tScene: { value: null }, tPools: { value: null }, tBefore: { value: null }, keep: { value: 0 } });

  // ---- the lens: a little of everything spread about ----
  const shrink = material(/* glsl */ `
    uniform sampler2D tFrom;
    uniform vec2 texel;
    varying vec2 vUv;
    void main() {
      vec3 sum = texture2D(tFrom, vUv + texel * vec2(-1.0, -1.0)).rgb + texture2D(tFrom, vUv + texel * vec2(1.0, -1.0)).rgb
        + texture2D(tFrom, vUv + texel * vec2(-1.0, 1.0)).rgb + texture2D(tFrom, vUv + texel * vec2(1.0, 1.0)).rgb;
      gl_FragColor = vec4(sum * 0.25, 1.0);
    }`, { tFrom: { value: null }, texel: { value: new THREE.Vector2() } });
  const blur = material(/* glsl */ `
    uniform sampler2D tFrom;
    uniform vec2 step;
    varying vec2 vUv;
    void main() {
      vec3 sum = texture2D(tFrom, vUv).rgb * 0.227027;
      sum += (texture2D(tFrom, vUv + step * 1.384615).rgb + texture2D(tFrom, vUv - step * 1.384615).rgb) * 0.316216;
      sum += (texture2D(tFrom, vUv + step * 3.230769).rgb + texture2D(tFrom, vUv - step * 3.230769).rgb) * 0.070270;
      gl_FragColor = vec4(sum, 1.0);
    }`, { tFrom: { value: null }, step: { value: new THREE.Vector2() } });

  // ---- how bright the whole picture is, for the exposure to follow ----
  const measure = material(/* glsl */ `
    uniform sampler2D tFrom;
    varying vec2 vUv;
    void main() {
      float light = dot(texture2D(tFrom, vUv).rgb, vec3(0.25, 0.6, 0.15));
      gl_FragColor = vec4(vec3(log2(light * 4096.0 + 1.0) / 16.0), 1.0);
    }`, { tFrom: { value: null } });

  // ---- the sensor ----
  const develop = material(/* glsl */ `
    uniform sampler2D tNow;
    uniform sampler2D tNear;
    uniform sampler2D tWide;
    uniform vec2 glare;
    uniform float exposure;
    uniform float grain;
    uniform float leak;
    uniform float seed;
    varying vec2 vUv;
    float hash(vec2 p) {
      vec3 q = fract(vec3(p.xyx) * 0.1031);
      q += dot(q, q.yzx + 33.33);
      return fract((q.x + q.y) * q.z);
    }
    void main() {
      vec3 c = texture2D(tNow, vUv).rgb;
      c += texture2D(tNear, vUv).rgb * glare.x + texture2D(tWide, vUv).rgb * glare.y;
      c *= exposure;
      // Darker towards the corners.
      vec2 off = vUv - 0.5;
      c *= 1.0 - 0.45 * dot(off, off);
      // Each colour of the sensor sees a little of the others: blue most of all leaks into green.
      c += leak * vec3(0.05 * c.b + 0.02 * c.g, 0.09 * c.r + 0.1 * c.b, 0.05 * c.r + 0.04 * c.g); // as measured at the washed-out middles of real red and blue bulbs
      // Grain: coarser than a pixel of this picture, as a phone's is once it has cleaned up.
      if (grain > 0.0) {
        vec2 cell = floor(gl_FragCoord.xy / 3.0);
        vec3 noise = vec3(hash(cell + seed) + hash(cell + seed * 1.7 + 11.0), hash(cell + seed * 2.3 + 5.0) + hash(cell + seed * 0.61 + 23.0),
          hash(cell + seed * 3.1 + 41.0) + hash(cell + seed * 1.3 + 59.0)) - 1.0;
        c += noise * grain * (0.6 + 2.2 * sqrt(max(c, vec3(0.0))));
      }
      c = clamp(c, 0.0, 1.0);
      // To the screen's own scale of brightness.
      vec3 low = c * 12.92;
      vec3 high = 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055;
      gl_FragColor = vec4(mix(low, high, step(vec3(0.0031308), c)), 1.0);
    }`, {
    tNow: { value: null }, tNear: { value: null }, tWide: { value: null }, glare: { value: new THREE.Vector2() },
    exposure: { value: 1 }, grain: { value: 0 }, leak: { value: 1 }, seed: { value: 0 },
  });

  function setSize(w, h) {
    if (T && T.w === w && T.h === h) return;
    if (T) for (const t of T.all) t.dispose();
    const q = [Math.ceil(w / 4), Math.ceil(h / 4)];
    const s = [Math.ceil(w / 16), Math.ceil(h / 16)];
    T = {
      w, h,
      scene: target(w, h, true), pools: target(Math.ceil(w / 2), Math.ceil(h / 2)),
      held: [target(w, h), target(w, h)],
      near: [target(...q), target(...q)], wide: [target(...s), target(...s)],
      fresh: true,
    };
    T.all = [T.scene, T.pools, ...T.held, ...T.near, ...T.wide];
  }

  let turn = 0;
  let count = 0;
  function render(world, camera, lights, dt) {
    if (!T) return;
    const before = renderer.getRenderTarget();
    // 1. The scene as it is.
    renderer.setRenderTarget(T.scene);
    renderer.render(world, camera);

    // 2. The bulbs' pools of light, at half size (they are soft).
    fitPools(lights.n);
    poolMesh.geometry.getAttribute('centre').array.set(lights.at.subarray(0, lights.n * 3));
    poolMesh.geometry.getAttribute('tint').array.set(lights.tint.subarray(0, lights.n * 3));
    poolMesh.geometry.getAttribute('centre').needsUpdate = true;
    poolMesh.geometry.getAttribute('tint').needsUpdate = true;
    poolMesh.geometry.instanceCount = lights.n;
    poolUniforms.tDepth.value = T.scene.depthTexture;
    poolUniforms.tScene.value = T.scene.texture;
    poolUniforms.unproject.value.multiplyMatrices(camera.matrixWorld, camera.projectionMatrixInverse);
    poolUniforms.size.value.set(T.pools.width, T.pools.height);
    poolUniforms.power.value = settings.pool;
    renderer.setRenderTarget(T.pools);
    renderer.render(pools, camera);

    // 3. The shutter.
    const from = T.held[turn];
    const to = T.held[(turn ^= 1)];
    gather.uniforms.tScene.value = T.scene.texture;
    gather.uniforms.tPools.value = T.pools.texture;
    gather.uniforms.tBefore.value = from.texture;
    gather.uniforms.keep.value = settings.phone && !T.fresh ? Math.exp(-Math.max(0.001, dt) / settings.shutter) : 0;
    T.fresh = false;
    pass(gather, to);

    // 4. The lens.
    const spread = (source, pair) => {
      shrink.uniforms.tFrom.value = source.texture;
      shrink.uniforms.texel.value.set(1 / source.width, 1 / source.height);
      pass(shrink, pair[0]);
      blur.uniforms.tFrom.value = pair[0].texture;
      blur.uniforms.step.value.set(1 / pair[0].width, 0);
      pass(blur, pair[1]);
      blur.uniforms.tFrom.value = pair[1].texture;
      blur.uniforms.step.value.set(0, 1 / pair[0].height);
      pass(blur, pair[0]);
    };
    spread(to, T.near);
    spread(T.near[0], T.wide);

    // 5. The exposure, read a few times a second and followed slowly.
    if (settings.phone) {
      if (count++ % 6 === 0) {
        measure.uniforms.tFrom.value = T.wide[0].texture;
        pass(measure, meter);
        renderer.readRenderTargetPixels(meter, 0, 0, 4, 4, metered);
        let sum = 0;
        for (let i = 0; i < 16; i++) sum += (2 ** ((metered[i * 4] / 255) * 16) - 1) / 4096;
        const want = Math.min(settings.range[1], Math.max(settings.range[0], settings.aim / Math.max(1e-5, sum / 16)));
        render.want = want;
      }
      exposure += ((render.want ?? exposure) - exposure) * (1 - Math.exp(-Math.max(0.001, dt) / 0.5));
    } else exposure = 2.2;

    // 6. The sensor, onto the screen.
    develop.uniforms.tNow.value = to.texture;
    develop.uniforms.tNear.value = T.near[0].texture;
    develop.uniforms.tWide.value = T.wide[0].texture;
    develop.uniforms.glare.value.set(...settings.glare);
    develop.uniforms.exposure.value = exposure;
    develop.uniforms.leak.value = settings.leak;
    develop.uniforms.grain.value = settings.phone ? settings.grain * Math.min(3, Math.max(0.6, Math.sqrt(exposure))) : 0;
    develop.uniforms.seed.value = (count * 7.31) % 97;
    pass(develop, before);
  }

  return { setSize, render, settings, exposure: () => exposure };
}
