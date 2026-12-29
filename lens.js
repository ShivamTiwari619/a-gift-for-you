// Depth of field in one full-resolution gather: a golden-angle disc whose samples only
// count when their own blur reaches this pixel, so sharp edges stay clean with no halo.
import * as THREE from 'three';
import { Pass } from 'postprocessing';

const vertexShader = 'varying vec2 vUv; void main(){ vUv = position.xy * 0.5 + 0.5; gl_Position = vec4( position.xy, 1.0, 1.0 ); }';

export class LensPass extends Pass {
  constructor(camera, taps = 46) {
    super('LensPass'); this.lens = camera; this.needsDepthTexture = true;
    this.rt = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false });
    const base = { depthTest: false, depthWrite: false, toneMapped: false, vertexShader };
    this.coc = new THREE.ShaderMaterial({ ...base, uniforms: { map: { value: null }, depth: { value: null }, near: { value: 1 }, far: { value: 10 }, focus: { value: 5 }, power: { value: 10 }, dead: { value: 0.05 } },
      fragmentShader: `varying vec2 vUv; uniform sampler2D map; uniform highp sampler2D depth; uniform float near, far, focus, power, dead;
        void main(){ float z = texture2D( depth, vUv ).r; float d = near * far / ( far - z * ( far - near ) );
          float s = ( d - focus ) / d; s = sign( s ) * max( abs( s ) - dead, 0.0 );
          gl_FragColor = vec4( min( texture2D( map, vUv ).rgb, vec3( 12.0 ) ), s * power ); }` });
    this.gather = new THREE.ShaderMaterial({ ...base, uniforms: { map: { value: this.rt.texture }, px: { value: new THREE.Vector2() }, reach: { value: 9 } },
      fragmentShader: `varying vec2 vUv; uniform sampler2D map; uniform vec2 px; uniform float reach;
        void main(){ vec4 c = texture2D( map, vUv ); float own = min( abs( c.a ), reach ); vec3 sum = c.rgb; float n = 1.0;
          float turn = 6.2831853 * fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( 0.06711056, 0.00583715 ) ) ) );
          for ( int i = 1; i <= ${taps}; i ++ ) {
            float r = sqrt( float( i ) / ${taps}.0 ) * reach, a = float( i ) * 2.39996323 + turn;
            vec4 s = texture2D( map, vUv + vec2( cos( a ), sin( a ) ) * r * px );
            float size = min( abs( s.a ), reach ); if ( s.a > c.a ) size = min( size, own * 1.6 );
            sum += mix( sum / n, s.rgb, smoothstep( r - 0.9, r + 0.9, size ) ); n += 1.0;
          }
          gl_FragColor = vec4( sum / n, 1.0 ); }` });
  }
  setDepthTexture(t) { this.coc.uniforms.depth.value = t; }
  set(focus, strength, dead) { const u = this.coc.uniforms; u.focus.value = focus; u.power.value = strength * this.h; u.dead.value = dead; u.near.value = this.lens.near; u.far.value = this.lens.far; }
  render(renderer, input, output) {
    this.coc.uniforms.map.value = input.texture;
    this.fullscreenMaterial = this.coc; renderer.setRenderTarget(this.rt); renderer.render(this.scene, this.camera);
    this.fullscreenMaterial = this.gather; renderer.setRenderTarget(this.renderToScreen ? null : output); renderer.render(this.scene, this.camera);
  }
  setSize(w, h) { this.h = h; this.rt.setSize(w, h); this.gather.uniforms.px.value.set(1 / w, 1 / h); this.gather.uniforms.reach.value = Math.max(4, h * 0.0115); }
}
