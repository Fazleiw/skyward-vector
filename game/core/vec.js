// The core's own vector maths: Vec3, Quat and a YXZ Euler, with exactly what the simulation uses
// and nothing it does not. Conventions match the renderer's so state hands over without a
// conversion: x east, y up, z south; a body's nose points down -z; Euler order is YXZ (heading,
// then pitch, then bank). Methods mutate and return `this` so a hot loop allocates nothing; the
// Luau port turns each into a function returning a new Vector3 or CFrame (see core/README.md).

export class Vec3 {
  constructor(x = 0, y = 0, z = 0) {
    this.x = x;
    this.y = y;
    this.z = z;
  }

  set(x, y, z) {
    this.x = x;
    this.y = y;
    this.z = z;
    return this;
  }

  copy(v) {
    this.x = v.x;
    this.y = v.y;
    this.z = v.z;
    return this;
  }

  clone() {
    return new Vec3(this.x, this.y, this.z);
  }

  add(v) {
    this.x += v.x;
    this.y += v.y;
    this.z += v.z;
    return this;
  }

  sub(v) {
    this.x -= v.x;
    this.y -= v.y;
    this.z -= v.z;
    return this;
  }

  // this += v * s
  addScaled(v, s) {
    this.x += v.x * s;
    this.y += v.y * s;
    this.z += v.z * s;
    return this;
  }

  scale(s) {
    this.x *= s;
    this.y *= s;
    this.z *= s;
    return this;
  }

  dot(v) {
    return this.x * v.x + this.y * v.y + this.z * v.z;
  }

  // this = a x b
  crossOf(a, b) {
    const x = a.y * b.z - a.z * b.y;
    const y = a.z * b.x - a.x * b.z;
    const z = a.x * b.y - a.y * b.x;
    return this.set(x, y, z);
  }

  cross(v) {
    return this.crossOf(this, v);
  }

  length() {
    return Math.sqrt(this.x * this.x + this.y * this.y + this.z * this.z);
  }

  lengthSq() {
    return this.x * this.x + this.y * this.y + this.z * this.z;
  }

  normalize() {
    const l = this.length();
    return l > 0 ? this.scale(1 / l) : this;
  }

  distanceTo(v) {
    return Math.hypot(this.x - v.x, this.y - v.y, this.z - v.z);
  }

  lerp(v, t) {
    this.x += (v.x - this.x) * t;
    this.y += (v.y - this.y) * t;
    this.z += (v.z - this.z) * t;
    return this;
  }

  // Rotate by a unit quaternion: v + 2w(q x v) + 2q x (q x v), written out.
  applyQuaternion(q) {
    const { x, y, z } = this;
    const tx = 2 * (q.y * z - q.z * y);
    const ty = 2 * (q.z * x - q.x * z);
    const tz = 2 * (q.x * y - q.y * x);
    this.x = x + q.w * tx + q.y * tz - q.z * ty;
    this.y = y + q.w * ty + q.z * tx - q.x * tz;
    this.z = z + q.w * tz + q.x * ty - q.y * tx;
    return this;
  }
}

export class Quat {
  constructor(x = 0, y = 0, z = 0, w = 1) {
    this.x = x;
    this.y = y;
    this.z = z;
    this.w = w;
  }

  set(x, y, z, w) {
    this.x = x;
    this.y = y;
    this.z = z;
    this.w = w;
    return this;
  }

  copy(q) {
    return this.set(q.x, q.y, q.z, q.w);
  }

  clone() {
    return new Quat(this.x, this.y, this.z, this.w);
  }

  // The inverse of a unit quaternion is its conjugate.
  invert() {
    this.x = -this.x;
    this.y = -this.y;
    this.z = -this.z;
    return this;
  }

  normalize() {
    const l = Math.hypot(this.x, this.y, this.z, this.w);
    if (l === 0) return this.set(0, 0, 0, 1);
    return this.set(this.x / l, this.y / l, this.z / l, this.w / l);
  }

