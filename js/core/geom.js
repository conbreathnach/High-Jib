// GeoBuilder: bakes many primitives (boxes, bars, cylinders...) with per-vertex colours
// into a single BufferGeometry so whole structures render in one draw call.
import * as THREE from 'three';

const _m = new THREE.Matrix4();
const _m2 = new THREE.Matrix4();
const _nm = new THREE.Matrix3();
const _v = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _s = new THREE.Vector3();
const _p = new THREE.Vector3();
const _e = new THREE.Euler();
const _c = new THREE.Color();
const UP = new THREE.Vector3(0, 1, 0);

const BOX = new THREE.BoxGeometry(1, 1, 1);
const cylCache = new Map();
function unitCyl(seg, ratio, open) {
  const key = seg + '|' + ratio.toFixed(3) + '|' + (open ? 1 : 0);
  let g = cylCache.get(key);
  if (!g) {
    g = new THREE.CylinderGeometry(ratio, 1, 1, seg, 1, open);
    cylCache.set(key, g);
  }
  return g;
}
const sphereCache = new Map();
function unitSphere(w, h, half) {
  const key = w + '|' + h + '|' + (half ? 1 : 0);
  let g = sphereCache.get(key);
  if (!g) {
    g = new THREE.SphereGeometry(1, w, h, 0, Math.PI * 2, 0, half ? Math.PI / 2 : Math.PI);
    sphereCache.set(key, g);
  }
  return g;
}

export function setColor(out, color) {
  if (color instanceof THREE.Color) return out.copy(color);
  if (Array.isArray(color)) return out.setRGB(color[0], color[1], color[2]);
  return out.set(color);
}

export class GeoBuilder {
  constructor(opts = {}) {
    this.withUV = !!opts.uv;
    this.pos = [];
    this.nor = [];
    this.col = [];
    this.uv = [];
    this.idx = [];
    this.count = 0;
  }

  get empty() { return this.count === 0; }

  /** Append an arbitrary geometry transformed by matrix with a flat colour. */
  add(geo, matrix, color) {
    const pos = geo.attributes.position;
    const nor = geo.attributes.normal;
    const uv = geo.attributes.uv;
    _nm.getNormalMatrix(matrix);
    setColor(_c, color);
    const base = this.count;
    const P = this.pos, N = this.nor, C = this.col, U = this.uv;
    for (let k = 0; k < pos.count; k++) {
      _v.fromBufferAttribute(pos, k).applyMatrix4(matrix);
      P.push(_v.x, _v.y, _v.z);
      if (nor) {
        _v.fromBufferAttribute(nor, k).applyMatrix3(_nm).normalize();
        N.push(_v.x, _v.y, _v.z);
      } else N.push(0, 1, 0);
      C.push(_c.r, _c.g, _c.b);
      if (this.withUV) U.push(uv ? uv.getX(k) : 0, uv ? uv.getY(k) : 0);
    }
    const flip = matrix.determinant() < 0;
    const I = this.idx;
    if (geo.index) {
      const a = geo.index.array;
      for (let k = 0; k < a.length; k += 3) {
        if (flip) I.push(base + a[k], base + a[k + 2], base + a[k + 1]);
        else I.push(base + a[k], base + a[k + 1], base + a[k + 2]);
      }
    } else {
      for (let k = 0; k < pos.count; k += 3) {
        if (flip) I.push(base + k, base + k + 2, base + k + 1);
        else I.push(base + k, base + k + 1, base + k + 2);
      }
    }
    this.count += pos.count;
    return this;
  }

  /** Axis-aligned (optionally Y-rotated) box centred at x,y,z. */
  box(w, h, d, x, y, z, color, ry = 0, rx = 0, rz = 0) {
    _e.set(rx, ry, rz);
    _q.setFromEuler(_e);
    _m.compose(_p.set(x, y, z), _q, _s.set(w, h, d));
    return this.add(BOX, _m, color);
  }

  /** Box placed with an arbitrary parent matrix (box centred at local origin). */
  boxM(w, h, d, matrix, color) {
    _m2.makeScale(w, h, d);
    _m.multiplyMatrices(matrix, _m2);
    return this.add(BOX, _m, color);
  }

  /** Square-section bar from a to b (Vector3s). */
  bar(a, b, t, color, t2 = t) {
    _v.subVectors(b, a);
    const len = _v.length();
    if (len < 1e-5) return this;
    _v.divideScalar(len);
    _q.setFromUnitVectors(UP, _v);
    _p.addVectors(a, b).multiplyScalar(0.5);
    _m.compose(_p, _q, _s.set(t, len, t2));
    return this.add(BOX, _m, color);
  }

  barXYZ(ax, ay, az, bx, by, bz, t, color, t2 = t) {
    const a = new THREE.Vector3(ax, ay, az), b = new THREE.Vector3(bx, by, bz);
    return this.bar(a, b, t, color, t2);
  }

