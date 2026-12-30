import * as THREE from 'three';
import { EffectComposer, RenderPass, EffectPass, BloomEffect, ToneMappingEffect, ToneMappingMode, VignetteEffect, NoiseEffect, SMAAEffect, SMAAPreset, BlendFunction } from 'postprocessing';
import { N8AOPostPass } from 'n8ao';
import { LensPass } from './lens.js';
import { DIM, rng, buildParts, shredGeometry } from './gift.js';
import { AO } from './bake.js';
import { sound } from './sound.js';

const MESSAGE = { lead: ["You're allowed", 'to watch', '1 episode', 'on the'], day: '31', suffix: 'st', spoken: "You're allowed to watch 1 episode on the 31st" };
// Hidden under the box: drag the closed gift upwards to find it.
const SECRET = { lead: ["If you've found this,", 'congrats!'], prize: ['You can watch', '1 more episode'], spoken: "If you've found this, congrats! You can watch 1 more episode" };

const $ = id => document.getElementById(id);
const V3 = (x, y, z) => new THREE.Vector3(x, y, z);
const { lerp, clamp, damp } = THREE.MathUtils;
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
const touch = matchMedia('(pointer: coarse)').matches;
const step = v => { $('bar').style.transform = `scaleX(${v})`; };

try { await start(); } catch (e) { console.error(e); clearTimeout(window.giftTimer); window.plainGift(); }