  // this = this * q: rotate by q in this rotation's own (body) frame.
  multiply(q) {
    const ax = this.x;
    const ay = this.y;
    const az = this.z;
    const aw = this.w;
    this.x = ax * q.w + aw * q.x + ay * q.z - az * q.y;
    this.y = ay * q.w + aw * q.y + az * q.x - ax * q.z;
    this.z = az * q.w + aw * q.z + ax * q.y - ay * q.x;
    this.w = aw * q.w - ax * q.x - ay * q.y - az * q.z;
    return this;
  }

  setFromAxisAngle(axis, angle) {
    const s = Math.sin(angle / 2);
    return this.set(axis.x * s, axis.y * s, axis.z * s, Math.cos(angle / 2));
  }

  // From a YXZ Euler: yaw about y, then pitch about the new x, then bank about the new z.
  setFromEuler(e) {
    const c1 = Math.cos(e.x / 2);
    const c2 = Math.cos(e.y / 2);
    const c3 = Math.cos(e.z / 2);
    const s1 = Math.sin(e.x / 2);
    const s2 = Math.sin(e.y / 2);
    const s3 = Math.sin(e.z / 2);
    return this.set(
      s1 * c2 * c3 + c1 * s2 * s3,
      c1 * s2 * c3 - s1 * c2 * s3,
      c1 * c2 * s3 - s1 * s2 * c3,
      c1 * c2 * c3 + s1 * s2 * s3,
    );
  }

  // Spherical interpolation toward q by t, taking the short way round.
  slerp(q, t) {
    if (t <= 0) return this;
    if (t >= 1) return this.copy(q);
    let { x, y, z, w } = q;
    let cos = this.x * x + this.y * y + this.z * z + this.w * w;
    if (cos < 0) {
      x = -x;
      y = -y;
      z = -z;
      w = -w;
      cos = -cos;
    }
    if (cos > 0.9995) {
      return this.set(this.x + (x - this.x) * t, this.y + (y - this.y) * t, this.z + (z - this.z) * t, this.w + (w - this.w) * t).normalize();
    }
    const theta = Math.acos(cos);
    const sin = Math.sin(theta);
    const a = Math.sin((1 - t) * theta) / sin;
    const b = Math.sin(t * theta) / sin;
    return this.set(this.x * a + x * b, this.y * a + y * b, this.z * a + z * b, this.w * a + w * b);
  }
}

// Pitch (x), heading (y) and bank (z) in radians, applied in YXZ order.
export class Euler {
  constructor(x = 0, y = 0, z = 0) {
    this.x = x;
    this.y = y;
    this.z = z;
  }

  set(x, y, z) {
    this.x = x;
    this.y = y;
    this.z = z;
    return this;
  }

  // Read the YXZ angles back out of a unit quaternion, via the rotation matrix terms they need.
  setFromQuaternion(q) {
    const { x, y, z, w } = q;
    const m13 = 2 * (x * z + w * y);
    const m33 = 1 - 2 * (x * x + y * y);
    const m21 = 2 * (x * y + w * z);
    const m22 = 1 - 2 * (x * x + z * z);
    const m23 = 2 * (y * z - w * x);
    const m31 = 2 * (x * z - w * y);
    const m11 = 1 - 2 * (y * y + z * z);
    this.x = Math.asin(-Math.max(-1, Math.min(1, m23)));
    if (Math.abs(m23) < 0.9999999) {
      this.y = Math.atan2(m13, m33);
      this.z = Math.atan2(m21, m22);
    } else {
      this.y = Math.atan2(-m31, m11);
      this.z = 0;
    }
    return this;
  }
}

export const RAD = 180 / Math.PI;

// Compass bearing in degrees from one point to another on the x/z plane (north is -z).
export function bearingDeg(from, to) {
  return (Math.atan2(to.x - from.x, -(to.z - from.z)) * RAD + 360) % 360;
}

// Smallest absolute difference between two compass angles in degrees.
export function angleDiffDeg(a, b) {
  return Math.abs(((a - b + 540) % 360) - 180);
}
