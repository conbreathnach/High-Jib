// Sky dome, sun/moon lighting, day-night colour grading, stars, fog.
import * as THREE from 'three';
import { clamp, lerp, smoothstep, TAU } from '../core/util.js';

// time-of-day keyframes: hour -> colours (hex) and intensities
const KEYS = [
  { h: 0, top: 0x060b18, hor: 0x131b2c, ground: 0x07090c, sun: 0x8fa4d8, sunI: 0.22, hemiSky: 0x24324e, hemiGround: 0x0b0d10, hemiI: 0.55 },
  { h: 4.8, top: 0x0b1428, hor: 0x2a2c40, ground: 0x0a0b0e, sun: 0x8fa4d8, sunI: 0.2, hemiSky: 0x2a3550, hemiGround: 0x0c0d10, hemiI: 0.55 },
  { h: 6.0, top: 0x2c4672, hor: 0xd88a62, ground: 0x2b2522, sun: 0xff9a5a, sunI: 0.9, hemiSky: 0x6f7fa6, hemiGround: 0x3a2e28, hemiI: 0.9 },
  { h: 7.2, top: 0x3d72c0, hor: 0xe8c3a0, ground: 0x4a453e, sun: 0xffd2a2, sunI: 2.2, hemiSky: 0x9fb8dc, hemiGround: 0x5a5046, hemiI: 1.15 },
  { h: 9.5, top: 0x2f6bc8, hor: 0xb6d3ef, ground: 0x5b5850, sun: 0xfff3e2, sunI: 2.9, hemiSky: 0xb7cfee, hemiGround: 0x6b6458, hemiI: 1.3 },
  { h: 13.0, top: 0x2a66c6, hor: 0xbcd8f2, ground: 0x5b5850, sun: 0xffffff, sunI: 3.1, hemiSky: 0xbdd3f0, hemiGround: 0x6d665a, hemiI: 1.35 },
  { h: 16.5, top: 0x2f6bc4, hor: 0xc2d4e6, ground: 0x5b5850, sun: 0xfff0d8, sunI: 2.8, hemiSky: 0xb5c9e4, hemiGround: 0x6b6458, hemiI: 1.25 },
  { h: 18.4, top: 0x3b5b9a, hor: 0xf0a46c, ground: 0x4a3e36, sun: 0xffa060, sunI: 1.6, hemiSky: 0x9a9fbe, hemiGround: 0x4a3c32, hemiI: 1.0 },
  { h: 19.4, top: 0x22325e, hor: 0xc0634a, ground: 0x2a221f, sun: 0xff7040, sunI: 0.55, hemiSky: 0x5c6184, hemiGround: 0x2a2220, hemiI: 0.75 },
  { h: 20.6, top: 0x0c1430, hor: 0x2e2c48, ground: 0x0c0c10, sun: 0x8fa4d8, sunI: 0.22, hemiSky: 0x2c3654, hemiGround: 0x0c0d10, hemiI: 0.55 },
  { h: 24, top: 0x060b18, hor: 0x131b2c, ground: 0x07090c, sun: 0x8fa4d8, sunI: 0.22, hemiSky: 0x24324e, hemiGround: 0x0b0d10, hemiI: 0.55 },
];
const OVERCAST = { top: 0x7d8896, hor: 0xaab2bb, ground: 0x4c4f52, hemiSky: 0xa7b0bb, hemiGround: 0x5a5a56 };

const _ca = new THREE.Color(), _cb = new THREE.Color(), _cc = new THREE.Color();
// a camera (not a plain Object3D) so lookAt uses the same -Z convention as the shadow camera
const _ld = new THREE.Vector3(), _md = new THREE.Vector3();
const _fc = new THREE.Vector3(), _fs = new THREE.Vector3(), _fp = new THREE.Vector3(), _fm = new THREE.Matrix4(), _fo = new THREE.OrthographicCamera();
// Stable soft-shadow kernel. three.js rotates its PCF taps with screen-space noise, which made shadow
// edges crawl and sparkle whenever the view moved; a fixed 4-tap hardware-PCF kernel is smooth and still.
{
  const chunk = THREE.ShaderChunk.shadowmap_pars_fragment;
  const re = /float phi = interleavedGradientNoise\( gl_FragCoord\.xy \) \* PI2;[\s\S]*?\) \* 0\.2;/;
  if (re.test(chunk)) {
    THREE.ShaderChunk.shadowmap_pars_fragment = chunk.replace(re, `vec2 o = radius * 0.75;
					shadow = (
						texture( shadowMap, vec3( shadowCoord.xy + vec2( -o.x, -o.y ), shadowCoord.z ) ) +
						texture( shadowMap, vec3( shadowCoord.xy + vec2( o.x, -o.y ), shadowCoord.z ) ) +
						texture( shadowMap, vec3( shadowCoord.xy + vec2( -o.x, o.y ), shadowCoord.z ) ) +
						texture( shadowMap, vec3( shadowCoord.xy + vec2( o.x, o.y ), shadowCoord.z ) )
					) * 0.25;`);
  } else console.warn('High Jib: shadow kernel patch not applied');
}