  /** Vertical cylinder centred at x,y,z (optionally rotated about x / z). */
  cyl(rTop, rBot, h, x, y, z, color, seg = 8, rx = 0, rz = 0, open = false, ry = 0) {
    const ratio = rBot > 0 ? rTop / rBot : 1;
    const g = unitCyl(seg, ratio, open);
    _e.set(rx, ry, rz);
    _q.setFromEuler(_e);
    _m.compose(_p.set(x, y, z), _q, _s.set(rBot, h, rBot));
    return this.add(g, _m, color);
  }

  cylM(r, h, matrix, color, seg = 8, rTop = r) {
    const g = unitCyl(seg, r > 0 ? rTop / r : 1, false);
    _m2.makeScale(r, h, r);
    _m.multiplyMatrices(matrix, _m2);
    return this.add(g, _m, color);
  }

  /** Cylinder spanning from a to b. */
  cylBetween(a, b, r, color, seg = 6, rEnd = r) {
    _v.subVectors(b, a);
    const len = _v.length();
    if (len < 1e-5) return this;
    _v.divideScalar(len);
    _q.setFromUnitVectors(UP, _v);
    _p.addVectors(a, b).multiplyScalar(0.5);
    const g = unitCyl(seg, r > 0 ? rEnd / r : 1, false);
    _m.compose(_p, _q, _s.set(r, len, r));
    return this.add(g, _m, color);
  }

  sphere(r, x, y, z, color, wSeg = 8, hSeg = 6, sy = 1, half = false) {
    _m.compose(_p.set(x, y, z), _q.identity(), _s.set(r, r * sy, r));
    return this.add(unitSphere(wSeg, hSeg, half), _m, color);
  }

  /** Raw quad (4 Vector3 corners, counter-clockwise when seen from the front). */
  quad(p0, p1, p2, p3, color, uvs = null) {
    _v.subVectors(p1, p0);
    _v2.subVectors(p3, p0);
    const n = new THREE.Vector3().crossVectors(_v, _v2).normalize();
    setColor(_c, color);
    const base = this.count;
    for (const p of [p0, p1, p2, p3]) {
      this.pos.push(p.x, p.y, p.z);
      this.nor.push(n.x, n.y, n.z);
      this.col.push(_c.r, _c.g, _c.b);
    }
    if (this.withUV) {
      const u = uvs || [0, 0, 1, 0, 1, 1, 0, 1];
      this.uv.push(...u);
    }
    this.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
    this.count += 4;
    return this;
  }

  /** Append another builder's content. */
  merge(other) {
    const base = this.count;
    this.pos.push(...other.pos);
    this.nor.push(...other.nor);
    this.col.push(...other.col);
    if (this.withUV) {
      if (other.withUV) this.uv.push(...other.uv);
      else for (let i = 0; i < other.count; i++) this.uv.push(0, 0);
    }
    for (const i of other.idx) this.idx.push(i + base);
    this.count += other.count;
    return this;
  }

  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(this.pos), 3));
    g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(this.nor), 3));
    g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(this.col), 3));
    if (this.withUV) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(this.uv), 2));
    const idx = this.count > 65535 ? new Uint32Array(this.idx) : new Uint16Array(this.idx);
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    g.computeBoundingSphere();
    g.computeBoundingBox();
    return g;
  }
}

/** Build a compose matrix quickly. */
export function mat(x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) {
  const m = new THREE.Matrix4();
  _e.set(rx, ry, rz);
  _q.setFromEuler(_e);
  m.compose(new THREE.Vector3(x, y, z), _q, new THREE.Vector3(sx, sy, sz));
  return m;
}

export const V = (x, y, z) => new THREE.Vector3(x, y, z);

/** Shared materials (created lazily so the renderer can tweak them). */
export const Materials = {
  _vc: null,
  _vcDouble: null,
  _basicVC: null,
  get vc() {
    if (!this._vc) this._vc = new THREE.MeshLambertMaterial({ vertexColors: true });
    return this._vc;
  },
  get vcDouble() {
    if (!this._vcDouble) this._vcDouble = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
    return this._vcDouble;
  },
  get basicVC() {
    if (!this._basicVC) this._basicVC = new THREE.MeshBasicMaterial({ vertexColors: true, fog: true });
    return this._basicVC;
  },
};

export function meshFrom(builder, material = Materials.vc, { cast = true, receive = true } = {}) {
  const m = new THREE.Mesh(builder.build(), material);
  m.castShadow = cast;
  m.receiveShadow = receive;
  return m;
}

export function disposeObject(obj) {
  obj.traverse((o) => {
    if (o.geometry) o.geometry.dispose();
  });
}