async function start() {
  step(0.35);

  /* ---------- renderer ---------- */

  // Soft shadows that widen with distance from the object casting them (PCSS), like a real softbox.
  const chunk = THREE.ShaderChunk;
  chunk.shadowmap_pars_fragment = chunk.shadowmap_pars_fragment
    .replace('float getShadow( sampler2D shadowMap', `
      float softShadow( sampler2D map, vec3 c, vec2 slope ) {
        const float SPREAD = 0.2;      // penumbra size per unit of blocker distance
        const float FRUSTUM = 13.0, RANGE = 24.0;
        float phi = 6.2831853 * fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( 0.06711056, 0.00583715 ) ) ) );
        float sum = 0.0, hits = 0.0;
        for ( int i = 0; i < 14; i ++ ) {
          float a = float( i ) * 2.39996323 + phi, r = sqrt( ( float( i ) + 0.5 ) / 14.0 ) * 0.032;
          vec2 o = vec2( cos( a ), sin( a ) ) * r;
          float d = unpackRGBAToDepth( texture2D( map, c.xy + o ) );
          float z = c.z + clamp( dot( slope, o ), -0.02, 0.02 ) - 0.0011;
          if ( d < z ) { sum += d; hits += 1.0; }
        }
        if ( hits < 0.5 ) return 1.0;
        float pen = clamp( ( c.z - sum / hits ) * RANGE * SPREAD / FRUSTUM, 0.0009, 0.032 );
        float lit = 0.0;
        for ( int i = 0; i < SHADOW_TAPS; i ++ ) {
          float a = float( i ) * 2.39996323 + phi, r = sqrt( ( float( i ) + 0.5 ) / float( SHADOW_TAPS ) ) * pen;
          vec2 o = vec2( cos( a ), sin( a ) ) * r;
          float z = c.z + clamp( dot( slope, o ), -0.02, 0.02 ) - 0.0009;
          lit += step( z, unpackRGBAToDepth( texture2D( map, c.xy + o ) ) );
        }
        return lit / float( SHADOW_TAPS );
      }
      float getShadow( sampler2D shadowMap`)
    .replace('shadowCoord.z += shadowBias;', `shadowCoord.z += shadowBias;
      vec3 sdx = dFdx( shadowCoord.xyz ), sdy = dFdy( shadowCoord.xyz );
      float sdet = sdx.x * sdy.y - sdx.y * sdy.x;
      vec2 slope = abs( sdet ) < 1e-14 ? vec2( 0.0 ) : clamp( vec2( sdy.y * sdx.z - sdx.y * sdy.z, sdx.x * sdy.z - sdy.x * sdx.z ) / sdet, -2.0, 2.0 );`)
    .replace('#if defined( SHADOWMAP_TYPE_PCF )', `#if 1
        shadow = softShadow( shadowMap, shadowCoord.xyz, slope );
      #elif defined( SHADOWMAP_TYPE_PCF )`)
    .replace('#ifdef USE_SHADOWMAP', `#define SHADOW_TAPS ${touch ? 18 : 30}\n#ifdef USE_SHADOWMAP`);

  const renderer = new THREE.WebGLRenderer({ antialias: false, stencil: false, powerPreference: 'high-performance' });
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.toneMapping = THREE.NoToneMapping;
  const canvas = renderer.domElement;
  canvas.setAttribute('aria-hidden', 'true');
  document.body.prepend(canvas);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x4a040b);
  const camera = new THREE.PerspectiveCamera(27, 1, 1.2, 60);

  /* ---------- light: a softbox studio, rendered to an environment map ---------- */

  const softbox = (soft = 0.5) => {
    const c = document.createElement('canvas'); c.width = c.height = 128;
    const x = c.getContext('2d'), g = x.createRadialGradient(64, 64, 4, 64, 64, 88);
    g.addColorStop(0, '#fff'); g.addColorStop(soft, '#d8d8d8'); g.addColorStop(1, '#333');
    x.fillStyle = g; x.fillRect(0, 0, 128, 128);
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
  };
  {
    const studio = new THREE.Scene(), tex = softbox();
    const room = (r, g, b) => new THREE.MeshBasicMaterial({ color: new THREE.Color(r, g, b), side: THREE.BackSide });
    const walls = [room(.10, .006, .011), room(.10, .006, .011), room(.12, .02, .022), room(.42, .026, .042), room(.10, .006, .011), room(.15, .009, .016)];
    studio.add(new THREE.Mesh(new THREE.BoxGeometry(26, 16, 26).translate(0, 7, 0), walls));
    const panel = (x, y, z, w, h, k, tint = 0xffffff) => {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: tex, color: new THREE.Color(tint).multiplyScalar(k), side: THREE.DoubleSide }));
      m.position.set(x, y, z); m.lookAt(0, 1, 0); studio.add(m);
    };
    panel(-7, 7.5, 5, 6.5, 6.5, 15, 0xfff3e8);    // key
    panel(7.5, 4.5, -5, 1.6, 8, 22, 0xffe9dd);    // rim strip, back right
    panel(-8, 4, -5, 1.2, 7, 9, 0xfff0ea);        // rim strip, back left
    panel(1, 12, -1, 8, 4, 4.5);                  // overhead
    panel(6, 3.5, 9, 4, 5, 2.4, 0xffe4de);        // front fill
    const pm = new THREE.PMREMGenerator(renderer);
    scene.environment = pm.fromScene(studio, 0.025, 0.1, 60).texture;
    scene.environmentIntensity = 0.62;
    pm.dispose();
  }

  const key = new THREE.DirectionalLight(0xfff2e6, 4.0);
  key.position.set(-5.6, 9.2, 6.2); key.target.position.set(0, 1, 0);
  key.castShadow = true;
  key.shadow.mapSize.setScalar(touch ? 1024 : 2048);
  Object.assign(key.shadow.camera, { left: -6.5, right: 6.5, top: 6.5, bottom: -6.5, near: 1, far: 25 });
  key.shadow.bias = -0.0004; key.shadow.normalBias = 0.034;
  scene.add(key, key.target);

  // the warm light that lives inside the box
  const glow = new THREE.PointLight(0xffa878, 0, 11, 1.5);
  glow.position.set(0, 1.08, 0); glow.castShadow = true;
  glow.shadow.mapSize.setScalar(512); glow.shadow.bias = -0.004; glow.shadow.normalBias = 0.03; glow.shadow.radius = 3;
  glow.shadow.camera.near = 0.08; glow.shadow.camera.far = 9;
  scene.add(glow);

  /* ---------- materials ---------- */

  const loader = new THREE.TextureLoader();
  const tex = async (url, rx, ry, rot = 0) => {
    const t = await loader.loadAsync(url).catch(() => new THREE.DataTexture(new Uint8Array([128, 128, 255, 255]), 1, 1)); // flat surface if the scan fails
    t.needsUpdate = true;
    t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(rx, ry); t.rotation = rot; t.anisotropy = 8; return t;
  };
  const [paperN, ribbonN] = await Promise.all([tex('./paper-normal.jpg', 0.55, 0.94), tex('./ribbon-normal.jpg', 2.4, 2.4, Math.PI / 2)]);
  const floorN = paperN.clone(); floorN.repeat.set(0.3, 0.5); floorN.needsUpdate = true;
  step(0.55);

  const U = { time: { value: 0 }, swing: { value: V3(0, 0, 0) }, puff: { value: 0 }, yaw: { value: 0 }, off: { value: 0 }, bounce: { value: new THREE.Color(0.66, 0.045, 0.065) }, inner: { value: 0 } };

  // ao: baked shading tinted by `tint`; bounce: red light thrown up from the floor; swing: ribbon loops lag behind the lid
  function dress(mat, { ao, tint = [0, 0, 0], bounce, swing }) {
    mat.onBeforeCompile = s => {
      Object.assign(s.uniforms, { uTime: U.time, uSwing: U.swing, uPuff: U.puff, uBounce: U.bounce });
      s.vertexShader = s.vertexShader
        .replace('#include <common>', `#include <common>
          varying vec3 vWp; ${ao ? 'attribute float aAO; varying float vAO;' : ''}
          ${swing ? 'attribute vec3 aBend; uniform vec3 uSwing; uniform float uTime, uPuff;' : ''}`)
        .replace('#include <begin_vertex>', `#include <begin_vertex>
          ${swing ? SWING : ''} ${ao ? 'vAO = aAO;' : ''}
          vWp = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;`);
      s.fragmentShader = s.fragmentShader
        .replace('#include <common>', `#include <common>
          varying vec3 vWp; uniform vec3 uBounce; ${ao ? 'varying float vAO;' : ''}`)
        .replace('#include <aomap_fragment>', `
          ${bounce ? `{ vec3 wn = inverseTransformDirection( normal, viewMatrix );
            reflectedLight.indirectDiffuse += diffuseColor.rgb * uBounce * ( 0.62 - 0.55 * wn.y ) * exp( - max( vWp.y, 0.0 ) * 1.7 ) * 0.55; }` : ''}
          ${ao ? `vec3 occ = pow( vec3( clamp( vAO, 0.02, 1.0 ) ), vec3( 1.0 ) - vec3( ${tint.map(v => v.toFixed(2)).join(',')} ) );
            reflectedLight.indirectDiffuse *= occ;
            reflectedLight.indirectSpecular *= mix( vec3( vAO ), occ, 0.4 );
            reflectedLight.directDiffuse *= mix( vec3( 1.0 ), occ, 0.3 );
            #ifdef USE_SHEEN
              sheenSpecularIndirect *= vAO;
            #endif` : ''}`);
    };
    mat.customProgramCacheKey = () => JSON.stringify([ao, tint, bounce, swing]);
    return mat;
  }
  const SWING = `{
    float w = aBend.x;
    transformed += uSwing * w * ( 0.55 + 0.9 * aBend.y );
    transformed.xz *= 1.0 + uPuff * w * 0.12;
    transformed.y += uPuff * w * 0.05 + sin( uTime * 1.1 + aBend.y * 40.0 ) * 0.0035 * w;
  }`;

  const white = o => new THREE.MeshStandardMaterial({ color: 0xfaf6f2, roughness: 0.56, normalMap: paperN, normalScale: new THREE.Vector2(0.4, 0.4), shadowSide: THREE.DoubleSide, ...o });
  const M = {
    lid: dress(white(), { ao: true, tint: [0.62, 0.16, 0.18], bounce: true }),
    base: dress(white(), { bounce: true }),
    lining: dress(new THREE.MeshStandardMaterial({ color: 0x9c0d1c, roughness: 0.7, shadowSide: THREE.DoubleSide, normalMap: paperN, normalScale: new THREE.Vector2(0.35, 0.35) }), { ao: true, tint: [0.6, 0.1, 0.1] }),
    lidLining: new THREE.MeshStandardMaterial({ color: 0x9c0d1c, roughness: 0.7, shadowSide: THREE.DoubleSide, normalMap: paperN, normalScale: new THREE.Vector2(0.35, 0.35) }),
    satin: o => dress(new THREE.MeshPhysicalMaterial({
      color: 0xb20a1b, roughness: 0.3, anisotropy: 0.7, anisotropyRotation: 0, normalMap: ribbonN, normalScale: new THREE.Vector2(0.16, 0.16),
      sheen: 0.7, sheenColor: new THREE.Color(0xff2a3c), sheenRoughness: 0.42, specularIntensity: 1
    }), o)
  };

  /* ---------- the gift ---------- */

  const parts = buildParts();
  for (const [name, b64] of Object.entries(AO)) {
    const s = atob(b64), a = new Uint8Array(s.length); for (let i = 0; i < a.length; i++) a[i] = s.charCodeAt(i);
    parts[name].setAttribute('aAO', new THREE.BufferAttribute(a, 1, true));
  }
  const mesh = (g, m, cast = true, receive = true) => { const o = new THREE.Mesh(g, m); o.castShadow = cast; o.receiveShadow = receive; return o; };

  const box = new THREE.Group(), lid = new THREE.Group();
  const satinBow = M.satin({ ao: true, tint: [0.6, 0.02, 0.05], swing: true }), satinLid = M.satin({ ao: true, tint: [0.6, 0.02, 0.05], bounce: true }), satinBase = M.satin({ bounce: true });
  const bow = mesh(parts.bow, satinBow);
  bow.customDepthMaterial = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
  bow.customDepthMaterial.onBeforeCompile = s => {
    Object.assign(s.uniforms, { uTime: U.time, uSwing: U.swing, uPuff: U.puff });
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute vec3 aBend; uniform vec3 uSwing; uniform float uTime, uPuff;').replace('#include <begin_vertex>', '#include <begin_vertex>\n' + SWING);
  };
  lid.add(mesh(parts.lidOuter, M.lid), mesh(parts.lidInner, M.lidLining), mesh(parts.lidRibbon, satinLid), bow);
  box.add(mesh(parts.baseOuter, M.base), mesh(parts.baseInner, M.lining), mesh(parts.baseRibbon, satinBase), mesh(new THREE.PlaneGeometry(1.97, 1.97).rotateX(Math.PI / 2).translate(0, 0.003, 0), M.base));
  scene.add(box, lid);

  // crinkle-cut shred the card is resting on
  const shred = new THREE.Group(); box.add(shred);
  {
    const R = rng(11), KIND = 5, PER = touch ? 80 : 120, m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), c = new THREE.Color();
    const mat = new THREE.MeshStandardMaterial({ roughness: 0.75, side: THREE.DoubleSide });
    const tones = [0xb51022, 0x9a0b1a, 0xc4182b, 0x860815, 0xd0263a, 0xf0c9c2, 0xf7efe9];
    for (let k = 0; k < KIND; k++) {
      const im = new THREE.InstancedMesh(shredGeometry(k + 3), mat, PER);
      for (let i = 0; i < PER; i++) {
        const yaw = R() * Math.PI * 2, lx = 0.92 - Math.abs(Math.cos(yaw)) * 0.36 - 0.02, lz = 0.92 - Math.abs(Math.sin(yaw)) * 0.36 - 0.02;
        const x = (R() * 2 - 1) * lx, z = (R() * 2 - 1) * lz, y = 0.8 - R() ** 1.3 * 0.24 + 0.05 * Math.sin(x * 3.1 + z * 2.3);
        q.setFromEuler(e.set((R() - 0.5) * 1.3, yaw, (R() - 0.5) * 0.7));
        im.setMatrixAt(i, m.compose(V3(x, y, z), q, V3(1, 1, 1)));
        im.setColorAt(i, c.set(tones[Math.floor(R() ** 0.8 * tones.length)]));
      }
      im.castShadow = im.receiveShadow = true; im.frustumCulled = false; shred.add(im);
    }
    const bed = mesh(new THREE.PlaneGeometry(1.89, 1.89).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x4f040c, roughness: 0.9 }), false); bed.position.y = 0.6; shred.add(bed);
  }

  /* ---------- the card ---------- */

  await Promise.all(['500 100px Poppins', '700 100px Poppins'].map(f => document.fonts.load(f, "You're 31st For").catch(() => {})));
  const FF = 'Poppins, "Avenir Next", Avenir, sans-serif';
  // prints a card face: draws are [paint(ctx, colour), foil?]
  const print = (W, H, draws) => {
    const layer = (fill) => { const c = document.createElement('canvas'); c.width = W; c.height = H; const x = c.getContext('2d'); x.fillStyle = fill; x.fillRect(0, 0, W, H); return [c, x]; };
    const grain = x => { // cotton fibre for the bump map
      const s = 512, n = document.createElement('canvas'); n.width = n.height = s; const nx = n.getContext('2d'), d = nx.createImageData(s, s);
      for (let i = 0; i < d.data.length; i += 4) { d.data[i] = d.data[i + 1] = d.data[i + 2] = 255; d.data[i + 3] = Math.random() * 60; }
      nx.putImageData(d, 0, 0); x.filter = 'blur(1.4px)'; x.fillStyle = x.createPattern(n, 'repeat'); x.fillRect(0, 0, W, H); x.filter = 'none';
    };
    const [c, cx] = layer('#f8f3ee'), [r, rx] = layer('rgb(0,214,0)'), [b, bx] = layer('#c4c4c4');
    grain(bx);
    draws.forEach(([fn, foil]) => {
      fn(cx, foil ? '#cf1029' : '#6e0410');
      fn(rx, foil ? 'rgb(0,74,235)' : 'rgb(0,232,0)');
      bx.filter = 'blur(5px)'; fn(bx, foil ? '#7c7c7c' : '#a0a0a0'); bx.filter = 'none';
    });
    const t = (cv, srgb) => { const k = new THREE.CanvasTexture(cv); if (srgb) k.colorSpace = THREE.SRGBColorSpace; k.anisotropy = 16; return k; };
    const orm = t(r);
    const m = new THREE.MeshStandardMaterial({ map: t(c, true), roughnessMap: orm, metalnessMap: orm, metalness: 1, roughness: 1, bumpMap: t(b), bumpScale: 1.5, envMapIntensity: 1.5 });
    m.onBeforeCompile = s => { // foil catches streaks of light as the card turns; paper rolls off the glare near the lamp
      s.fragmentShader = s.fragmentShader.replace('#include <aomap_fragment>', `
        { vec3 rd = inverseTransformDirection( reflect( - normalize( vViewPosition ), normal ), viewMatrix );
          float p = rd.x * 2.6 + rd.y * 1.1 + ( vMapUv.x * 0.5 + vMapUv.y * 0.34 );
          float streak = pow( 0.5 + 0.5 * sin( p * 7.5 + 0.6 ), 5.0 ) + 0.5 * pow( 0.5 + 0.5 * sin( p * 17.0 + 2.0 ), 9.0 );
          reflectedLight.indirectSpecular += metalnessFactor * ( diffuseColor.rgb * 0.5 + vec3( 1.0, 0.13, 0.12 ) * streak * 0.42 ); }
        { vec3 d = reflectedLight.directDiffuse; float p = max( d.r, max( d.g, d.b ) ); reflectedLight.directDiffuse = d * ( p > 1.15 ? ( 1.15 + ( p - 1.15 ) / ( 1.0 + ( p - 1.15 ) * 4.0 ) ) / p : 1.0 ); }`);
    };
    return m;
  };
  const CW = 1.3, CH = 1.62;
  const card = new THREE.Group(); scene.add(card);
  const cardSheets = [];
  {
    const W = 1560, H = Math.round(W * CH / CW);
    const pad = W * 0.095;
    const lead = (x, fill) => {
      x.fillStyle = fill; x.font = `500 ${W * 0.12}px ${FF}`; x.letterSpacing = `${-W * 0.0052}px`; x.textBaseline = 'alphabetic'; x.textAlign = 'left';
      MESSAGE.lead.forEach((l, i) => x.fillText(l, pad - W * 0.006, pad + W * (0.094 + i * 0.134)));
    };
    const day = (x, fill) => {
      x.fillStyle = fill; x.textBaseline = 'alphabetic'; x.textAlign = 'left';
      x.font = `700 ${W * 0.62}px ${FF}`; x.letterSpacing = `${-W * 0.035}px`;
      const w = x.measureText(MESSAGE.day).width, base = H - pad - W * 0.005;
      x.fillText(MESSAGE.day, pad - W * 0.028, base);
      x.font = `700 ${W * 0.2}px ${FF}`; x.letterSpacing = `${-W * 0.008}px`;
      x.fillText(MESSAGE.suffix, pad + w - W * 0.02, base - W * 0.292);
    };
    const play = (x, fill) => { // back of the card
      x.fillStyle = fill; const s = W * 0.115, cx = W / 2 + s * 0.12, cy = H / 2;
      x.lineJoin = 'round'; x.lineWidth = s * 0.34; x.strokeStyle = fill;
      x.beginPath(); x.moveTo(cx - s * 0.62, cy - s * 0.8); x.lineTo(cx + s * 0.78, cy); x.lineTo(cx - s * 0.62, cy + s * 0.8); x.closePath(); x.fill(); x.stroke();
    };
    const front = print(W, H, [[lead, false], [day, true]]), back = print(W, H, [[play, true]]);
    const seg = 26, T = 0.011;
    const sheet = (m, flip) => {
      const g = new THREE.PlaneGeometry(CW, CH, seg, seg); if (flip) g.rotateY(Math.PI);
      g.userData.flat = g.attributes.position.array.slice(); g.userData.z = flip ? -T / 2 : T / 2;
      const o = mesh(g, m); card.add(o); cardSheets.push(g); return o;
    };
    sheet(front, false); sheet(back, true);
    // painted edge
    const pts = [], n = seg;
    for (let i = 0; i < n; i++) pts.push([-CW / 2 + CW * i / n, -CH / 2]);
    for (let i = 0; i < n; i++) pts.push([CW / 2, -CH / 2 + CH * i / n]);
    for (let i = 0; i < n; i++) pts.push([CW / 2 - CW * i / n, CH / 2]);
    for (let i = 0; i <= n; i++) pts.push([-CW / 2, CH / 2 - CH * i / n]);
    const pos = [], ix = [];
    pts.forEach(([x, y], i) => { pos.push(x, y, T / 2, x, y, -T / 2); if (i) { const a = i * 2 - 2; ix.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); } });
    const eg = new THREE.BufferGeometry(); eg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); eg.setIndex(ix); eg.computeVertexNormals();
    eg.userData.flat = eg.attributes.position.array.slice(); eg.userData.z = null;
    card.add(mesh(eg, new THREE.MeshStandardMaterial({ color: 0xb80f22, roughness: 0.5, side: THREE.DoubleSide }), false)); cardSheets.push(eg);
  }
  const NW = 1.5, NH = 1.12;
  const note = (() => {
    const W = 1560, H = Math.round(W * NH / NW), pad = W * 0.085;
    const lead = (x, fill) => {
      x.fillStyle = fill; x.font = `500 ${W * 0.09}px ${FF}`; x.letterSpacing = `${-W * 0.0038}px`; x.textAlign = 'left';
      SECRET.lead.forEach((l, i) => x.fillText(l, pad - W * 0.003, pad + W * (0.07 + i * 0.105)));
    };
    const prize = (x, fill) => {
      const set = z => { x.font = `700 ${z}px ${FF}`; x.letterSpacing = `${-z * 0.045}px`; };
      set(100); const z = Math.min(W * 0.14, 100 * (W - pad * 1.9) / Math.max(...SECRET.prize.map(l => x.measureText(l).width)));
      set(z); x.fillStyle = fill; x.textAlign = 'left';
      SECRET.prize.forEach((l, i) => x.fillText(l, pad - z * 0.05, H - pad - z * 0.16 - (SECRET.prize.length - 1 - i) * z * 1.06));
    };
    const g = new THREE.PlaneGeometry(NW, NH, 24, 18), p = g.attributes.position;
    for (let i = 0; i < p.count; i++) p.setZ(i, 0.05 * Math.max(0, p.getX(i) / (NW / 2) + p.getY(i) / (NH / 2) - 1.05) ** 2); // one corner has lifted
    g.rotateX(-Math.PI / 2); g.computeVertexNormals();
    const face = print(W, H, [[lead, false], [prize, true]]); face.color.setScalar(0.74); face.envMapIntensity = 0.45; // lies square under the key light
    const o = mesh(g, face);
    o.position.set(0, 0.012, 0.02); o.rotation.y = 0.07; scene.add(o); return o;
  })();
  let bent = null;
  function bendCard(k) {
    if (bent !== null && Math.abs(k - bent) < 0.0004) return; bent = k;
    for (const g of cardSheets) {
      const p = g.attributes.position, f = g.userData.flat;
      for (let i = 0; i < p.count; i++) {
        const x = f[i * 3], y = f[i * 3 + 1], z = g.userData.z ?? f[i * 3 + 2];
        const c = k * (x * x * 0.9 + y * y * 0.35 + x * y * 0.35) - k * 0.2;
        p.setXYZ(i, x * (1 - k * k * x * x * 0.35), y, z + c);
      }
      p.needsUpdate = true; g.computeVertexNormals();
    }
  }

  /* ---------- paper backdrop with the greeting printed on it ---------- */

  const WALL = -4.7, CURVE = 1.3;
  {
    const prof = [[26, 0], [12, 0], [5, 0], [0, 0], [WALL + CURVE, 0]];
    for (let i = 1; i <= 20; i++) { const a = i / 20 * Math.PI / 2; prof.push([WALL + CURVE - Math.sin(a) * CURVE, CURVE - Math.cos(a) * CURVE]); }
    prof.push([WALL, 6], [WALL, 22]);
    const pos = [], uv = [], ix = []; let run = 0;
    prof.forEach(([z, y], i) => { if (i) run += Math.hypot(z - prof[i - 1][0], y - prof[i - 1][1]); pos.push(-30, y, z, 30, y, z); uv.push(-30, run, 30, run); if (i) { const a = i * 2 - 2; ix.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); } });
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(ix); g.computeVertexNormals();
    const m = new THREE.MeshStandardMaterial({ color: 0x9b0b19, roughness: 0.86, normalMap: floorN, normalScale: new THREE.Vector2(0.3, 0.3), envMapIntensity: 0.55 });
    m.onBeforeCompile = s => {
      Object.assign(s.uniforms, { uYaw: U.yaw, uOff: U.off });
      s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vWp;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvWp = position;');
      s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vWp; uniform float uYaw, uOff;')
        .replace('#include <map_fragment>', `
          vec2 pc = vWp.xz - vec2( -0.4, 0.6 );
          float pool = exp( - dot( pc, pc ) * 0.012 ) * exp( - pow( max( vWp.y - 2.2, 0.0 ) * 0.17, 2.0 ) );
          diffuseColor.rgb *= mix( vec3( 0.20, 0.13, 0.15 ), vec3( 1.0 ), pool );`)
        .replace('#include <aomap_fragment>', `
          { // contact shading round the footprint of the box
            float c = cos( uYaw ), s = sin( uYaw );
            vec2 q = vec2( c * vWp.x - s * vWp.z, s * vWp.x + c * vWp.z );
            vec2 e = max( abs( q ) - 1.0, 0.0 ); float d = length( e ) + max( vWp.y, 0.0 );
            float o = 1.0 - ( 0.62 * exp( - d * 1.9 ) + 0.3 * exp( - d * 16.0 ) ) * exp( - uOff * 5.0 );
            vec3 oc = pow( vec3( max( o, 0.0 ) ), vec3( 0.7, 1.0, 1.0 ) );
            reflectedLight.indirectDiffuse *= oc; reflectedLight.indirectSpecular *= oc;
            reflectedLight.directDiffuse *= mix( vec3( 1.0 ), oc, 0.25 );
          }`);
    };
    const back = mesh(g, m, false); scene.add(back);
  }
  const greeting = (lines, size) => {
    const c = document.createElement('canvas'), x = c.getContext('2d'), font = `700 ${size}px Poppins, "Avenir Next", Avenir, sans-serif`;
    const set = () => { x.font = font; x.letterSpacing = `${-size * 0.055}px`; x.textAlign = 'center'; };
    set(); const w = Math.max(...lines.map(l => x.measureText(l).width));
    c.width = Math.ceil(w + size * 0.1); c.height = Math.ceil(size * (0.98 + (lines.length - 1) * 0.86)); set();
    x.fillStyle = '#000'; x.fillRect(0, 0, c.width, c.height); x.fillStyle = '#fff';
    lines.forEach((l, i) => x.fillText(l, c.width / 2 - size * 0.027, size * (0.74 + i * 0.86)));
    const t = new THREE.CanvasTexture(c); t.anisotropy = 8;
    const o = new THREE.Mesh(new THREE.PlaneGeometry(1, c.height / c.width), new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.8, alphaMap: t, transparent: true, depthWrite: false, envMapIntensity: 1.5 }));
    o.userData.ratio = c.height / c.width; o.receiveShadow = true; o.position.z = WALL + 0.012; scene.add(o); return o;
  };
  const titles = [greeting(['For you'], 560), greeting(['For', 'you'], 640)]; let title = titles[0];

  /* ---------- air: light shaft, dust, confetti ---------- */

  const shaft = (() => {
    const g = new THREE.CylinderGeometry(2.5, 1.18, 3.6, 4, 1, true).rotateY(Math.PI / 4).translate(0, 1.8, 0);
    const m = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, uniforms: { k: U.inner, t: U.time },
      vertexShader: 'varying vec2 u; void main(){ u = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 ); }',
      fragmentShader: `varying vec2 u; uniform float k, t;
        void main(){ float x = fract( u.x * 4.0 ); float edge = smoothstep( 0.0, 0.42, x ) * smoothstep( 1.0, 0.58, x );
          float rays = 0.72 + 0.28 * sin( u.x * 61.0 + t * 0.35 ) * sin( u.x * 23.0 - t * 0.22 );
          float a = edge * rays * pow( 1.0 - u.y, 2.4 ) * k; gl_FragColor = vec4( vec3( 1.0, 0.5, 0.3 ) * a * 0.34, a ); }`
    });
    const o = new THREE.Mesh(g, m); o.position.y = DIM.height - 0.12; o.visible = false; box.add(o); return o;
  })();

  const dot = softbox(0.12);
  const DUST = 160, dust = (() => {
    const R = rng(4), p = new Float32Array(DUST * 3), s = new Float32Array(DUST);
    for (let i = 0; i < DUST; i++) { p[i * 3] = (R() - 0.5) * 9; p[i * 3 + 1] = R() * 5.5; p[i * 3 + 2] = (R() - 0.5) * 8 + 1; s[i] = R(); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(p, 3)); g.setAttribute('s', new THREE.BufferAttribute(s, 1));
    const m = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { t: U.time, k: U.inner, h: { value: 800 } },
      vertexShader: `attribute float s; uniform float t, k, h; varying float a; void main(){ vec3 p = position;
        p += vec3( sin( t * 0.21 + s * 50.0 ), sin( t * 0.17 + s * 91.0 ) + fract( s * 7.0 ) * k, cos( t * 0.19 + s * 73.0 ) ) * 0.35;
        vec4 v = modelViewMatrix * vec4( p, 1.0 ); gl_Position = projectionMatrix * v; gl_PointSize = ( 0.012 + 0.022 * fract( s * 13.0 ) ) * h * 2.0 / - v.z;
        a = ( 0.25 + 0.75 * k ) * ( 0.35 + 0.65 * sin( t * 0.9 + s * 120.0 ) * sin( t * 0.9 + s * 120.0 ) ); }`,
      fragmentShader: 'varying float a; void main(){ float d = length( gl_PointCoord - 0.5 ); gl_FragColor = vec4( vec3( 1.0, 0.78, 0.66 ) * smoothstep( 0.5, 0.05, d ) * a * 0.42, 1.0 ); }'
    });
    const o = new THREE.Points(g, m); o.frustumCulled = false; scene.add(o); return o;
  })();

  const BITS = touch ? 150 : 240, bits = [], confetti = [];
  {
    const quad = new THREE.PlaneGeometry(0.085, 0.13, 1, 4), p = quad.attributes.position;
    for (let i = 0; i < p.count; i++) p.setZ(i, Math.cos(p.getY(i) * 13) * 0.02);
    quad.computeVertexNormals();
    // a short curl of satin ribbon
    const curl = new THREE.PlaneGeometry(1, 0.045, 60, 1), cp = curl.attributes.position;
    for (let i = 0; i < cp.count; i++) { const u = cp.getX(i) + 0.5, a = u * 15, r = 0.06 + u * 0.02; cp.setXYZ(i, Math.cos(a) * r, Math.sin(a) * r, (u - 0.5) * 0.36 + cp.getY(i)); }
    curl.computeVertexNormals();
    const mat = o => new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, roughness: 0.42, ...o });
    const c = new THREE.Color(), R = rng(8), tones = [0xf7f1ec, 0xf7f1ec, 0xc4142a, 0xc4142a, 0xefb9b2, 0x8a0815];
    const curls = Math.round(BITS * 0.16);
    confetti.push(new THREE.InstancedMesh(quad, mat(), BITS - curls), new THREE.InstancedMesh(curl, mat({ color: 0xc01226, roughness: 0.3 }), curls));
    confetti.forEach((im, k) => { for (let i = 0; i < im.count; i++) { bits.push({ im, i, r: R }); if (!k) im.setColorAt(i, c.set(tones[Math.floor(R() * tones.length)])); } im.castShadow = im.receiveShadow = true; im.frustumCulled = false; im.visible = false; scene.add(im); });
  }
  const bitM = new THREE.Matrix4(), bitQ = new THREE.Quaternion();
  let bitsLive = false;
  function burst(ring = false) { // ring: pops up around the hidden note and stays off its text
    if (calm) return;
    bitsLive = true;
    bits.forEach(b => {
      const a = Math.random() * Math.PI * 2, out = Math.random() ** 0.6, up = 5.2 + Math.random() * 6.4;
      b.p = V3((Math.random() - 0.5) * 1.4, 1.0 + Math.random() * 0.2, (Math.random() - 0.5) * 1.4);
      b.v = V3(Math.cos(a) * out * 3.4, up, Math.sin(a) * out * 3.4);
      b.ax = V3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize(); b.w = 3 + Math.random() * 8; b.an = Math.random() * 6; b.ph = Math.random() * 6; b.s = 0.7 + Math.random() * 0.6; b.rest = false; b.d = 1.5 + Math.random() * 0.9;
    });
    if (ring) bits.forEach(b => {
      const a = Math.random() * Math.PI * 2, d = 0.95 + Math.random() * 0.75;
      b.p.set(Math.cos(a) * d, 0.05, Math.sin(a) * d); b.v.set(Math.cos(a) * Math.random() * 1.6, 3 + Math.random() * 5, Math.sin(a) * Math.random() * 1.6);
    });
    bits.forEach(b => { b.ring = ring; b.wait = ring ? Math.random() ** 1.5 * 0.6 : 0; });
    confetti.forEach(c => c.visible = true);
  }
  function stepBits(dt, t) {
    if (!bitsLive) return;
    const keep = 1 - S.sweep;
    for (const b of bits) {
      if (b.wait > 0) { b.wait -= dt; b.im.setMatrixAt(b.i, bitM.makeScale(0, 0, 0)); continue; }
      if (!b.rest) {
        const f = Math.exp(-b.d * dt);
        b.v.multiplyScalar(f); b.v.y -= 2.5 * dt;
        b.p.addScaledVector(b.v, dt);
        b.p.x += Math.sin(t * 2.1 + b.ph) * 0.22 * dt; b.p.z += Math.cos(t * 1.7 + b.ph) * 0.22 * dt;
        b.an += b.w * dt * clamp(b.v.length() * 0.6 + 0.25, 0, 1.6);
        if (b.ring) { const d = Math.hypot(b.p.x, b.p.z) || 1; if (d < 1.2) { const k = b.p.y < 0.4 ? (1.2 - d) * 9 * dt : 0; b.v.x += b.p.x / d * 4 * dt; b.v.z += b.p.z / d * 4 * dt; b.p.x += b.p.x / d * k; b.p.z += b.p.z / d * k; } }
        if (b.p.z < WALL + 0.3) { b.p.z = WALL + 0.3; b.v.z *= -0.3; }
        const curl = b.im === confetti[1], ground = curl ? 0.075 : 0.012;
        const inBox = !b.ring && Math.abs(b.p.x * Math.cos(yaw) - b.p.z * Math.sin(yaw)) < 1.02 && Math.abs(b.p.x * Math.sin(yaw) + b.p.z * Math.cos(yaw)) < 1.02;
        if (b.v.y < 0 && b.p.y < (inBox ? 0.92 : ground)) {
          b.p.y = inBox ? 0.92 : ground; b.rest = true;
          bitQ.setFromAxisAngle(b.ax, b.an); b.q0 = bitQ.clone(); b.q1 = new THREE.Quaternion().setFromEuler(new THREE.Euler(curl ? 0 : -Math.PI / 2 + (Math.random() - 0.5) * 0.12, curl ? b.ph : 0, curl ? 0 : b.ph, 'XYZ')); b.k = 0;
        }
      }
      if (b.rest) { b.k = Math.min(1, b.k + dt * 7); bitQ.slerpQuaternions(b.q0, b.q1, b.k); } else bitQ.setFromAxisAngle(b.ax, b.an);
      b.im.setMatrixAt(b.i, bitM.compose(b.p, bitQ, tmp.setScalar(b.s * keep)));
    }
    confetti.forEach(c => c.instanceMatrix.needsUpdate = true);
    if (keep <= 0.001) { bitsLive = false; confetti.forEach(c => c.visible = false); }
  }

  step(0.8);

  /* ---------- lens ---------- */

  const composer = new EffectComposer(renderer, { frameBufferType: THREE.HalfFloatType, multisampling: 0 });
  composer.addPass(new RenderPass(scene, camera));
  const ao = new N8AOPostPass(scene, camera, 4, 4);
  Object.assign(ao.configuration, { aoRadius: 0.55, distanceFalloff: 0.7, intensity: 2.6, halfRes: true, aoSamples: 16, denoiseSamples: 8, denoiseRadius: 8, gammaCorrection: false, transparencyAware: false });
  ao.configuration.color = new THREE.Color(0x1c0104);
  composer.addPass(ao);
  const lens = new LensPass(camera, touch ? 34 : 48);
  const bloom = new BloomEffect({ mipmapBlur: true, luminanceThreshold: 1.05, luminanceSmoothing: 0.25, intensity: 0.5, radius: 0.78 });
  const tone = new ToneMappingEffect({ mode: ToneMappingMode.ACES_FILMIC });
  const grain = new NoiseEffect({ blendFunction: BlendFunction.SOFT_LIGHT, premultiply: false }); grain.blendMode.opacity.value = 0.07;
  const vig = new VignetteEffect({ offset: 0.22, darkness: 0.52 });
  composer.addPass(lens);
  composer.addPass(new EffectPass(camera, bloom, tone, vig));
  composer.addPass(new EffectPass(camera, new SMAAEffect({ preset: SMAAPreset.HIGH }), grain));

  /* ---------- staging: where everything is, for any screen shape ---------- */

  const S = { press: 0, gap: 0, shake: 0, lift: 0, cam: 0, glow: 0, card: 0, flip: 0, bend: 0, sweep: 0, ui: 0 };
  const REST = -0.62, TOP = DIM.height + DIM.wall + 0.014;
  const camA = { p: V3(), t: V3() }, camB = { p: V3(), t: V3() }, camC = { p: V3(), t: V3() };
  const qFlat = new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI / 2, 0, 0.16, 'YXZ'));
  const cardEnd = { p: V3(), q: new THREE.Quaternion(), s: 1 }, lidEnd = { p: V3(), q: new THREE.Quaternion() };
  const tmp = V3(), tmp2 = V3(), qa = new THREE.Quaternion(), qb = new THREE.Quaternion(), YUP = V3(0, 1, 0), ZUP = V3(0, 0, 1);
  let aspect = 1, focusA = 10, focusB = 5;

  function layout() {
    const w = innerWidth, h = innerHeight; aspect = w / h;
    camera.aspect = aspect; camera.fov = aspect < 0.8 ? 32 : 27; camera.updateProjectionMatrix();
    renderer.setPixelRatio(dpr); composer.setSize(w, h);
    dust.material.uniforms.h.value = h * dpr;
    const tan = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    // closed: three-quarter view, box a little below centre, greeting behind it
    const wide = Math.max(5.35 / (2 * tan), 3.55 / (2 * tan * aspect));
    camA.t.set(0, aspect < 0.8 ? 1.9 : 1.62, 0); camA.p.set(0, 1.45 + wide * 0.125, 0).add(tmp.set(0, 0, wide)); focusA = camA.p.distanceTo(tmp.set(0, 1.5, 0.6));
    const tall = aspect < 0.8, wallD = camA.p.z - WALL, viewW = 2 * tan * wallD * aspect, viewH = 2 * tan * wallD;
    titles.forEach((o, i) => { o.visible = i === +tall; }); title = titles[+tall];
    const tw = tall ? Math.min(viewW * 0.84, viewH * 0.44 / title.userData.ratio) : Math.min(viewW * 0.8, viewH * 0.52 / title.userData.ratio);
    title.scale.setScalar(tw);
    title.position.set(0, CURVE + 0.25 + tw * title.userData.ratio / 2 + (tall ? 0.9 : 0.35), WALL + 0.012);
    // open: craned up, looking down into the box
    const far = Math.max(5.9 / (2 * tan), 3.7 / (2 * tan * aspect)), el = 0.84, az = 0.1;
    camB.t.set(aspect < 0.8 ? 0.12 : 0.42, aspect < 0.8 ? 2.35 : 1.66, -0.35);
    camB.p.set(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el)).multiplyScalar(far).add(camB.t);
    // box picked up: looking down at the floor where it stood
    const viewC = Math.max(3.1, NW / 0.82 / aspect), elC = 0.92, push = viewC * (tall ? 0.13 : 0.2);
    camC.t.set(0, Math.cos(elC) * push, -Math.sin(elC) * push); camC.p.set(0, Math.sin(elC), Math.cos(elC)).multiplyScalar(viewC / (2 * tan)).add(camC.t);
    // the card stops in front of the lens at a readable size
    const m = new THREE.Matrix4().lookAt(camB.p, camB.t, YUP), right = V3(), up = V3(), fwd = V3(); m.extractBasis(right, up, fwd); fwd.negate();
    const d = Math.max(CH / (2 * tan * 0.6), CW / (2 * tan * aspect * 0.74)); focusB = d;
    const vw = 2 * tan * d * aspect, vh = 2 * tan * d;
    cardEnd.p.copy(camB.p).addScaledVector(fwd, d).addScaledVector(right, aspect < 0.8 ? -0.02 * vw : -0.04 * vw).addScaledVector(up, aspect < 0.8 ? 0.03 * vh : 0.095 * vh);
    cardEnd.q.setFromRotationMatrix(m).multiply(qa.setFromEuler(new THREE.Euler(0.05, 0.13, 0.055)));
    // the lid hangs in the upper right, bow towards us
    lidEnd.p.copy(camB.t).addScaledVector(right, aspect < 0.8 ? 0.85 : 1.7).addScaledVector(up, aspect < 0.8 ? 2.1 : 0.85).addScaledVector(fwd, -0.9);
    const n = V3().addScaledVector(right, 0.42).addScaledVector(up, 0.4).addScaledVector(fwd, -0.72).normalize();
    lidEnd.q.setFromUnitVectors(YUP, n).multiply(qa.setFromAxisAngle(YUP, -0.35));
  }

  /* ---------- performance: resolution follows the frame rate ---------- */

  const maxDpr = Math.min(devicePixelRatio || 1, 2); let dpr = Math.min(maxDpr, touch ? 1.35 : 1.6), acc = 0, frames = 0, stale = false;
  function tune(dt) {
    acc += dt; if (++frames < 50) return;
    const ms = acc / frames * 1000; acc = frames = 0;
    if (tl.isActive() || held.v > 0 && held.v < 0.98 || document.hidden) return;
    const next = ms > 24 ? Math.max(0.8, dpr - 0.25) : ms < 10.5 ? Math.min(maxDpr, dpr + 0.2) : dpr;
    if (Math.abs(next - dpr) > 0.04) { dpr = next; stale = true; }
  }

  /* ---------- the opening ---------- */

  let state = 'closed', yaw = REST, yawV = 0, yawTo = REST;
  const act = $('act');
  const setAct = (label, on) => { act.textContent = label; act.classList.toggle('on', on); };
  const tl = gsap.timeline({ paused: true, onComplete() { state = 'open'; setAct('Close the box', true); }, onReverseComplete() { state = 'closed'; setAct('Open the gift', true); } });
  tl.to(S, { press: 1, duration: 0.13, ease: 'power2.out' }, 0)
    .to(S, { press: 0, duration: 0.5, ease: 'elastic.out(1,0.45)' }, 0.13)
    .to(S, { gap: 1, duration: 0.85, ease: 'power2.inOut' }, 0.25)
    .to(S, { shake: 1, duration: 0.35, ease: 'power1.in' }, 0.45).to(S, { shake: 0, duration: 0.3 }, 1.0)
    .to(S, { glow: 0.55, duration: 0.8, ease: 'power2.in' }, 0.3)
    .to(S, { glow: 1, duration: 0.35, ease: 'power2.out' }, 1.1)
    .to(S, { glow: 0.3, duration: 2.6, ease: 'power2.inOut' }, 1.7)
    .to(S, { lift: 1, duration: 2.5, ease: 'power3.out' }, 1.1)
    .to(S, { cam: 1, duration: 3.1, ease: 'power2.inOut' }, 0.75)
    .to(S, { card: 1, duration: 2.5, ease: 'power2.inOut' }, 1.95)
    .to(S, { flip: 1, duration: 1.75, ease: 'power2.inOut' }, 2.35)
    .to(S, { bend: 1, duration: 0.9, ease: 'power2.out' }, 2.1).to(S, { bend: 0, duration: 1.7, ease: 'elastic.out(1,0.5)' }, 3.0)
    .to({}, { duration: 0.2 }, 4.7);

  let fired = false;
  function open() {
    if (state !== 'closed' || held.v > 0) return;
    state = 'opening'; fired = false; S.sweep = 0; setAct('Open the gift', false);
    yawTo = yaw + Math.atan2(Math.sin(REST * 0.35 - yaw), Math.cos(REST * 0.35 - yaw));
    sound.open();
    if (calm) { tl.progress(1); state = 'open'; setAct('Close the box', true); } else tl.timeScale(1).play(0);
    $('live').textContent = MESSAGE.spoken;
  }
  function close() {
    if (state !== 'open') return;
    state = 'closing'; setAct('Close the box', false); $('live').textContent = 'The box is closed.';
    yawTo = yaw + Math.atan2(Math.sin(REST - yaw), Math.cos(REST - yaw));
    sound.close();
    if (calm) { tl.progress(0); state = 'closed'; setAct('Open the gift', true); return; }
    gsap.to(S, { sweep: 1, duration: 1, ease: 'power2.in' });
    tl.timeScale(1.7).reverse();
  }

  /* ---------- the secret: the whole gift can be picked up ---------- */

  // v: how far off the floor, 0..1; to: where the hand wants it; look: camera follow; squash: landing spring
  const held = { v: 0, to: 0, fall: 0, look: 0, squash: 0, squashV: 0 };
  const ease = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
  function found() {
    if (state !== 'closed') return;
    state = 'found'; held.to = 1; held.fall = 0; ptr.lifting = false; ptr.down = false; canvas.classList.remove('held', 'over');
    gsap.killTweensOf(S, 'sweep'); S.sweep = 0; burst(true); sound.found();
    setAct('Put the box back', true); $('live').textContent = SECRET.spoken;
  }
  function putBack() {
    if (state !== 'found') return;
    state = 'lowering'; held.to = 0; ptr.lifting = false; setAct('Put the box back', false); $('live').textContent = 'The box is back in place.';
    gsap.to(S, { sweep: 1, duration: 0.9, ease: 'power2.in' }); sound.lift();
  }
  function stepHeld(dt) {
    if (state === 'closed' && !ptr.lifting && held.to === 0 && held.v > 0) { held.fall += 9 * dt; held.v -= held.fall * dt; }   // let go too soon: it drops
    else if (state === 'lowering') { held.v = damp(held.v, 0, 3.4, dt) - 0.22 * dt; held.fall = 0.5; }                           // set down with care
    else held.v = damp(held.v, held.to, ptr.lifting ? 12 : 4, dt);
    if (held.v < 0 || (held.to === 0 && !ptr.lifting && held.v > 0 && held.v < 1e-4)) {
      held.v = 0; held.squashV = Math.min(held.fall, 2.4) * 0.5; if (held.fall > 0.25) sound.thud(Math.min(1, held.fall / 2)); held.fall = 0;
      if (state === 'lowering') state = 'closed';
      if (state === 'closed') setAct('Open the gift', true);
    }
    if (state === 'closed' && ptr.lifting && held.v > 0.72) found();
    held.squashV += (-420 * held.squash - 16 * held.squashV) * dt; held.squash += held.squashV * dt;
    held.look = damp(held.look, ease(0.12, 0.95, held.v), calm ? 30 : 4.5, dt);
  }

  /* ---------- input ---------- */

  const ptr = { x: 0, y: 0, sx: 0, sy: 0, down: false, moved: false, over: false, lx: 0, grip: false, lifting: false, from: 0 };
  const ray = new THREE.Raycaster(), hitBox = new THREE.Box3(V3(-1.06, 0, -1.06), V3(1.06, 2.5, 1.06)), inv = new THREE.Matrix4(), hit = V3();
  const isOver = () => { ray.setFromCamera({ x: ptr.x, y: ptr.y }, camera); ray.ray.applyMatrix4(inv.copy(box.matrixWorld).invert()); return !!ray.ray.intersectBox(hitBox, hit); };
  const letGo = () => {
    if (!ptr.lifting) return; ptr.lifting = false;
    if (state === 'closed') held.to = 0; else if (state === 'found') held.to < 0.6 ? putBack() : held.to = 1;
  };
  addEventListener('pointermove', e => {
    ptr.x = e.clientX / innerWidth * 2 - 1; ptr.y = 1 - e.clientY / innerHeight * 2;
    if (ptr.down) {
      if (Math.hypot(e.clientX - ptr.sx, e.clientY - ptr.sy) > 7) ptr.moved = true;
      const rise = ptr.sy - e.clientY, side = Math.abs(e.clientX - ptr.sx);
      if (ptr.grip && !ptr.lifting && ptr.moved && Math.abs(rise) > 12 && Math.abs(rise) > side && (state === 'closed' ? rise > 0 : state === 'found' && rise < 0)) {
        ptr.lifting = true; ptr.sy = e.clientY; ptr.from = held.v; held.fall = 0;
        if (state === 'closed') { setAct('Open the gift', false); sound.lift(); }
      }
      if (ptr.lifting) held.to = clamp(ptr.from + (ptr.sy - e.clientY) / (innerHeight * 0.36), 0, 1);
      if (ptr.moved && state === 'closed') { yawV = (e.clientX - ptr.lx) * (ptr.lifting ? 0.002 : 0.0075); yaw += yawV; yawTo = yaw; }
      ptr.lx = e.clientX;
    } else if (e.pointerType !== 'touch') ptr.over = state === 'closed' && isOver();
    canvas.classList.toggle('over', ptr.over); canvas.classList.toggle('held', ptr.down && ptr.moved);
  });
  canvas.addEventListener('pointerdown', e => {
    ptr.x = e.clientX / innerWidth * 2 - 1; ptr.y = 1 - e.clientY / innerHeight * 2; ptr.lifting = false; ptr.grip = state === 'found' || (state === 'closed' && isOver());
    ptr.down = true; ptr.moved = false; ptr.sx = ptr.lx = e.clientX; ptr.sy = e.clientY; });
  addEventListener('pointerup', e => {
    sound.wake(); if (ptr.down && !ptr.moved && e.target === canvas) open();
    letGo(); ptr.down = false; canvas.classList.remove('held');
    if (e.pointerType === 'touch') { ptr.x *= 0.3; ptr.y *= 0.3; }
  });
  addEventListener('pointercancel', () => { letGo(); ptr.down = false; });
  act.addEventListener('click', () => state === 'open' ? close() : state === 'found' ? putBack() : open());
  addEventListener('keydown', e => { if (e.key === 'Escape') { close(); putBack(); } if (e.key === 'ArrowUp' && held.v === 0) found(); if (e.key === 'ArrowDown') putBack(); });
  $('snd').addEventListener('click', () => $('snd').setAttribute('aria-pressed', sound.toggle()));

  /* ---------- frame ---------- */

  const par = { x: 0, y: 0 }, lidWas = V3(), lidVel = V3(), swing = V3(), swingV = V3(), camP = V3(), camT = V3();
  let hover = 0, first = true;
  const bez = (o, a, b, c, t) => o.set(0, 0, 0).addScaledVector(a, (1 - t) ** 2).addScaledVector(b, 2 * t * (1 - t)).addScaledVector(c, t * t);
  const pStart = V3(), pMid = V3(), heldP = V3(), heldQ = new THREE.Quaternion();

  function frame(time, dtMs, draw = true) {
    const dt = Math.min(dtMs / 1000, 0.05), t = time; U.time.value = calm ? 0 : t;
    if (!ptr.down) { if (state === 'closed') { yaw += yawV; yawV *= Math.exp(-dt * 3.2); if (Math.abs(yawV) > 1e-5) yawTo = yaw; } else yawV = 0; yaw = damp(yaw, yawTo, 3.2, dt); }
    U.yaw.value = yaw; stepHeld(dt); U.off.value = held.v;
    par.x = damp(par.x, calm ? 0 : ptr.x, 3, dt); par.y = damp(par.y, calm ? 0 : ptr.y, 3, dt);
    hover = damp(hover, ptr.over && state === 'closed' ? 1 : 0, 7, dt);

    // camera
    const drift = calm ? 0 : 1;
    camP.lerpVectors(camA.p, camB.p, S.cam); camT.lerpVectors(camA.t, camB.t, S.cam);
    camP.y += Math.sin(S.cam * Math.PI) * 1.1;
    camP.lerp(camC.p, held.look); camT.lerp(camC.t, held.look);
    const orbit = lerp(0.1, 0.05, S.cam);
    tmp.subVectors(camP, camT).applyAxisAngle(YUP, par.x * orbit + Math.sin(t * 0.23) * 0.012 * drift);
    camera.position.copy(camT).add(tmp); camera.position.y += -par.y * lerp(0.55, 0.25, S.cam) + Math.sin(t * 0.31) * 0.03 * drift;
    camera.lookAt(camT); camera.updateMatrixWorld();

    // box
    const sq = S.press * 0.045 + held.squash, away = ease(0.3, 1, held.v), hang = held.v * drift;
    heldP.set(Math.sin(t * 0.6) * 0.02 * hang, held.v * 1.36 + Math.sin(t * 0.9) * 0.035 * hang * away, -1.12 * away);
    heldQ.setFromEuler(new THREE.Euler(-0.24 * away + Math.sin(t * 0.7) * 0.012 * hang, 0, -par.x * 0.05 * held.v + Math.sin(t * 0.53) * 0.014 * hang));
    box.position.copy(heldP); box.quaternion.copy(heldQ).multiply(qa.setFromAxisAngle(YUP, yaw)); box.scale.set(1 + sq * 0.35, 1 - sq, 1 + sq * 0.35);

    // lid
    const jitter = S.shake * (1 - S.lift);
    pStart.set(0, TOP * (1 - sq) + S.gap * 0.085 + hover * 0.028, 0);
    pMid.set(0.15, TOP + 2.5, -0.35);
    bez(lid.position, pStart, pMid, lidEnd.p, S.lift);
    lid.position.x += Math.sin(t * 47) * 0.006 * jitter; lid.position.z += Math.sin(t * 39) * 0.005 * jitter;
    if (held.v > 0) lid.position.applyQuaternion(heldQ).add(heldP);
    qa.copy(heldQ).multiply(qb.setFromAxisAngle(YUP, yaw)); const tilt = clamp((S.lift - 0.05) / 0.95, 0, 1); lid.quaternion.slerpQuaternions(qa, lidEnd.q, tilt * tilt * (3 - 2 * tilt));
    lid.quaternion.multiply(qb.setFromEuler(new THREE.Euler(Math.sin(t * 33) * 0.012 * jitter + S.gap * 0.035 * (1 - S.lift) + hover * 0.012, 0, Math.sin(t * 41) * 0.012 * jitter)));
    if (S.lift > 0) { const f = S.lift * drift; lid.position.y += Math.sin(t * 0.8) * 0.045 * f; lid.quaternion.multiply(qb.setFromEuler(new THREE.Euler(Math.sin(t * 0.6) * 0.035 * f, Math.sin(t * 0.43) * 0.05 * f, Math.cos(t * 0.52) * 0.03 * f))); }

    // ribbon loops trail behind the lid
    if (first) { lidWas.copy(lid.position); first = false; }
    if (dt > 0) {
      tmp.subVectors(lid.position, lidWas).divideScalar(dt); lidWas.copy(lid.position);
      tmp2.subVectors(tmp, lidVel); lidVel.copy(tmp);
      tmp2.applyQuaternion(qb.copy(lid.quaternion).invert());
      tmp2.y += yawV * 0; tmp2.x += yawV * 6;
      swingV.addScaledVector(tmp2, -0.16).addScaledVector(swing, -95 * dt).multiplyScalar(Math.exp(-5.5 * dt));
      swing.addScaledVector(swingV, dt).clampLength(0, 0.2);
      if (calm) swing.setScalar(0);
    }
    U.swing.value.copy(swing); U.puff.value = -S.press * 0.8 + hover * 0.35 + S.gap * 0.25;

    // light in the box
    glow.shadow.autoUpdate = S.lift > 0;
    const pulse = 1 + Math.sin(t * 1.7) * 0.05 * drift;
    glow.intensity = S.glow * S.lift ** 0.3 * 19 * pulse; glow.position.y = lerp(1.1, 1.22, S.lift);
    U.inner.value = S.glow * S.lift ** 0.4 * pulse; shaft.visible = U.inner.value > 0.01;
    shred.visible = S.gap > 0; note.visible = held.v > 0;

    // card
    const c = S.card;
    pStart.set(0, 0.875, 0); pMid.set(0.1, 3.3, 0.4);
    bez(card.position, pStart, pMid, cardEnd.p, c);
    card.position.y += Math.sin(t * 0.9 + 1) * 0.012 * c * drift;
    qa.setFromAxisAngle(YUP, yaw).multiply(qFlat);
    card.quaternion.slerpQuaternions(qa, cardEnd.q, c);
    card.quaternion.multiply(qb.setFromAxisAngle(YUP, Math.PI * (1 - S.flip)));
    if (c > 0.5) card.quaternion.multiply(qb.setFromEuler(new THREE.Euler(par.y * 0.14 * (c * 2 - 1) + Math.sin(t * 0.7) * 0.012 * drift, par.x * 0.2 * (c * 2 - 1) + Math.sin(t * 0.5) * 0.02 * drift, 0)));
    bendCard(0.05 + S.bend * 0.3 + (S.flip - 1) * 0.03);
    card.visible = shred.visible;

    if (!fired && S.lift > 0.015 && state === 'opening') { fired = true; burst(); }
    stepBits(dt, t);

    // focus follows the subject
    const fd = lerp(lerp(focusA, camera.position.distanceTo(card.position), S.cam), camera.position.distanceTo(note.position), held.look);
    lens.set(fd, lerp(0.02, 0.017, S.cam), lerp(lerp(0.09, 0.03, S.cam), 0.07, held.look));
    title.material.opacity = 1 - clamp((S.cam - 0.35) * 2.2, 0, 1); title.visible = title.material.opacity > 0;

    if (draw) composer.render(dt);
  }

  layout();
  addEventListener('resize', () => { stale = true; });

  // compile every material before the first visible frame
  Object.assign(S, { gap: 1 }); held.v = held.to = 0.5; confetti.forEach(c => c.visible = true); shaft.visible = true;
  bits.forEach(b => b.im.setMatrixAt(b.i, bitM.makeTranslation(0, -5, 0)));
  frame(0, 16); S.gap = 0; Object.assign(held, { v: 0, to: 0, look: 0 }); confetti.forEach(c => c.visible = false); first = true; frame(0, 16);
  step(1);

  window.gift = { S, tl, open, close, frame, burst, renderer, tone, key, glow, scene, camera, lid, box, card, note, held, found, putBack, M, lens, ao, bloom, layout, get state() { return state; }, set yaw(v) { yaw = yawTo = v; } };
  clearTimeout(window.giftTimer);
  document.body.classList.add('ready'); setAct('Open the gift', true);
  if (!window.giftHold) gsap.ticker.add((time, delta) => { if (stale) { stale = false; layout(); } frame(time, delta); tune(delta / 1000); }); // resize and redraw in one tick, so it never flashes
}