function mixHex(out, a, b, t) { _ca.set(a); _cb.set(b); return out.copy(_ca).lerp(_cb, t); }

export class Environment {
  constructor(scene, renderer, opts = {}) {
    this.scene = scene;
    this.renderer = renderer;
    this.northOffset = opts.northOffset || 0.6;
    this.night = 0;
    this.sunDir = new THREE.Vector3(0, 1, 0);

    const skyMat = new THREE.ShaderMaterial({
      uniforms: {
        top: { value: new THREE.Color(0x2a66c6) },
        hor: { value: new THREE.Color(0xbcd8f2) },
        ground: { value: new THREE.Color(0x5b5850) },
        sunDir: { value: new THREE.Vector3(0, 1, 0) },
        sunColor: { value: new THREE.Color(0xffffff) },
        sunVis: { value: 1 },
        haze: { value: 0 },
      },
      vertexShader: `varying vec3 vDir; void main(){ vDir = normalize(position); vec4 p = projectionMatrix * modelViewMatrix * vec4(position,1.0); gl_Position = p.xyww; }`,
      fragmentShader: `uniform vec3 top; uniform vec3 hor; uniform vec3 ground; uniform vec3 sunDir; uniform vec3 sunColor; uniform float sunVis; uniform float haze; varying vec3 vDir;
        void main(){
          vec3 d = normalize(vDir);
          float h = d.y;
          vec3 col = h > 0.0 ? mix(hor, top, pow(clamp(h,0.0,1.0), 0.5 + haze*0.6)) : mix(hor, ground, smoothstep(0.0, 0.18, -h));
          float sd = max(dot(d, normalize(sunDir)), 0.0);
          col += sunColor * (pow(sd, 1400.0) * 6.0 * sunVis + pow(sd, 18.0) * 0.22 * sunVis + pow(sd, 4.0) * 0.07);
          gl_FragColor = vec4(col, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
      side: THREE.BackSide,
      depthWrite: false,
      depthTest: false,
      fog: false,
    });
    this.sky = new THREE.Mesh(new THREE.SphereGeometry(100, 32, 16), skyMat);
    this.sky.renderOrder = -1000;
    this.sky.frustumCulled = false;
    scene.add(this.sky);

    // stars
    const N = 900, pos = new Float32Array(N * 3);
    for (let i = 0; i < N; i++) {
      const u = Math.random(), v = Math.random() * 0.95;
      const th = u * TAU, ph = Math.acos(1 - v);
      pos[i * 3] = Math.sin(ph) * Math.cos(th) * 90;
      pos[i * 3 + 1] = Math.cos(ph) * 90;
      pos[i * 3 + 2] = Math.sin(ph) * Math.sin(th) * 90;
    }
    const sg = new THREE.BufferGeometry();
    sg.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this.stars = new THREE.Points(sg, new THREE.PointsMaterial({ color: 0xffffff, size: 1.6, sizeAttenuation: false, transparent: true, opacity: 0, depthWrite: false, depthTest: false, fog: false }));
    this.stars.renderOrder = -999;
    this.stars.frustumCulled = false;
    scene.add(this.stars);

    // moon
    this.moon = new THREE.Mesh(new THREE.CircleGeometry(1.8, 24), new THREE.MeshBasicMaterial({ color: 0xe8ecf5, transparent: true, opacity: 0, depthWrite: false, depthTest: false, fog: false }));
    this.moon.renderOrder = -998;
    scene.add(this.moon);

    this.hemi = new THREE.HemisphereLight(0xbdd3f0, 0x6d665a, 1.3);
    scene.add(this.hemi);
    this.sun = new THREE.DirectionalLight(0xffffff, 3);
    this.sun.position.set(50, 100, 30);
    // the shadow pass draws layer 0 (solid casters) plus layer 3: shadow-only stand-ins for the crane lattice
    this.sun.shadow.camera.layers.set(0);
    this.sun.shadow.camera.layers.enable(3);
    scene.add(this.sun);
    scene.add(this.sun.target);
    this.flash = 0;

    scene.fog = new THREE.Fog(0xbcd8f2, 250, 2200);
    this.setShadows(opts.shadows ?? 1);
  }

  setShadows(level) {
    // level: 0 off, 1 medium, 2 high
    this.shadowLevel = level;
    const s = this.sun;
    s.castShadow = level > 0;
    const size = level >= 2 ? 2048 : 1024;
    s.shadow.mapSize.set(size, size);
    if (s.shadow.map) { s.shadow.map.dispose(); s.shadow.map = null; }
    this._fitDir = null; // force a refit
  }

  /** World-space box the shadow map must cover (site, buildings, crane). */
  setShadowBounds(box) {
    this.shadowBox = box.clone();
    this._fitDir = null;
  }

  /**
   * Fit the sun's orthographic shadow camera tightly around the shadow box, as seen from the light.
   * Refits whenever the light direction has moved by a fraction of a texel.
   */
  _fitShadow(lightDir) {
    const box = this.shadowBox;
    if (!box) return;
    // refit in sub-texel steps (~0.03°) so shadows creep with the sun instead of visibly jumping
    if (this._fitDir && this._fitDir.angleTo(lightDir) < 0.0005) return;
    this._fitDir = lightDir.clone();
    this.shadowDirty = true;
    const s = this.sun, cam = s.shadow.camera;
    const center = box.getCenter(_fc);
    const radius = box.getSize(_fs).length() / 2;
    s.target.position.copy(center);
    s.position.copy(center).addScaledVector(lightDir, radius + 40);
    s.updateMatrixWorld();
    s.target.updateMatrixWorld();
    // replicate DirectionalLightShadow.updateMatrices to know the light's view space
    _fo.position.copy(s.position);
    _fo.up.set(0, 1, 0);
    _fo.lookAt(center);
    _fo.updateMatrixWorld();
    _fm.copy(_fo.matrixWorld).invert();
    let minX = 1e9, minY = 1e9, minZ = 1e9, maxX = -1e9, maxY = -1e9, maxZ = -1e9;
    for (let i = 0; i < 8; i++) {
      _fp.set(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z).applyMatrix4(_fm);
      minX = Math.min(minX, _fp.x); maxX = Math.max(maxX, _fp.x);
      minY = Math.min(minY, _fp.y); maxY = Math.max(maxY, _fp.y);
      minZ = Math.min(minZ, _fp.z); maxZ = Math.max(maxZ, _fp.z);
    }
    const size = s.shadow.mapSize.x;
    const m = 2;
    const texel = Math.max(maxX - minX, maxY - minY) / size;
    const snap = (v) => Math.round(v / texel) * texel;
    cam.left = snap(minX - m); cam.right = snap(maxX + m);
    cam.bottom = snap(minY - m); cam.top = snap(maxY + m);
    cam.near = Math.max(0.5, -maxZ - 5);
    cam.far = -minZ + radius * 2 + 80; // reach the ground behind tall casters (long evening shadows)
    cam.updateProjectionMatrix();
    s.shadow.normalBias = texel * 0.9;
    s.shadow.bias = -0.00012;
    this.shadowTexel = texel;
  }

  /** hour: 0-24; weather: {cloud, rain, fog}; focus: Vector3 to centre shadows on. */
  update(hour, weather, focus, camera, dt) {
    hour = ((hour % 24) + 24) % 24;
    let i = 0;
    while (i < KEYS.length - 2 && KEYS[i + 1].h <= hour) i++;
    const a = KEYS[i], b = KEYS[i + 1];
    const t = clamp((hour - a.h) / (b.h - a.h), 0, 1);
    const u = this.sky.material.uniforms;
    const cloud = weather.cloud || 0, rain = weather.rain || 0, fog = weather.fog || 0;
    const oc = clamp(cloud * 0.85 + rain * 0.3, 0, 1) * 0.85;

    // sun path
    const dayT = clamp((hour - 6) / 13, -0.2, 1.2);
    const elev = Math.sin(dayT * Math.PI) * 1.05 - 0.1;
    const az = this.northOffset + lerp(-1.6, 1.6, dayT);
    this.sunDir.set(Math.cos(elev) * Math.sin(az), Math.sin(elev), Math.cos(elev) * Math.cos(az)).normalize();
    this.night = 1 - smoothstep(-0.12, 0.1, this.sunDir.y);
    const dayness = 1 - this.night;

    mixHex(u.top.value, a.top, b.top, t);
    mixHex(u.hor.value, a.hor, b.hor, t);
    mixHex(u.ground.value, a.ground, b.ground, t);
    const bright = dayness * (1 - rain * 0.35);
    u.top.value.lerp(_cc.set(OVERCAST.top).multiplyScalar(0.25 + bright * 0.75), oc);
    u.hor.value.lerp(_cc.set(OVERCAST.hor).multiplyScalar(0.25 + bright * 0.75), oc);
    u.ground.value.lerp(_cc.set(OVERCAST.ground).multiplyScalar(0.3 + bright * 0.7), oc * 0.7);
    u.haze.value = oc;
    mixHex(u.sunColor.value, a.sun, b.sun, t);
    u.sunVis.value = (1 - oc) * dayness;
    // sun / moon direction for the light
    const lightDir = this.sunDir.y > -0.05 ? this.sunDir : _ld.set(-this.sunDir.x, Math.max(0.35, -this.sunDir.y), -this.sunDir.z).normalize();
    u.sunDir.value.copy(this.sunDir);

    mixHex(this.sun.color, a.sun, b.sun, t);
    let sunI = lerp(a.sunI, b.sunI, t) * (1 - oc * 0.78) * (1 - rain * 0.25);
    this.sun.intensity = sunI;
    mixHex(this.hemi.color, a.hemiSky, b.hemiSky, t);
    mixHex(this.hemi.groundColor, a.hemiGround, b.hemiGround, t);
    this.hemi.color.lerp(_cc.set(OVERCAST.hemiSky).multiplyScalar(0.3 + bright * 0.7), oc * 0.6);
    this.hemi.intensity = lerp(a.hemiI, b.hemiI, t) * (1 + oc * 0.18) + this.flash * 4;
    if (this.flash > 0) this.flash = Math.max(0, this.flash - dt * 6);

    // fog
    const fogCol = this.scene.fog.color.copy(u.hor.value);
    if (this.night > 0.5) fogCol.multiplyScalar(0.9);
    this.scene.fog.near = lerp(260, 25, Math.max(fog, rain * 0.5));
    this.scene.fog.far = lerp(2400, 260, Math.max(fog * 0.92, rain * 0.62, oc * 0.25));

    // sky follows camera
    if (camera) {
      this.sky.position.copy(camera.position);
      this.sky.scale.setScalar(Math.min(camera.far * 0.9, 3000) / 100);
      this.stars.position.copy(camera.position);
      this.stars.scale.setScalar(Math.min(camera.far * 0.85, 2800) / 90);
      this.stars.material.opacity = this.night * (1 - oc) * 0.9;
      this.stars.visible = this.stars.material.opacity > 0.01;
      const md = _md.set(-this.sunDir.x, Math.abs(this.sunDir.y) * 0.8 + 0.25, -this.sunDir.z).normalize();
      this.moon.position.copy(camera.position).addScaledVector(md, Math.min(camera.far * 0.8, 2600));
      this.moon.lookAt(camera.position);
      this.moon.scale.setScalar(Math.min(camera.far * 0.8, 2600) / 90);
      this.moon.material.opacity = this.night * (1 - oc * 0.9);
      this.moon.visible = this.moon.material.opacity > 0.01;
    }
    // shadows: stable camera fitted to the site; fade strength rather than toggling castShadow
    // (toggling forces every material to recompile, which hitches)
    if (this.shadowBox) this._fitShadow(lightDir);
    else {
      const f = focus || _md.set(0, 0, 0);
      this.sun.target.position.copy(f);
      this.sun.position.copy(f).addScaledVector(lightDir, 300);
    }
    const sunUp = smoothstep(0.02, 0.12, this.sunDir.y);
    this.shadowStrength = this.shadowLevel > 0 ? clamp((1 - oc * 0.95) * sunUp, 0, 1) : 0;
    this.sun.shadow.intensity = this.shadowStrength * 0.92;
  }

  lightning() { this.flash = 1; }
}
