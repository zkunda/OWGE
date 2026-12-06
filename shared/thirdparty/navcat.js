var __defProp = Object.defineProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};

// ../../../../private/tmp/navcat-bundle/node_modules/mathcat/dist/vec2.js
var vec2_exports = {};
__export(vec2_exports, {
  add: () => add,
  addScalar: () => addScalar,
  angle: () => angle,
  ceil: () => ceil,
  clone: () => clone,
  copy: () => copy,
  create: () => create,
  cross: () => cross,
  dist: () => dist,
  distance: () => distance,
  div: () => div,
  divide: () => divide,
  dot: () => dot,
  equals: () => equals,
  exactEquals: () => exactEquals,
  finite: () => finite,
  floor: () => floor,
  fromValues: () => fromValues,
  inverse: () => inverse,
  len: () => len,
  length: () => length,
  lerp: () => lerp,
  max: () => max,
  min: () => min,
  mul: () => mul,
  multiply: () => multiply,
  negate: () => negate,
  normalize: () => normalize,
  rotate: () => rotate,
  round: () => round2,
  scale: () => scale,
  scaleAndAdd: () => scaleAndAdd,
  set: () => set,
  sqrDist: () => sqrDist,
  sqrLen: () => sqrLen,
  squaredDistance: () => squaredDistance,
  squaredLength: () => squaredLength,
  str: () => str,
  sub: () => sub,
  subtract: () => subtract,
  subtractScalar: () => subtractScalar,
  transformMat2: () => transformMat2,
  transformMat2d: () => transformMat2d,
  transformMat3: () => transformMat3,
  transformMat4: () => transformMat4,
  zero: () => zero
});

// ../../../../private/tmp/navcat-bundle/node_modules/mathcat/dist/common.js
var EPSILON = 1e-6;
function round(a) {
  if (a >= 0)
    return Math.round(a);
  return a % 0.5 === 0 ? Math.floor(a) : Math.round(a);
}
var DEGREES_TO_RADIANS = Math.PI / 180;
var RADIANS_TO_DEGREES = 180 / Math.PI;
var clamp = (value, min4, max4) => {
  return Math.max(min4, Math.min(max4, value));
};

// ../../../../private/tmp/navcat-bundle/node_modules/mathcat/dist/vec2.js
function create() {
  return [0, 0];
}
function clone(a) {
  return [a[0], a[1]];
}
function fromValues(x, y) {
  return [x, y];
}
function copy(out, a) {
  out[0] = a[0];
  out[1] = a[1];
  return out;
}
function set(out, x, y) {
  out[0] = x;
  out[1] = y;
  return out;
}
function add(out, a, b) {
  out[0] = a[0] + b[0];
  out[1] = a[1] + b[1];
  return out;
}
function addScalar(out, a, b) {
  out[0] = a[0] + b;
  out[1] = a[1] + b;
  return out;
}
function subtract(out, a, b) {
  out[0] = a[0] - b[0];
  out[1] = a[1] - b[1];
  return out;
}
function subtractScalar(out, a, b) {
  out[0] = a[0] - b;
  out[1] = a[1] - b;
  return out;
}
function multiply(out, a, b) {
  out[0] = a[0] * b[0];
  out[1] = a[1] * b[1];
  return out;
}
function divide(out, a, b) {
  out[0] = a[0] / b[0];
  out[1] = a[1] / b[1];
  return out;
}
function ceil(out, a) {
  out[0] = Math.ceil(a[0]);
  out[1] = Math.ceil(a[1]);
  return out;
}
function floor(out, a) {
  out[0] = Math.floor(a[0]);
  out[1] = Math.floor(a[1]);
  return out;
}
function min(out, a, b) {
  out[0] = Math.min(a[0], b[0]);
  out[1] = Math.min(a[1], b[1]);
  return out;
}
function max(out, a, b) {
  out[0] = Math.max(a[0], b[0]);
  out[1] = Math.max(a[1], b[1]);
  return out;
}
function round2(out, a) {
  out[0] = round(a[0]);
  out[1] = round(a[1]);
  return out;
}
function scale(out, a, b) {
  out[0] = a[0] * b;
  out[1] = a[1] * b;
  return out;
}
function scaleAndAdd(out, a, b, scale4) {
  out[0] = a[0] + b[0] * scale4;
  out[1] = a[1] + b[1] * scale4;
  return out;
}
function distance(a, b) {
  const x = b[0] - a[0];
  const y = b[1] - a[1];
  return Math.sqrt(x * x + y * y);
}
function squaredDistance(a, b) {
  const x = b[0] - a[0];
  const y = b[1] - a[1];
  return x * x + y * y;
}
function length(a) {
  const x = a[0];
  const y = a[1];
  return Math.sqrt(x * x + y * y);
}
function squaredLength(a) {
  const x = a[0];
  const y = a[1];
  return x * x + y * y;
}
function negate(out, a) {
  out[0] = -a[0];
  out[1] = -a[1];
  return out;
}
function inverse(out, a) {
  out[0] = 1 / a[0];
  out[1] = 1 / a[1];
  return out;
}
function normalize(out, a) {
  const x = a[0];
  const y = a[1];
  let len3 = x * x + y * y;
  if (len3 > 0) {
    len3 = 1 / Math.sqrt(len3);
  }
  out[0] = a[0] * len3;
  out[1] = a[1] * len3;
  return out;
}
function dot(a, b) {
  return a[0] * b[0] + a[1] * b[1];
}
function cross(out, a, b) {
  const z = a[0] * b[1] - a[1] * b[0];
  out[0] = out[1] = 0;
  out[2] = z;
  return out;
}
function lerp(out, a, b, t) {
  const ax = a[0];
  const ay = a[1];
  out[0] = ax + t * (b[0] - ax);
  out[1] = ay + t * (b[1] - ay);
  return out;
}
function transformMat2(out, a, m) {
  const x = a[0];
  const y = a[1];
  out[0] = m[0] * x + m[2] * y;
  out[1] = m[1] * x + m[3] * y;
  return out;
}
function transformMat2d(out, a, m) {
  const x = a[0];
  const y = a[1];
  out[0] = m[0] * x + m[2] * y + m[4];
  out[1] = m[1] * x + m[3] * y + m[5];
  return out;
}
function transformMat3(out, a, m) {
  const x = a[0];
  const y = a[1];
  out[0] = m[0] * x + m[3] * y + m[6];
  out[1] = m[1] * x + m[4] * y + m[7];
  return out;
}
function transformMat4(out, a, m) {
  const x = a[0];
  const y = a[1];
  out[0] = m[0] * x + m[4] * y + m[12];
  out[1] = m[1] * x + m[5] * y + m[13];
  return out;
}
function rotate(out, a, b, rad) {
  const p0 = a[0] - b[0];
  const p1 = a[1] - b[1];
  const sinC = Math.sin(rad);
  const cosC = Math.cos(rad);
  out[0] = p0 * cosC - p1 * sinC + b[0];
  out[1] = p0 * sinC + p1 * cosC + b[1];
  return out;
}
function angle(a, b) {
  const x1 = a[0];
  const y1 = a[1];
  const x2 = b[0];
  const y2 = b[1];
  const mag = Math.sqrt((x1 * x1 + y1 * y1) * (x2 * x2 + y2 * y2));
  const cosine = mag && (x1 * x2 + y1 * y2) / mag;
  return Math.acos(Math.min(Math.max(cosine, -1), 1));
}
function zero(out) {
  out[0] = 0;
  out[1] = 0;
  return out;
}
function str(a) {
  return `vec2(${a[0]}, ${a[1]})`;
}
function exactEquals(a, b) {
  return a[0] === b[0] && a[1] === b[1];
}
function equals(a, b) {
  const a0 = a[0];
  const a1 = a[1];
  const b0 = b[0];
  const b1 = b[1];
  return Math.abs(a0 - b0) <= EPSILON * Math.max(1, Math.abs(a0), Math.abs(b0)) && Math.abs(a1 - b1) <= EPSILON * Math.max(1, Math.abs(a1), Math.abs(b1));
}
function finite(a) {
  return Number.isFinite(a[0]) && Number.isFinite(a[1]);
}
var len = length;
var sub = subtract;
var mul = multiply;
var div = divide;
var dist = distance;
var sqrDist = squaredDistance;
var sqrLen = squaredLength;

// ../../../../private/tmp/navcat-bundle/node_modules/mathcat/dist/vec3.js
var vec3_exports = {};
__export(vec3_exports, {
  add: () => add2,
  addScalar: () => addScalar2,
  angle: () => angle2,
  bezier: () => bezier,
  ceil: () => ceil2,
  clone: () => clone2,
  copy: () => copy2,
  create: () => create2,
  cross: () => cross2,
  dist: () => dist2,
  distance: () => distance2,
  div: () => div2,
  divide: () => divide2,
  dot: () => dot2,
  equals: () => equals2,
  exactEquals: () => exactEquals2,
  finite: () => finite2,
  floor: () => floor2,
  fromBuffer: () => fromBuffer,
  fromValues: () => fromValues2,
  hermite: () => hermite,
  inverse: () => inverse2,
  isScaleInsideOut: () => isScaleInsideOut,
  len: () => len2,
  length: () => length2,
  lerp: () => lerp2,
  max: () => max2,
  min: () => min2,
  mul: () => mul2,
  multiply: () => multiply2,
  negate: () => negate2,
  normalize: () => normalize2,
  perpendicular: () => perpendicular,
  rotateX: () => rotateX,
  rotateY: () => rotateY,
  rotateZ: () => rotateZ,
  round: () => round3,
  scale: () => scale2,
  scaleAndAdd: () => scaleAndAdd2,
  set: () => set2,
  setScalar: () => setScalar,
  slerp: () => slerp,
  sqrDist: () => sqrDist2,
  sqrLen: () => sqrLen2,
  squaredDistance: () => squaredDistance2,
  squaredLength: () => squaredLength2,
  str: () => str2,
  sub: () => sub2,
  subtract: () => subtract2,
  subtractScalar: () => subtractScalar2,
  toBuffer: () => toBuffer,
  transformMat3: () => transformMat32,
  transformMat4: () => transformMat42,
  transformQuat: () => transformQuat,
  zero: () => zero2
});
function create2() {
  return [0, 0, 0];
}
function clone2(a) {
  const out = [0, 0, 0];
  out[0] = a[0];
  out[1] = a[1];
  out[2] = a[2];
  return out;
}
function length2(a) {
  const x = a[0];
  const y = a[1];
  const z = a[2];
  return Math.sqrt(x * x + y * y + z * z);
}
function fromValues2(x, y, z) {
  const out = [0, 0, 0];
  out[0] = x;
  out[1] = y;
  out[2] = z;
  return out;
}
function copy2(out, a) {
  out[0] = a[0];
  out[1] = a[1];
  out[2] = a[2];
  return out;
}
function set2(out, x, y, z) {
  out[0] = x;
  out[1] = y;
  out[2] = z;
  return out;
}
function setScalar(out, s) {
  out[0] = s;
  out[1] = s;
  out[2] = s;
  return out;
}
function fromBuffer(out, buffer, startIndex) {
  out[0] = buffer[startIndex];
  out[1] = buffer[startIndex + 1];
  out[2] = buffer[startIndex + 2];
  return out;
}
function toBuffer(outBuffer, vec, startIndex) {
  outBuffer[startIndex] = vec[0];
  outBuffer[startIndex + 1] = vec[1];
  outBuffer[startIndex + 2] = vec[2];
  return outBuffer;
}
function add2(out, a, b) {
  out[0] = a[0] + b[0];
  out[1] = a[1] + b[1];
  out[2] = a[2] + b[2];
  return out;
}
function addScalar2(out, a, b) {
  out[0] = a[0] + b;
  out[1] = a[1] + b;
  out[2] = a[2] + b;
  return out;
}
function subtract2(out, a, b) {
  out[0] = a[0] - b[0];
  out[1] = a[1] - b[1];
  out[2] = a[2] - b[2];
  return out;
}
function subtractScalar2(out, a, b) {
  out[0] = a[0] - b;
  out[1] = a[1] - b;
  out[2] = a[2] - b;
  return out;
}
function multiply2(out, a, b) {
  out[0] = a[0] * b[0];
  out[1] = a[1] * b[1];
  out[2] = a[2] * b[2];
  return out;
}
function divide2(out, a, b) {
  out[0] = a[0] / b[0];
  out[1] = a[1] / b[1];
  out[2] = a[2] / b[2];
  return out;
}
function ceil2(out, a) {
  out[0] = Math.ceil(a[0]);
  out[1] = Math.ceil(a[1]);
  out[2] = Math.ceil(a[2]);
  return out;
}
function floor2(out, a) {
  out[0] = Math.floor(a[0]);
  out[1] = Math.floor(a[1]);
  out[2] = Math.floor(a[2]);
  return out;
}
function min2(out, a, b) {
  out[0] = Math.min(a[0], b[0]);
  out[1] = Math.min(a[1], b[1]);
  out[2] = Math.min(a[2], b[2]);
  return out;
}
function max2(out, a, b) {
  out[0] = Math.max(a[0], b[0]);
  out[1] = Math.max(a[1], b[1]);
  out[2] = Math.max(a[2], b[2]);
  return out;
}
function round3(out, a) {
  out[0] = round(a[0]);
  out[1] = round(a[1]);
  out[2] = round(a[2]);
  return out;
}
function scale2(out, a, b) {
  out[0] = a[0] * b;
  out[1] = a[1] * b;
  out[2] = a[2] * b;
  return out;
}
function scaleAndAdd2(out, a, b, scale4) {
  out[0] = a[0] + b[0] * scale4;
  out[1] = a[1] + b[1] * scale4;
  out[2] = a[2] + b[2] * scale4;
  return out;
}
function distance2(a, b) {
  const x = b[0] - a[0];
  const y = b[1] - a[1];
  const z = b[2] - a[2];
  return Math.sqrt(x * x + y * y + z * z);
}
function squaredDistance2(a, b) {
  const x = b[0] - a[0];
  const y = b[1] - a[1];
  const z = b[2] - a[2];
  return x * x + y * y + z * z;
}
function squaredLength2(a) {
  const x = a[0];
  const y = a[1];
  const z = a[2];
  return x * x + y * y + z * z;
}
function negate2(out, a) {
  out[0] = -a[0];
  out[1] = -a[1];
  out[2] = -a[2];
  return out;
}
function inverse2(out, a) {
  out[0] = 1 / a[0];
  out[1] = 1 / a[1];
  out[2] = 1 / a[2];
  return out;
}
function normalize2(out, a) {
  const x = a[0];
  const y = a[1];
  const z = a[2];
  let len3 = x * x + y * y + z * z;
  if (len3 > 0) {
    len3 = 1 / Math.sqrt(len3);
  }
  out[0] = a[0] * len3;
  out[1] = a[1] * len3;
  out[2] = a[2] * len3;
  return out;
}
function dot2(a, b) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}
function cross2(out, a, b) {
  const ax = a[0];
  const ay = a[1];
  const az = a[2];
  const bx = b[0];
  const by = b[1];
  const bz = b[2];
  out[0] = ay * bz - az * by;
  out[1] = az * bx - ax * bz;
  out[2] = ax * by - ay * bx;
  return out;
}
function perpendicular(out, a) {
  if (Math.abs(a[0]) > Math.abs(a[1])) {
    const len3 = Math.sqrt(a[0] * a[0] + a[2] * a[2]);
    const invLen = 1 / len3;
    out[0] = a[2] * invLen;
    out[1] = 0;
    out[2] = -a[0] * invLen;
  } else {
    const len3 = Math.sqrt(a[1] * a[1] + a[2] * a[2]);
    const invLen = 1 / len3;
    out[0] = 0;
    out[1] = a[2] * invLen;
    out[2] = -a[1] * invLen;
  }
  return out;
}
function lerp2(out, a, b, t) {
  const ax = a[0];
  const ay = a[1];
  const az = a[2];
  out[0] = ax + t * (b[0] - ax);
  out[1] = ay + t * (b[1] - ay);
  out[2] = az + t * (b[2] - az);
  return out;
}
function slerp(out, a, b, t) {
  const angle3 = Math.acos(Math.min(Math.max(dot2(a, b), -1), 1));
  const sinTotal = Math.sin(angle3);
  const ratioA = Math.sin((1 - t) * angle3) / sinTotal;
  const ratioB = Math.sin(t * angle3) / sinTotal;
  out[0] = ratioA * a[0] + ratioB * b[0];
  out[1] = ratioA * a[1] + ratioB * b[1];
  out[2] = ratioA * a[2] + ratioB * b[2];
  return out;
}
function hermite(out, a, b, c, d, t) {
  const factorTimes2 = t * t;
  const factor1 = factorTimes2 * (2 * t - 3) + 1;
  const factor2 = factorTimes2 * (t - 2) + t;
  const factor3 = factorTimes2 * (t - 1);
  const factor4 = factorTimes2 * (3 - 2 * t);
  out[0] = a[0] * factor1 + b[0] * factor2 + c[0] * factor3 + d[0] * factor4;
  out[1] = a[1] * factor1 + b[1] * factor2 + c[1] * factor3 + d[1] * factor4;
  out[2] = a[2] * factor1 + b[2] * factor2 + c[2] * factor3 + d[2] * factor4;
  return out;
}
function bezier(out, a, b, c, d, t) {
  const inverseFactor = 1 - t;
  const inverseFactorTimesTwo = inverseFactor * inverseFactor;
  const factorTimes2 = t * t;
  const factor1 = inverseFactorTimesTwo * inverseFactor;
  const factor2 = 3 * t * inverseFactorTimesTwo;
  const factor3 = 3 * factorTimes2 * inverseFactor;
  const factor4 = factorTimes2 * t;
  out[0] = a[0] * factor1 + b[0] * factor2 + c[0] * factor3 + d[0] * factor4;
  out[1] = a[1] * factor1 + b[1] * factor2 + c[1] * factor3 + d[1] * factor4;
  out[2] = a[2] * factor1 + b[2] * factor2 + c[2] * factor3 + d[2] * factor4;
  return out;
}
function transformMat42(out, a, m) {
  const x = a[0];
  const y = a[1];
  const z = a[2];
  let w = m[3] * x + m[7] * y + m[11] * z + m[15];
  w = w || 1;
  out[0] = (m[0] * x + m[4] * y + m[8] * z + m[12]) / w;
  out[1] = (m[1] * x + m[5] * y + m[9] * z + m[13]) / w;
  out[2] = (m[2] * x + m[6] * y + m[10] * z + m[14]) / w;
  return out;
}
function transformMat32(out, a, m) {
  const x = a[0];
  const y = a[1];
  const z = a[2];
  out[0] = x * m[0] + y * m[3] + z * m[6];
  out[1] = x * m[1] + y * m[4] + z * m[7];
  out[2] = x * m[2] + y * m[5] + z * m[8];
  return out;
}
function transformQuat(out, a, q) {
  const qx = q[0];
  const qy = q[1];
  const qz = q[2];
  const qw = q[3];
  const x = a[0];
  const y = a[1];
  const z = a[2];
  let uvx = qy * z - qz * y;
  let uvy = qz * x - qx * z;
  let uvz = qx * y - qy * x;
  let uuvx = qy * uvz - qz * uvy;
  let uuvy = qz * uvx - qx * uvz;
  let uuvz = qx * uvy - qy * uvx;
  const w2 = qw * 2;
  uvx *= w2;
  uvy *= w2;
  uvz *= w2;
  uuvx *= 2;
  uuvy *= 2;
  uuvz *= 2;
  out[0] = x + uvx + uuvx;
  out[1] = y + uvy + uuvy;
  out[2] = z + uvz + uuvz;
  return out;
}
function rotateX(out, a, b, rad) {
  const p = [];
  const r = [];
  p[0] = a[0] - b[0];
  p[1] = a[1] - b[1];
  p[2] = a[2] - b[2];
  r[0] = p[0];
  r[1] = p[1] * Math.cos(rad) - p[2] * Math.sin(rad);
  r[2] = p[1] * Math.sin(rad) + p[2] * Math.cos(rad);
  out[0] = r[0] + b[0];
  out[1] = r[1] + b[1];
  out[2] = r[2] + b[2];
  return out;
}
function rotateY(out, a, b, rad) {
  const p = [];
  const r = [];
  p[0] = a[0] - b[0];
  p[1] = a[1] - b[1];
  p[2] = a[2] - b[2];
  r[0] = p[2] * Math.sin(rad) + p[0] * Math.cos(rad);
  r[1] = p[1];
  r[2] = p[2] * Math.cos(rad) - p[0] * Math.sin(rad);
  out[0] = r[0] + b[0];
  out[1] = r[1] + b[1];
  out[2] = r[2] + b[2];
  return out;
}
function rotateZ(out, a, b, rad) {
  const p = [];
  const r = [];
  p[0] = a[0] - b[0];
  p[1] = a[1] - b[1];
  p[2] = a[2] - b[2];
  r[0] = p[0] * Math.cos(rad) - p[1] * Math.sin(rad);
  r[1] = p[0] * Math.sin(rad) + p[1] * Math.cos(rad);
  r[2] = p[2];
  out[0] = r[0] + b[0];
  out[1] = r[1] + b[1];
  out[2] = r[2] + b[2];
  return out;
}
function angle2(a, b) {
  const ax = a[0];
  const ay = a[1];
  const az = a[2];
  const bx = b[0];
  const by = b[1];
  const bz = b[2];
  const mag = Math.sqrt((ax * ax + ay * ay + az * az) * (bx * bx + by * by + bz * bz));
  const cosine = mag && dot2(a, b) / mag;
  return Math.acos(Math.min(Math.max(cosine, -1), 1));
}
function zero2(out) {
  out[0] = 0;
  out[1] = 0;
  out[2] = 0;
  return out;
}
function str2(a) {
  return `vec3(${a[0]}, ${a[1]}, ${a[2]})`;
}
function exactEquals2(a, b) {
  return a[0] === b[0] && a[1] === b[1] && a[2] === b[2];
}
function equals2(a, b) {
  const a0 = a[0];
  const a1 = a[1];
  const a2 = a[2];
  const b0 = b[0];
  const b1 = b[1];
  const b2 = b[2];
  return Math.abs(a0 - b0) <= EPSILON * Math.max(1, Math.abs(a0), Math.abs(b0)) && Math.abs(a1 - b1) <= EPSILON * Math.max(1, Math.abs(a1), Math.abs(b1)) && Math.abs(a2 - b2) <= EPSILON * Math.max(1, Math.abs(a2), Math.abs(b2));
}
function finite2(a) {
  return Number.isFinite(a[0]) && Number.isFinite(a[1]) && Number.isFinite(a[2]);
}
function isScaleInsideOut(scale4) {
  const mask = (scale4[0] < 0 ? 1 : 0) | (scale4[1] < 0 ? 2 : 0) | (scale4[2] < 0 ? 4 : 0);
  let count = 0;
  let m = mask;
  while (m) {
    count += m & 1;
    m >>= 1;
  }
  return (count & 1) !== 0;
}
var sub2 = subtract2;
var mul2 = multiply2;
var div2 = divide2;
var dist2 = distance2;
var sqrDist2 = squaredDistance2;
var len2 = length2;
var sqrLen2 = squaredLength2;

// ../../../../private/tmp/navcat-bundle/node_modules/mathcat/dist/circle.js
var circle_exports = {};
__export(circle_exports, {
  create: () => create3
});
function create3() {
  return { center: [0, 0], radius: 0 };
}

// ../../../../private/tmp/navcat-bundle/node_modules/mathcat/dist/box3.js
var box3_exports = {};
__export(box3_exports, {
  center: () => center,
  clone: () => clone3,
  containsBox3: () => containsBox3,
  containsPoint: () => containsPoint,
  copy: () => copy3,
  create: () => create4,
  empty: () => empty,
  equals: () => equals3,
  exactEquals: () => exactEquals3,
  expandByExtents: () => expandByExtents,
  expandByMargin: () => expandByMargin,
  expandByPoint: () => expandByPoint,
  extents: () => extents,
  intersectsBox3: () => intersectsBox3,
  intersectsPlane3: () => intersectsPlane3,
  intersectsSphere: () => intersectsSphere,
  intersectsTriangle3: () => intersectsTriangle3,
  max: () => max3,
  min: () => min3,
  scale: () => scale3,
  set: () => set3,
  setFromCenterAndSize: () => setFromCenterAndSize,
  setFromVectors: () => setFromVectors,
  size: () => size,
  surfaceArea: () => surfaceArea,
  transformMat4: () => transformMat43,
  union: () => union
});
function create4() {
  return [
    Number.POSITIVE_INFINITY,
    Number.POSITIVE_INFINITY,
    Number.POSITIVE_INFINITY,
    Number.NEGATIVE_INFINITY,
    Number.NEGATIVE_INFINITY,
    Number.NEGATIVE_INFINITY
  ];
}
function clone3(box) {
  return [box[0], box[1], box[2], box[3], box[4], box[5]];
}
function copy3(out, box) {
  out[0] = box[0];
  out[1] = box[1];
  out[2] = box[2];
  out[3] = box[3];
  out[4] = box[4];
  out[5] = box[5];
  return out;
}
function set3(out, minX, minY, minZ, maxX, maxY, maxZ) {
  out[0] = minX;
  out[1] = minY;
  out[2] = minZ;
  out[3] = maxX;
  out[4] = maxY;
  out[5] = maxZ;
  return out;
}
function setFromVectors(out, min4, max4) {
  out[0] = min4[0];
  out[1] = min4[1];
  out[2] = min4[2];
  out[3] = max4[0];
  out[4] = max4[1];
  out[5] = max4[2];
  return out;
}
function min3(out, box) {
  out[0] = box[0];
  out[1] = box[1];
  out[2] = box[2];
  return out;
}
function max3(out, box) {
  out[0] = box[3];
  out[1] = box[4];
  out[2] = box[5];
  return out;
}
function empty(out) {
  out[0] = Number.POSITIVE_INFINITY;
  out[1] = Number.POSITIVE_INFINITY;
  out[2] = Number.POSITIVE_INFINITY;
  out[3] = Number.NEGATIVE_INFINITY;
  out[4] = Number.NEGATIVE_INFINITY;
  out[5] = Number.NEGATIVE_INFINITY;
  return out;
}
function exactEquals3(a, b) {
  return a[0] === b[0] && a[1] === b[1] && a[2] === b[2] && a[3] === b[3] && a[4] === b[4] && a[5] === b[5];
}
function equals3(a, b) {
  const a0 = a[0];
  const a1 = a[1];
  const a2 = a[2];
  const a3 = a[3];
  const a4 = a[4];
  const a5 = a[5];
  const b0 = b[0];
  const b1 = b[1];
  const b2 = b[2];
  const b3 = b[3];
  const b4 = b[4];
  const b5 = b[5];
  return Math.abs(a0 - b0) <= EPSILON * Math.max(1, Math.abs(a0), Math.abs(b0)) && Math.abs(a1 - b1) <= EPSILON * Math.max(1, Math.abs(a1), Math.abs(b1)) && Math.abs(a2 - b2) <= EPSILON * Math.max(1, Math.abs(a2), Math.abs(b2)) && Math.abs(a3 - b3) <= EPSILON * Math.max(1, Math.abs(a3), Math.abs(b3)) && Math.abs(a4 - b4) <= EPSILON * Math.max(1, Math.abs(a4), Math.abs(b4)) && Math.abs(a5 - b5) <= EPSILON * Math.max(1, Math.abs(a5), Math.abs(b5));
}
var _setFromCenterAndSize_halfSize = /* @__PURE__ */ create2();
var _setFromCenterAndSize_min = /* @__PURE__ */ create2();
var _setFromCenterAndSize_max = /* @__PURE__ */ create2();
function setFromCenterAndSize(out, center2, size2) {
  const halfSize = scale2(_setFromCenterAndSize_halfSize, size2, 0.5);
  sub2(_setFromCenterAndSize_min, center2, halfSize);
  add2(_setFromCenterAndSize_max, center2, halfSize);
  out[0] = _setFromCenterAndSize_min[0];
  out[1] = _setFromCenterAndSize_min[1];
  out[2] = _setFromCenterAndSize_min[2];
  out[3] = _setFromCenterAndSize_max[0];
  out[4] = _setFromCenterAndSize_max[1];
  out[5] = _setFromCenterAndSize_max[2];
  return out;
}
function expandByPoint(out, box, point) {
  out[0] = Math.min(box[0], point[0]);
  out[1] = Math.min(box[1], point[1]);
  out[2] = Math.min(box[2], point[2]);
  out[3] = Math.max(box[3], point[0]);
  out[4] = Math.max(box[4], point[1]);
  out[5] = Math.max(box[5], point[2]);
  return out;
}
function expandByExtents(out, box, vector) {
  out[0] = box[0] - vector[0];
  out[1] = box[1] - vector[1];
  out[2] = box[2] - vector[2];
  out[3] = box[3] + vector[0];
  out[4] = box[4] + vector[1];
  out[5] = box[5] + vector[2];
  return out;
}
function expandByMargin(out, box, margin) {
  out[0] = box[0] - margin;
  out[1] = box[1] - margin;
  out[2] = box[2] - margin;
  out[3] = box[3] + margin;
  out[4] = box[4] + margin;
  out[5] = box[5] + margin;
  return out;
}
function union(out, boxA, boxB) {
  out[0] = Math.min(boxA[0], boxB[0]);
  out[1] = Math.min(boxA[1], boxB[1]);
  out[2] = Math.min(boxA[2], boxB[2]);
  out[3] = Math.max(boxA[3], boxB[3]);
  out[4] = Math.max(boxA[4], boxB[4]);
  out[5] = Math.max(boxA[5], boxB[5]);
  return out;
}
function center(out, box) {
  out[0] = (box[0] + box[3]) * 0.5;
  out[1] = (box[1] + box[4]) * 0.5;
  out[2] = (box[2] + box[5]) * 0.5;
  return out;
}
function extents(out, box) {
  out[0] = (box[3] - box[0]) * 0.5;
  out[1] = (box[4] - box[1]) * 0.5;
  out[2] = (box[5] - box[2]) * 0.5;
  return out;
}
function size(out, box) {
  out[0] = box[3] - box[0];
  out[1] = box[4] - box[1];
  out[2] = box[5] - box[2];
  return out;
}
function surfaceArea(box) {
  const width = box[3] - box[0];
  const height = box[4] - box[1];
  const depth = box[5] - box[2];
  return 2 * (width * height + width * depth + height * depth);
}
function scale3(out, box, scale4) {
  const minX = box[0] * scale4[0];
  const maxX = box[3] * scale4[0];
  const minY = box[1] * scale4[1];
  const maxY = box[4] * scale4[1];
  const minZ = box[2] * scale4[2];
  const maxZ = box[5] * scale4[2];
  out[0] = Math.min(minX, maxX);
  out[3] = Math.max(minX, maxX);
  out[1] = Math.min(minY, maxY);
  out[4] = Math.max(minY, maxY);
  out[2] = Math.min(minZ, maxZ);
  out[5] = Math.max(minZ, maxZ);
  return out;
}
function transformMat43(out, box, mat) {
  const bMinX = box[0];
  const bMinY = box[1];
  const bMinZ = box[2];
  const bMaxX = box[3];
  const bMaxY = box[4];
  const bMaxZ = box[5];
  if (bMinX > bMaxX || bMinY > bMaxY || bMinZ > bMaxZ) {
    out[0] = Number.POSITIVE_INFINITY;
    out[1] = Number.POSITIVE_INFINITY;
    out[2] = Number.POSITIVE_INFINITY;
    out[3] = Number.NEGATIVE_INFINITY;
    out[4] = Number.NEGATIVE_INFINITY;
    out[5] = Number.NEGATIVE_INFINITY;
    return out;
  }
  const cx = (bMinX + bMaxX) * 0.5;
  const cy = (bMinY + bMaxY) * 0.5;
  const cz = (bMinZ + bMaxZ) * 0.5;
  const ex = (bMaxX - bMinX) * 0.5;
  const ey = (bMaxY - bMinY) * 0.5;
  const ez = (bMaxZ - bMinZ) * 0.5;
  const m0 = mat[0], m1 = mat[1], m2 = mat[2];
  const m4 = mat[4], m5 = mat[5], m6 = mat[6];
  const m8 = mat[8], m9 = mat[9], m10 = mat[10];
  const tcx = m0 * cx + m4 * cy + m8 * cz + mat[12];
  const tcy = m1 * cx + m5 * cy + m9 * cz + mat[13];
  const tcz = m2 * cx + m6 * cy + m10 * cz + mat[14];
  const tex = Math.abs(m0) * ex + Math.abs(m4) * ey + Math.abs(m8) * ez;
  const tey = Math.abs(m1) * ex + Math.abs(m5) * ey + Math.abs(m9) * ez;
  const tez = Math.abs(m2) * ex + Math.abs(m6) * ey + Math.abs(m10) * ez;
  out[0] = tcx - tex;
  out[1] = tcy - tey;
  out[2] = tcz - tez;
  out[3] = tcx + tex;
  out[4] = tcy + tey;
  out[5] = tcz + tez;
  return out;
}
function containsPoint(box, point) {
  return point[0] >= box[0] && point[0] <= box[3] && point[1] >= box[1] && point[1] <= box[4] && point[2] >= box[2] && point[2] <= box[5];
}
function containsBox3(container, contained) {
  return contained[0] >= container[0] && contained[3] <= container[3] && contained[1] >= container[1] && contained[4] <= container[4] && contained[2] >= container[2] && contained[5] <= container[5];
}
function intersectsBox3(boxA, boxB) {
  return boxA[0] <= boxB[3] && boxA[3] >= boxB[0] && boxA[1] <= boxB[4] && boxA[4] >= boxB[1] && boxA[2] <= boxB[5] && boxA[5] >= boxB[2];
}
var _center = [0, 0, 0];
var _extents = [0, 0, 0];
var _v0 = [0, 0, 0];
var _v1 = [0, 0, 0];
var _v2 = [0, 0, 0];
var _f0 = [0, 0, 0];
var _f1 = [0, 0, 0];
var _f2 = [0, 0, 0];
var _triangleNormal = [0, 0, 0];
var _closestPoint = [0, 0, 0];
var _axesCross = new Array(27);
var _axesBoxFaces = [1, 0, 0, 0, 1, 0, 0, 0, 1];
var _axisTriangle = [0, 0, 0];
function _satForAxes(axes, axisCount) {
  for (let i = 0; i < axisCount; i++) {
    const ax = axes[i * 3 + 0];
    const ay = axes[i * 3 + 1];
    const az = axes[i * 3 + 2];
    if (ax === 0 && ay === 0 && az === 0)
      continue;
    const p0 = _v0[0] * ax + _v0[1] * ay + _v0[2] * az;
    const p1 = _v1[0] * ax + _v1[1] * ay + _v1[2] * az;
    const p2 = _v2[0] * ax + _v2[1] * ay + _v2[2] * az;
    let minP = p0;
    let maxP = p0;
    if (p1 < minP)
      minP = p1;
    else if (p1 > maxP)
      maxP = p1;
    if (p2 < minP)
      minP = p2;
    else if (p2 > maxP)
      maxP = p2;
    const r = _extents[0] * Math.abs(ax) + _extents[1] * Math.abs(ay) + _extents[2] * Math.abs(az);
    if (maxP < -r || minP > r)
      return false;
  }
  return true;
}
function intersectsTriangle3(box, a, b, c) {
  if (box[0] > box[3] || box[1] > box[4] || box[2] > box[5])
    return false;
  _center[0] = (box[0] + box[3]) * 0.5;
  _center[1] = (box[1] + box[4]) * 0.5;
  _center[2] = (box[2] + box[5]) * 0.5;
  _extents[0] = box[3] - _center[0];
  _extents[1] = box[4] - _center[1];
  _extents[2] = box[5] - _center[2];
  _v0[0] = a[0] - _center[0];
  _v0[1] = a[1] - _center[1];
  _v0[2] = a[2] - _center[2];
  _v1[0] = b[0] - _center[0];
  _v1[1] = b[1] - _center[1];
  _v1[2] = b[2] - _center[2];
  _v2[0] = c[0] - _center[0];
  _v2[1] = c[1] - _center[1];
  _v2[2] = c[2] - _center[2];
  _f0[0] = _v1[0] - _v0[0];
  _f0[1] = _v1[1] - _v0[1];
  _f0[2] = _v1[2] - _v0[2];
  _f1[0] = _v2[0] - _v1[0];
  _f1[1] = _v2[1] - _v1[1];
  _f1[2] = _v2[2] - _v1[2];
  _f2[0] = _v0[0] - _v2[0];
  _f2[1] = _v0[1] - _v2[1];
  _f2[2] = _v0[2] - _v2[2];
  _axesCross[0] = 0;
  _axesCross[1] = -_f0[2];
  _axesCross[2] = _f0[1];
  _axesCross[3] = 0;
  _axesCross[4] = -_f1[2];
  _axesCross[5] = _f1[1];
  _axesCross[6] = 0;
  _axesCross[7] = -_f2[2];
  _axesCross[8] = _f2[1];
  _axesCross[9] = _f0[2];
  _axesCross[10] = 0;
  _axesCross[11] = -_f0[0];
  _axesCross[12] = _f1[2];
  _axesCross[13] = 0;
  _axesCross[14] = -_f1[0];
  _axesCross[15] = _f2[2];
  _axesCross[16] = 0;
  _axesCross[17] = -_f2[0];
  _axesCross[18] = -_f0[1];
  _axesCross[19] = _f0[0];
  _axesCross[20] = 0;
  _axesCross[21] = -_f1[1];
  _axesCross[22] = _f1[0];
  _axesCross[23] = 0;
  _axesCross[24] = -_f2[1];
  _axesCross[25] = _f2[0];
  _axesCross[26] = 0;
  if (!_satForAxes(_axesCross, 9))
    return false;
  if (!_satForAxes(_axesBoxFaces, 3))
    return false;
  cross2(_triangleNormal, _f0, _f1);
  _axisTriangle[0] = _triangleNormal[0];
  _axisTriangle[1] = _triangleNormal[1];
  _axisTriangle[2] = _triangleNormal[2];
  return _satForAxes(_axisTriangle, 1);
}
function intersectsSphere(box, sphere) {
  const { center: center2, radius } = sphere;
  _closestPoint[0] = center2[0] < box[0] ? box[0] : center2[0] > box[3] ? box[3] : center2[0];
  _closestPoint[1] = center2[1] < box[1] ? box[1] : center2[1] > box[4] ? box[4] : center2[1];
  _closestPoint[2] = center2[2] < box[2] ? box[2] : center2[2] > box[5] ? box[5] : center2[2];
  const dx = _closestPoint[0] - center2[0];
  const dy = _closestPoint[1] - center2[1];
  const dz = _closestPoint[2] - center2[2];
  return dx * dx + dy * dy + dz * dz <= radius * radius;
}
function intersectsPlane3(box, plane) {
  const { normal, constant } = plane;
  let minDot = 0;
  let maxDot = 0;
  if (normal[0] > 0) {
    minDot = normal[0] * box[0];
    maxDot = normal[0] * box[3];
  } else {
    minDot = normal[0] * box[3];
    maxDot = normal[0] * box[0];
  }
  if (normal[1] > 0) {
    minDot += normal[1] * box[1];
    maxDot += normal[1] * box[4];
  } else {
    minDot += normal[1] * box[4];
    maxDot += normal[1] * box[1];
  }
  if (normal[2] > 0) {
    minDot += normal[2] * box[2];
    maxDot += normal[2] * box[5];
  } else {
    minDot += normal[2] * box[5];
    maxDot += normal[2] * box[2];
  }
  return minDot + constant <= 0 && maxDot + constant >= 0;
}

// ../../../../private/tmp/navcat-bundle/node_modules/mathcat/dist/circumcircle.js
var _circumcircleV1 = /* @__PURE__ */ create();
var _circumcircleV2 = /* @__PURE__ */ create();
var _circumcircleV3 = /* @__PURE__ */ create();
function circumcircle(out, a, b, c) {
  const v1 = _circumcircleV1;
  const v2 = _circumcircleV2;
  const v3 = _circumcircleV3;
  set(v1, 0, 0);
  subtract(v2, b, a);
  subtract(v3, c, a);
  subtract(v2, v2, v1);
  subtract(v3, v3, v1);
  const cp = v2[0] * v3[1] - v2[1] * v3[0];
  if (Math.abs(cp) > EPSILON) {
    const v1Sq = dot(_circumcircleV1, _circumcircleV1);
    const v2Sq = dot(_circumcircleV2, _circumcircleV2);
    const v3Sq = dot(_circumcircleV3, _circumcircleV3);
    out.center[0] = (v1Sq * (v2[1] - v3[1]) + v2Sq * (v3[1] - v1[1]) + v3Sq * (v1[1] - v2[1])) / (2 * cp);
    out.center[1] = (v1Sq * (v3[0] - v2[0]) + v2Sq * (v1[0] - v3[0]) + v3Sq * (v2[0] - v1[0])) / (2 * cp);
    const r = distance(out.center, v1);
    add(out.center, out.center, a);
    out.radius = r;
    return out;
  }
  copy(out.center, a);
  out.radius = 0;
  return out;
}

// ../../../../private/tmp/navcat-bundle/node_modules/navcat/dist/index.js
var BuildContextLogType;
(function(BuildContextLogType2) {
  BuildContextLogType2[BuildContextLogType2["INFO"] = 0] = "INFO";
  BuildContextLogType2[BuildContextLogType2["WARNING"] = 1] = "WARNING";
  BuildContextLogType2[BuildContextLogType2["ERROR"] = 2] = "ERROR";
})(BuildContextLogType || (BuildContextLogType = {}));
var create5 = () => {
  return {
    logs: [],
    times: [],
    _startTimes: {}
  };
};
var start = (context, name) => {
  context._startTimes[name] = performance.now();
};
var end = (context, name) => {
  const now = performance.now();
  const start2 = context._startTimes[name];
  const duration = now - start2;
  delete context._startTimes[name];
  context.times.push({ name, duration });
};
var info = (context, message) => {
  context.logs.push({
    type: BuildContextLogType.INFO,
    message
  });
};
var warn = (context, message) => {
  context.logs.push({
    type: BuildContextLogType.WARNING,
    message
  });
};
var error = (context, message) => {
  context.logs.push({
    type: BuildContextLogType.ERROR,
    message
  });
};
var BuildContext = {
  create: create5,
  start,
  end,
  info,
  warn,
  error
};
var DIR_OFFSETS = [
  // North (negative Z)
  [-1, 0],
  // East (positive X)
  [0, 1],
  // South (positive Z)
  [1, 0],
  // West (negative X)
  [0, -1]
];
var getDirOffsetX = (dir) => {
  return DIR_OFFSETS[dir & 3][0];
};
var getDirOffsetY = (dir) => {
  return DIR_OFFSETS[dir & 3][1];
};
var getDirForOffset = (x, y) => {
  for (let i = 0; i < DIR_OFFSETS.length; i++) {
    if (DIR_OFFSETS[i][0] === x && DIR_OFFSETS[i][1] === y) {
      return i;
    }
  }
  return 0;
};
var AXIS_X = 0;
var AXIS_Y = 1;
var AXIS_Z = 2;
var MULTIPLE_REGS = 0;
var MESH_NULL_IDX = -1;
var BORDER_VERTEX = 65536;
var CONTOUR_REG_MASK = 65535;
var AREA_BORDER = 131072;
var NULL_AREA = 0;
var WALKABLE_AREA = 1;
var BORDER_REG = 32768;
var NOT_CONNECTED = 63;
var MAX_HEIGHT = 65535;
var MAX_LAYERS = NOT_CONNECTED - 1;
var POLY_NEIS_FLAG_EXT_LINK = 32768;
var POLY_NEIS_FLAG_EXT_LINK_DIR_MASK = 255;
var EPS = 1e-6;
var closestPtSeg2d = (out, pt, p, q) => {
  const pqx = q[0] - p[0];
  const pqz = q[2] - p[2];
  const dx = pt[0] - p[0];
  const dz = pt[2] - p[2];
  const d = pqx * pqx + pqz * pqz;
  let t = pqx * dx + pqz * dz;
  if (d > 0)
    t /= d;
  if (t < 0)
    t = 0;
  else if (t > 1)
    t = 1;
  out[0] = p[0] + t * pqx;
  out[1] = p[1];
  out[2] = p[2] + t * pqz;
};
var pointInPoly = (point, vertices, nVertices) => {
  let inside = false;
  const x = point[0];
  const z = point[2];
  for (let l = nVertices, i = 0, j = l - 1; i < l; j = i++) {
    const xj = vertices[j * 3], zj = vertices[j * 3 + 2], xi = vertices[i * 3], zi = vertices[i * 3 + 2];
    const where = (zi - zj) * (x - xi) - (xi - xj) * (z - zi);
    if (zj < zi) {
      if (z >= zj && z < zi) {
        if (where === 0) {
          return true;
        }
        if (where > 0) {
          if (z === zj) {
            if (z > vertices[(j === 0 ? l - 1 : j - 1) * 3 + 2]) {
              inside = !inside;
            }
          } else {
            inside = !inside;
          }
        }
      }
    } else if (zi < zj) {
      if (z > zi && z <= zj) {
        if (where === 0) {
          return true;
        }
        if (where < 0) {
          if (z === zj) {
            if (z < vertices[(j === 0 ? l - 1 : j - 1) * 3 + 2]) {
              inside = !inside;
            }
          } else {
            inside = !inside;
          }
        }
      }
    } else if (z === zi && (x >= xj && x <= xi || x >= xi && x <= xj)) {
      return true;
    }
  }
  return inside;
};
var _distPtTriV0 = vec3_exports.create();
var _distPtTriV1 = vec3_exports.create();
var _distPtTriV2 = vec3_exports.create();
var _distPtTriVec0 = vec2_exports.create();
var _distPtTriVec1 = vec2_exports.create();
var _distPtTriVec2 = vec2_exports.create();
var distPtTri = (p, a, b, c) => {
  const v0 = _distPtTriV0;
  const v1 = _distPtTriV1;
  const v2 = _distPtTriV2;
  vec3_exports.subtract(v0, c, a);
  vec3_exports.subtract(v1, b, a);
  vec3_exports.subtract(v2, p, a);
  _distPtTriVec0[0] = v0[0];
  _distPtTriVec0[1] = v0[2];
  _distPtTriVec1[0] = v1[0];
  _distPtTriVec1[1] = v1[2];
  _distPtTriVec2[0] = v2[0];
  _distPtTriVec2[1] = v2[2];
  const dot00 = vec2_exports.dot(_distPtTriVec0, _distPtTriVec0);
  const dot01 = vec2_exports.dot(_distPtTriVec0, _distPtTriVec1);
  const dot02 = vec2_exports.dot(_distPtTriVec0, _distPtTriVec2);
  const dot11 = vec2_exports.dot(_distPtTriVec1, _distPtTriVec1);
  const dot12 = vec2_exports.dot(_distPtTriVec1, _distPtTriVec2);
  const invDenom = 1 / (dot00 * dot11 - dot01 * dot01);
  const u = (dot11 * dot02 - dot01 * dot12) * invDenom;
  const v = (dot00 * dot12 - dot01 * dot02) * invDenom;
  const EPS_TRI = 1e-4;
  if (u >= -EPS_TRI && v >= -EPS_TRI && u + v <= 1 + EPS_TRI) {
    const y = a[1] + v0[1] * u + v1[1] * v;
    return Math.abs(y - p[1]);
  }
  return Number.MAX_VALUE;
};
var _distPtSegP = vec3_exports.create();
var _distPtSegQ = vec3_exports.create();
var distancePtSeg$1 = (pt, p, q) => {
  const pq = _distPtSegP;
  const d_vec = _distPtSegQ;
  vec3_exports.subtract(pq, q, p);
  vec3_exports.subtract(d_vec, pt, p);
  const d = vec3_exports.dot(pq, pq);
  let t = vec3_exports.dot(pq, d_vec);
  if (d > 0)
    t /= d;
  if (t < 0)
    t = 0;
  else if (t > 1)
    t = 1;
  vec3_exports.scale(pq, pq, t);
  vec3_exports.add(pq, p, pq);
  vec3_exports.subtract(pq, pq, pt);
  return vec3_exports.dot(pq, pq);
};
var createDistPtSeg2dResult = () => ({
  dist: 0,
  t: 0
});
var distancePtSeg2d = (out, pt, p, q) => {
  const pqx = q[0] - p[0];
  const pqz = q[2] - p[2];
  const dx = pt[0] - p[0];
  const dz = pt[2] - p[2];
  const d = pqx * pqx + pqz * pqz;
  let t = pqx * dx + pqz * dz;
  if (d > 0)
    t /= d;
  if (t < 0)
    t = 0;
  else if (t > 1)
    t = 1;
  const closeDx = p[0] + t * pqx - pt[0];
  const closeDz = p[2] + t * pqz - pt[2];
  const dist3 = closeDx * closeDx + closeDz * closeDz;
  out.dist = dist3;
  out.t = t;
  return out;
};
var createDistancePtSegSqr2dResult = () => ({
  distSqr: 0,
  t: 0
});
var distancePtSegSqr2d = (out, pt, p, q) => {
  const pqx = q[0] - p[0];
  const pqz = q[2] - p[2];
  const dx = pt[0] - p[0];
  const dz = pt[2] - p[2];
  const d = pqx * pqx + pqz * pqz;
  let t = pqx * dx + pqz * dz;
  if (d > 0)
    t /= d;
  if (t < 0)
    t = 0;
  else if (t > 1)
    t = 1;
  const closestX = p[0] + t * pqx;
  const closestZ = p[2] + t * pqz;
  const distX = closestX - pt[0];
  const distZ = closestZ - pt[2];
  const distSqr = distX * distX + distZ * distZ;
  out.distSqr = distSqr;
  out.t = t;
  return out;
};
var _distPtTriA = vec3_exports.create();
var _distPtTriB = vec3_exports.create();
var _distPtTriC = vec3_exports.create();
var distToTriMesh = (p, verts, tris, ntris) => {
  let dmin = Number.MAX_VALUE;
  for (let i = 0; i < ntris; ++i) {
    const va = tris[i * 4 + 0] * 3;
    const vb = tris[i * 4 + 1] * 3;
    const vc = tris[i * 4 + 2] * 3;
    vec3_exports.fromBuffer(_distPtTriA, verts, va);
    vec3_exports.fromBuffer(_distPtTriB, verts, vb);
    vec3_exports.fromBuffer(_distPtTriC, verts, vc);
    const d = distPtTri(p, _distPtTriA, _distPtTriB, _distPtTriC);
    if (d < dmin)
      dmin = d;
  }
  if (dmin === Number.MAX_VALUE)
    return -1;
  return dmin;
};
var _distToPolyVj = vec3_exports.create();
var _distToPolyVi = vec3_exports.create();
var _distToPoly_distPtSeg2dResult = createDistPtSeg2dResult();
var distToPoly = (nvert, verts, p) => {
  let dmin = Number.MAX_VALUE;
  let c = 0;
  for (let i = 0, j = nvert - 1; i < nvert; j = i++) {
    const vi = i * 3;
    const vj = j * 3;
    if (verts[vi + 2] > p[2] !== verts[vj + 2] > p[2] && p[0] < (verts[vj] - verts[vi]) * (p[2] - verts[vi + 2]) / (verts[vj + 2] - verts[vi + 2]) + verts[vi]) {
      c = c === 0 ? 1 : 0;
    }
    vec3_exports.fromBuffer(_distToPolyVj, verts, vj);
    vec3_exports.fromBuffer(_distToPolyVi, verts, vi);
    distancePtSeg2d(_distToPoly_distPtSeg2dResult, p, _distToPolyVj, _distToPolyVi);
    dmin = Math.min(dmin, _distToPoly_distPtSeg2dResult.dist);
  }
  return c ? -dmin : dmin;
};
var closestHeightPointTriangle = (p, a, b, c) => {
  const v0x = c[0] - a[0];
  const v0y = c[1] - a[1];
  const v0z = c[2] - a[2];
  const v1x = b[0] - a[0];
  const v1y = b[1] - a[1];
  const v1z = b[2] - a[2];
  const v2x = p[0] - a[0];
  const v2z = p[2] - a[2];
  let denom = v0x * v1z - v0z * v1x;
  if (Math.abs(denom) < EPS) {
    return NaN;
  }
  let u = v1z * v2x - v1x * v2z;
  let v = v0x * v2z - v0z * v2x;
  if (denom < 0) {
    denom = -denom;
    u = -u;
    v = -v;
  }
  if (u >= 0 && v >= 0 && u + v <= denom) {
    return a[1] + (v0y * u + v1y * v) / denom;
  }
  return NaN;
};
var _overlapSegAB = vec2_exports.create();
var _overlapSegAD = vec2_exports.create();
var _overlapSegAC = vec2_exports.create();
var _overlapSegCD = vec2_exports.create();
var _overlapSegCA = vec2_exports.create();
var overlapSegSeg2d = (a, b, c, d) => {
  const ab = _overlapSegAB;
  const ad = _overlapSegAD;
  const ac = _overlapSegAC;
  vec2_exports.subtract(ab, b, a);
  vec2_exports.subtract(ad, d, a);
  const a1 = ab[0] * ad[1] - ab[1] * ad[0];
  vec2_exports.subtract(ac, c, a);
  const a2 = ab[0] * ac[1] - ab[1] * ac[0];
  if (a1 * a2 < 0) {
    const cd = _overlapSegCD;
    const ca = _overlapSegCA;
    vec2_exports.subtract(cd, d, c);
    vec2_exports.subtract(ca, a, c);
    const a3 = cd[0] * ca[1] - cd[1] * ca[0];
    const a4 = a3 + a2 - a1;
    if (a3 * a4 < 0)
      return true;
  }
  return false;
};
var triArea2D = (a, b, c) => {
  const abx = b[0] - a[0];
  const abz = b[2] - a[2];
  const acx = c[0] - a[0];
  const acz = c[2] - a[2];
  return acx * abz - abx * acz;
};
var createIntersectSegSeg2DResult = () => ({
  hit: false,
  s: 0,
  t: 0
});
var intersectSegSeg2D = (out, a, b, c, d) => {
  const bax = b[0] - a[0];
  const baz = b[2] - a[2];
  const dcx = d[0] - c[0];
  const dcz = d[2] - c[2];
  const acx = a[0] - c[0];
  const acz = a[2] - c[2];
  const denom = dcz * bax - dcx * baz;
  if (Math.abs(denom) < 1e-12) {
    out.hit = false;
    out.s = 0;
    out.t = 0;
    return out;
  }
  const s = (dcx * acz - dcz * acx) / denom;
  const t = (bax * acz - baz * acx) / denom;
  const hit = !(s < 0 || s > 1 || t < 0 || t > 1);
  out.hit = hit;
  out.s = s;
  out.t = t;
  return out;
};
var _polyMinExtentPt = vec3_exports.create();
var _polyMinExtentP1 = vec3_exports.create();
var _polyMinExtentP2 = vec3_exports.create();
var _polyMinExtent_distPtSeg2dResult = createDistPtSeg2dResult();
var polyMinExtent = (verts, nverts) => {
  let minDist = Number.MAX_VALUE;
  for (let i = 0; i < nverts; i++) {
    const ni = (i + 1) % nverts;
    const p1 = i * 3;
    const p2 = ni * 3;
    let maxEdgeDist = 0;
    for (let j = 0; j < nverts; j++) {
      if (j === i || j === ni)
        continue;
      const ptIdx = j * 3;
      vec3_exports.fromBuffer(_polyMinExtentPt, verts, ptIdx);
      vec3_exports.fromBuffer(_polyMinExtentP1, verts, p1);
      vec3_exports.fromBuffer(_polyMinExtentP2, verts, p2);
      distancePtSeg2d(_polyMinExtent_distPtSeg2dResult, _polyMinExtentPt, _polyMinExtentP1, _polyMinExtentP2);
      maxEdgeDist = Math.max(maxEdgeDist, _polyMinExtent_distPtSeg2dResult.dist);
    }
    minDist = Math.min(minDist, maxEdgeDist);
  }
  return Math.sqrt(minDist);
};
var vperp2D = (u, v) => {
  return u[2] * v[0] - u[0] * v[2];
};
var createIntersectSegmentPoly2DResult = () => ({
  intersects: false,
  tmin: 0,
  tmax: 0,
  segMin: -1,
  segMax: -1
});
var _intersectSegmentPoly2DVi = vec3_exports.create();
var _intersectSegmentPoly2DVj = vec3_exports.create();
var _intersectSegmentPoly2DDir = vec3_exports.create();
var _intersectSegmentPoly2DToStart = vec3_exports.create();
var _intersectSegmentPoly2DEdge = vec3_exports.create();
var intersectSegmentPoly2D = (result, startPosition, endPosition, nv, verts) => {
  result.intersects = false;
  result.tmin = 0;
  result.tmax = 1;
  result.segMin = -1;
  result.segMax = -1;
  const dir = vec3_exports.subtract(_intersectSegmentPoly2DDir, endPosition, startPosition);
  const vi = _intersectSegmentPoly2DVi;
  const vj = _intersectSegmentPoly2DVj;
  const edge = _intersectSegmentPoly2DEdge;
  const diff = _intersectSegmentPoly2DToStart;
  for (let i = 0, j = nv - 1; i < nv; j = i, i++) {
    vec3_exports.fromBuffer(vi, verts, i * 3);
    vec3_exports.fromBuffer(vj, verts, j * 3);
    vec3_exports.subtract(edge, vi, vj);
    vec3_exports.subtract(diff, startPosition, vj);
    const n = vperp2D(edge, diff);
    const d = vperp2D(dir, edge);
    if (Math.abs(d) < EPS) {
      if (n < 0) {
        return result;
      }
      continue;
    }
    const t = n / d;
    if (d < 0) {
      if (t > result.tmin) {
        result.tmin = t;
        result.segMin = j;
        if (result.tmin > result.tmax) {
          return result;
        }
      }
    } else {
      if (t < result.tmax) {
        result.tmax = t;
        result.segMax = j;
        if (result.tmax < result.tmin) {
          return result;
        }
      }
    }
  }
  result.intersects = true;
  return result;
};
var _randomPointInConvexPolyVa = vec3_exports.create();
var _randomPointInConvexPolyVb = vec3_exports.create();
var _randomPointInConvexPolyVc = vec3_exports.create();
var randomPointInConvexPoly = (out, nv, verts, areas, s, t) => {
  let areaSum = 0;
  const va = vec3_exports.fromBuffer(_randomPointInConvexPolyVa, verts, 0);
  for (let i = 2; i < nv; i++) {
    const vb2 = vec3_exports.fromBuffer(_randomPointInConvexPolyVb, verts, (i - 1) * 3);
    const vc2 = vec3_exports.fromBuffer(_randomPointInConvexPolyVc, verts, i * 3);
    areas[i] = triArea2D(va, vb2, vc2);
    areaSum += Math.max(1e-3, areas[i]);
  }
  const thr = s * areaSum;
  let acc = 0;
  let u = 1;
  let tri = nv - 1;
  for (let i = 2; i < nv; i++) {
    const dacc = areas[i];
    if (thr >= acc && thr < acc + dacc) {
      u = (thr - acc) / dacc;
      tri = i;
      break;
    }
    acc += dacc;
  }
  const v = Math.sqrt(t);
  const a = 1 - v;
  const b = (1 - u) * v;
  const c = u * v;
  const vb = vec3_exports.fromBuffer(_randomPointInConvexPolyVb, verts, (tri - 1) * 3);
  const vc = vec3_exports.fromBuffer(_randomPointInConvexPolyVc, verts, tri * 3);
  out[0] = a * va[0] + b * vb[0] + c * vc[0];
  out[1] = a * va[1] + b * vb[1] + c * vc[1];
  out[2] = a * va[2] + b * vb[2] + c * vc[2];
  return out;
};
var projectPoly = (out, axis, verts, nverts) => {
  let min4 = axis[0] * verts[0] + axis[1] * verts[2];
  let max4 = min4;
  for (let i = 1; i < nverts; i++) {
    const dot3 = axis[0] * verts[i * 3] + axis[1] * verts[i * 3 + 2];
    min4 = Math.min(min4, dot3);
    max4 = Math.max(max4, dot3);
  }
  out[0] = min4;
  out[1] = max4;
};
var overlapRange = (amin, amax, bmin, bmax, eps) => {
  return !(amin + eps > bmax || amax - eps < bmin);
};
var _overlapPolyPolyNormal = vec2_exports.create();
var _overlapPolyPolyVa = vec2_exports.create();
var _overlapPolyPolyVb = vec2_exports.create();
var _overlapPolyPolyProjA = [0, 0];
var _overlapPolyPolyProjB = [0, 0];
var overlapPolyPoly2D = (vertsA, nvertsA, vertsB, nvertsB) => {
  const eps = 1e-4;
  for (let i = 0, j = nvertsA - 1; i < nvertsA; j = i++) {
    const va = _overlapPolyPolyVa;
    const vb = _overlapPolyPolyVb;
    va[0] = vertsA[j * 3];
    va[1] = vertsA[j * 3 + 2];
    vb[0] = vertsA[i * 3];
    vb[1] = vertsA[i * 3 + 2];
    const normal = _overlapPolyPolyNormal;
    normal[0] = vb[1] - va[1];
    normal[1] = -(vb[0] - va[0]);
    const projA = _overlapPolyPolyProjA;
    const projB = _overlapPolyPolyProjB;
    projectPoly(projA, normal, vertsA, nvertsA);
    projectPoly(projB, normal, vertsB, nvertsB);
    if (!overlapRange(projA[0], projA[1], projB[0], projB[1], eps)) {
      return false;
    }
  }
  for (let i = 0, j = nvertsB - 1; i < nvertsB; j = i++) {
    const va = _overlapPolyPolyVa;
    const vb = _overlapPolyPolyVb;
    va[0] = vertsB[j * 3];
    va[1] = vertsB[j * 3 + 2];
    vb[0] = vertsB[i * 3];
    vb[1] = vertsB[i * 3 + 2];
    const normal = _overlapPolyPolyNormal;
    normal[0] = vb[1] - va[1];
    normal[1] = -(vb[0] - va[0]);
    const projA = _overlapPolyPolyProjA;
    const projB = _overlapPolyPolyProjB;
    projectPoly(projA, normal, vertsA, nvertsA);
    projectPoly(projB, normal, vertsB, nvertsB);
    if (!overlapRange(projA[0], projA[1], projB[0], projB[1], eps)) {
      return false;
    }
  }
  return true;
};
var geometry = /* @__PURE__ */ Object.freeze({
  __proto__: null,
  closestHeightPointTriangle,
  closestPtSeg2d,
  createDistPtSeg2dResult,
  createDistancePtSegSqr2dResult,
  createIntersectSegSeg2DResult,
  createIntersectSegmentPoly2DResult,
  distPtTri,
  distToPoly,
  distToTriMesh,
  distancePtSeg: distancePtSeg$1,
  distancePtSeg2d,
  distancePtSegSqr2d,
  intersectSegSeg2D,
  intersectSegmentPoly2D,
  overlapPolyPoly2D,
  overlapSegSeg2d,
  pointInPoly,
  polyMinExtent,
  randomPointInConvexPoly,
  triArea2D
});
var setCon = (span, dir, layerIndex) => {
  const shift = dir * 6;
  const mask = 63 << shift;
  span.con = span.con & ~mask | (layerIndex & 63) << shift;
};
var getCon = (span, dir) => {
  const shift = dir * 6;
  return span.con >> shift & 63;
};
var getHeightFieldSpanCount = (heightfield) => {
  const numCols = heightfield.width * heightfield.height;
  let spanCount = 0;
  for (let columnIndex = 0; columnIndex < numCols; ++columnIndex) {
    let span = heightfield.spans[columnIndex];
    while (span !== null) {
      if (span.area !== NULL_AREA) {
        spanCount++;
      }
      span = span.next || null;
    }
  }
  return spanCount;
};
var buildCompactHeightfield = (ctx, walkableHeightVoxels, walkableClimbVoxels, heightfield) => {
  const xSize = heightfield.width;
  const zSize = heightfield.height;
  const spanCount = getHeightFieldSpanCount(heightfield);
  const compactHeightfield = {
    width: xSize,
    height: zSize,
    spanCount,
    walkableHeightVoxels,
    walkableClimbVoxels,
    borderSize: 0,
    maxDistance: 0,
    maxRegions: 0,
    bounds: box3_exports.clone(heightfield.bounds),
    cellSize: heightfield.cellSize,
    cellHeight: heightfield.cellHeight,
    cells: new Array(xSize * zSize),
    spans: new Array(spanCount),
    areas: new Array(spanCount),
    distances: new Array(spanCount).fill(0)
  };
  compactHeightfield.bounds[4] += walkableHeightVoxels * heightfield.cellHeight;
  for (let i = 0; i < xSize * zSize; i++) {
    compactHeightfield.cells[i] = {
      index: 0,
      count: 0
    };
  }
  for (let i = 0; i < spanCount; i++) {
    compactHeightfield.spans[i] = {
      y: 0,
      region: 0,
      con: 0,
      h: 0
    };
    compactHeightfield.areas[i] = NULL_AREA;
  }
  let currentCellIndex = 0;
  const numColumns = xSize * zSize;
  for (let columnIndex = 0; columnIndex < numColumns; ++columnIndex) {
    let span = heightfield.spans[columnIndex];
    if (span === null) {
      continue;
    }
    const cell = compactHeightfield.cells[columnIndex];
    cell.index = currentCellIndex;
    cell.count = 0;
    while (span !== null) {
      if (span.area !== NULL_AREA) {
        const bot = span.max;
        const top = span.next ? span.next.min : MAX_HEIGHT;
        compactHeightfield.spans[currentCellIndex].y = Math.min(Math.max(bot, 0), 65535);
        compactHeightfield.spans[currentCellIndex].h = Math.min(Math.max(top - bot, 0), 255);
        compactHeightfield.areas[currentCellIndex] = span.area;
        currentCellIndex++;
        cell.count++;
      }
      span = span.next || null;
    }
  }
  let maxLayerIndex = 0;
  const zStride = xSize;
  for (let z = 0; z < zSize; ++z) {
    for (let x = 0; x < xSize; ++x) {
      const cell = compactHeightfield.cells[x + z * zStride];
      for (let i = cell.index; i < cell.index + cell.count; ++i) {
        const span = compactHeightfield.spans[i];
        for (let dir = 0; dir < 4; ++dir) {
          setCon(span, dir, NOT_CONNECTED);
          const neighborX = x + DIR_OFFSETS[dir][0];
          const neighborZ = z + DIR_OFFSETS[dir][1];
          if (neighborX < 0 || neighborZ < 0 || neighborX >= xSize || neighborZ >= zSize) {
            continue;
          }
          const neighborCell = compactHeightfield.cells[neighborX + neighborZ * zStride];
          for (let k = neighborCell.index; k < neighborCell.index + neighborCell.count; ++k) {
            const neighborSpan = compactHeightfield.spans[k];
            const bot = Math.max(span.y, neighborSpan.y);
            const top = Math.min(span.y + span.h, neighborSpan.y + neighborSpan.h);
            if (top - bot >= walkableHeightVoxels && Math.abs(neighborSpan.y - span.y) <= walkableClimbVoxels) {
              const layerIndex = k - neighborCell.index;
              if (layerIndex < 0 || layerIndex > MAX_LAYERS) {
                maxLayerIndex = Math.max(maxLayerIndex, layerIndex);
                continue;
              }
              setCon(span, dir, layerIndex);
              break;
            }
          }
        }
      }
    }
  }
  if (maxLayerIndex > MAX_LAYERS) {
    BuildContext.warn(ctx, `buildCompactHeightfield: Heightfield has too many layers ${maxLayerIndex} (max: ${MAX_LAYERS})`);
  }
  return compactHeightfield;
};
var MAX_DISTANCE = 255;
var computeDistanceToBoundary = (compactHeightfield) => {
  const xSize = compactHeightfield.width;
  const zSize = compactHeightfield.height;
  const zStride = xSize;
  const distanceToBoundary = new Uint8Array(compactHeightfield.spanCount);
  distanceToBoundary.fill(MAX_DISTANCE);
  for (let z = 0; z < zSize; ++z) {
    for (let x = 0; x < xSize; ++x) {
      const cell = compactHeightfield.cells[x + z * zStride];
      for (let spanIndex = cell.index; spanIndex < cell.index + cell.count; ++spanIndex) {
        if (compactHeightfield.areas[spanIndex] === NULL_AREA) {
          distanceToBoundary[spanIndex] = 0;
          continue;
        }
        const span = compactHeightfield.spans[spanIndex];
        let neighborCount = 0;
        for (let direction = 0; direction < 4; ++direction) {
          const neighborConnection = getCon(span, direction);
          if (neighborConnection === NOT_CONNECTED) {
            break;
          }
          const neighborX = x + DIR_OFFSETS[direction][0];
          const neighborZ = z + DIR_OFFSETS[direction][1];
          const neighborSpanIndex = compactHeightfield.cells[neighborX + neighborZ * zStride].index + neighborConnection;
          if (compactHeightfield.areas[neighborSpanIndex] === NULL_AREA) {
            break;
          }
          neighborCount++;
        }
        if (neighborCount !== 4) {
          distanceToBoundary[spanIndex] = 0;
        }
      }
    }
  }
  for (let z = 0; z < zSize; ++z) {
    for (let x = 0; x < xSize; ++x) {
      const cell = compactHeightfield.cells[x + z * zStride];
      const maxSpanIndex = cell.index + cell.count;
      for (let spanIndex = cell.index; spanIndex < maxSpanIndex; ++spanIndex) {
        const span = compactHeightfield.spans[spanIndex];
        if (getCon(span, 0) !== NOT_CONNECTED) {
          const aX = x + DIR_OFFSETS[0][0];
          const aY = z + DIR_OFFSETS[0][1];
          const aIndex = compactHeightfield.cells[aX + aY * xSize].index + getCon(span, 0);
          const aSpan = compactHeightfield.spans[aIndex];
          let newDistance = Math.min(distanceToBoundary[aIndex] + 2, 255);
          if (newDistance < distanceToBoundary[spanIndex]) {
            distanceToBoundary[spanIndex] = newDistance;
          }
          if (getCon(aSpan, 3) !== NOT_CONNECTED) {
            const bX = aX + DIR_OFFSETS[3][0];
            const bY = aY + DIR_OFFSETS[3][1];
            const bIndex = compactHeightfield.cells[bX + bY * xSize].index + getCon(aSpan, 3);
            newDistance = Math.min(distanceToBoundary[bIndex] + 3, 255);
            if (newDistance < distanceToBoundary[spanIndex]) {
              distanceToBoundary[spanIndex] = newDistance;
            }
          }
        }
        if (getCon(span, 3) !== NOT_CONNECTED) {
          const aX = x + DIR_OFFSETS[3][0];
          const aY = z + DIR_OFFSETS[3][1];
          const aIndex = compactHeightfield.cells[aX + aY * xSize].index + getCon(span, 3);
          const aSpan = compactHeightfield.spans[aIndex];
          let newDistance = Math.min(distanceToBoundary[aIndex] + 2, 255);
          if (newDistance < distanceToBoundary[spanIndex]) {
            distanceToBoundary[spanIndex] = newDistance;
          }
          if (getCon(aSpan, 2) !== NOT_CONNECTED) {
            const bX = aX + DIR_OFFSETS[2][0];
            const bY = aY + DIR_OFFSETS[2][1];
            const bIndex = compactHeightfield.cells[bX + bY * xSize].index + getCon(aSpan, 2);
            newDistance = Math.min(distanceToBoundary[bIndex] + 3, 255);
            if (newDistance < distanceToBoundary[spanIndex]) {
              distanceToBoundary[spanIndex] = newDistance;
            }
          }
        }
      }
    }
  }
  for (let z = zSize - 1; z >= 0; --z) {
    for (let x = xSize - 1; x >= 0; --x) {
      const cell = compactHeightfield.cells[x + z * zStride];
      const maxSpanIndex = cell.index + cell.count;
      for (let spanIndex = cell.index; spanIndex < maxSpanIndex; ++spanIndex) {
        const span = compactHeightfield.spans[spanIndex];
        if (getCon(span, 2) !== NOT_CONNECTED) {
          const aX = x + DIR_OFFSETS[2][0];
          const aY = z + DIR_OFFSETS[2][1];
          const aIndex = compactHeightfield.cells[aX + aY * xSize].index + getCon(span, 2);
          const aSpan = compactHeightfield.spans[aIndex];
          let newDistance = Math.min(distanceToBoundary[aIndex] + 2, 255);
          if (newDistance < distanceToBoundary[spanIndex]) {
            distanceToBoundary[spanIndex] = newDistance;
          }
          if (getCon(aSpan, 1) !== NOT_CONNECTED) {
            const bX = aX + DIR_OFFSETS[1][0];
            const bY = aY + DIR_OFFSETS[1][1];
            const bIndex = compactHeightfield.cells[bX + bY * xSize].index + getCon(aSpan, 1);
            newDistance = Math.min(distanceToBoundary[bIndex] + 3, 255);
            if (newDistance < distanceToBoundary[spanIndex]) {
              distanceToBoundary[spanIndex] = newDistance;
            }
          }
        }
        if (getCon(span, 1) !== NOT_CONNECTED) {
          const aX = x + DIR_OFFSETS[1][0];
          const aY = z + DIR_OFFSETS[1][1];
          const aIndex = compactHeightfield.cells[aX + aY * xSize].index + getCon(span, 1);
          const aSpan = compactHeightfield.spans[aIndex];
          let newDistance = Math.min(distanceToBoundary[aIndex] + 2, 255);
          if (newDistance < distanceToBoundary[spanIndex]) {
            distanceToBoundary[spanIndex] = newDistance;
          }
          if (getCon(aSpan, 0) !== NOT_CONNECTED) {
            const bX = aX + DIR_OFFSETS[0][0];
            const bY = aY + DIR_OFFSETS[0][1];
            const bIndex = compactHeightfield.cells[bX + bY * xSize].index + getCon(aSpan, 0);
            newDistance = Math.min(distanceToBoundary[bIndex] + 3, 255);
            if (newDistance < distanceToBoundary[spanIndex]) {
              distanceToBoundary[spanIndex] = newDistance;
            }
          }
        }
      }
    }
  }
  return distanceToBoundary;
};
var erodeWalkableArea = (walkableRadiusVoxels, compactHeightfield) => {
  const distanceToBoundary = computeDistanceToBoundary(compactHeightfield);
  const minBoundaryDistance = walkableRadiusVoxels * 2;
  for (let spanIndex = 0; spanIndex < compactHeightfield.spanCount; ++spanIndex) {
    if (distanceToBoundary[spanIndex] < minBoundaryDistance) {
      compactHeightfield.areas[spanIndex] = NULL_AREA;
    }
  }
};
var erodeAndMarkWalkableAreas = (baseWalkableRadiusVoxels, thresholds, compactHeightfield) => {
  const distanceToBoundary = computeDistanceToBoundary(compactHeightfield);
  const sortedThresholds = [...thresholds].sort((a, b) => a.walkableRadiusVoxels - b.walkableRadiusVoxels);
  const baseMinDistance = baseWalkableRadiusVoxels * 2;
  for (let spanIndex = 0; spanIndex < compactHeightfield.spanCount; ++spanIndex) {
    const distance3 = distanceToBoundary[spanIndex];
    if (distance3 < baseMinDistance) {
      compactHeightfield.areas[spanIndex] = NULL_AREA;
      continue;
    }
    for (const config of sortedThresholds) {
      const minDistance = config.walkableRadiusVoxels * 2;
      if (distance3 < minDistance) {
        compactHeightfield.areas[spanIndex] = config.areaId;
        break;
      }
    }
  }
};
var markBoxArea = (bounds, areaId, compactHeightfield) => {
  const xSize = compactHeightfield.width;
  const zSize = compactHeightfield.height;
  const zStride = xSize;
  let minX = Math.floor((bounds[0] - compactHeightfield.bounds[0]) / compactHeightfield.cellSize);
  const minY = Math.floor((bounds[1] - compactHeightfield.bounds[1]) / compactHeightfield.cellHeight);
  let minZ = Math.floor((bounds[2] - compactHeightfield.bounds[2]) / compactHeightfield.cellSize);
  let maxX = Math.floor((bounds[3] - compactHeightfield.bounds[0]) / compactHeightfield.cellSize);
  const maxY = Math.floor((bounds[4] - compactHeightfield.bounds[1]) / compactHeightfield.cellHeight);
  let maxZ = Math.floor((bounds[5] - compactHeightfield.bounds[2]) / compactHeightfield.cellSize);
  if (maxX < 0)
    return;
  if (minX >= xSize)
    return;
  if (maxZ < 0)
    return;
  if (minZ >= zSize)
    return;
  if (minX < 0)
    minX = 0;
  if (maxX >= xSize)
    maxX = xSize - 1;
  if (minZ < 0)
    minZ = 0;
  if (maxZ >= zSize)
    maxZ = zSize - 1;
  for (let z = minZ; z <= maxZ; ++z) {
    for (let x = minX; x <= maxX; ++x) {
      const cell = compactHeightfield.cells[x + z * zStride];
      const maxSpanIndex = cell.index + cell.count;
      for (let spanIndex = cell.index; spanIndex < maxSpanIndex; ++spanIndex) {
        const span = compactHeightfield.spans[spanIndex];
        if (span.y < minY || span.y > maxY) {
          continue;
        }
        if (compactHeightfield.areas[spanIndex] === NULL_AREA) {
          continue;
        }
        compactHeightfield.areas[spanIndex] = areaId;
      }
    }
  }
};
var markRotatedBoxArea = (center2, halfExtents, angleRadians, areaId, compactHeightfield) => {
  const xSize = compactHeightfield.width;
  const zSize = compactHeightfield.height;
  const zStride = xSize;
  const cosAngle = Math.cos(angleRadians);
  const sinAngle = Math.sin(angleRadians);
  const hx = halfExtents[0];
  const hz = halfExtents[2];
  let worldX = center2[0] + cosAngle * -hx - sinAngle * -hz;
  let worldZ = center2[2] + sinAngle * -hx + cosAngle * -hz;
  let minWorldX = worldX;
  let maxWorldX = worldX;
  let minWorldZ = worldZ;
  let maxWorldZ = worldZ;
  worldX = center2[0] + cosAngle * hx - sinAngle * -hz;
  worldZ = center2[2] + sinAngle * hx + cosAngle * -hz;
  minWorldX = Math.min(minWorldX, worldX);
  maxWorldX = Math.max(maxWorldX, worldX);
  minWorldZ = Math.min(minWorldZ, worldZ);
  maxWorldZ = Math.max(maxWorldZ, worldZ);
  worldX = center2[0] + cosAngle * hx - sinAngle * hz;
  worldZ = center2[2] + sinAngle * hx + cosAngle * hz;
  minWorldX = Math.min(minWorldX, worldX);
  maxWorldX = Math.max(maxWorldX, worldX);
  minWorldZ = Math.min(minWorldZ, worldZ);
  maxWorldZ = Math.max(maxWorldZ, worldZ);
  worldX = center2[0] + cosAngle * -hx - sinAngle * hz;
  worldZ = center2[2] + sinAngle * -hx + cosAngle * hz;
  minWorldX = Math.min(minWorldX, worldX);
  maxWorldX = Math.max(maxWorldX, worldX);
  minWorldZ = Math.min(minWorldZ, worldZ);
  maxWorldZ = Math.max(maxWorldZ, worldZ);
  const minWorldY = center2[1] - halfExtents[1];
  const maxWorldY = center2[1] + halfExtents[1];
  let minX = Math.floor((minWorldX - compactHeightfield.bounds[0]) / compactHeightfield.cellSize);
  const minY = Math.floor((minWorldY - compactHeightfield.bounds[1]) / compactHeightfield.cellHeight);
  let minZ = Math.floor((minWorldZ - compactHeightfield.bounds[2]) / compactHeightfield.cellSize);
  let maxX = Math.floor((maxWorldX - compactHeightfield.bounds[0]) / compactHeightfield.cellSize);
  const maxY = Math.floor((maxWorldY - compactHeightfield.bounds[1]) / compactHeightfield.cellHeight);
  let maxZ = Math.floor((maxWorldZ - compactHeightfield.bounds[2]) / compactHeightfield.cellSize);
  if (maxX < 0)
    return;
  if (minX >= xSize)
    return;
  if (maxZ < 0)
    return;
  if (minZ >= zSize)
    return;
  if (minX < 0)
    minX = 0;
  if (maxX >= xSize)
    maxX = xSize - 1;
  if (minZ < 0)
    minZ = 0;
  if (maxZ >= zSize)
    maxZ = zSize - 1;
  for (let z = minZ; z <= maxZ; ++z) {
    for (let x = minX; x <= maxX; ++x) {
      const cellWorldX = compactHeightfield.bounds[0] + (x + 0.5) * compactHeightfield.cellSize;
      const cellWorldZ = compactHeightfield.bounds[2] + (z + 0.5) * compactHeightfield.cellSize;
      const dx = cellWorldX - center2[0];
      const dz = cellWorldZ - center2[2];
      const localX = cosAngle * dx - sinAngle * dz;
      const localZ = sinAngle * dx + cosAngle * dz;
      if (Math.abs(localX) > halfExtents[0] || Math.abs(localZ) > halfExtents[2]) {
        continue;
      }
      const cell = compactHeightfield.cells[x + z * zStride];
      const maxSpanIndex = cell.index + cell.count;
      for (let spanIndex = cell.index; spanIndex < maxSpanIndex; ++spanIndex) {
        const span = compactHeightfield.spans[spanIndex];
        if (span.y < minY || span.y > maxY) {
          continue;
        }
        if (compactHeightfield.areas[spanIndex] === NULL_AREA) {
          continue;
        }
        compactHeightfield.areas[spanIndex] = areaId;
      }
    }
  }
};
var _markConvexPolyArea_point = vec3_exports.create();
var markConvexPolyArea = (verts, minY, maxY, areaId, compactHeightfield) => {
  const xSize = compactHeightfield.width;
  const zSize = compactHeightfield.height;
  const zStride = xSize;
  const bmin = [verts[0], minY, verts[2]];
  const bmax = [verts[0], maxY, verts[2]];
  const numVerts = verts.length / 3;
  for (let i = 1; i < numVerts; ++i) {
    const vertIndex = i * 3;
    bmin[0] = Math.min(bmin[0], verts[vertIndex]);
    bmin[2] = Math.min(bmin[2], verts[vertIndex + 2]);
    bmax[0] = Math.max(bmax[0], verts[vertIndex]);
    bmax[2] = Math.max(bmax[2], verts[vertIndex + 2]);
  }
  let minx = Math.floor((bmin[0] - compactHeightfield.bounds[0]) / compactHeightfield.cellSize);
  const miny = Math.floor((bmin[1] - compactHeightfield.bounds[1]) / compactHeightfield.cellHeight);
  let minz = Math.floor((bmin[2] - compactHeightfield.bounds[2]) / compactHeightfield.cellSize);
  let maxx = Math.floor((bmax[0] - compactHeightfield.bounds[0]) / compactHeightfield.cellSize);
  const maxy = Math.floor((bmax[1] - compactHeightfield.bounds[1]) / compactHeightfield.cellHeight);
  let maxz = Math.floor((bmax[2] - compactHeightfield.bounds[2]) / compactHeightfield.cellSize);
  if (maxx < 0)
    return;
  if (minx >= xSize)
    return;
  if (maxz < 0)
    return;
  if (minz >= zSize)
    return;
  if (minx < 0)
    minx = 0;
  if (maxx >= xSize)
    maxx = xSize - 1;
  if (minz < 0)
    minz = 0;
  if (maxz >= zSize)
    maxz = zSize - 1;
  for (let z = minz; z <= maxz; ++z) {
    for (let x = minx; x <= maxx; ++x) {
      const cell = compactHeightfield.cells[x + z * zStride];
      const maxSpanIndex = cell.index + cell.count;
      for (let spanIndex = cell.index; spanIndex < maxSpanIndex; ++spanIndex) {
        const span = compactHeightfield.spans[spanIndex];
        if (compactHeightfield.areas[spanIndex] === NULL_AREA) {
          continue;
        }
        if (span.y < miny || span.y > maxy) {
          continue;
        }
        const point = vec3_exports.set(_markConvexPolyArea_point, compactHeightfield.bounds[0] + (x + 0.5) * compactHeightfield.cellSize, 0, compactHeightfield.bounds[2] + (z + 0.5) * compactHeightfield.cellSize);
        if (pointInPoly(point, verts, numVerts)) {
          compactHeightfield.areas[spanIndex] = areaId;
        }
      }
    }
  }
};
var markCylinderArea = (position, radius, height, areaId, compactHeightfield) => {
  const xSize = compactHeightfield.width;
  const zSize = compactHeightfield.height;
  const zStride = xSize;
  const cylinderBBMin = [position[0] - radius, position[1], position[2] - radius];
  const cylinderBBMax = [position[0] + radius, position[1] + height, position[2] + radius];
  let minx = Math.floor((cylinderBBMin[0] - compactHeightfield.bounds[0]) / compactHeightfield.cellSize);
  const miny = Math.floor((cylinderBBMin[1] - compactHeightfield.bounds[1]) / compactHeightfield.cellHeight);
  let minz = Math.floor((cylinderBBMin[2] - compactHeightfield.bounds[2]) / compactHeightfield.cellSize);
  let maxx = Math.floor((cylinderBBMax[0] - compactHeightfield.bounds[0]) / compactHeightfield.cellSize);
  const maxy = Math.floor((cylinderBBMax[1] - compactHeightfield.bounds[1]) / compactHeightfield.cellHeight);
  let maxz = Math.floor((cylinderBBMax[2] - compactHeightfield.bounds[2]) / compactHeightfield.cellSize);
  if (maxx < 0 || minx >= xSize || maxz < 0 || minz >= zSize) {
    return;
  }
  if (minx < 0)
    minx = 0;
  if (maxx >= xSize)
    maxx = xSize - 1;
  if (minz < 0)
    minz = 0;
  if (maxz >= zSize)
    maxz = zSize - 1;
  const radiusSq = radius * radius;
  for (let z = minz; z <= maxz; ++z) {
    for (let x = minx; x <= maxx; ++x) {
      const cell = compactHeightfield.cells[x + z * zStride];
      const maxSpanIndex = cell.index + cell.count;
      const cellX = compactHeightfield.bounds[0] + (x + 0.5) * compactHeightfield.cellSize;
      const cellZ = compactHeightfield.bounds[2] + (z + 0.5) * compactHeightfield.cellSize;
      const deltaX = cellX - position[0];
      const deltaZ = cellZ - position[2];
      if (deltaX * deltaX + deltaZ * deltaZ >= radiusSq) {
        continue;
      }
      for (let spanIndex = cell.index; spanIndex < maxSpanIndex; ++spanIndex) {
        const span = compactHeightfield.spans[spanIndex];
        if (compactHeightfield.areas[spanIndex] === NULL_AREA) {
          continue;
        }
        if (span.y >= miny && span.y <= maxy) {
          compactHeightfield.areas[spanIndex] = areaId;
        }
      }
    }
  }
};
var insertSort = (arr, length3) => {
  for (let i = 1; i < length3; ++i) {
    const key = arr[i];
    let j = i - 1;
    while (j >= 0 && arr[j] > key) {
      arr[j + 1] = arr[j];
      j--;
    }
    arr[j + 1] = key;
  }
};
var _neighborAreas = new Array(9);
var medianFilterWalkableArea = (compactHeightfield) => {
  const xSize = compactHeightfield.width;
  const zSize = compactHeightfield.height;
  const zStride = xSize;
  const areas = new Uint8Array(compactHeightfield.spanCount);
  areas.fill(255);
  for (let z = 0; z < zSize; ++z) {
    for (let x = 0; x < xSize; ++x) {
      const cell = compactHeightfield.cells[x + z * zStride];
      const maxSpanIndex = cell.index + cell.count;
      for (let spanIndex = cell.index; spanIndex < maxSpanIndex; ++spanIndex) {
        const span = compactHeightfield.spans[spanIndex];
        if (compactHeightfield.areas[spanIndex] === NULL_AREA) {
          areas[spanIndex] = compactHeightfield.areas[spanIndex];
          continue;
        }
        for (let neighborIndex = 0; neighborIndex < 9; ++neighborIndex) {
          _neighborAreas[neighborIndex] = compactHeightfield.areas[spanIndex];
        }
        for (let dir = 0; dir < 4; ++dir) {
          if (getCon(span, dir) === NOT_CONNECTED) {
            continue;
          }
          const aX = x + DIR_OFFSETS[dir][0];
          const aZ = z + DIR_OFFSETS[dir][1];
          const aIndex = compactHeightfield.cells[aX + aZ * zStride].index + getCon(span, dir);
          if (compactHeightfield.areas[aIndex] !== NULL_AREA) {
            _neighborAreas[dir * 2 + 0] = compactHeightfield.areas[aIndex];
          }
          const aSpan = compactHeightfield.spans[aIndex];
          const dir2 = dir + 1 & 3;
          const neighborConnection2 = getCon(aSpan, dir2);
          if (neighborConnection2 !== NOT_CONNECTED) {
            const bX = aX + DIR_OFFSETS[dir2][0];
            const bZ = aZ + DIR_OFFSETS[dir2][1];
            const bIndex = compactHeightfield.cells[bX + bZ * zStride].index + neighborConnection2;
            if (compactHeightfield.areas[bIndex] !== NULL_AREA) {
              _neighborAreas[dir * 2 + 1] = compactHeightfield.areas[bIndex];
            }
          }
        }
        insertSort(_neighborAreas, 9);
        areas[spanIndex] = _neighborAreas[4];
      }
    }
  }
  for (let i = 0; i < compactHeightfield.spanCount; ++i) {
    compactHeightfield.areas[i] = areas[i];
  }
  return true;
};
var LOG_NB_STACKS = 3;
var NB_STACKS = 1 << LOG_NB_STACKS;
var EXPAND_ITERS = 8;
var calculateDistanceField = (compactHeightfield, distances) => {
  const w = compactHeightfield.width;
  const h = compactHeightfield.height;
  distances.fill(65535);
  for (let y = 0; y < h; ++y) {
    for (let x = 0; x < w; ++x) {
      const cell = compactHeightfield.cells[x + y * w];
      for (let i = cell.index; i < cell.index + cell.count; ++i) {
        const span = compactHeightfield.spans[i];
        const area = compactHeightfield.areas[i];
        let neighborCount = 0;
        for (let dir = 0; dir < 4; ++dir) {
          if (getCon(span, dir) !== NOT_CONNECTED) {
            const ax = x + DIR_OFFSETS[dir][0];
            const ay = y + DIR_OFFSETS[dir][1];
            const ai = compactHeightfield.cells[ax + ay * w].index + getCon(span, dir);
            if (area === compactHeightfield.areas[ai]) {
              neighborCount++;
            }
          }
        }
        if (neighborCount !== 4) {
          distances[i] = 0;
        }
      }
    }
  }
  for (let y = 0; y < h; ++y) {
    for (let x = 0; x < w; ++x) {
      const cell = compactHeightfield.cells[x + y * w];
      for (let i = cell.index; i < cell.index + cell.count; ++i) {
        const span = compactHeightfield.spans[i];
        if (getCon(span, 0) !== NOT_CONNECTED) {
          const ax = x + DIR_OFFSETS[0][0];
          const ay = y + DIR_OFFSETS[0][1];
          const ai = compactHeightfield.cells[ax + ay * w].index + getCon(span, 0);
          const aSpan = compactHeightfield.spans[ai];
          if (distances[ai] + 2 < distances[i]) {
            distances[i] = distances[ai] + 2;
          }
          if (getCon(aSpan, 3) !== NOT_CONNECTED) {
            const aax = ax + DIR_OFFSETS[3][0];
            const aay = ay + DIR_OFFSETS[3][1];
            const aai = compactHeightfield.cells[aax + aay * w].index + getCon(aSpan, 3);
            if (distances[aai] + 3 < distances[i]) {
              distances[i] = distances[aai] + 3;
            }
          }
        }
        if (getCon(span, 3) !== NOT_CONNECTED) {
          const ax = x + DIR_OFFSETS[3][0];
          const ay = y + DIR_OFFSETS[3][1];
          const ai = compactHeightfield.cells[ax + ay * w].index + getCon(span, 3);
          const aSpan = compactHeightfield.spans[ai];
          if (distances[ai] + 2 < distances[i]) {
            distances[i] = distances[ai] + 2;
          }
          if (getCon(aSpan, 2) !== NOT_CONNECTED) {
            const aax = ax + DIR_OFFSETS[2][0];
            const aay = ay + DIR_OFFSETS[2][1];
            const aai = compactHeightfield.cells[aax + aay * w].index + getCon(aSpan, 2);
            if (distances[aai] + 3 < distances[i]) {
              distances[i] = distances[aai] + 3;
            }
          }
        }
      }
    }
  }
  for (let y = h - 1; y >= 0; --y) {
    for (let x = w - 1; x >= 0; --x) {
      const cell = compactHeightfield.cells[x + y * w];
      for (let i = cell.index; i < cell.index + cell.count; ++i) {
        const span = compactHeightfield.spans[i];
        if (getCon(span, 2) !== NOT_CONNECTED) {
          const ax = x + DIR_OFFSETS[2][0];
          const ay = y + DIR_OFFSETS[2][1];
          const ai = compactHeightfield.cells[ax + ay * w].index + getCon(span, 2);
          const aSpan = compactHeightfield.spans[ai];
          if (distances[ai] + 2 < distances[i]) {
            distances[i] = distances[ai] + 2;
          }
          if (getCon(aSpan, 1) !== NOT_CONNECTED) {
            const aax = ax + DIR_OFFSETS[1][0];
            const aay = ay + DIR_OFFSETS[1][1];
            const aai = compactHeightfield.cells[aax + aay * w].index + getCon(aSpan, 1);
            if (distances[aai] + 3 < distances[i]) {
              distances[i] = distances[aai] + 3;
            }
          }
        }
        if (getCon(span, 1) !== NOT_CONNECTED) {
          const ax = x + DIR_OFFSETS[1][0];
          const ay = y + DIR_OFFSETS[1][1];
          const ai = compactHeightfield.cells[ax + ay * w].index + getCon(span, 1);
          const aSpan = compactHeightfield.spans[ai];
          if (distances[ai] + 2 < distances[i]) {
            distances[i] = distances[ai] + 2;
          }
          if (getCon(aSpan, 0) !== NOT_CONNECTED) {
            const aax = ax + DIR_OFFSETS[0][0];
            const aay = ay + DIR_OFFSETS[0][1];
            const aai = compactHeightfield.cells[aax + aay * w].index + getCon(aSpan, 0);
            if (distances[aai] + 3 < distances[i]) {
              distances[i] = distances[aai] + 3;
            }
          }
        }
      }
    }
  }
  let maxDist = 0;
  for (let i = 0; i < compactHeightfield.spanCount; ++i) {
    maxDist = Math.max(distances[i], maxDist);
  }
  return maxDist;
};
var boxBlur = (compactHeightfield, threshold, srcDistances, dstDistances) => {
  const w = compactHeightfield.width;
  const h = compactHeightfield.height;
  const scaledThreshold = threshold * 2;
  for (let y = 0; y < h; ++y) {
    for (let x = 0; x < w; ++x) {
      const cell = compactHeightfield.cells[x + y * w];
      for (let i = cell.index; i < cell.index + cell.count; ++i) {
        const span = compactHeightfield.spans[i];
        const cd = srcDistances[i];
        if (cd <= scaledThreshold) {
          dstDistances[i] = cd;
          continue;
        }
        let d = cd;
        for (let dir = 0; dir < 4; ++dir) {
          if (getCon(span, dir) !== NOT_CONNECTED) {
            const ax = x + DIR_OFFSETS[dir][0];
            const ay = y + DIR_OFFSETS[dir][1];
            const ai = compactHeightfield.cells[ax + ay * w].index + getCon(span, dir);
            d += srcDistances[ai];
            const aSpan = compactHeightfield.spans[ai];
            const dir2 = dir + 1 & 3;
            if (getCon(aSpan, dir2) !== NOT_CONNECTED) {
              const ax2 = ax + DIR_OFFSETS[dir2][0];
              const ay2 = ay + DIR_OFFSETS[dir2][1];
              const ai2 = compactHeightfield.cells[ax2 + ay2 * w].index + getCon(aSpan, dir2);
              d += srcDistances[ai2];
            } else {
              d += cd;
            }
          } else {
            d += cd * 2;
          }
        }
        dstDistances[i] = Math.floor((d + 5) / 9);
      }
    }
  }
};
var buildDistanceField = (compactHeightfield) => {
  const tempDistances = new Array(compactHeightfield.spanCount).fill(0);
  const maxDist = calculateDistanceField(compactHeightfield, compactHeightfield.distances);
  compactHeightfield.maxDistance = maxDist;
  boxBlur(compactHeightfield, 1, compactHeightfield.distances, tempDistances);
  for (let i = 0; i < compactHeightfield.spanCount; i++) {
    compactHeightfield.distances[i] = tempDistances[i];
  }
};
var buildRegions = (ctx, compactHeightfield, borderSize, minRegionArea, mergeRegionArea) => {
  const w = compactHeightfield.width;
  const h = compactHeightfield.height;
  const srcReg = new Array(compactHeightfield.spanCount).fill(0);
  const srcDist = new Array(compactHeightfield.spanCount).fill(0);
  let regionId = 1;
  let level = compactHeightfield.maxDistance + 1 & -2;
  const lvlStacks = [];
  for (let i = 0; i < NB_STACKS; i++) {
    lvlStacks[i] = [];
  }
  const stack = [];
  if (borderSize > 0) {
    const bw = Math.min(w, borderSize);
    const bh = Math.min(h, borderSize);
    paintRectRegion(0, bw, 0, h, regionId | BORDER_REG, compactHeightfield, srcReg);
    regionId++;
    paintRectRegion(w - bw, w, 0, h, regionId | BORDER_REG, compactHeightfield, srcReg);
    regionId++;
    paintRectRegion(0, w, 0, bh, regionId | BORDER_REG, compactHeightfield, srcReg);
    regionId++;
    paintRectRegion(0, w, h - bh, h, regionId | BORDER_REG, compactHeightfield, srcReg);
    regionId++;
  }
  compactHeightfield.borderSize = borderSize;
  let sId = -1;
  while (level > 0) {
    level = level >= 2 ? level - 2 : 0;
    sId = sId + 1 & NB_STACKS - 1;
    if (sId === 0) {
      sortCellsByLevel(level, compactHeightfield, srcReg, NB_STACKS, lvlStacks, 1);
    } else {
      appendStacks(lvlStacks[sId - 1], lvlStacks[sId], srcReg);
    }
    expandRegions(EXPAND_ITERS, level, compactHeightfield, srcReg, srcDist, lvlStacks[sId], false);
    for (let j = 0; j < lvlStacks[sId].length; j++) {
      const current = lvlStacks[sId][j];
      const x = current.x;
      const y = current.y;
      const i = current.index;
      if (i >= 0 && srcReg[i] === 0) {
        if (floodRegion(x, y, i, level, regionId, compactHeightfield, srcReg, srcDist, stack)) {
          if (regionId === 65535) {
            BuildContext.error(ctx, "Region ID overflow");
            return false;
          }
          regionId++;
        }
      }
    }
  }
  expandRegions(EXPAND_ITERS * 8, 0, compactHeightfield, srcReg, srcDist, stack, true);
  const overlaps = [];
  compactHeightfield.maxRegions = regionId;
  if (!mergeAndFilterRegions(ctx, minRegionArea, mergeRegionArea, compactHeightfield, srcReg, overlaps)) ;
  for (let i = 0; i < compactHeightfield.spanCount; i++) {
    compactHeightfield.spans[i].region = srcReg[i];
  }
  return true;
};
var paintRectRegion = (minx, maxx, miny, maxy, regId, compactHeightfield, srcReg) => {
  const w = compactHeightfield.width;
  for (let y = miny; y < maxy; y++) {
    for (let x = minx; x < maxx; x++) {
      const cell = compactHeightfield.cells[x + y * w];
      for (let i = cell.index; i < cell.index + cell.count; i++) {
        if (compactHeightfield.areas[i] !== NULL_AREA) {
          srcReg[i] = regId;
        }
      }
    }
  }
};
var sortCellsByLevel = (startLevel, compactHeightfield, srcReg, nbStacks, stacks, logLevelsPerStack) => {
  const w = compactHeightfield.width;
  const h = compactHeightfield.height;
  const adjustedStartLevel = startLevel >> logLevelsPerStack;
  for (let j = 0; j < nbStacks; j++) {
    stacks[j].length = 0;
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const cell = compactHeightfield.cells[x + y * w];
      for (let i = cell.index; i < cell.index + cell.count; i++) {
        if (compactHeightfield.areas[i] === NULL_AREA || srcReg[i] !== 0) {
          continue;
        }
        const level = compactHeightfield.distances[i] >> logLevelsPerStack;
        let sId = adjustedStartLevel - level;
        if (sId >= nbStacks) {
          continue;
        }
        if (sId < 0) {
          sId = 0;
        }
        stacks[sId].push({ x, y, index: i });
      }
    }
  }
};
var appendStacks = (srcStack, dstStack, srcReg) => {
  for (let j = 0; j < srcStack.length; j++) {
    const entry = srcStack[j];
    if (entry.index < 0 || srcReg[entry.index] !== 0) {
      continue;
    }
    dstStack.push(entry);
  }
};
var floodRegion = (x, y, i, level, r, compactHeightfield, srcReg, srcDist, stack) => {
  const w = compactHeightfield.width;
  const area = compactHeightfield.areas[i];
  stack.length = 0;
  stack.push({ x, y, index: i });
  srcReg[i] = r;
  srcDist[i] = 0;
  const lev = level >= 2 ? level - 2 : 0;
  let count = 0;
  while (stack.length > 0) {
    const current = stack.pop();
    const cx = current.x;
    const cy = current.y;
    const ci = current.index;
    const span = compactHeightfield.spans[ci];
    let ar = 0;
    for (let dir = 0; dir < 4; dir++) {
      if (getCon(span, dir) !== NOT_CONNECTED) {
        const ax = cx + DIR_OFFSETS[dir][0];
        const ay = cy + DIR_OFFSETS[dir][1];
        const ai = compactHeightfield.cells[ax + ay * w].index + getCon(span, dir);
        if (compactHeightfield.areas[ai] !== area) {
          continue;
        }
        const nr = srcReg[ai];
        if (nr & BORDER_REG) {
          continue;
        }
        if (nr !== 0 && nr !== r) {
          ar = nr;
          break;
        }
        const aSpan = compactHeightfield.spans[ai];
        const dir2 = dir + 1 & 3;
        if (getCon(aSpan, dir2) !== NOT_CONNECTED) {
          const ax2 = ax + DIR_OFFSETS[dir2][0];
          const ay2 = ay + DIR_OFFSETS[dir2][1];
          const ai2 = compactHeightfield.cells[ax2 + ay2 * w].index + getCon(aSpan, dir2);
          if (compactHeightfield.areas[ai2] !== area) {
            continue;
          }
          const nr2 = srcReg[ai2];
          if (nr2 !== 0 && nr2 !== r) {
            ar = nr2;
            break;
          }
        }
      }
    }
    if (ar !== 0) {
      srcReg[ci] = 0;
      continue;
    }
    count++;
    for (let dir = 0; dir < 4; dir++) {
      if (getCon(span, dir) !== NOT_CONNECTED) {
        const ax = cx + DIR_OFFSETS[dir][0];
        const ay = cy + DIR_OFFSETS[dir][1];
        const ai = compactHeightfield.cells[ax + ay * w].index + getCon(span, dir);
        if (compactHeightfield.areas[ai] !== area) {
          continue;
        }
        if (compactHeightfield.distances[ai] >= lev && srcReg[ai] === 0) {
          srcReg[ai] = r;
          srcDist[ai] = 0;
          stack.push({ x: ax, y: ay, index: ai });
        }
      }
    }
  }
  return count > 0;
};
var expandRegions = (maxIter, level, compactHeightfield, srcReg, srcDist, stack, fillStack) => {
  const w = compactHeightfield.width;
  const h = compactHeightfield.height;
  if (fillStack) {
    stack.length = 0;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const cell = compactHeightfield.cells[x + y * w];
        for (let i = cell.index; i < cell.index + cell.count; i++) {
          if (compactHeightfield.distances[i] >= level && srcReg[i] === 0 && compactHeightfield.areas[i] !== NULL_AREA) {
            stack.push({ x, y, index: i });
          }
        }
      }
    }
  } else {
    for (let j = 0; j < stack.length; j++) {
      const i = stack[j].index;
      if (srcReg[i] !== 0) {
        stack[j].index = -1;
      }
    }
  }
  const dirtyEntries = [];
  let iter = 0;
  while (stack.length > 0) {
    let failed = 0;
    dirtyEntries.length = 0;
    for (let j = 0; j < stack.length; j++) {
      const x = stack[j].x;
      const y = stack[j].y;
      const i = stack[j].index;
      if (i < 0) {
        failed++;
        continue;
      }
      let r = srcReg[i];
      let d2 = 65535;
      const area = compactHeightfield.areas[i];
      const span = compactHeightfield.spans[i];
      for (let dir = 0; dir < 4; dir++) {
        if (getCon(span, dir) === NOT_CONNECTED)
          continue;
        const ax = x + DIR_OFFSETS[dir][0];
        const ay = y + DIR_OFFSETS[dir][1];
        const ai = compactHeightfield.cells[ax + ay * w].index + getCon(span, dir);
        if (compactHeightfield.areas[ai] !== area)
          continue;
        if (srcReg[ai] > 0 && (srcReg[ai] & BORDER_REG) === 0) {
          if (srcDist[ai] + 2 < d2) {
            r = srcReg[ai];
            d2 = srcDist[ai] + 2;
          }
        }
      }
      if (r) {
        stack[j].index = -1;
        dirtyEntries.push({ index: i, region: r, distance2: d2 });
      } else {
        failed++;
      }
    }
    for (let i = 0; i < dirtyEntries.length; i++) {
      const entry = dirtyEntries[i];
      srcReg[entry.index] = entry.region;
      srcDist[entry.index] = entry.distance2;
    }
    if (failed === stack.length) {
      break;
    }
    if (level > 0) {
      iter++;
      if (iter >= maxIter) {
        break;
      }
    }
  }
};
var mergeAndFilterRegions = (ctx, minRegionArea, mergeRegionSize, compactHeightfield, srcReg, overlaps) => {
  const w = compactHeightfield.width;
  const h = compactHeightfield.height;
  const nreg = compactHeightfield.maxRegions + 1;
  const regions = [];
  for (let i = 0; i < nreg; i++) {
    regions.push({
      spanCount: 0,
      id: i,
      areaType: 0,
      remap: false,
      visited: false,
      overlap: false,
      connectsToBorder: false,
      ymin: 65535,
      ymax: 0,
      connections: [],
      floors: []
    });
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const cell = compactHeightfield.cells[x + y * w];
      for (let i = cell.index; i < cell.index + cell.count; i++) {
        const r = srcReg[i];
        if (r === 0 || r >= nreg)
          continue;
        const reg = regions[r];
        reg.spanCount++;
        for (let j = cell.index; j < cell.index + cell.count; j++) {
          if (i === j)
            continue;
          const floorId = srcReg[j];
          if (floorId === 0 || floorId >= nreg)
            continue;
          if (floorId === r) {
            reg.overlap = true;
          }
          addUniqueFloorRegion(reg, floorId);
        }
        if (reg.connections.length > 0)
          continue;
        reg.areaType = compactHeightfield.areas[i];
        let ndir = -1;
        for (let dir = 0; dir < 4; dir++) {
          if (isSolidEdge(compactHeightfield, srcReg, x, y, i, dir)) {
            ndir = dir;
            break;
          }
        }
        if (ndir !== -1) {
          walkContour$1(ctx, x, y, i, ndir, compactHeightfield, srcReg, reg.connections);
        }
      }
    }
  }
  const stack = [];
  const trace = [];
  for (let i = 0; i < nreg; i++) {
    const reg = regions[i];
    if (reg.id === 0 || reg.id & BORDER_REG)
      continue;
    if (reg.spanCount === 0)
      continue;
    if (reg.visited)
      continue;
    let connectsToBorder = false;
    let spanCount = 0;
    stack.length = 0;
    trace.length = 0;
    reg.visited = true;
    stack.push(i);
    while (stack.length > 0) {
      const ri = stack.pop();
      const creg = regions[ri];
      spanCount += creg.spanCount;
      trace.push(ri);
      for (let j = 0; j < creg.connections.length; j++) {
        if (creg.connections[j] & BORDER_REG) {
          connectsToBorder = true;
          continue;
        }
        const neireg = regions[creg.connections[j]];
        if (neireg.visited)
          continue;
        if (neireg.id === 0 || neireg.id & BORDER_REG)
          continue;
        stack.push(neireg.id);
        neireg.visited = true;
      }
    }
    if (spanCount < minRegionArea && !connectsToBorder) {
      for (let j = 0; j < trace.length; j++) {
        regions[trace[j]].spanCount = 0;
        regions[trace[j]].id = 0;
      }
    }
  }
  let mergeCount = 0;
  do {
    mergeCount = 0;
    for (let i = 0; i < nreg; i++) {
      const reg = regions[i];
      if (reg.id === 0 || reg.id & BORDER_REG)
        continue;
      if (reg.overlap)
        continue;
      if (reg.spanCount === 0)
        continue;
      if (reg.spanCount > mergeRegionSize && isRegionConnectedToBorder(reg)) {
        continue;
      }
      let smallest = 268435455;
      let mergeId = reg.id;
      for (let j = 0; j < reg.connections.length; j++) {
        if (reg.connections[j] & BORDER_REG)
          continue;
        const mreg = regions[reg.connections[j]];
        if (mreg.id === 0 || mreg.id & BORDER_REG || mreg.overlap)
          continue;
        if (mreg.spanCount < smallest && canMergeWithRegion(reg, mreg) && canMergeWithRegion(mreg, reg)) {
          smallest = mreg.spanCount;
          mergeId = mreg.id;
        }
      }
      if (mergeId !== reg.id) {
        const oldId = reg.id;
        const target = regions[mergeId];
        if (mergeRegions(target, reg)) {
          for (let j = 0; j < nreg; j++) {
            if (regions[j].id === 0 || regions[j].id & BORDER_REG)
              continue;
            if (regions[j].id === oldId) {
              regions[j].id = mergeId;
            }
            replaceNeighbor(regions[j], oldId, mergeId);
          }
          mergeCount++;
        }
      }
    }
  } while (mergeCount > 0);
  for (let i = 0; i < nreg; i++) {
    regions[i].remap = false;
    if (regions[i].id === 0)
      continue;
    if (regions[i].id & BORDER_REG)
      continue;
    regions[i].remap = true;
  }
  let regIdGen = 0;
  for (let i = 0; i < nreg; i++) {
    if (!regions[i].remap)
      continue;
    const oldId = regions[i].id;
    const newId = ++regIdGen;
    for (let j = i; j < nreg; j++) {
      if (regions[j].id === oldId) {
        regions[j].id = newId;
        regions[j].remap = false;
      }
    }
  }
  compactHeightfield.maxRegions = regIdGen;
  for (let i = 0; i < compactHeightfield.spanCount; i++) {
    if ((srcReg[i] & BORDER_REG) === 0) {
      srcReg[i] = regions[srcReg[i]].id;
    }
  }
  for (let i = 0; i < nreg; i++) {
    if (regions[i].overlap) {
      overlaps.push(regions[i].id);
    }
  }
  return true;
};
var addUniqueFloorRegion = (reg, n) => {
  for (let i = 0; i < reg.floors.length; i++) {
    if (reg.floors[i] === n)
      return;
  }
  reg.floors.push(n);
};
var isRegionConnectedToBorder = (reg) => {
  for (let i = 0; i < reg.connections.length; i++) {
    if (reg.connections[i] === 0)
      return true;
  }
  return false;
};
var canMergeWithRegion = (rega, regb) => {
  if (rega.areaType !== regb.areaType)
    return false;
  let n = 0;
  for (let i = 0; i < rega.connections.length; i++) {
    if (rega.connections[i] === regb.id)
      n++;
  }
  if (n > 1)
    return false;
  for (let i = 0; i < rega.floors.length; i++) {
    if (rega.floors[i] === regb.id)
      return false;
  }
  return true;
};
var mergeRegions = (rega, regb) => {
  const aid = rega.id;
  const bid = regb.id;
  const acon = Array.from(rega.connections);
  const bcon = regb.connections;
  let insa = -1;
  for (let i = 0; i < acon.length; i++) {
    if (acon[i] === bid) {
      insa = i;
      break;
    }
  }
  if (insa === -1)
    return false;
  let insb = -1;
  for (let i = 0; i < bcon.length; i++) {
    if (bcon[i] === aid) {
      insb = i;
      break;
    }
  }
  if (insb === -1)
    return false;
  rega.connections = [];
  for (let i = 0; i < acon.length - 1; i++) {
    rega.connections.push(acon[(insa + 1 + i) % acon.length]);
  }
  for (let i = 0; i < bcon.length - 1; i++) {
    rega.connections.push(bcon[(insb + 1 + i) % bcon.length]);
  }
  removeAdjacentNeighbors(rega);
  for (let j = 0; j < regb.floors.length; j++) {
    addUniqueFloorRegion(rega, regb.floors[j]);
  }
  rega.spanCount += regb.spanCount;
  regb.spanCount = 0;
  regb.connections = [];
  return true;
};
var removeAdjacentNeighbors = (reg) => {
  for (let i = 0; i < reg.connections.length && reg.connections.length > 1; ) {
    const ni = (i + 1) % reg.connections.length;
    if (reg.connections[i] === reg.connections[ni]) {
      for (let j = i; j < reg.connections.length - 1; j++) {
        reg.connections[j] = reg.connections[j + 1];
      }
      reg.connections.pop();
    } else {
      i++;
    }
  }
};
var replaceNeighbor = (reg, oldId, newId) => {
  let neiChanged = false;
  for (let i = 0; i < reg.connections.length; i++) {
    if (reg.connections[i] === oldId) {
      reg.connections[i] = newId;
      neiChanged = true;
    }
  }
  for (let i = 0; i < reg.floors.length; i++) {
    if (reg.floors[i] === oldId) {
      reg.floors[i] = newId;
    }
  }
  if (neiChanged) {
    removeAdjacentNeighbors(reg);
  }
};
var isSolidEdge = (compactHeightfield, srcReg, x, y, i, dir) => {
  const span = compactHeightfield.spans[i];
  let r = 0;
  if (getCon(span, dir) !== NOT_CONNECTED) {
    const ax = x + DIR_OFFSETS[dir][0];
    const ay = y + DIR_OFFSETS[dir][1];
    const ai = compactHeightfield.cells[ax + ay * compactHeightfield.width].index + getCon(span, dir);
    r = srcReg[ai];
  }
  if (r === srcReg[i])
    return false;
  return true;
};
var walkContour$1 = (ctx, x, y, i, dir, compactHeightfield, srcReg, cont) => {
  const startDir = dir;
  const starti = i;
  const ss = compactHeightfield.spans[i];
  let curReg = 0;
  if (getCon(ss, dir) !== NOT_CONNECTED) {
    const ax = x + DIR_OFFSETS[dir][0];
    const ay = y + DIR_OFFSETS[dir][1];
    const ai = compactHeightfield.cells[ax + ay * compactHeightfield.width].index + getCon(ss, dir);
    curReg = srcReg[ai];
  }
  cont.push(curReg);
  let iter = 0;
  let currentX = x;
  let currentY = y;
  let currentI = i;
  let currentDir = dir;
  while (++iter < 4e4) {
    const s = compactHeightfield.spans[currentI];
    if (isSolidEdge(compactHeightfield, srcReg, currentX, currentY, currentI, currentDir)) {
      let r = 0;
      if (getCon(s, currentDir) !== NOT_CONNECTED) {
        const ax = currentX + DIR_OFFSETS[currentDir][0];
        const ay = currentY + DIR_OFFSETS[currentDir][1];
        const ai = compactHeightfield.cells[ax + ay * compactHeightfield.width].index + getCon(s, currentDir);
        r = srcReg[ai];
      }
      if (r !== curReg) {
        curReg = r;
        cont.push(curReg);
      }
      currentDir = currentDir + 1 & 3;
    } else {
      let ni = -1;
      const nx = currentX + DIR_OFFSETS[currentDir][0];
      const ny = currentY + DIR_OFFSETS[currentDir][1];
      if (getCon(s, currentDir) !== NOT_CONNECTED) {
        const nc = compactHeightfield.cells[nx + ny * compactHeightfield.width];
        ni = nc.index + getCon(s, currentDir);
      }
      if (ni === -1) {
        BuildContext.warn(ctx, `walkContour: encountered unexpected disconnected neighbour at (${currentX}, ${currentY})`);
        return;
      }
      currentX = nx;
      currentY = ny;
      currentI = ni;
      currentDir = currentDir + 3 & 3;
    }
    if (starti === currentI && startDir === currentDir) {
      break;
    }
  }
  if (cont.length > 1) {
    for (let j = 0; j < cont.length; ) {
      const nj = (j + 1) % cont.length;
      if (cont[j] === cont[nj]) {
        for (let k = j; k < cont.length - 1; k++) {
          cont[k] = cont[k + 1];
        }
        cont.pop();
      } else {
        j++;
      }
    }
  }
};
var NULL_NEI = 65535;
var buildRegionsMonotone = (ctx, compactHeightfield, borderSize, minRegionArea, mergeRegionArea) => {
  const w = compactHeightfield.width;
  const h = compactHeightfield.height;
  let id = 1;
  const srcReg = new Array(compactHeightfield.spanCount).fill(0);
  const nsweeps = Math.max(compactHeightfield.width, compactHeightfield.height);
  const sweeps = new Array(nsweeps);
  for (let i = 0; i < nsweeps; i++) {
    sweeps[i] = { rid: 0, id: 0, ns: 0, nei: 0 };
  }
  if (borderSize > 0) {
    const bw = Math.min(w, borderSize);
    const bh = Math.min(h, borderSize);
    paintRectRegion(0, bw, 0, h, id | BORDER_REG, compactHeightfield, srcReg);
    id++;
    paintRectRegion(w - bw, w, 0, h, id | BORDER_REG, compactHeightfield, srcReg);
    id++;
    paintRectRegion(0, w, 0, bh, id | BORDER_REG, compactHeightfield, srcReg);
    id++;
    paintRectRegion(0, w, h - bh, h, id | BORDER_REG, compactHeightfield, srcReg);
    id++;
  }
  compactHeightfield.borderSize = borderSize;
  const prev2 = new Array(256);
  for (let y = borderSize; y < h - borderSize; y++) {
    if (prev2.length < id + 1) {
      prev2.length = id + 1;
    }
    prev2.fill(0, 0, id);
    let rid = 1;
    for (let x = borderSize; x < w - borderSize; x++) {
      const cell = compactHeightfield.cells[x + y * w];
      for (let i = cell.index; i < cell.index + cell.count; i++) {
        const span = compactHeightfield.spans[i];
        if (compactHeightfield.areas[i] === NULL_AREA)
          continue;
        let previd = 0;
        if (getCon(span, 0) !== NOT_CONNECTED) {
          const ax = x + DIR_OFFSETS[0][0];
          const ay = y + DIR_OFFSETS[0][1];
          const ai = compactHeightfield.cells[ax + ay * w].index + getCon(span, 0);
          if ((srcReg[ai] & BORDER_REG) === 0 && compactHeightfield.areas[i] === compactHeightfield.areas[ai]) {
            previd = srcReg[ai];
          }
        }
        if (!previd) {
          previd = rid++;
          sweeps[previd].rid = previd;
          sweeps[previd].ns = 0;
          sweeps[previd].nei = 0;
        }
        if (getCon(span, 3) !== NOT_CONNECTED) {
          const ax = x + DIR_OFFSETS[3][0];
          const ay = y + DIR_OFFSETS[3][1];
          const ai = compactHeightfield.cells[ax + ay * w].index + getCon(span, 3);
          if (srcReg[ai] && (srcReg[ai] & BORDER_REG) === 0 && compactHeightfield.areas[i] === compactHeightfield.areas[ai]) {
            const nr = srcReg[ai];
            if (!sweeps[previd].nei || sweeps[previd].nei === nr) {
              sweeps[previd].nei = nr;
              sweeps[previd].ns++;
              prev2[nr]++;
            } else {
              sweeps[previd].nei = NULL_NEI;
            }
          }
        }
        srcReg[i] = previd;
      }
    }
    for (let i = 1; i < rid; i++) {
      if (sweeps[i].nei !== NULL_NEI && sweeps[i].nei !== 0 && prev2[sweeps[i].nei] === sweeps[i].ns) {
        sweeps[i].id = sweeps[i].nei;
      } else {
        sweeps[i].id = id++;
      }
    }
    for (let x = borderSize; x < w - borderSize; x++) {
      const cell = compactHeightfield.cells[x + y * w];
      for (let i = cell.index; i < cell.index + cell.count; i++) {
        if (srcReg[i] > 0 && srcReg[i] < rid) {
          srcReg[i] = sweeps[srcReg[i]].id;
        }
      }
    }
  }
  const overlaps = [];
  compactHeightfield.maxRegions = id;
  if (!mergeAndFilterRegions(ctx, minRegionArea, mergeRegionArea, compactHeightfield, srcReg, overlaps)) ;
  for (let i = 0; i < compactHeightfield.spanCount; i++) {
    compactHeightfield.spans[i].region = srcReg[i];
  }
  return true;
};
var addUniqueConnection = (reg, n) => {
  for (let i = 0; i < reg.connections.length; i++) {
    if (reg.connections[i] === n)
      return;
  }
  reg.connections.push(n);
};
var mergeAndFilterLayerRegions = (minRegionArea, compactHeightfield, srcReg, maxRegionId) => {
  const w = compactHeightfield.width;
  const h = compactHeightfield.height;
  const nreg = maxRegionId.value + 1;
  const regions = [];
  for (let i = 0; i < nreg; i++) {
    regions.push({
      spanCount: 0,
      id: i,
      areaType: 0,
      remap: false,
      visited: false,
      overlap: false,
      connectsToBorder: false,
      ymin: 65535,
      ymax: 0,
      connections: [],
      floors: []
    });
  }
  const lregs = [];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const cell = compactHeightfield.cells[x + y * w];
      lregs.length = 0;
      for (let i = cell.index; i < cell.index + cell.count; i++) {
        const span = compactHeightfield.spans[i];
        const area = compactHeightfield.areas[i];
        const ri = srcReg[i];
        if (ri === 0 || ri >= nreg)
          continue;
        const reg = regions[ri];
        reg.spanCount++;
        reg.areaType = area;
        reg.ymin = Math.min(reg.ymin, span.y);
        reg.ymax = Math.max(reg.ymax, span.y);
        lregs.push(ri);
        for (let dir = 0; dir < 4; dir++) {
          if (getCon(span, dir) !== NOT_CONNECTED) {
            const ax = x + DIR_OFFSETS[dir][0];
            const ay = y + DIR_OFFSETS[dir][1];
            const ai = compactHeightfield.cells[ax + ay * w].index + getCon(span, dir);
            const rai = srcReg[ai];
            if (rai > 0 && rai < nreg && rai !== ri) {
              addUniqueConnection(reg, rai);
            }
            if (rai & BORDER_REG) {
              reg.connectsToBorder = true;
            }
          }
        }
      }
      for (let i = 0; i < lregs.length - 1; i++) {
        for (let j = i + 1; j < lregs.length; j++) {
          if (lregs[i] !== lregs[j]) {
            const ri = regions[lregs[i]];
            const rj = regions[lregs[j]];
            addUniqueFloorRegion(ri, lregs[j]);
            addUniqueFloorRegion(rj, lregs[i]);
          }
        }
      }
    }
  }
  let layerId = 1;
  for (let i = 0; i < nreg; i++) {
    regions[i].id = 0;
  }
  const stack = [];
  for (let i = 1; i < nreg; i++) {
    const root = regions[i];
    if (root.id !== 0)
      continue;
    root.id = layerId;
    stack.length = 0;
    stack.push(i);
    while (stack.length > 0) {
      const regIndex = stack.shift();
      const reg = regions[regIndex];
      const ncons = reg.connections.length;
      for (let j = 0; j < ncons; j++) {
        const nei = reg.connections[j];
        const regn = regions[nei];
        if (regn.id !== 0)
          continue;
        if (reg.areaType !== regn.areaType)
          continue;
        let overlap = false;
        for (let k = 0; k < root.floors.length; k++) {
          if (root.floors[k] === nei) {
            overlap = true;
            break;
          }
        }
        if (overlap)
          continue;
        stack.push(nei);
        regn.id = layerId;
        for (let k = 0; k < regn.floors.length; k++) {
          addUniqueFloorRegion(root, regn.floors[k]);
        }
        root.ymin = Math.min(root.ymin, regn.ymin);
        root.ymax = Math.max(root.ymax, regn.ymax);
        root.spanCount += regn.spanCount;
        regn.spanCount = 0;
        root.connectsToBorder = root.connectsToBorder || regn.connectsToBorder;
      }
    }
    layerId++;
  }
  for (let i = 0; i < nreg; i++) {
    if (regions[i].spanCount > 0 && regions[i].spanCount < minRegionArea && !regions[i].connectsToBorder) {
      const reg = regions[i].id;
      for (let j = 0; j < nreg; j++) {
        if (regions[j].id === reg) {
          regions[j].id = 0;
        }
      }
    }
  }
  for (let i = 0; i < nreg; i++) {
    regions[i].remap = false;
    if (regions[i].id === 0)
      continue;
    if (regions[i].id & BORDER_REG)
      continue;
    regions[i].remap = true;
  }
  let regIdGen = 0;
  for (let i = 0; i < nreg; i++) {
    if (!regions[i].remap)
      continue;
    const oldId = regions[i].id;
    const newId = ++regIdGen;
    for (let j = i; j < nreg; j++) {
      if (regions[j].id === oldId) {
        regions[j].id = newId;
        regions[j].remap = false;
      }
    }
  }
  maxRegionId.value = regIdGen;
  for (let i = 0; i < compactHeightfield.spanCount; i++) {
    if ((srcReg[i] & BORDER_REG) === 0) {
      srcReg[i] = regions[srcReg[i]].id;
    }
  }
  return true;
};
var buildLayerRegions = (_ctx, compactHeightfield, borderSize, minRegionArea) => {
  const w = compactHeightfield.width;
  const h = compactHeightfield.height;
  let id = 1;
  const srcReg = new Array(compactHeightfield.spanCount).fill(0);
  const nsweeps = Math.max(compactHeightfield.width, compactHeightfield.height);
  const sweeps = new Array(nsweeps);
  for (let i = 0; i < nsweeps; i++) {
    sweeps[i] = { rid: 0, id: 0, ns: 0, nei: 0 };
  }
  if (borderSize > 0) {
    const bw = Math.min(w, borderSize);
    const bh = Math.min(h, borderSize);
    paintRectRegion(0, bw, 0, h, id | BORDER_REG, compactHeightfield, srcReg);
    id++;
    paintRectRegion(w - bw, w, 0, h, id | BORDER_REG, compactHeightfield, srcReg);
    id++;
    paintRectRegion(0, w, 0, bh, id | BORDER_REG, compactHeightfield, srcReg);
    id++;
    paintRectRegion(0, w, h - bh, h, id | BORDER_REG, compactHeightfield, srcReg);
    id++;
  }
  compactHeightfield.borderSize = borderSize;
  const prev2 = new Array(256);
  for (let y = borderSize; y < h - borderSize; y++) {
    if (prev2.length < id + 1) {
      prev2.length = id + 1;
    }
    prev2.fill(0, 0, id);
    let rid = 1;
    for (let x = borderSize; x < w - borderSize; x++) {
      const cell = compactHeightfield.cells[x + y * w];
      for (let i = cell.index; i < cell.index + cell.count; i++) {
        const span = compactHeightfield.spans[i];
        if (compactHeightfield.areas[i] === NULL_AREA)
          continue;
        let previd = 0;
        if (getCon(span, 0) !== NOT_CONNECTED) {
          const ax = x + DIR_OFFSETS[0][0];
          const ay = y + DIR_OFFSETS[0][1];
          const ai = compactHeightfield.cells[ax + ay * w].index + getCon(span, 0);
          if ((srcReg[ai] & BORDER_REG) === 0 && compactHeightfield.areas[i] === compactHeightfield.areas[ai]) {
            previd = srcReg[ai];
          }
        }
        if (!previd) {
          previd = rid++;
          sweeps[previd].rid = previd;
          sweeps[previd].ns = 0;
          sweeps[previd].nei = 0;
        }
        if (getCon(span, 3) !== NOT_CONNECTED) {
          const ax = x + DIR_OFFSETS[3][0];
          const ay = y + DIR_OFFSETS[3][1];
          const ai = compactHeightfield.cells[ax + ay * w].index + getCon(span, 3);
          if (srcReg[ai] && (srcReg[ai] & BORDER_REG) === 0 && compactHeightfield.areas[i] === compactHeightfield.areas[ai]) {
            const nr = srcReg[ai];
            if (!sweeps[previd].nei || sweeps[previd].nei === nr) {
              sweeps[previd].nei = nr;
              sweeps[previd].ns++;
              prev2[nr]++;
            } else {
              sweeps[previd].nei = NULL_NEI;
            }
          }
        }
        srcReg[i] = previd;
      }
    }
    for (let i = 1; i < rid; i++) {
      if (sweeps[i].nei !== NULL_NEI && sweeps[i].nei !== 0 && prev2[sweeps[i].nei] === sweeps[i].ns) {
        sweeps[i].id = sweeps[i].nei;
      } else {
        sweeps[i].id = id++;
      }
    }
    for (let x = borderSize; x < w - borderSize; x++) {
      const cell = compactHeightfield.cells[x + y * w];
      for (let i = cell.index; i < cell.index + cell.count; i++) {
        if (srcReg[i] > 0 && srcReg[i] < rid) {
          srcReg[i] = sweeps[srcReg[i]].id;
        }
      }
    }
  }
  compactHeightfield.maxRegions = id;
  const maxRegionIdRef = { value: compactHeightfield.maxRegions };
  if (!mergeAndFilterLayerRegions(minRegionArea, compactHeightfield, srcReg, maxRegionIdRef)) ;
  compactHeightfield.maxRegions = maxRegionIdRef.value;
  for (let i = 0; i < compactHeightfield.spanCount; i++) {
    compactHeightfield.spans[i].region = srcReg[i];
  }
  return true;
};
var MAX_CONTOUR_WALK_ITERATIONS = 4e4;
var ContourBuildFlags;
(function(ContourBuildFlags2) {
  ContourBuildFlags2[ContourBuildFlags2["CONTOUR_TESS_WALL_EDGES"] = 1] = "CONTOUR_TESS_WALL_EDGES";
  ContourBuildFlags2[ContourBuildFlags2["CONTOUR_TESS_AREA_EDGES"] = 2] = "CONTOUR_TESS_AREA_EDGES";
})(ContourBuildFlags || (ContourBuildFlags = {}));
var getCornerHeight = (x, y, i, dir, chf, isBorderVertex) => {
  const s = chf.spans[i];
  let ch = s.y;
  const dirp = dir + 1 & 3;
  const regs = new Array(4).fill(0);
  regs[0] = chf.spans[i].region | chf.areas[i] << 16;
  if (getCon(s, dir) !== NOT_CONNECTED) {
    const ax = x + getDirOffsetX(dir);
    const ay = y + getDirOffsetY(dir);
    const ai = chf.cells[ax + ay * chf.width].index + getCon(s, dir);
    const as = chf.spans[ai];
    ch = Math.max(ch, as.y);
    regs[1] = chf.spans[ai].region | chf.areas[ai] << 16;
    if (getCon(as, dirp) !== NOT_CONNECTED) {
      const ax2 = ax + getDirOffsetX(dirp);
      const ay2 = ay + getDirOffsetY(dirp);
      const ai2 = chf.cells[ax2 + ay2 * chf.width].index + getCon(as, dirp);
      const as2 = chf.spans[ai2];
      ch = Math.max(ch, as2.y);
      regs[2] = chf.spans[ai2].region | chf.areas[ai2] << 16;
    }
  }
  if (getCon(s, dirp) !== NOT_CONNECTED) {
    const ax = x + getDirOffsetX(dirp);
    const ay = y + getDirOffsetY(dirp);
    const ai = chf.cells[ax + ay * chf.width].index + getCon(s, dirp);
    const as = chf.spans[ai];
    ch = Math.max(ch, as.y);
    regs[3] = chf.spans[ai].region | chf.areas[ai] << 16;
    if (getCon(as, dir) !== NOT_CONNECTED) {
      const ax2 = ax + getDirOffsetX(dir);
      const ay2 = ay + getDirOffsetY(dir);
      const ai2 = chf.cells[ax2 + ay2 * chf.width].index + getCon(as, dir);
      const as2 = chf.spans[ai2];
      ch = Math.max(ch, as2.y);
      regs[2] = chf.spans[ai2].region | chf.areas[ai2] << 16;
    }
  }
  for (let j = 0; j < 4; ++j) {
    const a = j;
    const b = j + 1 & 3;
    const c = j + 2 & 3;
    const d = j + 3 & 3;
    const twoSameExts = (regs[a] & regs[b] & BORDER_REG) !== 0 && regs[a] === regs[b];
    const twoInts = ((regs[c] | regs[d]) & BORDER_REG) === 0;
    const intsSameArea = regs[c] >> 16 === regs[d] >> 16;
    const noZeros = regs[a] !== 0 && regs[b] !== 0 && regs[c] !== 0 && regs[d] !== 0;
    if (twoSameExts && twoInts && intsSameArea && noZeros) {
      isBorderVertex.value = true;
      break;
    }
  }
  return ch;
};
var walkContour = (ctx, x, y, i, chf, flags, points) => {
  let dir = 0;
  while ((flags[i] & 1 << dir) === 0) {
    dir++;
  }
  const startDir = dir;
  const starti = i;
  const area = chf.areas[i];
  let iter = 0;
  let currentX = x;
  let currentY = y;
  let currentI = i;
  while (++iter < MAX_CONTOUR_WALK_ITERATIONS) {
    if (flags[currentI] & 1 << dir) {
      const isBorderVertex = { value: false };
      let isAreaBorder = false;
      let px = currentX;
      const py = getCornerHeight(currentX, currentY, currentI, dir, chf, isBorderVertex);
      let pz = currentY;
      switch (dir) {
        case 0:
          pz++;
          break;
        case 1:
          px++;
          pz++;
          break;
        case 2:
          px++;
          break;
      }
      let r = 0;
      const s = chf.spans[currentI];
      if (getCon(s, dir) !== NOT_CONNECTED) {
        const ax = currentX + getDirOffsetX(dir);
        const ay = currentY + getDirOffsetY(dir);
        const ai = chf.cells[ax + ay * chf.width].index + getCon(s, dir);
        r = chf.spans[ai].region;
        if (area !== chf.areas[ai]) {
          isAreaBorder = true;
        }
      }
      if (isBorderVertex.value) {
        r |= BORDER_VERTEX;
      }
      if (isAreaBorder) {
        r |= AREA_BORDER;
      }
      points.push(px);
      points.push(py);
      points.push(pz);
      points.push(r);
      flags[currentI] &= ~(1 << dir);
      dir = dir + 1 & 3;
    } else {
      let ni = -1;
      const nx = currentX + getDirOffsetX(dir);
      const ny = currentY + getDirOffsetY(dir);
      const s = chf.spans[currentI];
      if (getCon(s, dir) !== NOT_CONNECTED) {
        const nc = chf.cells[nx + ny * chf.width];
        ni = nc.index + getCon(s, dir);
      }
      if (ni === -1) {
        BuildContext.warn(ctx, `walkContour: encountered unexpected disconnected neighbour at (${currentX}, ${currentY})`);
        return;
      }
      currentX = nx;
      currentY = ny;
      currentI = ni;
      dir = dir + 3 & 3;
    }
    if (starti === currentI && startDir === dir) {
      break;
    }
  }
};
var distancePtSeg = (x, z, px, pz, qx, qz) => {
  const pqx = qx - px;
  const pqz = qz - pz;
  const dx = x - px;
  const dz = z - pz;
  const d = pqx * pqx + pqz * pqz;
  let t = pqx * dx + pqz * dz;
  if (d > 0) {
    t /= d;
  }
  if (t < 0) {
    t = 0;
  } else if (t > 1) {
    t = 1;
  }
  const finalDx = px + t * pqx - x;
  const finalDz = pz + t * pqz - z;
  return finalDx * finalDx + finalDz * finalDz;
};
var simplifyContour = (points, simplified, maxError, maxEdgeLen, buildFlags) => {
  let hasConnections = false;
  for (let i = 0; i < points.length; i += 4) {
    if ((points[i + 3] & CONTOUR_REG_MASK) !== 0) {
      hasConnections = true;
      break;
    }
  }
  if (hasConnections) {
    for (let i = 0, ni = Math.floor(points.length / 4); i < ni; ++i) {
      const ii = (i + 1) % ni;
      const differentRegs = (points[i * 4 + 3] & CONTOUR_REG_MASK) !== (points[ii * 4 + 3] & CONTOUR_REG_MASK);
      const areaBorders = (points[i * 4 + 3] & AREA_BORDER) !== (points[ii * 4 + 3] & AREA_BORDER);
      if (differentRegs || areaBorders) {
        simplified.push(points[i * 4 + 0]);
        simplified.push(points[i * 4 + 1]);
        simplified.push(points[i * 4 + 2]);
        simplified.push(i);
      }
    }
  }
  if (simplified.length === 0) {
    let llx = points[0];
    let lly = points[1];
    let llz = points[2];
    let lli = 0;
    let urx = points[0];
    let ury = points[1];
    let urz = points[2];
    let uri = 0;
    for (let i = 0; i < points.length; i += 4) {
      const x = points[i + 0];
      const y = points[i + 1];
      const z = points[i + 2];
      if (x < llx || x === llx && z < llz) {
        llx = x;
        lly = y;
        llz = z;
        lli = Math.floor(i / 4);
      }
      if (x > urx || x === urx && z > urz) {
        urx = x;
        ury = y;
        urz = z;
        uri = Math.floor(i / 4);
      }
    }
    simplified.push(llx);
    simplified.push(lly);
    simplified.push(llz);
    simplified.push(lli);
    simplified.push(urx);
    simplified.push(ury);
    simplified.push(urz);
    simplified.push(uri);
  }
  const pn = Math.floor(points.length / 4);
  for (let i = 0; i < Math.floor(simplified.length / 4); ) {
    const ii = (i + 1) % Math.floor(simplified.length / 4);
    const ax = simplified[i * 4 + 0];
    const az = simplified[i * 4 + 2];
    const ai = simplified[i * 4 + 3];
    const bx = simplified[ii * 4 + 0];
    const bz = simplified[ii * 4 + 2];
    const bi = simplified[ii * 4 + 3];
    let maxd = 0;
    let maxi = -1;
    let ci;
    let cinc;
    let endi;
    let segAx = ax;
    let segAz = az;
    let segBx = bx;
    let segBz = bz;
    if (bx > ax || bx === ax && bz > az) {
      cinc = 1;
      ci = (ai + cinc) % pn;
      endi = bi;
    } else {
      cinc = pn - 1;
      ci = (bi + cinc) % pn;
      endi = ai;
      segAx = bx;
      segBx = ax;
      segAz = bz;
      segBz = az;
    }
    if ((points[ci * 4 + 3] & CONTOUR_REG_MASK) === 0 || points[ci * 4 + 3] & AREA_BORDER) {
      while (ci !== endi) {
        const d = distancePtSeg(points[ci * 4 + 0], points[ci * 4 + 2], segAx, segAz, segBx, segBz);
        if (d > maxd) {
          maxd = d;
          maxi = ci;
        }
        ci = (ci + cinc) % pn;
      }
    }
    if (maxi !== -1 && maxd > maxError * maxError) {
      const oldLength = simplified.length;
      simplified.length = oldLength + 4;
      const n = Math.floor(simplified.length / 4);
      for (let j = n - 1; j > i; --j) {
        simplified[j * 4 + 0] = simplified[(j - 1) * 4 + 0];
        simplified[j * 4 + 1] = simplified[(j - 1) * 4 + 1];
        simplified[j * 4 + 2] = simplified[(j - 1) * 4 + 2];
        simplified[j * 4 + 3] = simplified[(j - 1) * 4 + 3];
      }
      simplified[(i + 1) * 4 + 0] = points[maxi * 4 + 0];
      simplified[(i + 1) * 4 + 1] = points[maxi * 4 + 1];
      simplified[(i + 1) * 4 + 2] = points[maxi * 4 + 2];
      simplified[(i + 1) * 4 + 3] = maxi;
    } else {
      ++i;
    }
  }
  if (maxEdgeLen > 0 && (buildFlags & (ContourBuildFlags.CONTOUR_TESS_WALL_EDGES | ContourBuildFlags.CONTOUR_TESS_AREA_EDGES)) !== 0) {
    for (let i = 0; i < Math.floor(simplified.length / 4); ) {
      const ii = (i + 1) % Math.floor(simplified.length / 4);
      const ax = simplified[i * 4 + 0];
      const az = simplified[i * 4 + 2];
      const ai = simplified[i * 4 + 3];
      const bx = simplified[ii * 4 + 0];
      const bz = simplified[ii * 4 + 2];
      const bi = simplified[ii * 4 + 3];
      let maxi = -1;
      const ci = (ai + 1) % pn;
      let tess = false;
      if (buildFlags & ContourBuildFlags.CONTOUR_TESS_WALL_EDGES && (points[ci * 4 + 3] & CONTOUR_REG_MASK) === 0) {
        tess = true;
      }
      if (buildFlags & ContourBuildFlags.CONTOUR_TESS_AREA_EDGES && points[ci * 4 + 3] & AREA_BORDER) {
        tess = true;
      }
      if (tess) {
        const dx = bx - ax;
        const dz = bz - az;
        if (dx * dx + dz * dz > maxEdgeLen * maxEdgeLen) {
          const n = bi < ai ? bi + pn - ai : bi - ai;
          if (n > 1) {
            if (bx > ax || bx === ax && bz > az) {
              maxi = (ai + Math.floor(n / 2)) % pn;
            } else {
              maxi = (ai + Math.floor((n + 1) / 2)) % pn;
            }
          }
        }
      }
      if (maxi !== -1) {
        const oldLength = simplified.length;
        simplified.length = oldLength + 4;
        const n = Math.floor(simplified.length / 4);
        for (let j = n - 1; j > i; --j) {
          simplified[j * 4 + 0] = simplified[(j - 1) * 4 + 0];
          simplified[j * 4 + 1] = simplified[(j - 1) * 4 + 1];
          simplified[j * 4 + 2] = simplified[(j - 1) * 4 + 2];
          simplified[j * 4 + 3] = simplified[(j - 1) * 4 + 3];
        }
        simplified[(i + 1) * 4 + 0] = points[maxi * 4 + 0];
        simplified[(i + 1) * 4 + 1] = points[maxi * 4 + 1];
        simplified[(i + 1) * 4 + 2] = points[maxi * 4 + 2];
        simplified[(i + 1) * 4 + 3] = maxi;
      } else {
        ++i;
      }
    }
  }
  for (let i = 0; i < Math.floor(simplified.length / 4); ++i) {
    const ai = (simplified[i * 4 + 3] + 1) % pn;
    const bi = simplified[i * 4 + 3];
    simplified[i * 4 + 3] = points[ai * 4 + 3] & (CONTOUR_REG_MASK | AREA_BORDER) | points[bi * 4 + 3] & BORDER_VERTEX;
  }
};
var calcAreaOfPolygon2D = (verts, nverts) => {
  let area = 0;
  for (let i = 0, j = nverts - 1; i < nverts; j = i++) {
    const vi = i * 4;
    const vj = j * 4;
    area += verts[vi] * verts[vj + 2] - verts[vj] * verts[vi + 2];
  }
  return Math.floor((area + 1) / 2);
};
var prev$2 = (i, n) => i - 1 >= 0 ? i - 1 : n - 1;
var next$2 = (i, n) => i + 1 < n ? i + 1 : 0;
var area2$1 = (a, b, c) => {
  return (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]);
};
var left$1 = (a, b, c) => {
  return area2$1(a, b, c) < 0;
};
var leftOn$1 = (a, b, c) => {
  return area2$1(a, b, c) <= 0;
};
var collinear$1 = (a, b, c) => {
  return area2$1(a, b, c) === 0;
};
var intersectProp$1 = (a, b, c, d) => {
  if (collinear$1(a, b, c) || collinear$1(a, b, d) || collinear$1(c, d, a) || collinear$1(c, d, b))
    return false;
  return xorb$1(left$1(a, b, c), left$1(a, b, d)) && xorb$1(left$1(c, d, a), left$1(c, d, b));
};
var between$1 = (a, b, c) => {
  if (!collinear$1(a, b, c))
    return false;
  if (a[0] !== b[0])
    return a[0] <= c[0] && c[0] <= b[0] || a[0] >= c[0] && c[0] >= b[0];
  else
    return a[1] <= c[1] && c[1] <= b[1] || a[1] >= c[1] && c[1] >= b[1];
};
var intersect$1 = (a, b, c, d) => {
  if (intersectProp$1(a, b, c, d))
    return true;
  else if (between$1(a, b, c) || between$1(a, b, d) || between$1(c, d, a) || between$1(c, d, b))
    return true;
  else
    return false;
};
var _intersectSegContour_p0 = vec2_exports.create();
var _intersectSegContour_p1 = vec2_exports.create();
var intersectSegContour = (d0, d1, i, n, verts) => {
  for (let k = 0; k < n; k++) {
    const k1 = next$2(k, n);
    if (i === k || i === k1) {
      continue;
    }
    const p0 = vec2_exports.set(_intersectSegContour_p0, verts[k * 4], verts[k * 4 + 2]);
    const p1 = vec2_exports.set(_intersectSegContour_p1, verts[k1 * 4], verts[k1 * 4 + 2]);
    if (vec2_exports.equals(d0, p0) || vec2_exports.equals(d1, p0) || vec2_exports.equals(d0, p1) || vec2_exports.equals(d1, p1)) {
      continue;
    }
    if (intersect$1(d0, d1, p0, p1)) {
      return true;
    }
  }
  return false;
};
var _inCone_pi = vec2_exports.create();
var _inCone_pi1 = vec2_exports.create();
var _inCone_pin1 = vec2_exports.create();
var inCone$1 = (i, n, verts, pj) => {
  const piIdx = i * 4;
  const pi1Idx = next$2(i, n) * 4;
  const pin1Idx = prev$2(i, n) * 4;
  const pi = vec2_exports.set(_inCone_pi, verts[piIdx], verts[piIdx + 2]);
  const pi1 = vec2_exports.set(_inCone_pi1, verts[pi1Idx], verts[pi1Idx + 2]);
  const pin1 = vec2_exports.set(_inCone_pin1, verts[pin1Idx], verts[pin1Idx + 2]);
  if (leftOn$1(pin1, pi, pi1)) {
    return left$1(pi, pj, pin1) && left$1(pj, pi, pi1);
  }
  return !(leftOn$1(pi, pj, pi1) && leftOn$1(pj, pi, pin1));
};
var xorb$1 = (x, y) => {
  return !x !== !y;
};
var vequal = (verticesA, vertexAIdx, verticesB, vertexBIdx) => {
  const offsetA = vertexAIdx * 4;
  const offsetB = vertexBIdx * 4;
  return verticesA[offsetA] === verticesB[offsetB] && verticesA[offsetA + 2] === verticesB[offsetB + 2];
};
var removeDegenerateSegments = (simplified) => {
  let npts = Math.floor(simplified.length / 4);
  for (let i = npts - 1; i >= 0; --i) {
    const ni = next$2(i, npts);
    if (vequal(simplified, i, simplified, ni)) {
      for (let j = i; j < Math.floor(simplified.length / 4) - 1; ++j) {
        simplified[j * 4 + 0] = simplified[(j + 1) * 4 + 0];
        simplified[j * 4 + 1] = simplified[(j + 1) * 4 + 1];
        simplified[j * 4 + 2] = simplified[(j + 1) * 4 + 2];
        simplified[j * 4 + 3] = simplified[(j + 1) * 4 + 3];
      }
      simplified.splice(-4, 4);
      npts--;
    }
  }
};
var mergeContours = (ca, cb, ia, ib) => {
  const maxVerts = ca.nVertices + cb.nVertices + 2;
  const verts = new Array(maxVerts * 4);
  let nv = 0;
  for (let i = 0; i <= ca.nVertices; ++i) {
    const srcIndex = (ia + i) % ca.nVertices * 4;
    verts[nv * 4 + 0] = ca.vertices[srcIndex + 0];
    verts[nv * 4 + 1] = ca.vertices[srcIndex + 1];
    verts[nv * 4 + 2] = ca.vertices[srcIndex + 2];
    verts[nv * 4 + 3] = ca.vertices[srcIndex + 3];
    nv++;
  }
  for (let i = 0; i <= cb.nVertices; ++i) {
    const srcIndex = (ib + i) % cb.nVertices * 4;
    verts[nv * 4 + 0] = cb.vertices[srcIndex + 0];
    verts[nv * 4 + 1] = cb.vertices[srcIndex + 1];
    verts[nv * 4 + 2] = cb.vertices[srcIndex + 2];
    verts[nv * 4 + 3] = cb.vertices[srcIndex + 3];
    nv++;
  }
  ca.vertices = verts;
  ca.nVertices = nv;
  cb.vertices = [];
  cb.nVertices = 0;
  return true;
};
var findLeftMostVertex = (contour) => {
  let minx = contour.vertices[0];
  let minz = contour.vertices[2];
  let leftmost = 0;
  for (let i = 1; i < contour.nVertices; i++) {
    const x = contour.vertices[i * 4 + 0];
    const z = contour.vertices[i * 4 + 2];
    if (x < minx || x === minx && z < minz) {
      minx = x;
      minz = z;
      leftmost = i;
    }
  }
  return { minx, minz, leftmost };
};
var compareHoles = (a, b) => {
  if (a.minx === b.minx) {
    if (a.minz < b.minz) {
      return -1;
    }
    if (a.minz > b.minz) {
      return 1;
    }
  } else {
    if (a.minx < b.minx) {
      return -1;
    }
    if (a.minx > b.minx) {
      return 1;
    }
  }
  return 0;
};
var _mergeRegionHoles_corner = vec2_exports.create();
var _mergeRegionHoles_pt = vec2_exports.create();
var mergeRegionHoles = (ctx, region) => {
  for (let i = 0; i < region.holes.length; i++) {
    const result = findLeftMostVertex(region.holes[i].contour);
    region.holes[i].minx = result.minx;
    region.holes[i].minz = result.minz;
    region.holes[i].leftmost = result.leftmost;
  }
  region.holes.sort(compareHoles);
  let maxVerts = region.outline.nVertices;
  for (let i = 0; i < region.holes.length; i++) {
    maxVerts += region.holes[i].contour.nVertices;
  }
  const diags = new Array(maxVerts);
  for (let i = 0; i < maxVerts; i++) {
    diags[i] = { vert: 0, dist: 0 };
  }
  const outline = region.outline;
  for (let i = 0; i < region.holes.length; i++) {
    const hole = region.holes[i].contour;
    let index = -1;
    let bestVertex = region.holes[i].leftmost;
    for (let iter = 0; iter < hole.nVertices; iter++) {
      let ndiags = 0;
      const corner = vec2_exports.set(_mergeRegionHoles_corner, hole.vertices[bestVertex * 4 + 0], hole.vertices[bestVertex * 4 + 2]);
      for (let j = 0; j < outline.nVertices; j++) {
        if (inCone$1(j, outline.nVertices, outline.vertices, corner)) {
          const dx = outline.vertices[j * 4 + 0] - corner[0];
          const dz = outline.vertices[j * 4 + 2] - corner[1];
          diags[ndiags].vert = j;
          diags[ndiags].dist = dx * dx + dz * dz;
          ndiags++;
        }
      }
      if (ndiags > 1) {
        for (let a = 0; a < ndiags - 1; a++) {
          for (let b = a + 1; b < ndiags; b++) {
            if (diags[a].dist > diags[b].dist) {
              const temp = diags[a];
              diags[a] = diags[b];
              diags[b] = temp;
            }
          }
        }
      }
      index = -1;
      for (let j = 0; j < ndiags; j++) {
        const ptIdx = diags[j].vert * 4;
        const pt = vec2_exports.set(_mergeRegionHoles_pt, outline.vertices[ptIdx], outline.vertices[ptIdx + 2]);
        let intersect2 = intersectSegContour(pt, corner, diags[j].vert, outline.nVertices, outline.vertices);
        for (let k = i; k < region.holes.length && !intersect2; k++) {
          intersect2 = intersect2 || intersectSegContour(pt, corner, -1, region.holes[k].contour.nVertices, region.holes[k].contour.vertices);
        }
        if (!intersect2) {
          index = diags[j].vert;
          break;
        }
      }
      if (index !== -1) {
        break;
      }
      bestVertex = (bestVertex + 1) % hole.nVertices;
    }
    if (index === -1) {
      BuildContext.warn(ctx, "mergeHoles: Failed to find merge points for outline and hole.");
      continue;
    }
    if (!mergeContours(region.outline, hole, index, bestVertex)) ;
  }
};
var buildContours = (ctx, compactHeightfield, maxSimplificationError, maxEdgeLength, buildFlags) => {
  const width = compactHeightfield.width;
  const height = compactHeightfield.height;
  const borderSize = compactHeightfield.borderSize;
  const contourSet = {
    contours: [],
    bounds: box3_exports.clone(compactHeightfield.bounds),
    cellSize: compactHeightfield.cellSize,
    cellHeight: compactHeightfield.cellHeight,
    width: compactHeightfield.width - compactHeightfield.borderSize * 2,
    height: compactHeightfield.height - compactHeightfield.borderSize * 2,
    borderSize: compactHeightfield.borderSize,
    maxError: maxSimplificationError
  };
  if (borderSize > 0) {
    const pad = borderSize * compactHeightfield.cellSize;
    contourSet.bounds[0] += pad;
    contourSet.bounds[2] += pad;
    contourSet.bounds[3] -= pad;
    contourSet.bounds[5] -= pad;
  }
  const flags = new Array(compactHeightfield.spanCount).fill(0);
  for (let y = 0; y < height; ++y) {
    for (let x = 0; x < width; ++x) {
      const c = compactHeightfield.cells[x + y * width];
      for (let i = c.index; i < c.index + c.count; ++i) {
        let res = 0;
        const s = compactHeightfield.spans[i];
        if (!compactHeightfield.spans[i].region || compactHeightfield.spans[i].region & BORDER_REG) {
          flags[i] = 0;
          continue;
        }
        for (let dir = 0; dir < 4; ++dir) {
          let r = 0;
          if (getCon(s, dir) !== NOT_CONNECTED) {
            const ax = x + getDirOffsetX(dir);
            const ay = y + getDirOffsetY(dir);
            const ai = compactHeightfield.cells[ax + ay * width].index + getCon(s, dir);
            r = compactHeightfield.spans[ai].region;
          }
          if (r === compactHeightfield.spans[i].region) {
            res |= 1 << dir;
          }
        }
        flags[i] = res ^ 15;
      }
    }
  }
  const verts = [];
  const simplified = [];
  for (let y = 0; y < height; ++y) {
    for (let x = 0; x < width; ++x) {
      const c = compactHeightfield.cells[x + y * width];
      for (let i = c.index; i < c.index + c.count; ++i) {
        if (flags[i] === 0 || flags[i] === 15) {
          flags[i] = 0;
          continue;
        }
        const region = compactHeightfield.spans[i].region;
        if (!region || region & BORDER_REG) {
          continue;
        }
        const area = compactHeightfield.areas[i];
        verts.length = 0;
        simplified.length = 0;
        walkContour(ctx, x, y, i, compactHeightfield, flags, verts);
        simplifyContour(verts, simplified, maxSimplificationError, maxEdgeLength, buildFlags);
        removeDegenerateSegments(simplified);
        if (Math.floor(simplified.length / 4) >= 3) {
          const contour = {
            nVertices: Math.floor(simplified.length / 4),
            vertices: simplified.slice(),
            nRawVertices: Math.floor(verts.length / 4),
            rawVertices: verts.slice(),
            reg: region,
            area
          };
          if (borderSize > 0) {
            for (let j = 0; j < contour.nVertices; ++j) {
              contour.vertices[j * 4 + 0] -= borderSize;
              contour.vertices[j * 4 + 2] -= borderSize;
            }
            for (let j = 0; j < contour.nRawVertices; ++j) {
              contour.rawVertices[j * 4 + 0] -= borderSize;
              contour.rawVertices[j * 4 + 2] -= borderSize;
            }
          }
          contourSet.contours.push(contour);
        }
      }
    }
  }
  if (contourSet.contours.length > 0) {
    const winding = new Array(contourSet.contours.length);
    let nholes = 0;
    for (let i = 0; i < contourSet.contours.length; ++i) {
      const contour = contourSet.contours[i];
      winding[i] = calcAreaOfPolygon2D(contour.vertices, contour.nVertices) < 0 ? -1 : 1;
      if (winding[i] < 0) {
        nholes++;
      }
    }
    if (nholes > 0) {
      const nregions = compactHeightfield.maxRegions + 1;
      const regions = new Array(nregions);
      for (let i = 0; i < nregions; i++) {
        regions[i] = {
          outline: null,
          holes: []
        };
      }
      const holes = new Array(contourSet.contours.length);
      for (let i = 0; i < contourSet.contours.length; i++) {
        holes[i] = {
          contour: contourSet.contours[i],
          minx: 0,
          minz: 0,
          leftmost: 0
        };
      }
      for (let i = 0; i < contourSet.contours.length; ++i) {
        const contour = contourSet.contours[i];
        const region = regions[contour.reg];
        if (winding[i] > 0) {
          if (region.outline) {
            BuildContext.error(ctx, `buildContours: Multiple outlines for region ${contour.reg}.`);
          }
          region.outline = contour;
        } else {
          region.holes.push(holes[i]);
        }
      }
      for (let i = 0; i < nregions; i++) {
        const region = regions[i];
        if (region.holes.length === 0)
          continue;
        if (region.outline) {
          mergeRegionHoles(ctx, region);
        } else {
          BuildContext.error(ctx, `buildContours: Bad outline for region ${i}, contour simplification is likely too aggressive.`);
        }
      }
    }
  }
  return contourSet;
};
var SPAN_MAX_HEIGHT = 8191;
var MAX_HEIGHTFIELD_HEIGHT = 65535;
var calculateGridSize = (outGridSize, bounds, cellSize) => {
  outGridSize[0] = Math.floor((bounds[3] - bounds[0]) / cellSize + 0.5);
  outGridSize[1] = Math.floor((bounds[5] - bounds[2]) / cellSize + 0.5);
  return outGridSize;
};
var createHeightfield = (width, height, bounds, cellSize, cellHeight) => {
  const numSpans = width * height;
  const spans = new Array(numSpans).fill(null);
  return {
    width,
    height,
    spans,
    bounds,
    cellHeight,
    cellSize
  };
};
var addHeightfieldSpan = (heightfield, x, z, min4, max4, areaID, flagMergeThreshold) => {
  const newSpan = {
    min: min4,
    max: max4,
    area: areaID,
    next: null
  };
  const columnIndex = x + z * heightfield.width;
  let previousSpan = null;
  let currentSpan = heightfield.spans[columnIndex];
  while (currentSpan !== null) {
    if (currentSpan.min > newSpan.max) {
      break;
    }
    if (currentSpan.max < newSpan.min) {
      previousSpan = currentSpan;
      currentSpan = currentSpan.next;
    } else {
      if (currentSpan.min < newSpan.min) {
        newSpan.min = currentSpan.min;
      }
      if (currentSpan.max > newSpan.max) {
        newSpan.max = currentSpan.max;
      }
      if (Math.abs(newSpan.max - currentSpan.max) <= flagMergeThreshold) {
        newSpan.area = Math.max(newSpan.area, currentSpan.area);
      }
      const next2 = currentSpan.next;
      if (previousSpan) {
        previousSpan.next = next2;
      } else {
        heightfield.spans[columnIndex] = next2;
      }
      currentSpan = next2;
    }
  }
  if (previousSpan !== null) {
    newSpan.next = previousSpan.next;
    previousSpan.next = newSpan;
  } else {
    newSpan.next = heightfield.spans[columnIndex];
    heightfield.spans[columnIndex] = newSpan;
  }
  return true;
};
var dividePoly = (out, inVerts, inVertsCount, outVerts1, outVerts2, axisOffset, axis) => {
  const inVertAxisDelta = _inVertAxisDelta;
  for (let inVert = 0; inVert < inVertsCount; ++inVert) {
    inVertAxisDelta[inVert] = axisOffset - inVerts[inVert * 3 + axis];
  }
  let poly1Vert = 0;
  let poly2Vert = 0;
  for (let inVertA = 0, inVertB = inVertsCount - 1; inVertA < inVertsCount; inVertB = inVertA, ++inVertA) {
    const sameSide = inVertAxisDelta[inVertA] >= 0 === inVertAxisDelta[inVertB] >= 0;
    if (!sameSide) {
      const s = inVertAxisDelta[inVertB] / (inVertAxisDelta[inVertB] - inVertAxisDelta[inVertA]);
      outVerts1[poly1Vert * 3 + 0] = inVerts[inVertB * 3 + 0] + (inVerts[inVertA * 3 + 0] - inVerts[inVertB * 3 + 0]) * s;
      outVerts1[poly1Vert * 3 + 1] = inVerts[inVertB * 3 + 1] + (inVerts[inVertA * 3 + 1] - inVerts[inVertB * 3 + 1]) * s;
      outVerts1[poly1Vert * 3 + 2] = inVerts[inVertB * 3 + 2] + (inVerts[inVertA * 3 + 2] - inVerts[inVertB * 3 + 2]) * s;
      outVerts2[poly2Vert * 3 + 0] = outVerts1[poly1Vert * 3 + 0];
      outVerts2[poly2Vert * 3 + 1] = outVerts1[poly1Vert * 3 + 1];
      outVerts2[poly2Vert * 3 + 2] = outVerts1[poly1Vert * 3 + 2];
      poly1Vert++;
      poly2Vert++;
      if (inVertAxisDelta[inVertA] > 0) {
        outVerts1[poly1Vert * 3 + 0] = inVerts[inVertA * 3 + 0];
        outVerts1[poly1Vert * 3 + 1] = inVerts[inVertA * 3 + 1];
        outVerts1[poly1Vert * 3 + 2] = inVerts[inVertA * 3 + 2];
        poly1Vert++;
      } else if (inVertAxisDelta[inVertA] < 0) {
        outVerts2[poly2Vert * 3 + 0] = inVerts[inVertA * 3 + 0];
        outVerts2[poly2Vert * 3 + 1] = inVerts[inVertA * 3 + 1];
        outVerts2[poly2Vert * 3 + 2] = inVerts[inVertA * 3 + 2];
        poly2Vert++;
      }
    } else {
      if (inVertAxisDelta[inVertA] >= 0) {
        outVerts1[poly1Vert * 3 + 0] = inVerts[inVertA * 3 + 0];
        outVerts1[poly1Vert * 3 + 1] = inVerts[inVertA * 3 + 1];
        outVerts1[poly1Vert * 3 + 2] = inVerts[inVertA * 3 + 2];
        poly1Vert++;
        if (inVertAxisDelta[inVertA] !== 0) {
          continue;
        }
      }
      outVerts2[poly2Vert * 3 + 0] = inVerts[inVertA * 3 + 0];
      outVerts2[poly2Vert * 3 + 1] = inVerts[inVertA * 3 + 1];
      outVerts2[poly2Vert * 3 + 2] = inVerts[inVertA * 3 + 2];
      poly2Vert++;
    }
  }
  out.nv1 = poly1Vert;
  out.nv2 = poly2Vert;
};
var _triangleBounds = box3_exports.create();
var _rasterize_triMin = vec3_exports.create();
var _rasterize_triMax = vec3_exports.create();
var _inVerts = new Array(7 * 3);
var _inRow = new Array(7 * 3);
var _p1 = new Array(7 * 3);
var _p2 = new Array(7 * 3);
var _inVertAxisDelta = new Array(12);
var _dividePolyResult = { nv1: 0, nv2: 0 };
var _v0$1 = vec3_exports.create();
var _v1$1 = vec3_exports.create();
var _v2$1 = vec3_exports.create();
var rasterizeTriangle = (v0, v1, v2, areaID, heightfield, flagMergeThreshold) => {
  vec3_exports.copy(_rasterize_triMin, v0);
  vec3_exports.min(_rasterize_triMin, _rasterize_triMin, v1);
  vec3_exports.min(_rasterize_triMin, _rasterize_triMin, v2);
  vec3_exports.copy(_rasterize_triMax, v0);
  vec3_exports.max(_rasterize_triMax, _rasterize_triMax, v1);
  vec3_exports.max(_rasterize_triMax, _rasterize_triMax, v2);
  box3_exports.set(_triangleBounds, _rasterize_triMin[0], _rasterize_triMin[1], _rasterize_triMin[2], _rasterize_triMax[0], _rasterize_triMax[1], _rasterize_triMax[2]);
  if (!box3_exports.intersectsBox3(_triangleBounds, heightfield.bounds)) {
    return true;
  }
  const w = heightfield.width;
  const h = heightfield.height;
  const by = heightfield.bounds[4] - heightfield.bounds[1];
  const cellSize = heightfield.cellSize;
  const cellHeight = heightfield.cellHeight;
  const inverseCellSize = 1 / cellSize;
  const inverseCellHeight = 1 / cellHeight;
  let z0 = Math.floor((_rasterize_triMin[2] - heightfield.bounds[2]) * inverseCellSize);
  let z1 = Math.floor((_rasterize_triMax[2] - heightfield.bounds[2]) * inverseCellSize);
  z0 = clamp(z0, -1, h - 1);
  z1 = clamp(z1, 0, h - 1);
  let inVerts = _inVerts;
  let inRow = _inRow;
  let p1 = _p1;
  let p2 = _p2;
  inVerts[0] = v0[0];
  inVerts[1] = v0[1];
  inVerts[2] = v0[2];
  inVerts[3] = v1[0];
  inVerts[4] = v1[1];
  inVerts[5] = v1[2];
  inVerts[6] = v2[0];
  inVerts[7] = v2[1];
  inVerts[8] = v2[2];
  let nvIn = 3;
  for (let z = z0; z <= z1; ++z) {
    const cellZ = heightfield.bounds[2] + z * cellSize;
    dividePoly(_dividePolyResult, inVerts, nvIn, inRow, p1, cellZ + cellSize, AXIS_Z);
    const nvRow = _dividePolyResult.nv1;
    const nvIn2 = _dividePolyResult.nv2;
    const temp = inVerts;
    inVerts = p1;
    p1 = temp;
    nvIn = nvIn2;
    if (nvRow < 3) {
      continue;
    }
    if (z < 0) {
      continue;
    }
    let minX = inRow[0];
    let maxX = inRow[0];
    for (let vert = 1; vert < nvRow; ++vert) {
      if (minX > inRow[vert * 3]) {
        minX = inRow[vert * 3];
      }
      if (maxX < inRow[vert * 3]) {
        maxX = inRow[vert * 3];
      }
    }
    let x0 = Math.floor((minX - heightfield.bounds[0]) * inverseCellSize);
    let x1 = Math.floor((maxX - heightfield.bounds[0]) * inverseCellSize);
    if (x1 < 0 || x0 >= w) {
      continue;
    }
    x0 = clamp(x0, -1, w - 1);
    x1 = clamp(x1, 0, w - 1);
    let nv2 = nvRow;
    for (let x = x0; x <= x1; ++x) {
      const cx = heightfield.bounds[0] + x * cellSize;
      dividePoly(_dividePolyResult, inRow, nv2, p1, p2, cx + cellSize, AXIS_X);
      const nv = _dividePolyResult.nv1;
      const nv2New = _dividePolyResult.nv2;
      const temp2 = inRow;
      inRow = p2;
      p2 = temp2;
      nv2 = nv2New;
      if (nv < 3) {
        continue;
      }
      if (x < 0) {
        continue;
      }
      let spanMin = p1[1];
      let spanMax = p1[1];
      for (let vert = 1; vert < nv; ++vert) {
        spanMin = Math.min(spanMin, p1[vert * 3 + 1]);
        spanMax = Math.max(spanMax, p1[vert * 3 + 1]);
      }
      spanMin -= heightfield.bounds[1];
      spanMax -= heightfield.bounds[1];
      if (spanMax < 0) {
        continue;
      }
      if (spanMin > by) {
        continue;
      }
      if (spanMin < 0) {
        spanMin = 0;
      }
      if (spanMax > by) {
        spanMax = by;
      }
      const spanMinCellIndex = clamp(Math.floor(spanMin * inverseCellHeight), 0, SPAN_MAX_HEIGHT);
      const spanMaxCellIndex = clamp(Math.ceil(spanMax * inverseCellHeight), spanMinCellIndex + 1, SPAN_MAX_HEIGHT);
      if (!addHeightfieldSpan(heightfield, x, z, spanMinCellIndex, spanMaxCellIndex, areaID, flagMergeThreshold)) ;
    }
  }
  return true;
};
var rasterizeTriangles = (ctx, heightfield, vertices, indices, triAreaIds, flagMergeThreshold = 1) => {
  BuildContext.start(ctx, "RASTERIZE_TRIANGLES");
  const numTris = indices.length / 3;
  for (let triIndex = 0; triIndex < numTris; ++triIndex) {
    const i0 = indices[triIndex * 3 + 0];
    const i1 = indices[triIndex * 3 + 1];
    const i2 = indices[triIndex * 3 + 2];
    const v0 = vec3_exports.fromBuffer(_v0$1, vertices, i0 * 3);
    const v1 = vec3_exports.fromBuffer(_v1$1, vertices, i1 * 3);
    const v2 = vec3_exports.fromBuffer(_v2$1, vertices, i2 * 3);
    const areaId = triAreaIds[triIndex];
    if (!rasterizeTriangle(v0, v1, v2, areaId, heightfield, flagMergeThreshold)) {
      BuildContext.error(ctx, "Failed to rasterize triangle");
      BuildContext.end(ctx, "RASTERIZE_TRIANGLES");
      return false;
    }
  }
  BuildContext.end(ctx, "RASTERIZE_TRIANGLES");
  return true;
};
var filterLowHangingWalkableObstacles = (heightfield, walkableClimb) => {
  const xSize = heightfield.width;
  const zSize = heightfield.height;
  for (let z = 0; z < zSize; ++z) {
    for (let x = 0; x < xSize; ++x) {
      let previousSpan = null;
      let previousWasWalkable = false;
      let previousAreaID = NULL_AREA;
      const columnIndex = x + z * xSize;
      let span = heightfield.spans[columnIndex];
      while (span !== null) {
        const walkable = span.area !== NULL_AREA;
        if (!walkable && previousWasWalkable && previousSpan && span.max - previousSpan.max <= walkableClimb) {
          span.area = previousAreaID;
        }
        previousWasWalkable = walkable;
        previousAreaID = span.area;
        previousSpan = span;
        span = span.next;
      }
    }
  }
};
var filterLedgeSpans = (heightfield, walkableHeight, walkableClimb) => {
  const xSize = heightfield.width;
  const zSize = heightfield.height;
  for (let z = 0; z < zSize; ++z) {
    for (let x = 0; x < xSize; ++x) {
      const columnIndex = x + z * xSize;
      let span = heightfield.spans[columnIndex];
      while (span !== null) {
        if (span.area === NULL_AREA) {
          span = span.next;
          continue;
        }
        const floor3 = span.max;
        const ceiling = span.next ? span.next.min : MAX_HEIGHTFIELD_HEIGHT;
        let lowestNeighborFloorDifference = MAX_HEIGHTFIELD_HEIGHT;
        let lowestTraversableNeighborFloor = span.max;
        let highestTraversableNeighborFloor = span.max;
        for (let direction = 0; direction < 4; ++direction) {
          const neighborX = x + getDirOffsetX(direction);
          const neighborZ = z + getDirOffsetY(direction);
          if (neighborX < 0 || neighborZ < 0 || neighborX >= xSize || neighborZ >= zSize) {
            lowestNeighborFloorDifference = -walkableClimb - 1;
            break;
          }
          const neighborColumnIndex = neighborX + neighborZ * xSize;
          let neighborSpan = heightfield.spans[neighborColumnIndex];
          let neighborCeiling = neighborSpan ? neighborSpan.min : MAX_HEIGHTFIELD_HEIGHT;
          if (Math.min(ceiling, neighborCeiling) - floor3 >= walkableHeight) {
            lowestNeighborFloorDifference = -walkableClimb - 1;
            break;
          }
          while (neighborSpan !== null) {
            const neighborFloor = neighborSpan.max;
            neighborCeiling = neighborSpan.next ? neighborSpan.next.min : MAX_HEIGHTFIELD_HEIGHT;
            if (Math.min(ceiling, neighborCeiling) - Math.max(floor3, neighborFloor) < walkableHeight) {
              neighborSpan = neighborSpan.next;
              continue;
            }
            const neighborFloorDifference = neighborFloor - floor3;
            lowestNeighborFloorDifference = Math.min(lowestNeighborFloorDifference, neighborFloorDifference);
            if (Math.abs(neighborFloorDifference) <= walkableClimb) {
              lowestTraversableNeighborFloor = Math.min(lowestTraversableNeighborFloor, neighborFloor);
              highestTraversableNeighborFloor = Math.max(highestTraversableNeighborFloor, neighborFloor);
            } else if (neighborFloorDifference < -walkableClimb) {
              break;
            }
            neighborSpan = neighborSpan.next;
          }
        }
        if (lowestNeighborFloorDifference < -walkableClimb) {
          span.area = NULL_AREA;
        } else if (highestTraversableNeighborFloor - lowestTraversableNeighborFloor > walkableClimb) {
          span.area = NULL_AREA;
        }
        span = span.next;
      }
    }
  }
};
var filterWalkableLowHeightSpans = (heightfield, walkableHeight) => {
  const xSize = heightfield.width;
  const zSize = heightfield.height;
  for (let z = 0; z < zSize; ++z) {
    for (let x = 0; x < xSize; ++x) {
      const columnIndex = x + z * xSize;
      let span = heightfield.spans[columnIndex];
      while (span !== null) {
        const floor3 = span.max;
        const ceiling = span.next ? span.next.min : MAX_HEIGHTFIELD_HEIGHT;
        if (ceiling - floor3 < walkableHeight) {
          span.area = NULL_AREA;
        }
        span = span.next;
      }
    }
  }
};
var EPSILON2 = 1e-5;
var BOX_EDGES = [0, 1, 0, 2, 0, 4, 1, 3, 1, 5, 2, 3, 2, 6, 3, 7, 4, 5, 4, 6, 5, 7, 6, 7];
var _rasterizeCapsule_axis = [0, 0, 0];
var _rasterizeCylinder_axis = [0, 0, 0];
var _rasterizeBox_normals = [
  [0, 0, 0],
  [0, 0, 0],
  [0, 0, 0]
];
var _rasterizeBox_vertices = new Array(8 * 3);
var _rasterizeBox_bounds = [0, 0, 0, 0, 0, 0];
var _rasterizeBox_planes = [
  [0, 0, 0, 0],
  [0, 0, 0, 0],
  [0, 0, 0, 0],
  [0, 0, 0, 0],
  [0, 0, 0, 0],
  [0, 0, 0, 0]
];
var _rasterizeConvex_edge0 = [0, 0, 0];
var _rasterizeConvex_edge1 = [0, 0, 0];
var _rasterizeConvex_bounds = [0, 0, 0, 0, 0, 0];
var _rasterize_bounds = [0, 0, 0, 0, 0, 0];
var _rasterizationFilledShape_cellFootprint = [0, 0, 0, 0, 0];
var _intersectSphere_result = [0, 0];
var _mergeIntersections_result = [0, 0];
var _rayCylinderIntersection_result = [0, 0];
var _rayCylinderIntersection_m = [0, 0, 0];
var _intersectBox_result = [0, 0];
var _intersectBox_point = [0, 0, 0];
var _intersectConvex_result = [0, 0];
var _intersectConvex_point = [0, 0, 0];
var _intersectCylinder_rectangleOnStartPlane = [
  [0, 0, 0],
  [0, 0, 0],
  [0, 0, 0],
  [0, 0, 0]
];
var _intersectCylinder_rectangleOnEndPlane = [
  [0, 0, 0],
  [0, 0, 0],
  [0, 0, 0],
  [0, 0, 0]
];
var _intersectCylinder_point = [0, 0, 0];
var _cylinderCapIntersection_m = [0, 0, 0];
var _cylinderCapIntersection_d = [0, 0, 0];
var _cylinderCapIntersection_y = [0, 0];
var _xSlabRayIntersection_result = [0, 0, 0];
var _zSlabRayIntersection_result = [0, 0, 0];
var _rayTriangleIntersection_s = [0, 0, 0];
function rasterizeSphere(heightfield, center2, radius, area, flagMergeThreshold, ctx) {
  BuildContext.start(ctx, "RASTERIZE_SPHERE");
  _rasterize_bounds[0] = center2[0] - radius;
  _rasterize_bounds[1] = center2[1] - radius;
  _rasterize_bounds[2] = center2[2] - radius;
  _rasterize_bounds[3] = center2[0] + radius;
  _rasterize_bounds[4] = center2[1] + radius;
  _rasterize_bounds[5] = center2[2] + radius;
  rasterizationFilledShape(heightfield, _rasterize_bounds, area, flagMergeThreshold, (cellFootprint) => intersectSphere(cellFootprint, center2, radius * radius));
  BuildContext.end(ctx, "RASTERIZE_SPHERE");
}
function rasterizeCapsule(heightfield, start2, end2, radius, area, flagMergeThreshold, ctx) {
  BuildContext.start(ctx, "RASTERIZE_CAPSULE");
  _rasterize_bounds[0] = Math.min(start2[0], end2[0]) - radius;
  _rasterize_bounds[1] = Math.min(start2[1], end2[1]) - radius;
  _rasterize_bounds[2] = Math.min(start2[2], end2[2]) - radius;
  _rasterize_bounds[3] = Math.max(start2[0], end2[0]) + radius;
  _rasterize_bounds[4] = Math.max(start2[1], end2[1]) + radius;
  _rasterize_bounds[5] = Math.max(start2[2], end2[2]) + radius;
  _rasterizeCapsule_axis[0] = end2[0] - start2[0];
  _rasterizeCapsule_axis[1] = end2[1] - start2[1];
  _rasterizeCapsule_axis[2] = end2[2] - start2[2];
  rasterizationFilledShape(heightfield, _rasterize_bounds, area, flagMergeThreshold, (cellFootprint) => intersectCapsule(cellFootprint, start2, end2, _rasterizeCapsule_axis, radius * radius));
  BuildContext.end(ctx, "RASTERIZE_CAPSULE");
}
function rasterizeCylinder(heightfield, start2, end2, radius, area, flagMergeThreshold, ctx) {
  BuildContext.start(ctx, "RASTERIZE_CYLINDER");
  _rasterize_bounds[0] = Math.min(start2[0], end2[0]) - radius;
  _rasterize_bounds[1] = Math.min(start2[1], end2[1]) - radius;
  _rasterize_bounds[2] = Math.min(start2[2], end2[2]) - radius;
  _rasterize_bounds[3] = Math.max(start2[0], end2[0]) + radius;
  _rasterize_bounds[4] = Math.max(start2[1], end2[1]) + radius;
  _rasterize_bounds[5] = Math.max(start2[2], end2[2]) + radius;
  _rasterizeCylinder_axis[0] = end2[0] - start2[0];
  _rasterizeCylinder_axis[1] = end2[1] - start2[1];
  _rasterizeCylinder_axis[2] = end2[2] - start2[2];
  rasterizationFilledShape(heightfield, _rasterize_bounds, area, flagMergeThreshold, (cellFootprint) => intersectCylinder(cellFootprint, start2, end2, _rasterizeCylinder_axis, radius * radius));
  BuildContext.end(ctx, "RASTERIZE_CYLINDER");
}
function rasterizeBox(heightfield, center2, halfEdges, area, flagMergeThreshold, ctx) {
  BuildContext.start(ctx, "RASTERIZE_BOX");
  const normals = _rasterizeBox_normals;
  vec3_exports.normalize(normals[0], halfEdges[0]);
  vec3_exports.normalize(normals[1], halfEdges[1]);
  vec3_exports.normalize(normals[2], halfEdges[2]);
  const vertices = _rasterizeBox_vertices;
  const bounds = _rasterizeBox_bounds;
  bounds[0] = Infinity;
  bounds[1] = Infinity;
  bounds[2] = Infinity;
  bounds[3] = -Infinity;
  bounds[4] = -Infinity;
  bounds[5] = -Infinity;
  for (let i = 0; i < 8; ++i) {
    const s0 = (i & 1) !== 0 ? 1 : -1;
    const s1 = (i & 2) !== 0 ? 1 : -1;
    const s2 = (i & 4) !== 0 ? 1 : -1;
    vertices[i * 3 + 0] = center2[0] + s0 * halfEdges[0][0] + s1 * halfEdges[1][0] + s2 * halfEdges[2][0];
    vertices[i * 3 + 1] = center2[1] + s0 * halfEdges[0][1] + s1 * halfEdges[1][1] + s2 * halfEdges[2][1];
    vertices[i * 3 + 2] = center2[2] + s0 * halfEdges[0][2] + s1 * halfEdges[1][2] + s2 * halfEdges[2][2];
    bounds[0] = Math.min(bounds[0], vertices[i * 3 + 0]);
    bounds[1] = Math.min(bounds[1], vertices[i * 3 + 1]);
    bounds[2] = Math.min(bounds[2], vertices[i * 3 + 2]);
    bounds[3] = Math.max(bounds[3], vertices[i * 3 + 0]);
    bounds[4] = Math.max(bounds[4], vertices[i * 3 + 1]);
    bounds[5] = Math.max(bounds[5], vertices[i * 3 + 2]);
  }
  const planes = _rasterizeBox_planes;
  for (let i = 0; i < 6; i++) {
    const m = i < 3 ? -1 : 1;
    const vi = i < 3 ? 0 : 7;
    planes[i][0] = m * normals[i % 3][0];
    planes[i][1] = m * normals[i % 3][1];
    planes[i][2] = m * normals[i % 3][2];
    planes[i][3] = vertices[vi * 3] * planes[i][0] + vertices[vi * 3 + 1] * planes[i][1] + vertices[vi * 3 + 2] * planes[i][2];
  }
  rasterizationFilledShape(heightfield, bounds, area, flagMergeThreshold, (cellFootprint) => intersectBox(cellFootprint, vertices, planes));
  BuildContext.end(ctx, "RASTERIZE_BOX");
}
function computePlaneFromEdges(planes, planeIdx, v1, v2, vertices, vert) {
  vec3_exports.cross(planes[planeIdx], v1, v2);
  planes[planeIdx][3] = planes[planeIdx][0] * vertices[vert] + planes[planeIdx][1] * vertices[vert + 1] + planes[planeIdx][2] * vertices[vert + 2];
}
function rasterizeConvex(heightfield, vertices, triangles, area, flagMergeThreshold, ctx) {
  BuildContext.start(ctx, "RASTERIZE_CONVEX");
  const bounds = _rasterizeConvex_bounds;
  bounds[0] = vertices[0];
  bounds[1] = vertices[1];
  bounds[2] = vertices[2];
  bounds[3] = vertices[0];
  bounds[4] = vertices[1];
  bounds[5] = vertices[2];
  for (let i = 0; i < vertices.length; i += 3) {
    bounds[0] = Math.min(bounds[0], vertices[i + 0]);
    bounds[1] = Math.min(bounds[1], vertices[i + 1]);
    bounds[2] = Math.min(bounds[2], vertices[i + 2]);
    bounds[3] = Math.max(bounds[3], vertices[i + 0]);
    bounds[4] = Math.max(bounds[4], vertices[i + 1]);
    bounds[5] = Math.max(bounds[5], vertices[i + 2]);
  }
  const numTriangles = triangles.length / 3;
  const planes = new Array(triangles.length);
  const triBounds = new Array(numTriangles);
  for (let i = 0; i < triangles.length; i++) {
    planes[i] = [0, 0, 0, 0];
  }
  for (let i = 0; i < numTriangles; i++) {
    triBounds[i] = [0, 0, 0, 0];
  }
  const edge0 = _rasterizeConvex_edge0;
  const edge1 = _rasterizeConvex_edge1;
  for (let j = 0; j < triangles.length; j += 3) {
    const a = triangles[j] * 3;
    const b = triangles[j + 1] * 3;
    const c = triangles[j + 2] * 3;
    edge0[0] = vertices[b] - vertices[a];
    edge0[1] = vertices[b + 1] - vertices[a + 1];
    edge0[2] = vertices[b + 2] - vertices[a + 2];
    edge1[0] = vertices[c] - vertices[a];
    edge1[1] = vertices[c + 1] - vertices[a + 1];
    edge1[2] = vertices[c + 2] - vertices[a + 2];
    const planeIdx = j;
    computePlaneFromEdges(planes, planeIdx, edge0, edge1, vertices, a);
    edge1[0] = vertices[c] - vertices[b];
    edge1[1] = vertices[c + 1] - vertices[b + 1];
    edge1[2] = vertices[c + 2] - vertices[b + 2];
    computePlaneFromEdges(planes, planeIdx + 1, planes[planeIdx], edge1, vertices, b);
    edge1[0] = vertices[a] - vertices[c];
    edge1[1] = vertices[a + 1] - vertices[c + 1];
    edge1[2] = vertices[a + 2] - vertices[c + 2];
    computePlaneFromEdges(planes, planeIdx + 2, planes[planeIdx], edge1, vertices, c);
    let scale4 = 1 / (vertices[a] * planes[planeIdx + 1][0] + vertices[a + 1] * planes[planeIdx + 1][1] + vertices[a + 2] * planes[planeIdx + 1][2] - planes[planeIdx + 1][3]);
    planes[planeIdx + 1][0] *= scale4;
    planes[planeIdx + 1][1] *= scale4;
    planes[planeIdx + 1][2] *= scale4;
    planes[planeIdx + 1][3] *= scale4;
    scale4 = 1 / (vertices[b] * planes[planeIdx + 2][0] + vertices[b + 1] * planes[planeIdx + 2][1] + vertices[b + 2] * planes[planeIdx + 2][2] - planes[planeIdx + 2][3]);
    planes[planeIdx + 2][0] *= scale4;
    planes[planeIdx + 2][1] *= scale4;
    planes[planeIdx + 2][2] *= scale4;
    planes[planeIdx + 2][3] *= scale4;
    const tb = planeIdx / 3;
    triBounds[tb][0] = Math.min(vertices[a], vertices[b], vertices[c]);
    triBounds[tb][1] = Math.min(vertices[a + 2], vertices[b + 2], vertices[c + 2]);
    triBounds[tb][2] = Math.max(vertices[a], vertices[b], vertices[c]);
    triBounds[tb][3] = Math.max(vertices[a + 2], vertices[b + 2], vertices[c + 2]);
  }
  rasterizationFilledShape(heightfield, bounds, area, flagMergeThreshold, (cellFootprint) => intersectConvex(cellFootprint, triangles, vertices, planes, triBounds));
  BuildContext.end(ctx, "RASTERIZE_CONVEX");
}
function overlapBoundsBox3(a, b) {
  if (a[0] > b[3] || a[3] < b[0])
    return false;
  if (a[1] > b[4] || a[4] < b[1])
    return false;
  if (a[2] > b[5] || a[5] < b[2])
    return false;
  return true;
}
function rasterizationFilledShape(heightfield, bounds, area, flagMergeThreshold, intersection) {
  if (!overlapBoundsBox3(heightfield.bounds, bounds)) {
    return;
  }
  bounds[3] = Math.min(bounds[3], heightfield.bounds[3]);
  bounds[5] = Math.min(bounds[5], heightfield.bounds[5]);
  bounds[0] = Math.max(bounds[0], heightfield.bounds[0]);
  bounds[2] = Math.max(bounds[2], heightfield.bounds[2]);
  if (bounds[3] <= bounds[0] || bounds[4] <= bounds[1] || bounds[5] <= bounds[2]) {
    return;
  }
  const inverseCellSize = 1 / heightfield.cellSize;
  const inverseCellHeight = 1 / heightfield.cellHeight;
  const xMin = Math.round((bounds[0] - heightfield.bounds[0]) * inverseCellSize);
  const zMin = Math.round((bounds[2] - heightfield.bounds[2]) * inverseCellSize);
  const xMax = Math.min(heightfield.width - 1, Math.round((bounds[3] - heightfield.bounds[0]) * inverseCellSize));
  const zMax = Math.min(heightfield.height - 1, Math.round((bounds[5] - heightfield.bounds[2]) * inverseCellSize));
  const cellFootprint = _rasterizationFilledShape_cellFootprint;
  cellFootprint[4] = heightfield.bounds[1];
  for (let x = xMin; x <= xMax; x++) {
    for (let z = zMin; z <= zMax; z++) {
      cellFootprint[0] = x * heightfield.cellSize + heightfield.bounds[0];
      cellFootprint[1] = z * heightfield.cellSize + heightfield.bounds[2];
      cellFootprint[2] = cellFootprint[0] + heightfield.cellSize;
      cellFootprint[3] = cellFootprint[1] + heightfield.cellSize;
      const h = intersection(cellFootprint);
      if (h !== void 0) {
        const smin = Math.floor((h[0] - heightfield.bounds[1]) * inverseCellHeight);
        const smax = Math.ceil((h[1] - heightfield.bounds[1]) * inverseCellHeight);
        if (smin !== smax) {
          const ismin = clamp(smin, 0, SPAN_MAX_HEIGHT);
          const ismax = clamp(smax, ismin + 1, SPAN_MAX_HEIGHT);
          addHeightfieldSpan(heightfield, x, z, ismin, ismax, area, flagMergeThreshold);
        }
      }
    }
  }
}
function intersectSphere(cellFootprint, center2, radiusSqr) {
  const x = Math.max(cellFootprint[0], Math.min(center2[0], cellFootprint[2]));
  const y = cellFootprint[4];
  const z = Math.max(cellFootprint[1], Math.min(center2[2], cellFootprint[3]));
  const mx = x - center2[0];
  const my = y - center2[1];
  const mz = z - center2[2];
  const b = my;
  const c = mx * mx + my * my + mz * mz - radiusSqr;
  if (c > 0 && b > 0) {
    return void 0;
  }
  const discr = b * b - c;
  if (discr < 0) {
    return void 0;
  }
  const discrSqrt = Math.sqrt(discr);
  let tmin = -b - discrSqrt;
  const tmax = -b + discrSqrt;
  if (tmin < 0) {
    tmin = 0;
  }
  _intersectSphere_result[0] = y + tmin;
  _intersectSphere_result[1] = y + tmax;
  return _intersectSphere_result;
}
function mergeIntersections(ySpan1, ySpan2) {
  if (ySpan1 === void 0) {
    return ySpan2;
  }
  if (ySpan2 === void 0) {
    return ySpan1;
  }
  _mergeIntersections_result[0] = Math.min(ySpan1[0], ySpan2[0]);
  _mergeIntersections_result[1] = Math.max(ySpan1[1], ySpan2[1]);
  return _mergeIntersections_result;
}
function intersectCapsule(cellFootprint, start2, end2, axis, radiusSqr) {
  const sphere1 = intersectSphere(cellFootprint, start2, radiusSqr);
  let yMin = 0, yMax = 0, hasSphere1 = false;
  if (sphere1 !== void 0) {
    yMin = sphere1[0];
    yMax = sphere1[1];
    hasSphere1 = true;
  }
  const sphere2 = intersectSphere(cellFootprint, end2, radiusSqr);
  let ySpan;
  if (hasSphere1 && sphere2 !== void 0) {
    _mergeIntersections_result[0] = Math.min(yMin, sphere2[0]);
    _mergeIntersections_result[1] = Math.max(yMax, sphere2[1]);
    ySpan = _mergeIntersections_result;
  } else if (hasSphere1) {
    _mergeIntersections_result[0] = yMin;
    _mergeIntersections_result[1] = yMax;
    ySpan = _mergeIntersections_result;
  } else {
    ySpan = sphere2;
  }
  const axisLen2dSqr = axis[0] * axis[0] + axis[2] * axis[2];
  if (axisLen2dSqr > EPSILON2) {
    ySpan = slabsCylinderIntersection(cellFootprint, start2, end2, axis, radiusSqr, ySpan);
  }
  return ySpan;
}
function intersectCylinder(cellFootprint, start2, end2, axis, radiusSqr) {
  _intersectCylinder_point[0] = clamp(start2[0], cellFootprint[0], cellFootprint[2]);
  _intersectCylinder_point[1] = cellFootprint[4];
  _intersectCylinder_point[2] = clamp(start2[2], cellFootprint[1], cellFootprint[3]);
  const cyl1 = rayCylinderIntersection(_intersectCylinder_point, start2, axis, radiusSqr);
  let yMin = 0, yMax = 0, hasCyl1 = false;
  if (cyl1 !== void 0) {
    yMin = cyl1[0];
    yMax = cyl1[1];
    hasCyl1 = true;
  }
  _intersectCylinder_point[0] = clamp(end2[0], cellFootprint[0], cellFootprint[2]);
  _intersectCylinder_point[1] = cellFootprint[4];
  _intersectCylinder_point[2] = clamp(end2[2], cellFootprint[1], cellFootprint[3]);
  const cyl2 = rayCylinderIntersection(_intersectCylinder_point, start2, axis, radiusSqr);
  let ySpan;
  if (hasCyl1 && cyl2 !== void 0) {
    _mergeIntersections_result[0] = Math.min(yMin, cyl2[0]);
    _mergeIntersections_result[1] = Math.max(yMax, cyl2[1]);
    ySpan = _mergeIntersections_result;
  } else if (hasCyl1) {
    _mergeIntersections_result[0] = yMin;
    _mergeIntersections_result[1] = yMax;
    ySpan = _mergeIntersections_result;
  } else if (cyl2 !== void 0) {
    _mergeIntersections_result[0] = cyl2[0];
    _mergeIntersections_result[1] = cyl2[1];
    ySpan = _mergeIntersections_result;
  }
  const axisLen2dSqr = axis[0] * axis[0] + axis[2] * axis[2];
  if (axisLen2dSqr > EPSILON2) {
    ySpan = slabsCylinderIntersection(cellFootprint, start2, end2, axis, radiusSqr, ySpan);
  }
  if (axis[1] * axis[1] > EPSILON2) {
    const ds = vec3_exports.dot(axis, start2);
    const de = vec3_exports.dot(axis, end2);
    for (let i = 0; i < 4; i++) {
      const x = cellFootprint[i + 1 & 2];
      const z = cellFootprint[(i & 2) + 1];
      const dotAxisA = axis[0] * x + axis[1] * cellFootprint[4] + axis[2] * z;
      let t = (ds - dotAxisA) / axis[1];
      _intersectCylinder_rectangleOnStartPlane[i][0] = x;
      _intersectCylinder_rectangleOnStartPlane[i][1] = cellFootprint[4] + t;
      _intersectCylinder_rectangleOnStartPlane[i][2] = z;
      t = (de - dotAxisA) / axis[1];
      _intersectCylinder_rectangleOnEndPlane[i][0] = x;
      _intersectCylinder_rectangleOnEndPlane[i][1] = cellFootprint[4] + t;
      _intersectCylinder_rectangleOnEndPlane[i][2] = z;
    }
    for (let i = 0; i < 4; i++) {
      ySpan = cylinderCapIntersection(start2, radiusSqr, ySpan, i, _intersectCylinder_rectangleOnStartPlane);
      ySpan = cylinderCapIntersection(end2, radiusSqr, ySpan, i, _intersectCylinder_rectangleOnEndPlane);
    }
  }
  return ySpan;
}
function cylinderCapIntersection(start2, radiusSqr, ySpan, i, rectangleOnPlane) {
  const j = (i + 1) % 4;
  _cylinderCapIntersection_m[0] = rectangleOnPlane[i][0] - start2[0];
  _cylinderCapIntersection_m[1] = rectangleOnPlane[i][1] - start2[1];
  _cylinderCapIntersection_m[2] = rectangleOnPlane[i][2] - start2[2];
  _cylinderCapIntersection_d[0] = rectangleOnPlane[j][0] - rectangleOnPlane[i][0];
  _cylinderCapIntersection_d[1] = rectangleOnPlane[j][1] - rectangleOnPlane[i][1];
  _cylinderCapIntersection_d[2] = rectangleOnPlane[j][2] - rectangleOnPlane[i][2];
  const dl = vec3_exports.dot(_cylinderCapIntersection_d, _cylinderCapIntersection_d);
  const b = vec3_exports.dot(_cylinderCapIntersection_m, _cylinderCapIntersection_d) / dl;
  const c = (vec3_exports.dot(_cylinderCapIntersection_m, _cylinderCapIntersection_m) - radiusSqr) / dl;
  const discr = b * b - c;
  if (discr > EPSILON2) {
    const discrSqrt = Math.sqrt(discr);
    let t1 = -b - discrSqrt;
    let t2 = -b + discrSqrt;
    if (t1 <= 1 && t2 >= 0) {
      t1 = Math.max(0, t1);
      t2 = Math.min(1, t2);
      const y1 = rectangleOnPlane[i][1] + t1 * _cylinderCapIntersection_d[1];
      const y2 = rectangleOnPlane[i][1] + t2 * _cylinderCapIntersection_d[1];
      _cylinderCapIntersection_y[0] = Math.min(y1, y2);
      _cylinderCapIntersection_y[1] = Math.max(y1, y2);
      ySpan = mergeIntersections(ySpan, _cylinderCapIntersection_y);
    }
  }
  return ySpan;
}
function slabsCylinderIntersection(cellFootprint, start2, end2, axis, radiusSqr, ySpan) {
  if (Math.min(start2[0], end2[0]) < cellFootprint[0]) {
    ySpan = mergeIntersections(ySpan, xSlabCylinderIntersection(cellFootprint, start2, axis, radiusSqr, cellFootprint[0]));
  }
  if (Math.max(start2[0], end2[0]) > cellFootprint[2]) {
    ySpan = mergeIntersections(ySpan, xSlabCylinderIntersection(cellFootprint, start2, axis, radiusSqr, cellFootprint[2]));
  }
  if (Math.min(start2[2], end2[2]) < cellFootprint[1]) {
    ySpan = mergeIntersections(ySpan, zSlabCylinderIntersection(cellFootprint, start2, axis, radiusSqr, cellFootprint[1]));
  }
  if (Math.max(start2[2], end2[2]) > cellFootprint[3]) {
    ySpan = mergeIntersections(ySpan, zSlabCylinderIntersection(cellFootprint, start2, axis, radiusSqr, cellFootprint[3]));
  }
  return ySpan;
}
function xSlabCylinderIntersection(cellFootprint, start2, axis, radiusSqr, x) {
  return rayCylinderIntersection(xSlabRayIntersection(cellFootprint, start2, axis, x), start2, axis, radiusSqr);
}
function xSlabRayIntersection(cellFootprint, start2, direction, x) {
  const t = (x - start2[0]) / direction[0];
  _xSlabRayIntersection_result[0] = x;
  _xSlabRayIntersection_result[1] = cellFootprint[4];
  _xSlabRayIntersection_result[2] = clamp(start2[2] + t * direction[2], cellFootprint[1], cellFootprint[3]);
  return _xSlabRayIntersection_result;
}
function zSlabCylinderIntersection(cellFootprint, start2, axis, radiusSqr, z) {
  return rayCylinderIntersection(zSlabRayIntersection(cellFootprint, start2, axis, z), start2, axis, radiusSqr);
}
function zSlabRayIntersection(cellFootprint, start2, direction, z) {
  const t = (z - start2[2]) / direction[2];
  _zSlabRayIntersection_result[0] = clamp(start2[0] + t * direction[0], cellFootprint[0], cellFootprint[2]);
  _zSlabRayIntersection_result[1] = cellFootprint[4];
  _zSlabRayIntersection_result[2] = z;
  return _zSlabRayIntersection_result;
}
function rayCylinderIntersection(point, start2, axis, radiusSqr) {
  const d = axis;
  _rayCylinderIntersection_m[0] = point[0] - start2[0];
  _rayCylinderIntersection_m[1] = point[1] - start2[1];
  _rayCylinderIntersection_m[2] = point[2] - start2[2];
  const md = vec3_exports.dot(_rayCylinderIntersection_m, d);
  const nd = axis[1];
  const dd = vec3_exports.dot(d, d);
  const nn = 1;
  const mn = _rayCylinderIntersection_m[1];
  const a = dd - nd * nd;
  const k = vec3_exports.dot(_rayCylinderIntersection_m, _rayCylinderIntersection_m) - radiusSqr;
  const c = dd * k - md * md;
  if (Math.abs(a) < EPSILON2) {
    if (c > 0) {
      return void 0;
    }
    const t12 = -mn / nn;
    const t22 = (nd - mn) / nn;
    _rayCylinderIntersection_result[0] = point[1] + Math.min(t12, t22);
    _rayCylinderIntersection_result[1] = point[1] + Math.max(t12, t22);
    return _rayCylinderIntersection_result;
  }
  const b = dd * mn - nd * md;
  const discr = b * b - a * c;
  if (discr < 0) {
    return void 0;
  }
  const discSqrt = Math.sqrt(discr);
  let t1 = (-b - discSqrt) / a;
  let t2 = (-b + discSqrt) / a;
  if (md + t1 * nd < 0) {
    t1 = -md / nd;
    if (k + t1 * (2 * mn + t1 * nn) > 0) {
      return void 0;
    }
  } else if (md + t1 * nd > dd) {
    t1 = (dd - md) / nd;
    if (k + dd - 2 * md + t1 * (2 * (mn - nd) + t1 * nn) > 0) {
      return void 0;
    }
  }
  if (md + t2 * nd < 0) {
    t2 = -md / nd;
    if (k + t2 * (2 * mn + t2 * nn) > 0) {
      return void 0;
    }
  } else if (md + t2 * nd > dd) {
    t2 = (dd - md) / nd;
    if (k + dd - 2 * md + t2 * (2 * (mn - nd) + t2 * nn) > 0) {
      return void 0;
    }
  }
  _rayCylinderIntersection_result[0] = point[1] + Math.min(t1, t2);
  _rayCylinderIntersection_result[1] = point[1] + Math.max(t1, t2);
  return _rayCylinderIntersection_result;
}
function intersectBox(cellFootprint, vertices, planes) {
  let yMin = Infinity;
  let yMax = -Infinity;
  for (let i = 0; i < 8; i++) {
    const vi = i * 3;
    if (vertices[vi] >= cellFootprint[0] && vertices[vi] < cellFootprint[2] && vertices[vi + 2] >= cellFootprint[1] && vertices[vi + 2] < cellFootprint[3]) {
      yMin = Math.min(yMin, vertices[vi + 1]);
      yMax = Math.max(yMax, vertices[vi + 1]);
    }
  }
  _intersectBox_point[1] = cellFootprint[4];
  for (let i = 0; i < 4; i++) {
    _intersectBox_point[0] = (i & 1) === 0 ? cellFootprint[0] : cellFootprint[2];
    _intersectBox_point[2] = (i & 2) === 0 ? cellFootprint[1] : cellFootprint[3];
    for (let j = 0; j < 6; j++) {
      if (Math.abs(planes[j][1]) > EPSILON2) {
        const dotNormalPoint = vec3_exports.dot(planes[j], _intersectBox_point);
        const t = (planes[j][3] - dotNormalPoint) / planes[j][1];
        const y = _intersectBox_point[1] + t;
        let valid = true;
        for (let k = 0; k < 6; k++) {
          if (k !== j) {
            if (_intersectBox_point[0] * planes[k][0] + y * planes[k][1] + _intersectBox_point[2] * planes[k][2] > planes[k][3]) {
              valid = false;
              break;
            }
          }
        }
        if (valid) {
          yMin = Math.min(yMin, y);
          yMax = Math.max(yMax, y);
        }
      }
    }
  }
  for (let i = 0; i < BOX_EDGES.length; i += 2) {
    const vi = BOX_EDGES[i] * 3;
    const vj = BOX_EDGES[i + 1] * 3;
    const x = vertices[vi];
    const z = vertices[vi + 2];
    const y = vertices[vi + 1];
    const dx = vertices[vj] - x;
    const dy = vertices[vj + 1] - y;
    const dz = vertices[vj + 2] - z;
    if (Math.abs(dx) > EPSILON2) {
      let iy = xSlabSegmentIntersection(cellFootprint, x, y, z, dx, dy, dz, cellFootprint[0]);
      if (iy !== void 0) {
        yMin = Math.min(yMin, iy);
        yMax = Math.max(yMax, iy);
      }
      iy = xSlabSegmentIntersection(cellFootprint, x, y, z, dx, dy, dz, cellFootprint[2]);
      if (iy !== void 0) {
        yMin = Math.min(yMin, iy);
        yMax = Math.max(yMax, iy);
      }
    }
    if (Math.abs(dz) > EPSILON2) {
      let iy = zSlabSegmentIntersection(cellFootprint, x, y, z, dx, dy, dz, cellFootprint[1]);
      if (iy !== void 0) {
        yMin = Math.min(yMin, iy);
        yMax = Math.max(yMax, iy);
      }
      iy = zSlabSegmentIntersection(cellFootprint, x, y, z, dx, dy, dz, cellFootprint[3]);
      if (iy !== void 0) {
        yMin = Math.min(yMin, iy);
        yMax = Math.max(yMax, iy);
      }
    }
  }
  if (yMin <= yMax) {
    _intersectBox_result[0] = yMin;
    _intersectBox_result[1] = yMax;
    return _intersectBox_result;
  }
  return void 0;
}
function intersectConvex(cellFootprint, triangles, verts, planes, triBounds) {
  let yMin = Infinity;
  let yMax = -Infinity;
  for (let tr = 0, tri = 0; tri < triangles.length; tr++, tri += 3) {
    if (triBounds[tr][0] > cellFootprint[2] || triBounds[tr][2] < cellFootprint[0] || triBounds[tr][1] > cellFootprint[3] || triBounds[tr][3] < cellFootprint[1]) {
      continue;
    }
    if (Math.abs(planes[tri][1]) < EPSILON2) {
      continue;
    }
    for (let i = 0; i < 3; i++) {
      const vi = triangles[tri + i] * 3;
      const vj = triangles[tri + (i + 1) % 3] * 3;
      const x = verts[vi];
      const z = verts[vi + 2];
      if (x >= cellFootprint[0] && x <= cellFootprint[2] && z >= cellFootprint[1] && z <= cellFootprint[3]) {
        yMin = Math.min(yMin, verts[vi + 1]);
        yMax = Math.max(yMax, verts[vi + 1]);
      }
      const y = verts[vi + 1];
      const dx = verts[vj] - x;
      const dy = verts[vj + 1] - y;
      const dz = verts[vj + 2] - z;
      if (Math.abs(dx) > EPSILON2) {
        let iy = xSlabSegmentIntersection(cellFootprint, x, y, z, dx, dy, dz, cellFootprint[0]);
        if (iy !== void 0) {
          yMin = Math.min(yMin, iy);
          yMax = Math.max(yMax, iy);
        }
        iy = xSlabSegmentIntersection(cellFootprint, x, y, z, dx, dy, dz, cellFootprint[2]);
        if (iy !== void 0) {
          yMin = Math.min(yMin, iy);
          yMax = Math.max(yMax, iy);
        }
      }
      if (Math.abs(dz) > EPSILON2) {
        let iy = zSlabSegmentIntersection(cellFootprint, x, y, z, dx, dy, dz, cellFootprint[1]);
        if (iy !== void 0) {
          yMin = Math.min(yMin, iy);
          yMax = Math.max(yMax, iy);
        }
        iy = zSlabSegmentIntersection(cellFootprint, x, y, z, dx, dy, dz, cellFootprint[3]);
        if (iy !== void 0) {
          yMin = Math.min(yMin, iy);
          yMax = Math.max(yMax, iy);
        }
      }
    }
    _intersectConvex_point[1] = cellFootprint[4];
    for (let i = 0; i < 4; i++) {
      _intersectConvex_point[0] = (i & 1) === 0 ? cellFootprint[0] : cellFootprint[2];
      _intersectConvex_point[2] = (i & 2) === 0 ? cellFootprint[1] : cellFootprint[3];
      const y = rayTriangleIntersection(_intersectConvex_point, tri, planes);
      if (y !== void 0) {
        yMin = Math.min(yMin, y);
        yMax = Math.max(yMax, y);
      }
    }
  }
  if (yMin <= yMax) {
    _intersectConvex_result[0] = yMin;
    _intersectConvex_result[1] = yMax;
    return _intersectConvex_result;
  }
  return void 0;
}
function xSlabSegmentIntersection(cellFootprint, x, y, z, dx, dy, dz, slabX) {
  const x2 = x + dx;
  if (x < slabX && x2 > slabX || x > slabX && x2 < slabX) {
    const t = (slabX - x) / dx;
    const iz = z + dz * t;
    if (iz >= cellFootprint[1] && iz <= cellFootprint[3]) {
      return y + dy * t;
    }
  }
  return void 0;
}
function zSlabSegmentIntersection(cellFootprint, x, y, z, dx, dy, dz, slabZ) {
  const z2 = z + dz;
  if (z < slabZ && z2 > slabZ || z > slabZ && z2 < slabZ) {
    const t = (slabZ - z) / dz;
    const ix = x + dx * t;
    if (ix >= cellFootprint[0] && ix <= cellFootprint[2]) {
      return y + dy * t;
    }
  }
  return void 0;
}
function rayTriangleIntersection(point, planeIdx, planes) {
  const t = (planes[planeIdx][3] - vec3_exports.dot(planes[planeIdx], point)) / planes[planeIdx][1];
  _rayTriangleIntersection_s[0] = point[0];
  _rayTriangleIntersection_s[1] = point[1] + t;
  _rayTriangleIntersection_s[2] = point[2];
  const u = vec3_exports.dot(_rayTriangleIntersection_s, planes[planeIdx + 1]) - planes[planeIdx + 1][3];
  if (u < 0 || u > 1) {
    return void 0;
  }
  const v = vec3_exports.dot(_rayTriangleIntersection_s, planes[planeIdx + 2]) - planes[planeIdx + 2][3];
  if (v < 0) {
    return void 0;
  }
  const w = 1 - u - v;
  if (w < 0) {
    return void 0;
  }
  return _rayTriangleIntersection_s[1];
}
var _edge0 = vec3_exports.create();
var _edge1 = vec3_exports.create();
var calcTriNormal = (inV0, inV1, inV2, outFaceNormal) => {
  vec3_exports.subtract(_edge0, inV1, inV0);
  vec3_exports.subtract(_edge1, inV2, inV0);
  vec3_exports.cross(outFaceNormal, _edge0, _edge1);
  vec3_exports.normalize(outFaceNormal, outFaceNormal);
};
var _triangleNormal2 = vec3_exports.create();
var _v02 = vec3_exports.create();
var _v12 = vec3_exports.create();
var _v22 = vec3_exports.create();
var markWalkableTriangles = (inVertices, inIndices, outTriAreaIds, walkableSlopeAngle = 45) => {
  const walkableThr = Math.cos(walkableSlopeAngle / 180 * Math.PI);
  const numTris = inIndices.length / 3;
  for (let i = 0; i < numTris; ++i) {
    const triStartIndex = i * 3;
    const i0 = inIndices[triStartIndex];
    const i1 = inIndices[triStartIndex + 1];
    const i2 = inIndices[triStartIndex + 2];
    const v0 = vec3_exports.fromBuffer(_v02, inVertices, i0 * 3);
    const v1 = vec3_exports.fromBuffer(_v12, inVertices, i1 * 3);
    const v2 = vec3_exports.fromBuffer(_v22, inVertices, i2 * 3);
    calcTriNormal(v0, v1, v2, _triangleNormal2);
    if (_triangleNormal2[1] > walkableThr) {
      outTriAreaIds[i] = WALKABLE_AREA;
    }
  }
};
var clearUnwalkableTriangles = (inVertices, inIndices, inOutTriAreaIds, walkableSlopeAngle = 45) => {
  const walkableThr = Math.cos(walkableSlopeAngle / 180 * Math.PI);
  const numTris = inIndices.length / 3;
  for (let i = 0; i < numTris; ++i) {
    const triStartIndex = i * 3;
    const i0 = inIndices[triStartIndex];
    const i1 = inIndices[triStartIndex + 1];
    const i2 = inIndices[triStartIndex + 2];
    const v0 = vec3_exports.fromBuffer(_v02, inVertices, i0 * 3);
    const v1 = vec3_exports.fromBuffer(_v12, inVertices, i1 * 3);
    const v2 = vec3_exports.fromBuffer(_v22, inVertices, i2 * 3);
    calcTriNormal(v0, v1, v2, _triangleNormal2);
    if (_triangleNormal2[1] <= walkableThr) {
      inOutTriAreaIds[i] = NULL_AREA;
    }
  }
};
var calculateMeshBounds = (outBounds, inVertices, inIndices) => {
  outBounds[0] = Number.POSITIVE_INFINITY;
  outBounds[1] = Number.POSITIVE_INFINITY;
  outBounds[2] = Number.POSITIVE_INFINITY;
  outBounds[3] = Number.NEGATIVE_INFINITY;
  outBounds[4] = Number.NEGATIVE_INFINITY;
  outBounds[5] = Number.NEGATIVE_INFINITY;
  const numTris = inIndices.length / 3;
  for (let i = 0; i < numTris; ++i) {
    const triStartIndex = i * 3;
    for (let j = 0; j < 3; ++j) {
      const index = inIndices[triStartIndex + j];
      const x = inVertices[index * 3];
      const y = inVertices[index * 3 + 1];
      const z = inVertices[index * 3 + 2];
      outBounds[0] = Math.min(outBounds[0], x);
      outBounds[1] = Math.min(outBounds[1], y);
      outBounds[2] = Math.min(outBounds[2], z);
      outBounds[3] = Math.max(outBounds[3], x);
      outBounds[4] = Math.max(outBounds[4], y);
      outBounds[5] = Math.max(outBounds[5], z);
    }
  }
  return outBounds;
};
var buildPolyNeighbours = (polys, vertices, borderSize, minX, minZ, maxX, maxZ) => {
  for (const poly of polys) {
    poly.neis = new Array(poly.vertices.length).fill(MESH_NULL_IDX);
  }
  buildMeshAdjacency(polys, vertices.length / 3);
  if (borderSize > 0) {
    findPortalEdges(polys, vertices, minX, minZ, maxX, maxZ);
  }
  finalizePolyNeighbours(polys);
};
var buildMeshAdjacency = (polys, vertexCount) => {
  const polygonCount = polys.length;
  const maxEdgeCount = polys.reduce((sum, poly) => sum + poly.vertices.length, 0);
  const firstEdge = new Array(vertexCount).fill(MESH_NULL_IDX);
  const nextEdge = new Array(maxEdgeCount).fill(MESH_NULL_IDX);
  let edgeCount = 0;
  const edges = [];
  for (let i = 0; i < vertexCount; i++) {
    firstEdge[i] = MESH_NULL_IDX;
  }
  for (let i = 0; i < polygonCount; i++) {
    const poly = polys[i];
    for (let j = 0; j < poly.vertices.length; j++) {
      const v0 = poly.vertices[j];
      const v1 = poly.vertices[(j + 1) % poly.vertices.length];
      if (v0 < v1) {
        const edge = {
          vert: [v0, v1],
          poly: [i, i],
          polyEdge: [j, 0]
        };
        edges[edgeCount] = edge;
        nextEdge[edgeCount] = firstEdge[v0];
        firstEdge[v0] = edgeCount;
        edgeCount++;
      }
    }
  }
  for (let i = 0; i < polygonCount; i++) {
    const poly = polys[i];
    for (let j = 0; j < poly.vertices.length; j++) {
      const v0 = poly.vertices[j];
      const v1 = poly.vertices[(j + 1) % poly.vertices.length];
      if (v0 > v1) {
        for (let e = firstEdge[v1]; e !== MESH_NULL_IDX; e = nextEdge[e]) {
          const edge = edges[e];
          if (edge.vert[1] === v0 && edge.poly[0] === edge.poly[1]) {
            edge.poly[1] = i;
            edge.polyEdge[1] = j;
            break;
          }
        }
      }
    }
  }
  for (let i = 0; i < edgeCount; i++) {
    const e = edges[i];
    if (e.poly[0] !== e.poly[1]) {
      polys[e.poly[0]].neis[e.polyEdge[0]] = e.poly[1];
      polys[e.poly[1]].neis[e.polyEdge[1]] = e.poly[0];
    }
  }
};
var findPortalEdges = (polys, vertices, minX, minZ, maxX, maxZ) => {
  const va = [0, 0, 0];
  const vb = [0, 0, 0];
  for (let i = 0; i < polys.length; i++) {
    const poly = polys[i];
    for (let j = 0; j < poly.vertices.length; j++) {
      if (poly.neis[j] !== MESH_NULL_IDX) {
        continue;
      }
      const nj = (j + 1) % poly.vertices.length;
      va[0] = vertices[poly.vertices[j] * 3];
      va[1] = vertices[poly.vertices[j] * 3 + 1];
      va[2] = vertices[poly.vertices[j] * 3 + 2];
      vb[0] = vertices[poly.vertices[nj] * 3];
      vb[1] = vertices[poly.vertices[nj] * 3 + 1];
      vb[2] = vertices[poly.vertices[nj] * 3 + 2];
      if (va[0] === minX && vb[0] === minX) {
        poly.neis[j] = POLY_NEIS_FLAG_EXT_LINK | 0;
      } else if (va[2] === maxZ && vb[2] === maxZ) {
        poly.neis[j] = POLY_NEIS_FLAG_EXT_LINK | 1;
      } else if (va[0] === maxX && vb[0] === maxX) {
        poly.neis[j] = POLY_NEIS_FLAG_EXT_LINK | 2;
      } else if (va[2] === minZ && vb[2] === minZ) {
        poly.neis[j] = POLY_NEIS_FLAG_EXT_LINK | 3;
      }
    }
  }
};
var finalizePolyNeighbours = (polys) => {
  for (const poly of polys) {
    for (let i = 0; i < poly.neis.length; i++) {
      const neiValue = poly.neis[i];
      if (neiValue & POLY_NEIS_FLAG_EXT_LINK) {
        const dir = neiValue & 15;
        if (dir === 15) {
          poly.neis[i] = 0;
        } else if (dir === 0) {
          poly.neis[i] = POLY_NEIS_FLAG_EXT_LINK | 4;
        } else if (dir === 1) {
          poly.neis[i] = POLY_NEIS_FLAG_EXT_LINK | 2;
        } else if (dir === 2) {
          poly.neis[i] = POLY_NEIS_FLAG_EXT_LINK | 0;
        } else if (dir === 3) {
          poly.neis[i] = POLY_NEIS_FLAG_EXT_LINK | 6;
        } else {
          poly.neis[i] = 0;
        }
      } else {
        poly.neis[i] = neiValue + 1;
      }
    }
  }
};
var polyMeshToTilePolys = (polyMesh) => {
  const vertices = polyMesh.vertices.slice();
  const nvp = polyMesh.maxVerticesPerPoly;
  const nPolys = polyMesh.nPolys;
  const polys = [];
  for (let i = 0; i < nPolys; i++) {
    const poly = {
      vertices: [],
      neis: [],
      flags: polyMesh.flags[i],
      area: polyMesh.areas[i]
    };
    const polyStart = i * nvp;
    for (let j = 0; j < nvp; j++) {
      const vertIndex = polyMesh.polys[polyStart + j];
      if (vertIndex === MESH_NULL_IDX)
        break;
      poly.vertices.push(vertIndex);
    }
    polys.push(poly);
  }
  buildPolyNeighbours(polys, vertices, polyMesh.borderSize, 0, 0, polyMesh.localWidth, polyMesh.localHeight);
  for (let i = 0; i < vertices.length; i += 3) {
    vertices[i] = polyMesh.bounds[0] + vertices[i] * polyMesh.cellSize;
    vertices[i + 1] = polyMesh.bounds[1] + vertices[i + 1] * polyMesh.cellHeight;
    vertices[i + 2] = polyMesh.bounds[2] + vertices[i + 2] * polyMesh.cellSize;
  }
  return {
    vertices,
    polys
  };
};
var polygonsToNavMeshTilePolys = (polygons, vertices, borderSize, bounds) => {
  const polys = [];
  for (const poly of polygons) {
    polys.push({
      vertices: poly.vertices,
      flags: poly.flags,
      area: poly.area,
      neis: []
    });
  }
  const minX = bounds[0];
  const minZ = bounds[2];
  const maxX = bounds[3];
  const maxZ = bounds[5];
  buildPolyNeighbours(polys, vertices, borderSize, minX, minZ, maxX, maxZ);
  return {
    vertices,
    polys
  };
};
var polysToTileDetailMesh = (polys) => {
  const detailTriangles = [];
  const detailMeshes = [];
  let tbase = 0;
  for (let polyId = 0; polyId < polys.length; polyId++) {
    const poly = polys[polyId];
    const nv = poly.vertices.length;
    const detailMesh = {
      verticesBase: 0,
      // no additional detail vertices when triangulating from polys
      verticesCount: 0,
      // no additional detail vertices when triangulating from polys
      trianglesBase: tbase,
      // starting triangle index
      trianglesCount: nv - 2
      // number of triangles in fan triangulation
    };
    detailMeshes[polyId] = detailMesh;
    for (let j = 2; j < nv; j++) {
      detailTriangles.push(0);
      detailTriangles.push(j - 1);
      detailTriangles.push(j);
      let edgeFlags = 1 << 2;
      if (j === 2)
        edgeFlags |= 1 << 0;
      if (j === nv - 1)
        edgeFlags |= 1 << 4;
      detailTriangles.push(edgeFlags);
      tbase++;
    }
  }
  return {
    detailMeshes,
    detailTriangles,
    detailVertices: []
  };
};
var polyMeshDetailToTileDetailMesh = (polys, polyMeshDetail) => {
  const detailMeshes = [];
  const detailVertices = [];
  let vbase = 0;
  for (let i = 0; i < polys.length; i++) {
    const poly = polys[i];
    const nPolyVertices = poly.vertices.length;
    const vb = polyMeshDetail.meshes[i * 4];
    const nDetailVertices = polyMeshDetail.meshes[i * 4 + 1];
    const trianglesBase = polyMeshDetail.meshes[i * 4 + 2];
    const trianglesCount = polyMeshDetail.meshes[i * 4 + 3];
    const nAdditionalDetailVertices = nDetailVertices - nPolyVertices;
    const detailMesh = {
      verticesBase: vbase,
      verticesCount: nAdditionalDetailVertices,
      trianglesBase,
      trianglesCount
    };
    detailMeshes[i] = detailMesh;
    if (nAdditionalDetailVertices > 0) {
      for (let j = nPolyVertices; j < nDetailVertices; j++) {
        const detailVertIndex = (vb + j) * 3;
        detailVertices.push(polyMeshDetail.vertices[detailVertIndex], polyMeshDetail.vertices[detailVertIndex + 1], polyMeshDetail.vertices[detailVertIndex + 2]);
      }
      vbase += nAdditionalDetailVertices;
    }
  }
  return {
    detailMeshes,
    detailVertices,
    detailTriangles: polyMeshDetail.triangles
  };
};
var VERTEX_Y_TOLERANCE = 2;
var addVertex = (x, y, z, vertices, vflags, vertexMap) => {
  const keyXZ = `${x},${z}`;
  const bucket = vertexMap[keyXZ];
  if (bucket) {
    for (let i2 = 0; i2 < bucket.length; i2++) {
      const entry = bucket[i2];
      const [entryY, idx] = entry;
      if (Math.abs(entryY - y) <= VERTEX_Y_TOLERANCE) {
        return idx;
      }
    }
  }
  const i = Math.floor(vertices.length / 3);
  vertices.push(x, y, z);
  const newEntry = [y, i];
  if (bucket) {
    bucket.push(newEntry);
  } else {
    vertexMap[keyXZ] = [newEntry];
  }
  vflags.push(0);
  return i;
};
var prev$1 = (i, n) => i - 1 >= 0 ? i - 1 : n - 1;
var next$1 = (i, n) => i + 1 < n ? i + 1 : 0;
var area2 = (vertexA, vertexB, vertexC) => {
  return (vertexB[0] - vertexA[0]) * (vertexC[2] - vertexA[2]) - (vertexC[0] - vertexA[0]) * (vertexB[2] - vertexA[2]);
};
var xorb = (x, y) => !x !== !y;
var left = (firstVertex, secondVertex, testVertex) => area2(firstVertex, secondVertex, testVertex) < 0;
var leftOn = (firstVertex, secondVertex, testVertex) => area2(firstVertex, secondVertex, testVertex) <= 0;
var collinear = (firstVertex, secondVertex, testVertex) => area2(firstVertex, secondVertex, testVertex) === 0;
var intersectProp = (segmentAStart, segmentAEnd, segmentBStart, segmentBEnd) => {
  if (collinear(segmentAStart, segmentAEnd, segmentBStart) || collinear(segmentAStart, segmentAEnd, segmentBEnd) || collinear(segmentBStart, segmentBEnd, segmentAStart) || collinear(segmentBStart, segmentBEnd, segmentAEnd)) {
    return false;
  }
  return xorb(left(segmentAStart, segmentAEnd, segmentBStart), left(segmentAStart, segmentAEnd, segmentBEnd)) && xorb(left(segmentBStart, segmentBEnd, segmentAStart), left(segmentBStart, segmentBEnd, segmentAEnd));
};
var between = (startVertex, endVertex, testVertex) => {
  if (!collinear(startVertex, endVertex, testVertex))
    return false;
  if (startVertex[0] !== endVertex[0]) {
    return startVertex[0] <= testVertex[0] && testVertex[0] <= endVertex[0] || startVertex[0] >= testVertex[0] && testVertex[0] >= endVertex[0];
  }
  return startVertex[2] <= testVertex[2] && testVertex[2] <= endVertex[2] || startVertex[2] >= testVertex[2] && testVertex[2] >= endVertex[2];
};
var intersect = (segmentAStart, segmentAEnd, segmentBStart, segmentBEnd) => {
  if (intersectProp(segmentAStart, segmentAEnd, segmentBStart, segmentBEnd))
    return true;
  return between(segmentAStart, segmentAEnd, segmentBStart) || between(segmentAStart, segmentAEnd, segmentBEnd) || between(segmentBStart, segmentBEnd, segmentAStart) || between(segmentBStart, segmentBEnd, segmentAEnd);
};
var vec3EqualXZ = (vertexA, vertexB) => vertexA[0] === vertexB[0] && vertexA[2] === vertexB[2];
var _diagonalStart = vec3_exports.create();
var _diagonalEnd = vec3_exports.create();
var _edgeStart = vec3_exports.create();
var _edgeEnd = vec3_exports.create();
var diagonalie = (startVertexIdx, endVertexIdx, polygonVertexCount, vertices, vertexIndices) => {
  const diagonalStart = vec3_exports.fromBuffer(_diagonalStart, vertices, (vertexIndices[startVertexIdx] & 268435455) * 4);
  const diagonalEnd = vec3_exports.fromBuffer(_diagonalEnd, vertices, (vertexIndices[endVertexIdx] & 268435455) * 4);
  for (let k = 0; k < polygonVertexCount; k++) {
    const k1 = next$1(k, polygonVertexCount);
    if (!(k === startVertexIdx || k1 === startVertexIdx || k === endVertexIdx || k1 === endVertexIdx)) {
      const edgeStart = vec3_exports.fromBuffer(_edgeStart, vertices, (vertexIndices[k] & 268435455) * 4);
      const edgeEnd = vec3_exports.fromBuffer(_edgeEnd, vertices, (vertexIndices[k1] & 268435455) * 4);
      if (vec3EqualXZ(diagonalStart, edgeStart) || vec3EqualXZ(diagonalEnd, edgeStart) || vec3EqualXZ(diagonalStart, edgeEnd) || vec3EqualXZ(diagonalEnd, edgeEnd)) {
        continue;
      }
      if (intersect(diagonalStart, diagonalEnd, edgeStart, edgeEnd)) {
        return false;
      }
    }
  }
  return true;
};
var _coneVertex = vec3_exports.create();
var _testVertex = vec3_exports.create();
var _nextVertex = vec3_exports.create();
var _prevVertex = vec3_exports.create();
var inCone = (coneVertexIdx, testVertexIdx, polygonVertexCount, vertices, vertexIndices) => {
  const coneVertex = vec3_exports.fromBuffer(_coneVertex, vertices, (vertexIndices[coneVertexIdx] & 268435455) * 4);
  const testVertex = vec3_exports.fromBuffer(_testVertex, vertices, (vertexIndices[testVertexIdx] & 268435455) * 4);
  const nextVertex = vec3_exports.fromBuffer(_nextVertex, vertices, (vertexIndices[next$1(coneVertexIdx, polygonVertexCount)] & 268435455) * 4);
  const prevVertex = vec3_exports.fromBuffer(_prevVertex, vertices, (vertexIndices[prev$1(coneVertexIdx, polygonVertexCount)] & 268435455) * 4);
  if (leftOn(prevVertex, coneVertex, nextVertex)) {
    return left(coneVertex, testVertex, prevVertex) && left(testVertex, coneVertex, nextVertex);
  }
  return !(leftOn(coneVertex, testVertex, nextVertex) && leftOn(testVertex, coneVertex, prevVertex));
};
var diagonal = (startVertexIdx, endVertexIdx, polygonVertexCount, vertices, vertexIndices) => {
  return inCone(startVertexIdx, endVertexIdx, polygonVertexCount, vertices, vertexIndices) && diagonalie(startVertexIdx, endVertexIdx, polygonVertexCount, vertices, vertexIndices);
};
var diagonalieLoose = (startVertexIdx, endVertexIdx, polygonVertexCount, vertices, vertexIndices) => {
  const diagonalStart = vec3_exports.fromBuffer(_diagonalStart, vertices, (vertexIndices[startVertexIdx] & 268435455) * 4);
  const diagonalEnd = vec3_exports.fromBuffer(_diagonalEnd, vertices, (vertexIndices[endVertexIdx] & 268435455) * 4);
  for (let k = 0; k < polygonVertexCount; k++) {
    const k1 = next$1(k, polygonVertexCount);
    if (!(k === startVertexIdx || k1 === startVertexIdx || k === endVertexIdx || k1 === endVertexIdx)) {
      const edgeStart = vec3_exports.fromBuffer(_edgeStart, vertices, (vertexIndices[k] & 268435455) * 4);
      const edgeEnd = vec3_exports.fromBuffer(_edgeEnd, vertices, (vertexIndices[k1] & 268435455) * 4);
      if (vec3EqualXZ(diagonalStart, edgeStart) || vec3EqualXZ(diagonalEnd, edgeStart) || vec3EqualXZ(diagonalStart, edgeEnd) || vec3EqualXZ(diagonalEnd, edgeEnd)) {
        continue;
      }
      if (intersectProp(diagonalStart, diagonalEnd, edgeStart, edgeEnd)) {
        return false;
      }
    }
  }
  return true;
};
var inConeLoose = (coneVertexIdx, testVertexIdx, polygonVertexCount, vertices, vertexIndices) => {
  const coneVertex = vec3_exports.fromBuffer(_coneVertex, vertices, (vertexIndices[coneVertexIdx] & 268435455) * 4);
  const testVertex = vec3_exports.fromBuffer(_testVertex, vertices, (vertexIndices[testVertexIdx] & 268435455) * 4);
  const nextVertex = vec3_exports.fromBuffer(_nextVertex, vertices, (vertexIndices[next$1(coneVertexIdx, polygonVertexCount)] & 268435455) * 4);
  const prevVertex = vec3_exports.fromBuffer(_prevVertex, vertices, (vertexIndices[prev$1(coneVertexIdx, polygonVertexCount)] & 268435455) * 4);
  if (leftOn(prevVertex, coneVertex, nextVertex)) {
    return leftOn(coneVertex, testVertex, prevVertex) && leftOn(testVertex, coneVertex, nextVertex);
  }
  return !(leftOn(coneVertex, testVertex, nextVertex) && leftOn(testVertex, coneVertex, prevVertex));
};
var diagonalLoose = (startVertexIdx, endVertexIdx, polygonVertexCount, vertices, vertexIndices) => {
  return inConeLoose(startVertexIdx, endVertexIdx, polygonVertexCount, vertices, vertexIndices) && diagonalieLoose(startVertexIdx, endVertexIdx, polygonVertexCount, vertices, vertexIndices);
};
var _triangulateP0 = vec3_exports.create();
var _triangulateP2 = vec3_exports.create();
var triangulate = (polygonVertexCount, vertices, vertexIndices, triangleIndices) => {
  let ntris = 0;
  let dst = 0;
  for (let i = 0; i < polygonVertexCount; i++) {
    const i1 = next$1(i, polygonVertexCount);
    const i2 = next$1(i1, polygonVertexCount);
    if (diagonal(i, i2, polygonVertexCount, vertices, vertexIndices)) {
      vertexIndices[i1] |= 2147483648;
    }
  }
  let nv = polygonVertexCount;
  while (nv > 3) {
    let minLen = -1;
    let mini = -1;
    for (let i3 = 0; i3 < nv; i3++) {
      const i12 = next$1(i3, nv);
      if (vertexIndices[i12] & 2147483648) {
        const p0 = vec3_exports.fromBuffer(_triangulateP0, vertices, (vertexIndices[i3] & 268435455) * 4);
        const p2 = vec3_exports.fromBuffer(_triangulateP2, vertices, (vertexIndices[next$1(i12, nv)] & 268435455) * 4);
        const dx = p2[0] - p0[0];
        const dy = p2[2] - p0[2];
        const len3 = dx * dx + dy * dy;
        if (minLen < 0 || len3 < minLen) {
          minLen = len3;
          mini = i3;
        }
      }
    }
    if (mini === -1) {
      for (let i3 = 0; i3 < nv; i3++) {
        const i12 = next$1(i3, nv);
        const i22 = next$1(i12, nv);
        if (diagonalLoose(i3, i22, nv, vertices, vertexIndices)) {
          const p0 = vec3_exports.fromBuffer(_triangulateP0, vertices, (vertexIndices[i3] & 268435455) * 4);
          const p2 = vec3_exports.fromBuffer(_triangulateP2, vertices, (vertexIndices[next$1(i22, nv)] & 268435455) * 4);
          const dx = p2[0] - p0[0];
          const dy = p2[2] - p0[2];
          const len3 = dx * dx + dy * dy;
          if (minLen < 0 || len3 < minLen) {
            minLen = len3;
            mini = i3;
          }
        }
      }
      if (mini === -1) {
        return -ntris;
      }
    }
    const i = mini;
    let i1 = next$1(i, nv);
    const i2 = next$1(i1, nv);
    triangleIndices[dst++] = vertexIndices[i] & 268435455;
    triangleIndices[dst++] = vertexIndices[i1] & 268435455;
    triangleIndices[dst++] = vertexIndices[i2] & 268435455;
    ntris++;
    nv--;
    for (let k = i1; k < nv; k++) {
      vertexIndices[k] = vertexIndices[k + 1];
    }
    if (i1 >= nv)
      i1 = 0;
    const iPrev = prev$1(i1, nv);
    if (diagonal(prev$1(iPrev, nv), i1, nv, vertices, vertexIndices)) {
      vertexIndices[iPrev] |= 2147483648;
    } else {
      vertexIndices[iPrev] &= 268435455;
    }
    if (diagonal(iPrev, next$1(i1, nv), nv, vertices, vertexIndices)) {
      vertexIndices[i1] |= 2147483648;
    } else {
      vertexIndices[i1] &= 268435455;
    }
  }
  triangleIndices[dst++] = vertexIndices[0] & 268435455;
  triangleIndices[dst++] = vertexIndices[1] & 268435455;
  triangleIndices[dst++] = vertexIndices[2] & 268435455;
  ntris++;
  return ntris;
};
var countPolyVerts = (polygons, polyStartIdx, maxVerticesPerPoly) => {
  for (let i = 0; i < maxVerticesPerPoly; i++) {
    if (polygons[polyStartIdx + i] === MESH_NULL_IDX)
      return i;
  }
  return maxVerticesPerPoly;
};
var uleft = (firstVertex, secondVertex, testVertex) => {
  return (secondVertex[0] - firstVertex[0]) * (testVertex[2] - firstVertex[2]) - (testVertex[0] - firstVertex[0]) * (secondVertex[2] - firstVertex[2]) < 0;
};
var getPolyMergeValue = (polygons, polyAStartIdx, polyBStartIdx, vertices, maxVerticesPerPoly) => {
  const numVertsA = countPolyVerts(polygons, polyAStartIdx, maxVerticesPerPoly);
  const numVertsB = countPolyVerts(polygons, polyBStartIdx, maxVerticesPerPoly);
  if (numVertsA + numVertsB - 2 > maxVerticesPerPoly) {
    return { value: -1, ea: -1, eb: -1 };
  }
  let ea = -1;
  let eb = -1;
  for (let i = 0; i < numVertsA; i++) {
    let va0 = polygons[polyAStartIdx + i];
    let va1 = polygons[polyAStartIdx + (i + 1) % numVertsA];
    if (va0 > va1)
      [va0, va1] = [va1, va0];
    for (let j = 0; j < numVertsB; j++) {
      let vb0 = polygons[polyBStartIdx + j];
      let vb1 = polygons[polyBStartIdx + (j + 1) % numVertsB];
      if (vb0 > vb1)
        [vb0, vb1] = [vb1, vb0];
      if (va0 === vb0 && va1 === vb1) {
        ea = i;
        eb = j;
        break;
      }
    }
  }
  if (ea === -1 || eb === -1) {
    return { value: -1, ea: -1, eb: -1 };
  }
  const va = polygons[polyAStartIdx + (ea + numVertsA - 1) % numVertsA];
  const vb = polygons[polyAStartIdx + ea];
  const vc = polygons[polyBStartIdx + (eb + 2) % numVertsB];
  if (!uleft([vertices[va * 3], 0, vertices[va * 3 + 2]], [vertices[vb * 3], 0, vertices[vb * 3 + 2]], [vertices[vc * 3], 0, vertices[vc * 3 + 2]])) {
    return { value: -1, ea: -1, eb: -1 };
  }
  const va2 = polygons[polyBStartIdx + (eb + numVertsB - 1) % numVertsB];
  const vb2 = polygons[polyBStartIdx + eb];
  const vc2 = polygons[polyAStartIdx + (ea + 2) % numVertsA];
  if (!uleft([vertices[va2 * 3], 0, vertices[va2 * 3 + 2]], [vertices[vb2 * 3], 0, vertices[vb2 * 3 + 2]], [vertices[vc2 * 3], 0, vertices[vc2 * 3 + 2]])) {
    return { value: -1, ea: -1, eb: -1 };
  }
  const vaEdge = polygons[polyAStartIdx + ea];
  const vbEdge = polygons[polyAStartIdx + (ea + 1) % numVertsA];
  const dx = vertices[vaEdge * 3] - vertices[vbEdge * 3];
  const dy = vertices[vaEdge * 3 + 2] - vertices[vbEdge * 3 + 2];
  return { value: dx * dx + dy * dy, ea, eb };
};
var mergePolyVerts = (polygons, polyAStartIdx, polyBStartIdx, edgeIdxA, edgeIdxB, tempStartIdx, maxVerticesPerPoly) => {
  const numVertsA = countPolyVerts(polygons, polyAStartIdx, maxVerticesPerPoly);
  const numVertsB = countPolyVerts(polygons, polyBStartIdx, maxVerticesPerPoly);
  for (let i = 0; i < maxVerticesPerPoly; i++) {
    polygons[tempStartIdx + i] = MESH_NULL_IDX;
  }
  let n = 0;
  for (let i = 0; i < numVertsA - 1; i++) {
    polygons[tempStartIdx + n++] = polygons[polyAStartIdx + (edgeIdxA + 1 + i) % numVertsA];
  }
  for (let i = 0; i < numVertsB - 1; i++) {
    polygons[tempStartIdx + n++] = polygons[polyBStartIdx + (edgeIdxB + 1 + i) % numVertsB];
  }
  for (let i = 0; i < maxVerticesPerPoly; i++) {
    polygons[polyAStartIdx + i] = polygons[tempStartIdx + i];
  }
};
var buildPolyMesh = (ctx, contourSet, maxVerticesPerPoly) => {
  let maxVertsPerCont = 0;
  for (let i = 0; i < contourSet.contours.length; i++) {
    const contour = contourSet.contours[i];
    if (contour.nVertices < 3)
      continue;
    maxVertsPerCont = Math.max(maxVertsPerCont, contour.nVertices);
  }
  const mesh = {
    vertices: [],
    polys: [],
    regions: [],
    flags: [],
    areas: [],
    nVertices: 0,
    nPolys: 0,
    maxVerticesPerPoly,
    bounds: box3_exports.clone(contourSet.bounds),
    localWidth: contourSet.width,
    localHeight: contourSet.height,
    cellSize: contourSet.cellSize,
    cellHeight: contourSet.cellHeight,
    borderSize: contourSet.borderSize,
    maxEdgeError: contourSet.maxError
  };
  const vflags = [];
  const vertexMap = {};
  const indices = new Array(maxVertsPerCont);
  const tris = new Array(maxVertsPerCont * 3);
  const polys = new Array((maxVertsPerCont + 1) * maxVerticesPerPoly).fill(MESH_NULL_IDX);
  const tmpPolyStart = maxVertsPerCont * maxVerticesPerPoly;
  for (let i = 0; i < contourSet.contours.length; i++) {
    const cont = contourSet.contours[i];
    if (cont.nVertices < 3)
      continue;
    for (let j = 0; j < cont.nVertices; j++) {
      indices[j] = j;
    }
    let ntris = triangulate(cont.nVertices, cont.vertices, indices, tris);
    if (ntris <= 0) {
      BuildContext.warn(ctx, `Bad triangulation for contour ${i}`);
      ntris = Math.abs(ntris);
    }
    for (let j = 0; j < cont.nVertices; j++) {
      const x = cont.vertices[j * 4];
      const y = cont.vertices[j * 4 + 1];
      const z = cont.vertices[j * 4 + 2];
      const flags = cont.vertices[j * 4 + 3];
      const idx = addVertex(x, y, z, mesh.vertices, vflags, vertexMap);
      indices[j] = idx;
      if (flags & BORDER_VERTEX) {
        vflags[idx] = 1;
      }
    }
    let npolys = 0;
    polys.fill(MESH_NULL_IDX, 0, maxVertsPerCont * maxVerticesPerPoly);
    for (let j = 0; j < ntris; j++) {
      const t = [tris[j * 3], tris[j * 3 + 1], tris[j * 3 + 2]];
      if (t[0] !== t[1] && t[0] !== t[2] && t[1] !== t[2]) {
        polys[npolys * maxVerticesPerPoly] = indices[t[0]];
        polys[npolys * maxVerticesPerPoly + 1] = indices[t[1]];
        polys[npolys * maxVerticesPerPoly + 2] = indices[t[2]];
        npolys++;
      }
    }
    if (npolys === 0)
      continue;
    if (maxVerticesPerPoly > 3) {
      while (true) {
        let bestMergeVal = 0;
        let bestPa = 0;
        let bestPb = 0;
        let bestEa = 0;
        let bestEb = 0;
        for (let j = 0; j < npolys - 1; j++) {
          for (let k = j + 1; k < npolys; k++) {
            const paStart = j * maxVerticesPerPoly;
            const pbStart = k * maxVerticesPerPoly;
            const result = getPolyMergeValue(polys, paStart, pbStart, mesh.vertices, maxVerticesPerPoly);
            if (result.value > bestMergeVal) {
              bestMergeVal = result.value;
              bestPa = j;
              bestPb = k;
              bestEa = result.ea;
              bestEb = result.eb;
            }
          }
        }
        if (bestMergeVal > 0) {
          const paStart = bestPa * maxVerticesPerPoly;
          const pbStart = bestPb * maxVerticesPerPoly;
          mergePolyVerts(polys, paStart, pbStart, bestEa, bestEb, tmpPolyStart, maxVerticesPerPoly);
          for (let m = 0; m < maxVerticesPerPoly; m++) {
            polys[pbStart + m] = polys[(npolys - 1) * maxVerticesPerPoly + m];
          }
          npolys--;
        } else {
          break;
        }
      }
    }
    for (let j = 0; j < npolys; j++) {
      const pStart = mesh.nPolys * maxVerticesPerPoly;
      const qStart = j * maxVerticesPerPoly;
      for (let k = 0; k < maxVerticesPerPoly; k++) {
        mesh.polys[pStart + k] = polys[qStart + k];
      }
      mesh.regions[mesh.nPolys] = cont.reg;
      mesh.areas[mesh.nPolys] = cont.area;
      mesh.nPolys++;
    }
  }
  mesh.nVertices = Math.floor(mesh.vertices.length / 3);
  for (let i = 0; i < mesh.nVertices; i++) {
    if (vflags[i]) {
      if (!canRemoveVertex(mesh, i)) {
        continue;
      }
      if (removeVertex(ctx, mesh, i)) {
        for (let j = i; j < mesh.nVertices; j++) {
          vflags[j] = vflags[j + 1];
        }
        i--;
      } else {
        BuildContext.error(ctx, `Failed to remove edge vertex ${i}`);
      }
    }
  }
  mesh.polys.length = mesh.nPolys * maxVerticesPerPoly;
  mesh.regions.length = mesh.nPolys;
  mesh.vertices.length = mesh.nVertices * 3;
  mesh.flags = new Array(mesh.nPolys).fill(0);
  return mesh;
};
var canRemoveVertex = (mesh, remVertexIdx) => {
  const nvp = mesh.maxVerticesPerPoly;
  let numTouchedVerts = 0;
  let numRemainingEdges = 0;
  for (let i = 0; i < mesh.nPolys; i++) {
    const polyStart = i * nvp;
    const nv = countPolyVerts(mesh.polys, polyStart, nvp);
    let numRemoved = 0;
    let numVerts = 0;
    for (let j = 0; j < nv; j++) {
      if (mesh.polys[polyStart + j] === remVertexIdx) {
        numTouchedVerts++;
        numRemoved++;
      }
      numVerts++;
    }
    if (numRemoved) {
      numRemainingEdges += numVerts - (numRemoved + 1);
    }
  }
  if (numRemainingEdges <= 2) {
    return false;
  }
  const maxEdges = numTouchedVerts * 2;
  const edges = new Array(maxEdges * 3);
  let nedges = 0;
  for (let i = 0; i < mesh.nPolys; i++) {
    const polyStart = i * nvp;
    const nv = countPolyVerts(mesh.polys, polyStart, nvp);
    for (let j = 0, k = nv - 1; j < nv; k = j++) {
      if (mesh.polys[polyStart + j] === remVertexIdx || mesh.polys[polyStart + k] === remVertexIdx) {
        let a = mesh.polys[polyStart + j];
        let b = mesh.polys[polyStart + k];
        if (b === remVertexIdx) {
          const tmp = a;
          a = b;
          b = tmp;
        }
        let exists = false;
        for (let m = 0; m < nedges; m++) {
          const e = m * 3;
          if (edges[e + 1] === b) {
            edges[e + 2]++;
            exists = true;
            break;
          }
        }
        if (!exists) {
          const e = nedges * 3;
          edges[e] = a;
          edges[e + 1] = b;
          edges[e + 2] = 1;
          nedges++;
        }
      }
    }
  }
  let numOpenEdges = 0;
  for (let i = 0; i < nedges; i++) {
    if (edges[i * 3 + 2] < 2) {
      numOpenEdges++;
    }
  }
  return numOpenEdges <= 2;
};
var pushFront = (v, arr, an) => {
  an.value++;
  for (let i = an.value - 1; i > 0; i--) {
    arr[i] = arr[i - 1];
  }
  arr[0] = v;
};
var pushBack = (v, arr, an) => {
  arr[an.value] = v;
  an.value++;
};
var removeVertex = (ctx, mesh, remVertexIdx) => {
  const nvp = mesh.maxVerticesPerPoly;
  let numRemovedVerts = 0;
  for (let i = 0; i < mesh.nPolys; i++) {
    const polyStart = i * nvp;
    const nv = countPolyVerts(mesh.polys, polyStart, nvp);
    for (let j = 0; j < nv; j++) {
      if (mesh.polys[polyStart + j] === remVertexIdx) {
        numRemovedVerts++;
      }
    }
  }
  const edges = new Array(numRemovedVerts * nvp * 4);
  let nedges = 0;
  const hole = new Array(numRemovedVerts * nvp);
  let nhole = 0;
  const hreg = new Array(numRemovedVerts * nvp);
  const harea = new Array(numRemovedVerts * nvp);
  for (let i = 0; i < mesh.nPolys; i++) {
    const polyStart = i * nvp;
    const nv = countPolyVerts(mesh.polys, polyStart, nvp);
    let hasRem = false;
    for (let j = 0; j < nv; j++) {
      if (mesh.polys[polyStart + j] === remVertexIdx) {
        hasRem = true;
        break;
      }
    }
    if (hasRem) {
      for (let j = 0, k = nv - 1; j < nv; k = j++) {
        if (mesh.polys[polyStart + j] !== remVertexIdx && mesh.polys[polyStart + k] !== remVertexIdx) {
          const e = nedges * 4;
          edges[e] = mesh.polys[polyStart + k];
          edges[e + 1] = mesh.polys[polyStart + j];
          edges[e + 2] = mesh.regions[i];
          edges[e + 3] = mesh.areas[i];
          nedges++;
        }
      }
      const lastPolyStart = (mesh.nPolys - 1) * nvp;
      if (polyStart !== lastPolyStart) {
        for (let j = 0; j < nvp; j++) {
          mesh.polys[polyStart + j] = mesh.polys[lastPolyStart + j];
        }
      }
      for (let j = 0; j < nvp; j++) {
        mesh.polys[lastPolyStart + j] = MESH_NULL_IDX;
      }
      mesh.regions[i] = mesh.regions[mesh.nPolys - 1];
      mesh.areas[i] = mesh.areas[mesh.nPolys - 1];
      mesh.nPolys--;
      i--;
    }
  }
  for (let i = remVertexIdx; i < mesh.nVertices - 1; i++) {
    mesh.vertices[i * 3] = mesh.vertices[(i + 1) * 3];
    mesh.vertices[i * 3 + 1] = mesh.vertices[(i + 1) * 3 + 1];
    mesh.vertices[i * 3 + 2] = mesh.vertices[(i + 1) * 3 + 2];
  }
  mesh.nVertices--;
  for (let i = 0; i < mesh.nPolys; i++) {
    const polyStart = i * nvp;
    const nv = countPolyVerts(mesh.polys, polyStart, nvp);
    for (let j = 0; j < nv; j++) {
      if (mesh.polys[polyStart + j] > remVertexIdx) {
        mesh.polys[polyStart + j]--;
      }
    }
  }
  for (let i = 0; i < nedges; i++) {
    if (edges[i * 4] > remVertexIdx)
      edges[i * 4]--;
    if (edges[i * 4 + 1] > remVertexIdx)
      edges[i * 4 + 1]--;
  }
  if (nedges === 0) {
    return true;
  }
  const nholeRef = { value: 0 };
  const nhregRef = { value: 0 };
  const nhareaRef = { value: 0 };
  pushBack(edges[0], hole, nholeRef);
  pushBack(edges[2], hreg, nhregRef);
  pushBack(edges[3], harea, nhareaRef);
  nhole = nholeRef.value;
  while (nedges > 0) {
    let match = false;
    for (let i = 0; i < nedges; i++) {
      const ea = edges[i * 4];
      const eb = edges[i * 4 + 1];
      const r = edges[i * 4 + 2];
      const a = edges[i * 4 + 3];
      let add3 = false;
      if (hole[0] === eb) {
        pushFront(ea, hole, nholeRef);
        pushFront(r, hreg, nhregRef);
        pushFront(a, harea, nhareaRef);
        add3 = true;
      } else if (hole[nhole - 1] === ea) {
        pushBack(eb, hole, nholeRef);
        pushBack(r, hreg, nhregRef);
        pushBack(a, harea, nhareaRef);
        add3 = true;
      }
      if (add3) {
        edges[i * 4] = edges[(nedges - 1) * 4];
        edges[i * 4 + 1] = edges[(nedges - 1) * 4 + 1];
        edges[i * 4 + 2] = edges[(nedges - 1) * 4 + 2];
        edges[i * 4 + 3] = edges[(nedges - 1) * 4 + 3];
        nedges--;
        match = true;
        i--;
      }
      nhole = nholeRef.value;
    }
    if (!match) {
      break;
    }
  }
  const tris = new Array(nhole * 3);
  const tverts = new Array(nhole * 4);
  const thole = new Array(nhole);
  for (let i = 0; i < nhole; i++) {
    const pi = hole[i];
    tverts[i * 4] = mesh.vertices[pi * 3];
    tverts[i * 4 + 1] = mesh.vertices[pi * 3 + 1];
    tverts[i * 4 + 2] = mesh.vertices[pi * 3 + 2];
    tverts[i * 4 + 3] = 0;
    thole[i] = i;
  }
  let ntris = triangulate(nhole, tverts, thole, tris);
  if (ntris < 0) {
    ntris = -ntris;
    BuildContext.warn(ctx, "removeVertex: triangulate() returned bad results");
  }
  const polys = new Array((ntris + 1) * nvp);
  const pregs = new Array(ntris);
  const pareas = new Array(ntris);
  polys.fill(MESH_NULL_IDX);
  let npolys = 0;
  for (let j = 0; j < ntris; j++) {
    const t = [tris[j * 3], tris[j * 3 + 1], tris[j * 3 + 2]];
    if (t[0] !== t[1] && t[0] !== t[2] && t[1] !== t[2]) {
      polys[npolys * nvp] = hole[t[0]];
      polys[npolys * nvp + 1] = hole[t[1]];
      polys[npolys * nvp + 2] = hole[t[2]];
      if (hreg[t[0]] !== hreg[t[1]] || hreg[t[1]] !== hreg[t[2]]) {
        pregs[npolys] = MULTIPLE_REGS;
      } else {
        pregs[npolys] = hreg[t[0]];
      }
      pareas[npolys] = harea[t[0]];
      npolys++;
    }
  }
  if (npolys === 0) {
    return true;
  }
  if (nvp > 3) {
    while (true) {
      let bestMergeVal = 0;
      let bestPa = 0;
      let bestPb = 0;
      let bestEa = 0;
      let bestEb = 0;
      for (let j = 0; j < npolys - 1; j++) {
        const pjStart = j * nvp;
        for (let k = j + 1; k < npolys; k++) {
          const pkStart = k * nvp;
          const result = getPolyMergeValue(polys, pjStart, pkStart, mesh.vertices, nvp);
          if (result.value > bestMergeVal) {
            bestMergeVal = result.value;
            bestPa = j;
            bestPb = k;
            bestEa = result.ea;
            bestEb = result.eb;
          }
        }
      }
      if (bestMergeVal > 0) {
        const paStart = bestPa * nvp;
        const pbStart = bestPb * nvp;
        mergePolyVerts(polys, paStart, pbStart, bestEa, bestEb, ntris * nvp, nvp);
        if (pregs[bestPa] !== pregs[bestPb]) {
          pregs[bestPa] = MULTIPLE_REGS;
        }
        const lastStart = (npolys - 1) * nvp;
        if (pbStart !== lastStart) {
          for (let m = 0; m < nvp; m++) {
            polys[pbStart + m] = polys[lastStart + m];
          }
        }
        pregs[bestPb] = pregs[npolys - 1];
        pareas[bestPb] = pareas[npolys - 1];
        npolys--;
      } else {
        break;
      }
    }
  }
  for (let i = 0; i < npolys; i++) {
    const meshPolyStart = mesh.nPolys * nvp;
    const polyStart = i * nvp;
    for (let j = 0; j < nvp; j++) {
      mesh.polys[meshPolyStart + j] = MESH_NULL_IDX;
    }
    for (let j = 0; j < nvp; j++) {
      mesh.polys[meshPolyStart + j] = polys[polyStart + j];
    }
    mesh.regions[mesh.nPolys] = pregs[i];
    mesh.areas[mesh.nPolys] = pareas[i];
    mesh.nPolys++;
  }
  return true;
};
var DETAIL_EDGE_BOUNDARY = 1;
var UNSET_HEIGHT = 65535;
var MAX_VERTS = 127;
var MAX_TRIS = 255;
var MAX_VERTS_PER_EDGE = 32;
var RETRACT_SIZE = 256;
var EV_UNDEF = -1;
var EV_HULL = -2;
var getVec2XZ = (out, arr, index = 0) => {
  out[0] = arr[index];
  out[1] = arr[index + 2];
  return out;
};
var getJitterX = (i) => {
  return (i * 2376512323 & 65535) / 65535 * 2 - 1;
};
var getJitterY = (i) => {
  return (i * 3625334849 & 65535) / 65535 * 2 - 1;
};
var prev = (i, n) => i - 1 >= 0 ? i - 1 : n - 1;
var next = (i, n) => i + 1 < n ? i + 1 : 0;
var getHeight = (fx, fy, fz, _cs, ics, ch, radius, hp) => {
  let ix = Math.floor(fx * ics + 0.01);
  let iz = Math.floor(fz * ics + 0.01);
  ix = clamp(ix - hp.xmin, 0, hp.width - 1);
  iz = clamp(iz - hp.ymin, 0, hp.height - 1);
  let h = hp.data[ix + iz * hp.width];
  if (h === UNSET_HEIGHT) {
    let x = 1;
    let z = 0;
    let dx = 1;
    let dz = 0;
    const maxSize = radius * 2 + 1;
    const maxIter = maxSize * maxSize - 1;
    let nextRingIterStart = 8;
    let nextRingIters = 16;
    let dmin = Number.MAX_VALUE;
    for (let i = 0; i < maxIter; i++) {
      const nx = ix + x;
      const nz = iz + z;
      if (nx >= 0 && nz >= 0 && nx < hp.width && nz < hp.height) {
        const nh = hp.data[nx + nz * hp.width];
        if (nh !== UNSET_HEIGHT) {
          const d = Math.abs(nh * ch - fy);
          if (d < dmin) {
            h = nh;
            dmin = d;
          }
        }
      }
      if (i + 1 === nextRingIterStart) {
        if (h !== UNSET_HEIGHT)
          break;
        nextRingIterStart += nextRingIters;
        nextRingIters += 8;
      }
      if (x === z || x < 0 && x === -z || x > 0 && x === 1 - z) {
        const tmp = dx;
        dx = -dz;
        dz = tmp;
      }
      x += dx;
      z += dz;
    }
  }
  return h;
};
var findEdge = (edges, nedges, s, t) => {
  for (let i = 0; i < nedges; i++) {
    const e = i * 4;
    if (edges[e] === s && edges[e + 1] === t || edges[e] === t && edges[e + 1] === s) {
      return i;
    }
  }
  return EV_UNDEF;
};
var addEdge = (ctx, edges, nedges, maxEdges, s, t, l, r) => {
  if (nedges.value >= maxEdges) {
    BuildContext.error(ctx, `addEdge: Too many edges (${nedges.value}/${maxEdges}).`);
    return EV_UNDEF;
  }
  const e = findEdge(edges, nedges.value, s, t);
  if (e === EV_UNDEF) {
    const edgeIdx = nedges.value * 4;
    edges[edgeIdx] = s;
    edges[edgeIdx + 1] = t;
    edges[edgeIdx + 2] = l;
    edges[edgeIdx + 3] = r;
    return nedges.value++;
  }
  return EV_UNDEF;
};
var _completeFacetC = vec3_exports.create();
var _completeFacetPointS = vec2_exports.create();
var _completeFacetPointT = vec2_exports.create();
var _completeFacetPointU = vec2_exports.create();
var _completeFacetCircleCenter = vec2_exports.create();
var _completeFacetDistanceCalc = vec2_exports.create();
var _triangleV1 = vec2_exports.create();
var _triangleV2 = vec2_exports.create();
var _triangleV3 = vec2_exports.create();
var _circumcircleResult = circle_exports.create();
var completeFacet = (ctx, points, nPoints, edges, nEdges, maxEdges, nFaces, e) => {
  const EPS_FACET = 1e-5;
  const edgeIdx = e * 4;
  let s;
  let t;
  if (edges[edgeIdx + 2] === EV_UNDEF) {
    s = edges[edgeIdx];
    t = edges[edgeIdx + 1];
  } else if (edges[edgeIdx + 3] === EV_UNDEF) {
    s = edges[edgeIdx + 1];
    t = edges[edgeIdx];
  } else {
    return;
  }
  let pt = nPoints;
  const c = vec3_exports.set(_completeFacetC, 0, 0, 0);
  let r = -1;
  for (let u = 0; u < nPoints; ++u) {
    if (u === s || u === t)
      continue;
    getVec2XZ(_completeFacetPointS, points, s * 3);
    getVec2XZ(_completeFacetPointT, points, t * 3);
    getVec2XZ(_completeFacetPointU, points, u * 3);
    vec2_exports.subtract(_completeFacetPointT, _completeFacetPointT, _completeFacetPointS);
    vec2_exports.subtract(_completeFacetPointU, _completeFacetPointU, _completeFacetPointS);
    const crossProduct = _completeFacetPointT[0] * _completeFacetPointU[1] - _completeFacetPointT[1] * _completeFacetPointU[0];
    if (crossProduct > EPS_FACET) {
      if (r < 0) {
        pt = u;
        getVec2XZ(_triangleV1, points, s * 3);
        getVec2XZ(_triangleV2, points, t * 3);
        getVec2XZ(_triangleV3, points, u * 3);
        circumcircle(_circumcircleResult, _triangleV1, _triangleV2, _triangleV3);
        c[0] = _circumcircleResult.center[0];
        c[1] = 0;
        c[2] = _circumcircleResult.center[1];
        r = _circumcircleResult.radius;
        continue;
      }
      getVec2XZ(_completeFacetCircleCenter, c, 0);
      getVec2XZ(_completeFacetDistanceCalc, points, u * 3);
      const d = vec2_exports.distance(_completeFacetCircleCenter, _completeFacetDistanceCalc);
      const tol = 1e-3;
      if (d > r * (1 + tol)) {
        continue;
      }
      if (d >= r * (1 - tol)) {
        if (overlapEdges(points, edges, nEdges.value, s, u))
          continue;
        if (overlapEdges(points, edges, nEdges.value, t, u))
          continue;
      }
      pt = u;
      getVec2XZ(_triangleV1, points, s * 3);
      getVec2XZ(_triangleV2, points, t * 3);
      getVec2XZ(_triangleV3, points, u * 3);
      circumcircle(_circumcircleResult, _triangleV1, _triangleV2, _triangleV3);
      c[0] = _circumcircleResult.center[0];
      c[1] = 0;
      c[2] = _circumcircleResult.center[1];
      r = _circumcircleResult.radius;
    }
  }
  if (pt < nPoints) {
    updateLeftFace(edges, e, s, t, nFaces.value);
    let newE = findEdge(edges, nEdges.value, pt, s);
    if (newE === EV_UNDEF) {
      addEdge(ctx, edges, nEdges, maxEdges, pt, s, nFaces.value, EV_UNDEF);
    } else {
      updateLeftFace(edges, newE, pt, s, nFaces.value);
    }
    newE = findEdge(edges, nEdges.value, t, pt);
    if (newE === EV_UNDEF) {
      addEdge(ctx, edges, nEdges, maxEdges, t, pt, nFaces.value, EV_UNDEF);
    } else {
      updateLeftFace(edges, newE, t, pt, nFaces.value);
    }
    nFaces.value++;
  } else {
    updateLeftFace(edges, e, s, t, EV_HULL);
  }
};
var updateLeftFace = (edges, edgeIdx, s, t, f) => {
  const e = edgeIdx * 4;
  if (edges[e] === s && edges[e + 1] === t && edges[e + 2] === EV_UNDEF) {
    edges[e + 2] = f;
  } else if (edges[e + 1] === s && edges[e] === t && edges[e + 3] === EV_UNDEF) {
    edges[e + 3] = f;
  }
};
var _overlapEdgesS0 = vec2_exports.create();
var _overlapEdgesT0 = vec2_exports.create();
var _overlapEdgesS1 = vec2_exports.create();
var _overlapEdgesT1 = vec2_exports.create();
var overlapEdges = (pts, edges, nedges, s1, t1) => {
  for (let i = 0; i < nedges; ++i) {
    const s0 = edges[i * 4];
    const t0 = edges[i * 4 + 1];
    if (s0 === s1 || s0 === t1 || t0 === s1 || t0 === t1)
      continue;
    getVec2XZ(_overlapEdgesS0, pts, s0 * 3);
    getVec2XZ(_overlapEdgesT0, pts, t0 * 3);
    getVec2XZ(_overlapEdgesS1, pts, s1 * 3);
    getVec2XZ(_overlapEdgesT1, pts, t1 * 3);
    if (overlapSegSeg2d(_overlapEdgesS0, _overlapEdgesT0, _overlapEdgesS1, _overlapEdgesT1))
      return true;
  }
  return false;
};
var delaunayHull = (ctx, npts, pts, nhull, hull, tris, edges) => {
  const nfaces = { value: 0 };
  const nedges = { value: 0 };
  const maxEdges = npts * 10;
  edges.length = maxEdges * 4;
  for (let i = 0, j = nhull - 1; i < nhull; j = i++) {
    addEdge(ctx, edges, nedges, maxEdges, hull[j], hull[i], EV_HULL, EV_UNDEF);
  }
  let currentEdge = 0;
  while (currentEdge < nedges.value) {
    if (edges[currentEdge * 4 + 2] === EV_UNDEF) {
      completeFacet(ctx, pts, npts, edges, nedges, maxEdges, nfaces, currentEdge);
    }
    if (edges[currentEdge * 4 + 3] === EV_UNDEF) {
      completeFacet(ctx, pts, npts, edges, nedges, maxEdges, nfaces, currentEdge);
    }
    currentEdge++;
  }
  tris.length = nfaces.value * 4;
  for (let i = 0; i < nfaces.value * 4; ++i) {
    tris[i] = -1;
  }
  for (let i = 0; i < nedges.value; ++i) {
    const e = i * 4;
    if (edges[e + 3] >= 0) {
      const t = edges[e + 3] * 4;
      if (tris[t] === -1) {
        tris[t] = edges[e];
        tris[t + 1] = edges[e + 1];
      } else if (tris[t] === edges[e + 1]) {
        tris[t + 2] = edges[e];
      } else if (tris[t + 1] === edges[e]) {
        tris[t + 2] = edges[e + 1];
      }
    }
    if (edges[e + 2] >= 0) {
      const t = edges[e + 2] * 4;
      if (tris[t] === -1) {
        tris[t] = edges[e + 1];
        tris[t + 1] = edges[e];
      } else if (tris[t] === edges[e]) {
        tris[t + 2] = edges[e + 1];
      } else if (tris[t + 1] === edges[e + 1]) {
        tris[t + 2] = edges[e];
      }
    }
  }
  for (let i = 0; i < tris.length / 4; ++i) {
    const t = i * 4;
    if (tris[t] === -1 || tris[t + 1] === -1 || tris[t + 2] === -1) {
      BuildContext.warn(ctx, `delaunayHull: Removing dangling face ${i} [${tris[t]},${tris[t + 1]},${tris[t + 2]}].`);
      tris[t] = tris[tris.length - 4];
      tris[t + 1] = tris[tris.length - 3];
      tris[t + 2] = tris[tris.length - 2];
      tris[t + 3] = tris[tris.length - 1];
      tris.length -= 4;
      --i;
    }
  }
};
var triangulateHull = (verts, nhull, hull, nin, tris) => {
  let start2 = 0;
  let left2 = 1;
  let right = nhull - 1;
  let dmin = Number.MAX_VALUE;
  for (let i = 0; i < nhull; i++) {
    if (hull[i] >= nin)
      continue;
    const pi = prev(i, nhull);
    const ni = next(i, nhull);
    const pv = hull[pi] * 3;
    const cv = hull[i] * 3;
    const nv = hull[ni] * 3;
    getVec2XZ(_triangulateHullPrev, verts, pv);
    getVec2XZ(_triangulateHullCurrent, verts, cv);
    getVec2XZ(_triangulateHullNext, verts, nv);
    const d = vec2_exports.distance(_triangulateHullPrev, _triangulateHullCurrent) + vec2_exports.distance(_triangulateHullCurrent, _triangulateHullNext) + vec2_exports.distance(_triangulateHullNext, _triangulateHullPrev);
    if (d < dmin) {
      start2 = i;
      left2 = ni;
      right = pi;
      dmin = d;
    }
  }
  tris.push(hull[start2]);
  tris.push(hull[left2]);
  tris.push(hull[right]);
  tris.push(0);
  while (next(left2, nhull) !== right) {
    const nleft = next(left2, nhull);
    const nright = prev(right, nhull);
    const cvleft = hull[left2] * 3;
    const nvleft = hull[nleft] * 3;
    const cvright = hull[right] * 3;
    const nvright = hull[nright] * 3;
    getVec2XZ(_triangulateHullPrev, verts, cvleft);
    getVec2XZ(_triangulateHullCurrent, verts, nvleft);
    getVec2XZ(_triangulateHullNext, verts, cvright);
    getVec2XZ(_triangulateHullRight, verts, nvright);
    const dleft = vec2_exports.distance(_triangulateHullPrev, _triangulateHullCurrent) + vec2_exports.distance(_triangulateHullCurrent, _triangulateHullNext);
    const dright = vec2_exports.distance(_triangulateHullNext, _triangulateHullRight) + vec2_exports.distance(_triangulateHullPrev, _triangulateHullRight);
    if (dleft < dright) {
      tris.push(hull[left2]);
      tris.push(hull[nleft]);
      tris.push(hull[right]);
      tris.push(0);
      left2 = nleft;
    } else {
      tris.push(hull[left2]);
      tris.push(hull[nright]);
      tris.push(hull[right]);
      tris.push(0);
      right = nright;
    }
  }
};
var onHull = (a, b, nhull, hull) => {
  if (a >= nhull || b >= nhull)
    return false;
  for (let j = nhull - 1, i = 0; i < nhull; j = i++) {
    if (a === hull[j] && b === hull[i])
      return true;
  }
  return false;
};
var setTriFlags = (tris, nhull, hull) => {
  for (let i = 0; i < tris.length; i += 4) {
    const a = tris[i];
    const b = tris[i + 1];
    const c = tris[i + 2];
    let flags = 0;
    flags |= (onHull(a, b, nhull, hull) ? DETAIL_EDGE_BOUNDARY : 0) << 0;
    flags |= (onHull(b, c, nhull, hull) ? DETAIL_EDGE_BOUNDARY : 0) << 2;
    flags |= (onHull(c, a, nhull, hull) ? DETAIL_EDGE_BOUNDARY : 0) << 4;
    tris[i + 3] = flags;
  }
};
var SEED_ARRAY_WITH_POLY_CENTER_OFFSET = [
  [0, 0],
  [-1, -1],
  [0, -1],
  [1, -1],
  [1, 0],
  [1, 1],
  [0, 1],
  [-1, 1],
  [-1, 0]
];
var seedArrayWithPolyCenter = (ctx, chf, poly, polyStart, nPolys, verts, bs, hp, array) => {
  const offset = SEED_ARRAY_WITH_POLY_CENTER_OFFSET;
  let startCellX = 0;
  let startCellY = 0;
  let startSpanIndex = -1;
  let dmin = UNSET_HEIGHT;
  for (let j = 0; j < nPolys && dmin > 0; ++j) {
    for (let k = 0; k < 9 && dmin > 0; ++k) {
      const ax = verts[poly[polyStart + j] * 3] + offset[k][0];
      const ay = verts[poly[polyStart + j] * 3 + 1];
      const az = verts[poly[polyStart + j] * 3 + 2] + offset[k][1];
      if (ax < hp.xmin || ax >= hp.xmin + hp.width || az < hp.ymin || az >= hp.ymin + hp.height)
        continue;
      const c = chf.cells[ax + bs + (az + bs) * chf.width];
      for (let i = c.index, ni = c.index + c.count; i < ni && dmin > 0; ++i) {
        const s = chf.spans[i];
        const d = Math.abs(ay - s.y);
        if (d < dmin) {
          startCellX = ax;
          startCellY = az;
          startSpanIndex = i;
          dmin = d;
        }
      }
    }
  }
  let pcx = 0;
  let pcy = 0;
  for (let j = 0; j < nPolys; ++j) {
    pcx += verts[poly[polyStart + j] * 3];
    pcy += verts[poly[polyStart + j] * 3 + 2];
  }
  pcx = Math.floor(pcx / nPolys);
  pcy = Math.floor(pcy / nPolys);
  array.length = 0;
  array.push(startCellX, startCellY, startSpanIndex);
  const dirs = [0, 1, 2, 3];
  hp.data.fill(0);
  let cx = -1;
  let cy = -1;
  let ci = -1;
  while (true) {
    if (array.length < 3) {
      BuildContext.warn(ctx, "Walk towards polygon center failed to reach center");
      break;
    }
    ci = array.pop();
    cy = array.pop();
    cx = array.pop();
    if (cx === pcx && cy === pcy)
      break;
    let directDir;
    if (cx === pcx) {
      directDir = getDirForOffset(0, pcy > cy ? 1 : -1);
    } else {
      directDir = getDirForOffset(pcx > cx ? 1 : -1, 0);
    }
    let temp = dirs[directDir];
    dirs[directDir] = dirs[3];
    dirs[3] = temp;
    const cs2 = chf.spans[ci];
    for (let i = 0; i < 4; i++) {
      const dir = dirs[i];
      if (getCon(cs2, dir) === NOT_CONNECTED)
        continue;
      const newX = cx + getDirOffsetX(dir);
      const newY = cy + getDirOffsetY(dir);
      const hpx = newX - hp.xmin;
      const hpy = newY - hp.ymin;
      if (hpx < 0 || hpx >= hp.width || hpy < 0 || hpy >= hp.height)
        continue;
      if (hp.data[hpx + hpy * hp.width] !== 0)
        continue;
      hp.data[hpx + hpy * hp.width] = 1;
      array.push(newX, newY, chf.cells[newX + bs + (newY + bs) * chf.width].index + getCon(cs2, dir));
    }
    temp = dirs[directDir];
    dirs[directDir] = dirs[3];
    dirs[3] = temp;
  }
  array.length = 0;
  array.push(cx + bs, cy + bs, ci);
  hp.data.fill(UNSET_HEIGHT);
  const cs = chf.spans[ci];
  hp.data[cx - hp.xmin + (cy - hp.ymin) * hp.width] = cs.y;
};
var getHeightData = (ctx, chf, poly, polyStart, nPolys, verts, bs, hp, queue, region) => {
  queue.length = 0;
  hp.data.fill(UNSET_HEIGHT);
  let empty2 = true;
  if (region !== MULTIPLE_REGS) {
    for (let hy = 0; hy < hp.height; hy++) {
      const y = hp.ymin + hy + bs;
      for (let hx = 0; hx < hp.width; hx++) {
        const x = hp.xmin + hx + bs;
        const c = chf.cells[x + y * chf.width];
        for (let i = c.index, ni = c.index + c.count; i < ni; ++i) {
          const s = chf.spans[i];
          if (s.region === region) {
            hp.data[hx + hy * hp.width] = s.y;
            empty2 = false;
            let border = false;
            for (let dir = 0; dir < 4; ++dir) {
              if (getCon(s, dir) !== NOT_CONNECTED) {
                const ax = x + getDirOffsetX(dir);
                const ay = y + getDirOffsetY(dir);
                const ai = chf.cells[ax + ay * chf.width].index + getCon(s, dir);
                const as = chf.spans[ai];
                if (as.region !== region) {
                  border = true;
                  break;
                }
              }
            }
            if (border)
              queue.push(x, y, i);
            break;
          }
        }
      }
    }
  }
  if (empty2) {
    seedArrayWithPolyCenter(ctx, chf, poly, polyStart, nPolys, verts, bs, hp, queue);
  }
  let head = 0;
  while (head * 3 < queue.length) {
    const cx = queue[head * 3];
    const cy = queue[head * 3 + 1];
    const ci = queue[head * 3 + 2];
    head++;
    if (head >= RETRACT_SIZE) {
      head = 0;
      queue.splice(0, RETRACT_SIZE * 3);
    }
    const cs = chf.spans[ci];
    for (let dir = 0; dir < 4; ++dir) {
      if (getCon(cs, dir) === NOT_CONNECTED)
        continue;
      const ax = cx + getDirOffsetX(dir);
      const ay = cy + getDirOffsetY(dir);
      const hx = ax - hp.xmin - bs;
      const hy = ay - hp.ymin - bs;
      if (hx < 0 || hx >= hp.width || hy < 0 || hy >= hp.height)
        continue;
      if (hp.data[hx + hy * hp.width] !== UNSET_HEIGHT)
        continue;
      const ai = chf.cells[ax + ay * chf.width].index + getCon(cs, dir);
      const as = chf.spans[ai];
      hp.data[hx + hy * hp.width] = as.y;
      queue.push(ax, ay, ai);
    }
  }
};
var _buildPolyDetail_vj = vec3_exports.create();
var _buildPolyDetail_vi = vec3_exports.create();
var _buildPolyDetail_pt = vec3_exports.create();
var _buildPolyDetail_va = vec3_exports.create();
var _buildPolyDetail_vb = vec3_exports.create();
var _buildPolyDetailSamplePt = vec3_exports.create();
var _buildPolyDetailGridPt = vec3_exports.create();
var _bmin$1 = vec3_exports.create();
var _bmax$1 = vec3_exports.create();
var buildPolyDetail = (ctx, inVerts, nin, sampleDist, sampleMaxError, heightSearchRadius, chf, hp, verts, tris, edges, samples) => {
  const edge = new Array((MAX_VERTS_PER_EDGE + 1) * 3);
  const hull = new Array(MAX_VERTS);
  let nhull = 0;
  let nverts = nin;
  for (let i = 0; i < nin; ++i) {
    verts[i * 3] = inVerts[i * 3];
    verts[i * 3 + 1] = inVerts[i * 3 + 1];
    verts[i * 3 + 2] = inVerts[i * 3 + 2];
  }
  edges.length = 0;
  tris.length = 0;
  const cs = chf.cellSize;
  const ics = 1 / cs;
  const minExtent = polyMinExtent(verts, nverts);
  if (sampleDist > 0) {
    for (let i = 0, j = nin - 1; i < nin; j = i++) {
      let vjStart = j * 3;
      let viStart = i * 3;
      let swapped = false;
      if (Math.abs(inVerts[vjStart] - inVerts[viStart]) < 1e-6) {
        if (inVerts[vjStart + 2] > inVerts[viStart + 2]) {
          const tmp = viStart;
          viStart = vjStart;
          vjStart = tmp;
          swapped = true;
        }
      } else {
        if (inVerts[vjStart] > inVerts[viStart]) {
          const tmp = viStart;
          viStart = vjStart;
          vjStart = tmp;
          swapped = true;
        }
      }
      const vj = vec3_exports.fromBuffer(_buildPolyDetail_vj, inVerts, vjStart);
      const vi = vec3_exports.fromBuffer(_buildPolyDetail_vi, inVerts, viStart);
      const dx = vi[0] - vj[0];
      const dy = vi[1] - vj[1];
      const dz = vi[2] - vj[2];
      const d = Math.sqrt(dx * dx + dz * dz);
      let nn = 1 + Math.floor(d / sampleDist);
      if (nn >= MAX_VERTS_PER_EDGE)
        nn = MAX_VERTS_PER_EDGE - 1;
      if (nverts + nn >= MAX_VERTS)
        nn = MAX_VERTS - 1 - nverts;
      for (let k = 0; k <= nn; ++k) {
        const u = k / nn;
        const pos = k * 3;
        edge[pos] = vj[0] + dx * u;
        edge[pos + 1] = vj[1] + dy * u;
        edge[pos + 2] = vj[2] + dz * u;
        edge[pos + 1] = getHeight(edge[pos], edge[pos + 1], edge[pos + 2], cs, ics, chf.cellHeight, heightSearchRadius, hp) * chf.cellHeight;
      }
      const idx = new Array(MAX_VERTS_PER_EDGE).fill(0);
      idx[0] = 0;
      idx[1] = nn;
      let nidx = 2;
      for (let k = 0; k < nidx - 1; ) {
        const a = idx[k];
        const b = idx[k + 1];
        const vaStart = a * 3;
        const vbStart = b * 3;
        let maxd = 0;
        let maxi = -1;
        for (let m = a + 1; m < b; ++m) {
          const pt = vec3_exports.fromBuffer(_buildPolyDetail_pt, edge, m * 3);
          const va = vec3_exports.fromBuffer(_buildPolyDetail_va, edge, vaStart);
          const vb = vec3_exports.fromBuffer(_buildPolyDetail_vb, edge, vbStart);
          const dev = distancePtSeg$1(pt, va, vb);
          if (dev > maxd) {
            maxd = dev;
            maxi = m;
          }
        }
        if (maxi !== -1 && maxd > sampleMaxError * sampleMaxError) {
          for (let m = nidx; m > k; --m) {
            idx[m] = idx[m - 1];
          }
          idx[k + 1] = maxi;
          nidx++;
        } else {
          ++k;
        }
      }
      hull[nhull++] = j;
      if (swapped) {
        for (let k = nidx - 2; k > 0; --k) {
          verts[nverts * 3] = edge[idx[k] * 3];
          verts[nverts * 3 + 1] = edge[idx[k] * 3 + 1];
          verts[nverts * 3 + 2] = edge[idx[k] * 3 + 2];
          hull[nhull++] = nverts;
          nverts++;
        }
      } else {
        for (let k = 1; k < nidx - 1; ++k) {
          verts[nverts * 3] = edge[idx[k] * 3];
          verts[nverts * 3 + 1] = edge[idx[k] * 3 + 1];
          verts[nverts * 3 + 2] = edge[idx[k] * 3 + 2];
          hull[nhull++] = nverts;
          nverts++;
        }
      }
    }
  }
  if (minExtent < sampleDist * 2) {
    triangulateHull(verts, nhull, hull, nin, tris);
    setTriFlags(tris, nhull, hull);
    return true;
  }
  triangulateHull(verts, nhull, hull, nin, tris);
  if (tris.length === 0) {
    BuildContext.warn(ctx, `buildPolyDetail: Could not triangulate polygon (${nverts} verts).`);
    return true;
  }
  if (sampleDist > 0) {
    const bmin = vec3_exports.set(_bmin$1, inVerts[0], inVerts[1], inVerts[2]);
    const bmax = vec3_exports.set(_bmax$1, inVerts[0], inVerts[1], inVerts[2]);
    for (let i = 1; i < nin; ++i) {
      bmin[0] = Math.min(bmin[0], inVerts[i * 3]);
      bmin[1] = Math.min(bmin[1], inVerts[i * 3 + 1]);
      bmin[2] = Math.min(bmin[2], inVerts[i * 3 + 2]);
      bmax[0] = Math.max(bmax[0], inVerts[i * 3]);
      bmax[1] = Math.max(bmax[1], inVerts[i * 3 + 1]);
      bmax[2] = Math.max(bmax[2], inVerts[i * 3 + 2]);
    }
    const x0 = Math.floor(bmin[0] / sampleDist);
    const x1 = Math.ceil(bmax[0] / sampleDist);
    const z0 = Math.floor(bmin[2] / sampleDist);
    const z1 = Math.ceil(bmax[2] / sampleDist);
    samples.length = 0;
    for (let z = z0; z < z1; ++z) {
      for (let x = x0; x < x1; ++x) {
        const pt = [x * sampleDist, (bmax[1] + bmin[1]) * 0.5, z * sampleDist];
        vec3_exports.set(_buildPolyDetailGridPt, pt[0], pt[1], pt[2]);
        if (distToPoly(nin, inVerts, _buildPolyDetailGridPt) > -sampleDist / 2)
          continue;
        samples.push(x);
        samples.push(getHeight(pt[0], pt[1], pt[2], cs, ics, chf.cellHeight, heightSearchRadius, hp));
        samples.push(z);
        samples.push(0);
      }
    }
    const nsamples = samples.length / 4;
    for (let iter = 0; iter < nsamples; ++iter) {
      if (nverts >= MAX_VERTS)
        break;
      const bestpt = [0, 0, 0];
      let bestd = 0;
      let besti = -1;
      for (let i = 0; i < nsamples; ++i) {
        const s = i * 4;
        if (samples[s + 3])
          continue;
        const pt = [
          samples[s] * sampleDist + getJitterX(i) * cs * 0.1,
          samples[s + 1] * chf.cellHeight,
          samples[s + 2] * sampleDist + getJitterY(i) * cs * 0.1
        ];
        vec3_exports.set(_buildPolyDetailSamplePt, pt[0], pt[1], pt[2]);
        const d = distToTriMesh(_buildPolyDetailSamplePt, verts, tris, tris.length / 4);
        if (d < 0)
          continue;
        if (d > bestd) {
          bestd = d;
          besti = i;
          bestpt[0] = pt[0];
          bestpt[1] = pt[1];
          bestpt[2] = pt[2];
        }
      }
      if (bestd <= sampleMaxError || besti === -1)
        break;
      samples[besti * 4 + 3] = 1;
      verts.push(bestpt[0], bestpt[1], bestpt[2]);
      nverts++;
      edges.length = 0;
      tris.length = 0;
      delaunayHull(ctx, nverts, verts, nhull, hull, tris, edges);
    }
  }
  const ntris = tris.length / 4;
  if (ntris > MAX_TRIS) {
    tris.length = MAX_TRIS * 4;
    BuildContext.warn(ctx, `buildPolyMeshDetail: Shrinking triangle count from ${ntris} to max ${MAX_TRIS}.`);
  }
  setTriFlags(tris, nhull, hull);
  return true;
};
var _triangulateHullPrev = vec2_exports.create();
var _triangulateHullCurrent = vec2_exports.create();
var _triangulateHullNext = vec2_exports.create();
var _triangulateHullRight = vec2_exports.create();
var buildPolyMeshDetail = (ctx, polyMesh, compactHeightfield, sampleDist, sampleMaxError) => {
  if (polyMesh.nVertices === 0 || polyMesh.nPolys === 0) {
    return {
      meshes: [],
      vertices: [],
      triangles: [],
      nMeshes: 0,
      nVertices: 0,
      nTriangles: 0
    };
  }
  const nvp = polyMesh.maxVerticesPerPoly;
  const cs = polyMesh.cellSize;
  const ch = polyMesh.cellHeight;
  const orig = [polyMesh.bounds[0], polyMesh.bounds[1], polyMesh.bounds[2]];
  const borderSize = polyMesh.borderSize;
  const heightSearchRadius = Math.max(1, Math.ceil(polyMesh.maxEdgeError));
  const hp = {
    data: [],
    xmin: 0,
    ymin: 0,
    width: 0,
    height: 0
  };
  let maxhw = 0;
  let maxhh = 0;
  const bounds = new Array(polyMesh.nPolys * 4);
  const poly = new Array(nvp * 3);
  for (let i = 0; i < polyMesh.nPolys; ++i) {
    const p = i * nvp;
    let xmin = compactHeightfield.width;
    let xmax = 0;
    let ymin = compactHeightfield.height;
    let ymax = 0;
    for (let j = 0; j < nvp; ++j) {
      if (polyMesh.polys[p + j] === MESH_NULL_IDX)
        break;
      const v = polyMesh.polys[p + j] * 3;
      xmin = Math.min(xmin, polyMesh.vertices[v]);
      xmax = Math.max(xmax, polyMesh.vertices[v]);
      ymin = Math.min(ymin, polyMesh.vertices[v + 2]);
      ymax = Math.max(ymax, polyMesh.vertices[v + 2]);
    }
    bounds[i * 4] = Math.max(0, xmin - 1);
    bounds[i * 4 + 1] = Math.min(compactHeightfield.width, xmax + 1);
    bounds[i * 4 + 2] = Math.max(0, ymin - 1);
    bounds[i * 4 + 3] = Math.min(compactHeightfield.height, ymax + 1);
    if (bounds[i * 4] >= bounds[i * 4 + 1] || bounds[i * 4 + 2] >= bounds[i * 4 + 3])
      continue;
    maxhw = Math.max(maxhw, bounds[i * 4 + 1] - bounds[i * 4]);
    maxhh = Math.max(maxhh, bounds[i * 4 + 3] - bounds[i * 4 + 2]);
  }
  hp.data = new Array(maxhw * maxhh);
  const dmesh = {
    meshes: new Array(polyMesh.nPolys * 4),
    vertices: [],
    triangles: [],
    nMeshes: polyMesh.nPolys,
    nVertices: 0,
    nTriangles: 0
  };
  for (let i = 0; i < polyMesh.nPolys; ++i) {
    const p = i * nvp;
    const edges = [];
    const tris = [];
    const arr = [];
    const samples = [];
    const verts = [];
    let npoly = 0;
    for (let j = 0; j < nvp; ++j) {
      if (polyMesh.polys[p + j] === MESH_NULL_IDX)
        break;
      const v = polyMesh.polys[p + j] * 3;
      poly[j * 3] = polyMesh.vertices[v] * cs;
      poly[j * 3 + 1] = polyMesh.vertices[v + 1] * ch;
      poly[j * 3 + 2] = polyMesh.vertices[v + 2] * cs;
      npoly++;
    }
    hp.xmin = bounds[i * 4];
    hp.ymin = bounds[i * 4 + 2];
    hp.width = bounds[i * 4 + 1] - bounds[i * 4];
    hp.height = bounds[i * 4 + 3] - bounds[i * 4 + 2];
    getHeightData(ctx, compactHeightfield, polyMesh.polys, p, npoly, polyMesh.vertices, borderSize, hp, arr, polyMesh.regions[i]);
    if (!buildPolyDetail(ctx, poly, npoly, sampleDist, sampleMaxError, heightSearchRadius, compactHeightfield, hp, verts, tris, edges, samples)) {
      BuildContext.error(ctx, `buildPolyMeshDetail: Failed to build detail mesh for poly ${i}.`);
      continue;
    }
    for (let i2 = 0; i2 < verts.length; i2 += 3) {
      verts[i2] += orig[0];
      verts[i2 + 1] += orig[1] + compactHeightfield.cellHeight;
      verts[i2 + 2] += orig[2];
    }
    for (let j = 0; j < npoly; ++j) {
      poly[j * 3] += orig[0];
      poly[j * 3 + 1] += orig[1];
      poly[j * 3 + 2] += orig[2];
    }
    const ntris = tris.length / 4;
    dmesh.meshes[i * 4] = dmesh.nVertices;
    dmesh.meshes[i * 4 + 1] = verts.length / 3;
    dmesh.meshes[i * 4 + 2] = dmesh.nTriangles;
    dmesh.meshes[i * 4 + 3] = ntris;
    for (let i2 = 0; i2 < verts.length; i2 += 3) {
      dmesh.vertices.push(verts[i2], verts[i2 + 1], verts[i2 + 2]);
      dmesh.nVertices++;
    }
    for (let i2 = 0; i2 < tris.length; i2 += 4) {
      dmesh.triangles.push(tris[i2], tris[i2 + 1], tris[i2 + 2], tris[i2 + 3]);
      dmesh.nTriangles++;
    }
  }
  return dmesh;
};
var createIndexPool = () => {
  return {
    free: [],
    counter: 0
  };
};
var requestIndex = (indexPool) => {
  if (indexPool.free.length > 0) {
    return indexPool.free.pop();
  }
  return indexPool.counter++;
};
var releaseIndex = (indexPool, index) => {
  indexPool.free.push(index);
};
var compareItemX = (a, b) => {
  if (a.bounds[0] < b.bounds[0])
    return -1;
  if (a.bounds[0] > b.bounds[0])
    return 1;
  return 0;
};
var compareItemY = (a, b) => {
  if (a.bounds[1] < b.bounds[1])
    return -1;
  if (a.bounds[1] > b.bounds[1])
    return 1;
  return 0;
};
var compareItemZ = (a, b) => {
  if (a.bounds[2] < b.bounds[2])
    return -1;
  if (a.bounds[2] > b.bounds[2])
    return 1;
  return 0;
};
var calcExtends = (items, imin, imax) => {
  const bounds = [
    items[imin].bounds[0],
    items[imin].bounds[1],
    items[imin].bounds[2],
    items[imin].bounds[3],
    items[imin].bounds[4],
    items[imin].bounds[5]
  ];
  for (let i = imin + 1; i < imax; ++i) {
    const it = items[i];
    if (it.bounds[0] < bounds[0])
      bounds[0] = it.bounds[0];
    if (it.bounds[1] < bounds[1])
      bounds[1] = it.bounds[1];
    if (it.bounds[2] < bounds[2])
      bounds[2] = it.bounds[2];
    if (it.bounds[3] > bounds[3])
      bounds[3] = it.bounds[3];
    if (it.bounds[4] > bounds[4])
      bounds[4] = it.bounds[4];
    if (it.bounds[5] > bounds[5])
      bounds[5] = it.bounds[5];
  }
  return bounds;
};
var longestAxis = (x, y, z) => {
  let axis = 0;
  let maxVal = x;
  if (y > maxVal) {
    axis = 1;
    maxVal = y;
  }
  if (z > maxVal) {
    axis = 2;
  }
  return axis;
};
var subdivide = (items, imin, imax, curNode, nodes) => {
  const inum = imax - imin;
  const icur = curNode.value;
  const node = {
    bounds: [0, 0, 0, 0, 0, 0],
    i: 0
  };
  nodes[curNode.value++] = node;
  if (inum === 1) {
    node.bounds[0] = items[imin].bounds[0];
    node.bounds[1] = items[imin].bounds[1];
    node.bounds[2] = items[imin].bounds[2];
    node.bounds[3] = items[imin].bounds[3];
    node.bounds[4] = items[imin].bounds[4];
    node.bounds[5] = items[imin].bounds[5];
    node.i = items[imin].i;
  } else {
    const extents2 = calcExtends(items, imin, imax);
    node.bounds[0] = extents2[0];
    node.bounds[1] = extents2[1];
    node.bounds[2] = extents2[2];
    node.bounds[3] = extents2[3];
    node.bounds[4] = extents2[4];
    node.bounds[5] = extents2[5];
    const axis = longestAxis(node.bounds[3] - node.bounds[0], node.bounds[4] - node.bounds[1], node.bounds[5] - node.bounds[2]);
    if (axis === 0) {
      const segment = items.slice(imin, imax);
      segment.sort(compareItemX);
      for (let i = 0; i < segment.length; i++) {
        items[imin + i] = segment[i];
      }
    } else if (axis === 1) {
      const segment = items.slice(imin, imax);
      segment.sort(compareItemY);
      for (let i = 0; i < segment.length; i++) {
        items[imin + i] = segment[i];
      }
    } else {
      const segment = items.slice(imin, imax);
      segment.sort(compareItemZ);
      for (let i = 0; i < segment.length; i++) {
        items[imin + i] = segment[i];
      }
    }
    const isplit = imin + Math.floor(inum / 2);
    subdivide(items, imin, isplit, curNode, nodes);
    subdivide(items, isplit, imax, curNode, nodes);
    const iescape = curNode.value - icur;
    node.i = -iescape;
  }
};
var buildNavMeshBvTree = (params) => {
  const quantFactor = 1 / params.cellSize;
  if (params.polys.length === 0) {
    return {
      nodes: [],
      quantFactor
    };
  }
  const items = new Array(params.polys.length);
  for (let i = 0; i < params.polys.length; i++) {
    const item = {
      bounds: [0, 0, 0, 0, 0, 0],
      i
    };
    const poly = params.polys[i];
    const nvp = poly.vertices.length;
    if (nvp > 0) {
      const firstVertIndex = poly.vertices[0] * 3;
      item.bounds[0] = item.bounds[3] = params.vertices[firstVertIndex];
      item.bounds[1] = item.bounds[4] = params.vertices[firstVertIndex + 1];
      item.bounds[2] = item.bounds[5] = params.vertices[firstVertIndex + 2];
      for (let j = 1; j < nvp; j++) {
        const vertexIndex = poly.vertices[j];
        if (vertexIndex === MESH_NULL_IDX)
          break;
        const vertIndex = vertexIndex * 3;
        const x = params.vertices[vertIndex];
        const y = params.vertices[vertIndex + 1];
        const z = params.vertices[vertIndex + 2];
        if (x < item.bounds[0])
          item.bounds[0] = x;
        if (y < item.bounds[1])
          item.bounds[1] = y;
        if (z < item.bounds[2])
          item.bounds[2] = z;
        if (x > item.bounds[3])
          item.bounds[3] = x;
        if (y > item.bounds[4])
          item.bounds[4] = y;
        if (z > item.bounds[5])
          item.bounds[5] = z;
      }
      if (params.detailMeshes.length > 0 && params.detailVertices.length > 0) {
        const detailMesh = params.detailMeshes[i];
        const vb = detailMesh.verticesBase;
        const ndv = detailMesh.verticesCount;
        for (let j = 0; j < ndv; j++) {
          const vertIndex = (vb + j) * 3;
          const x = params.detailVertices[vertIndex];
          const y = params.detailVertices[vertIndex + 1];
          const z = params.detailVertices[vertIndex + 2];
          if (x < item.bounds[0])
            item.bounds[0] = x;
          if (y < item.bounds[1])
            item.bounds[1] = y;
          if (z < item.bounds[2])
            item.bounds[2] = z;
          if (x > item.bounds[3])
            item.bounds[3] = x;
          if (y > item.bounds[4])
            item.bounds[4] = y;
          if (z > item.bounds[5])
            item.bounds[5] = z;
        }
      }
      item.bounds[0] = (item.bounds[0] - params.bounds[0]) * quantFactor;
      item.bounds[1] = (item.bounds[1] - params.bounds[1]) * quantFactor;
      item.bounds[2] = (item.bounds[2] - params.bounds[2]) * quantFactor;
      item.bounds[3] = (item.bounds[3] - params.bounds[0]) * quantFactor;
      item.bounds[4] = (item.bounds[4] - params.bounds[1]) * quantFactor;
      item.bounds[5] = (item.bounds[5] - params.bounds[2]) * quantFactor;
    }
    items[i] = item;
  }
  const curNode = { value: 0 };
  const nPolys = params.polys.length;
  const nodes = new Array(nPolys * 2);
  subdivide(items, 0, nPolys, curNode, nodes);
  const trimmedNodes = nodes.slice(0, curNode.value);
  const bvTree = {
    nodes: trimmedNodes,
    quantFactor
  };
  return bvTree;
};
var OffMeshConnectionDirection;
(function(OffMeshConnectionDirection2) {
  OffMeshConnectionDirection2[OffMeshConnectionDirection2["START_TO_END"] = 0] = "START_TO_END";
  OffMeshConnectionDirection2[OffMeshConnectionDirection2["BIDIRECTIONAL"] = 1] = "BIDIRECTIONAL";
})(OffMeshConnectionDirection || (OffMeshConnectionDirection = {}));
var NodeType;
(function(NodeType2) {
  NodeType2[NodeType2["POLY"] = 0] = "POLY";
  NodeType2[NodeType2["OFFMESH"] = 1] = "OFFMESH";
})(NodeType || (NodeType = {}));
var INVALID_NODE_REF = -1;
var TYPE_BITS = 1;
var NODE_INDEX_BITS = 31;
var SEQUENCE_BITS = 20;
var TYPE_MASK = 1;
var NODE_INDEX_MASK = 2147483647;
var NODE_INDEX_SHIFT = TYPE_BITS;
var SEQUENCE_SHIFT = TYPE_BITS + NODE_INDEX_BITS;
var SEQUENCE_MASK = (1 << SEQUENCE_BITS) - 1;
var MAX_NODE_INDEX = NODE_INDEX_MASK;
var MAX_SEQUENCE = SEQUENCE_MASK;
var serNodeRef = (type, nodeIndex, sequence) => {
  const t = type & TYPE_MASK;
  const n = nodeIndex & NODE_INDEX_MASK;
  const s = sequence & SEQUENCE_MASK;
  return t + n * 2 + s * 2 ** SEQUENCE_SHIFT;
};
var getNodeRefType = (ref) => {
  return ref & TYPE_MASK;
};
var getNodeRefIndex = (ref) => {
  return ref >>> NODE_INDEX_SHIFT & NODE_INDEX_MASK;
};
var getNodeRefSequence = (ref) => {
  return Math.floor(ref / 2 ** SEQUENCE_SHIFT) & SEQUENCE_MASK;
};
var createNavMesh = () => {
  return {
    origin: [0, 0, 0],
    tileWidth: 0,
    tileHeight: 0,
    links: [],
    nodes: [],
    tiles: {},
    tilePositionToTileId: {},
    tileColumnToTileIds: {},
    offMeshConnections: {},
    offMeshConnectionAttachments: {},
    tilePositionToSequenceCounter: {},
    offMeshConnectionSequenceCounter: 0,
    nodeIndexPool: createIndexPool(),
    tileIndexPool: createIndexPool(),
    offMeshConnectionIndexPool: createIndexPool(),
    linkIndexPool: createIndexPool()
  };
};
var getNodeByRef = (navMesh, nodeRef) => {
  const nodeIndex = getNodeRefIndex(nodeRef);
  const node = navMesh.nodes[nodeIndex];
  return node;
};
var getNodeByTileAndPoly = (navMesh, tile, polyIndex) => {
  const navMeshNodeIndex = tile.polyNodes[polyIndex];
  const navMeshNode = navMesh.nodes[navMeshNodeIndex];
  return navMeshNode;
};
var isValidNodeRef = (navMesh, nodeRef) => {
  if (nodeRef === INVALID_NODE_REF) {
    return false;
  }
  const nodeType = getNodeRefType(nodeRef);
  if (nodeType === NodeType.POLY) {
    const node = getNodeByRef(navMesh, nodeRef);
    if (!node) {
      return false;
    }
    const tile = navMesh.tiles[node.tileId];
    if (!tile) {
      return false;
    }
    const sequence = getNodeRefSequence(nodeRef);
    if (tile.sequence !== sequence) {
      return false;
    }
    if (node.polyIndex < 0 || node.polyIndex >= tile.polys.length) {
      return false;
    }
    const poly = tile.polys[node.polyIndex];
    if (!poly) {
      return false;
    }
    return true;
  }
  if (nodeType === NodeType.OFFMESH) {
    const node = getNodeByRef(navMesh, nodeRef);
    if (!node) {
      return false;
    }
    const offMeshConnection = navMesh.offMeshConnections[node.offMeshConnectionId];
    if (!offMeshConnection) {
      return false;
    }
    const sequence = getNodeRefSequence(nodeRef);
    if (offMeshConnection.sequence !== sequence) {
      return false;
    }
    if (!isOffMeshConnectionConnected(navMesh, offMeshConnection.id)) {
      return false;
    }
    return true;
  }
  return false;
};
var getTileAt = (navMesh, x, y, layer) => {
  const tileHash = getTilePositionHash(x, y, layer);
  const tileId = navMesh.tilePositionToTileId[tileHash];
  return navMesh.tiles[tileId];
};
var getTilesAt = (navMesh, x, y) => {
  const tileColumnHash = getTileColumnHash(x, y);
  const tileIds = navMesh.tileColumnToTileIds[tileColumnHash];
  if (!tileIds)
    return [];
  const tiles = [];
  for (const tileId of tileIds) {
    tiles.push(navMesh.tiles[tileId]);
  }
  return tiles;
};
var getNeighbourTilesAt = (navMesh, x, y, side) => {
  let nx = x;
  let ny = y;
  switch (side) {
    case 0:
      nx++;
      break;
    case 1:
      nx++;
      ny++;
      break;
    case 2:
      ny++;
      break;
    case 3:
      nx--;
      ny++;
      break;
    case 4:
      nx--;
      break;
    case 5:
      nx--;
      ny--;
      break;
    case 6:
      ny--;
      break;
    case 7:
      nx++;
      ny--;
      break;
  }
  return getTilesAt(navMesh, nx, ny);
};
var getTilePositionHash = (x, y, layer) => {
  return `${x},${y},${layer}`;
};
var getTileColumnHash = (x, y) => {
  return `${x},${y}`;
};
var worldToTilePosition = (outTilePosition, navMesh, worldPosition) => {
  outTilePosition[0] = Math.floor((worldPosition[0] - navMesh.origin[0]) / navMesh.tileWidth);
  outTilePosition[1] = Math.floor((worldPosition[2] - navMesh.origin[2]) / navMesh.tileHeight);
  return outTilePosition;
};
var getTileAndPolyByRef = (ref, navMesh) => {
  const result = {
    success: false,
    tile: null,
    poly: null,
    polyIndex: -1
  };
  const nodeType = getNodeRefType(ref);
  if (nodeType !== NodeType.POLY)
    return result;
  const { tileId, polyIndex } = getNodeByRef(navMesh, ref);
  const tile = navMesh.tiles[tileId];
  if (!tile) {
    return result;
  }
  if (polyIndex >= tile.polys.length) {
    return result;
  }
  result.poly = tile.polys[polyIndex];
  result.tile = tile;
  result.polyIndex = polyIndex;
  result.success = true;
  return result;
};
var _getDetailMeshHeight_closest = vec3_exports.create();
var getDetailMeshHeight = (tile, poly, polyIndex, pos) => {
  const detailMesh = tile.detailMeshes[polyIndex];
  if (detailMesh) {
    for (let j = 0; j < detailMesh.trianglesCount; ++j) {
      const t = (detailMesh.trianglesBase + j) * 4;
      const detailTriangles = tile.detailTriangles;
      const v = _getPolyHeight_triangle;
      for (let k = 0; k < 3; ++k) {
        const vertIndex = detailTriangles[t + k];
        if (vertIndex < poly.vertices.length) {
          const polyVertIndex = poly.vertices[vertIndex] * 3;
          v[k][0] = tile.vertices[polyVertIndex + 0];
          v[k][1] = tile.vertices[polyVertIndex + 1];
          v[k][2] = tile.vertices[polyVertIndex + 2];
        } else {
          const detailVertIndex = (detailMesh.verticesBase + (vertIndex - poly.vertices.length)) * 3;
          v[k][0] = tile.detailVertices[detailVertIndex + 0];
          v[k][1] = tile.detailVertices[detailVertIndex + 1];
          v[k][2] = tile.detailVertices[detailVertIndex + 2];
        }
      }
      const height = closestHeightPointTriangle(pos, v[0], v[1], v[2]);
      if (!Number.isNaN(height)) {
        return height;
      }
    }
  }
  getClosestPointOnDetailEdges(_getDetailMeshHeight_closest, tile, poly, polyIndex, pos, false);
  return _getDetailMeshHeight_closest[1];
};
var _getPolyHeight_a = vec3_exports.create();
var _getPolyHeight_b = vec3_exports.create();
var _getPolyHeight_c = vec3_exports.create();
var _getPolyHeight_triangle = [_getPolyHeight_a, _getPolyHeight_b, _getPolyHeight_c];
var _getPolyHeight_vertices = [];
var createGetPolyHeightResult = () => ({
  success: false,
  height: 0
});
var getPolyHeight = (result, tile, poly, polyIndex, pos) => {
  result.success = false;
  result.height = 0;
  const nv = poly.vertices.length;
  const vertices = _getPolyHeight_vertices;
  for (let i = 0; i < nv; ++i) {
    const start2 = poly.vertices[i] * 3;
    vertices[i * 3] = tile.vertices[start2];
    vertices[i * 3 + 1] = tile.vertices[start2 + 1];
    vertices[i * 3 + 2] = tile.vertices[start2 + 2];
  }
  if (!pointInPoly(pos, vertices, nv)) {
    return result;
  }
  result.height = getDetailMeshHeight(tile, poly, polyIndex, pos);
  result.success = true;
  return result;
};
var getDetailTriEdgeFlags = (triFlags, edgeIndex) => {
  return triFlags >> edgeIndex * 2 & 3;
};
var _closestPointOnDetailEdges_triangleVertices = [vec3_exports.create(), vec3_exports.create(), vec3_exports.create()];
var _closestPointOnDetailEdges_pmin = vec3_exports.create();
var _closestPointOnDetailEdges_pmax = vec3_exports.create();
var _closestPointOnDetailEdges_distancePtSegSqr2dResult = createDistancePtSegSqr2dResult();
var getClosestPointOnDetailEdges = (outClosestPoint, tile, poly, polyIndex, pos, onlyBoundary) => {
  const detailMesh = tile.detailMeshes[polyIndex];
  let dmin = Number.MAX_VALUE;
  let tmin = 0;
  const pmin = vec3_exports.set(_closestPointOnDetailEdges_pmin, 0, 0, 0);
  const pmax = vec3_exports.set(_closestPointOnDetailEdges_pmax, 0, 0, 0);
  for (let i = 0; i < detailMesh.trianglesCount; i++) {
    const t = (detailMesh.trianglesBase + i) * 4;
    const detailTriangles = tile.detailTriangles;
    if (onlyBoundary) {
      const triFlags = detailTriangles[t + 3];
      const ANY_BOUNDARY_EDGE = DETAIL_EDGE_BOUNDARY << 0 | DETAIL_EDGE_BOUNDARY << 2 | DETAIL_EDGE_BOUNDARY << 4;
      if ((triFlags & ANY_BOUNDARY_EDGE) === 0) {
        continue;
      }
    }
    const triangleVertices = _closestPointOnDetailEdges_triangleVertices;
    for (let j = 0; j < 3; ++j) {
      const vertexIndex = detailTriangles[t + j];
      if (vertexIndex < poly.vertices.length) {
        vec3_exports.fromBuffer(triangleVertices[j], tile.vertices, poly.vertices[vertexIndex] * 3);
      } else {
        const detailIndex = (detailMesh.verticesBase + (vertexIndex - poly.vertices.length)) * 3;
        vec3_exports.fromBuffer(triangleVertices[j], tile.detailVertices, detailIndex);
      }
    }
    for (let k = 0, j = 2; k < 3; j = k++) {
      const triFlags = detailTriangles[t + 3];
      const edgeFlags = getDetailTriEdgeFlags(triFlags, j);
      if ((edgeFlags & DETAIL_EDGE_BOUNDARY) === 0 && (onlyBoundary || detailTriangles[t + j] < detailTriangles[t + k])) {
        continue;
      }
      const result = distancePtSegSqr2d(_closestPointOnDetailEdges_distancePtSegSqr2dResult, pos, triangleVertices[j], triangleVertices[k]);
      if (result.distSqr < dmin) {
        dmin = result.distSqr;
        tmin = result.t;
        vec3_exports.copy(pmin, triangleVertices[j]);
        vec3_exports.copy(pmax, triangleVertices[k]);
      }
    }
  }
  if (pmin && pmax) {
    vec3_exports.lerp(outClosestPoint, pmin, pmax, tmin);
  }
  return dmin;
};
var createGetClosestPointOnPolyResult = () => {
  return {
    success: false,
    isOverPoly: false,
    position: [0, 0, 0]
  };
};
var _getClosestPointOnPoly_getPolyHeightResult = createGetPolyHeightResult();
var getClosestPointOnPoly = (result, navMesh, nodeRef, position) => {
  result.success = false;
  result.isOverPoly = false;
  vec3_exports.copy(result.position, position);
  const tileAndPoly = getTileAndPolyByRef(nodeRef, navMesh);
  if (!tileAndPoly.success) {
    return result;
  }
  result.success = true;
  const { tile, poly, polyIndex } = tileAndPoly;
  const polyHeight = getPolyHeight(_getClosestPointOnPoly_getPolyHeightResult, tile, poly, polyIndex, position);
  if (polyHeight.success) {
    vec3_exports.copy(result.position, position);
    result.position[1] = polyHeight.height;
    result.isOverPoly = true;
    return result;
  }
  getClosestPointOnDetailEdges(result.position, tile, poly, polyIndex, position, true);
  return result;
};
var _closestPointOnPolyBoundary_lineStart = vec3_exports.create();
var _closestPointOnPolyBoundary_lineEnd = vec3_exports.create();
var _closestPointOnPolyBoundary_vertices = [];
var _closestPointOnPolyBoundary_distancePtSegSqr2dResult = createDistancePtSegSqr2dResult();
var getClosestPointOnPolyBoundary = (out, navMesh, nodeRef, point) => {
  const tileAndPoly = getTileAndPolyByRef(nodeRef, navMesh);
  if (!tileAndPoly.success || !vec3_exports.finite(point) || !out) {
    return false;
  }
  const { tile, poly, polyIndex } = tileAndPoly;
  const lineStart = _closestPointOnPolyBoundary_lineStart;
  const lineEnd = _closestPointOnPolyBoundary_lineEnd;
  const verticesCount = poly.vertices.length;
  const vertices = _closestPointOnPolyBoundary_vertices;
  for (let i = 0; i < verticesCount; ++i) {
    const vIndex = poly.vertices[i] * 3;
    vertices[i * 3] = tile.vertices[vIndex];
    vertices[i * 3 + 1] = tile.vertices[vIndex + 1];
    vertices[i * 3 + 2] = tile.vertices[vIndex + 2];
  }
  if (pointInPoly(point, vertices, verticesCount)) {
    out[0] = point[0];
    out[2] = point[2];
    out[1] = getDetailMeshHeight(tile, poly, polyIndex, point);
    return true;
  }
  let dmin = Number.MAX_VALUE;
  let imin = 0;
  for (let i = 0; i < verticesCount; ++i) {
    const j2 = (i + 1) % verticesCount;
    const vaIndex2 = i * 3;
    const vbIndex2 = j2 * 3;
    lineStart[0] = vertices[vaIndex2 + 0];
    lineStart[1] = vertices[vaIndex2 + 1];
    lineStart[2] = vertices[vaIndex2 + 2];
    lineEnd[0] = vertices[vbIndex2 + 0];
    lineEnd[1] = vertices[vbIndex2 + 1];
    lineEnd[2] = vertices[vbIndex2 + 2];
    distancePtSegSqr2d(_closestPointOnPolyBoundary_distancePtSegSqr2dResult, point, lineStart, lineEnd);
    if (_closestPointOnPolyBoundary_distancePtSegSqr2dResult.distSqr < dmin) {
      dmin = _closestPointOnPolyBoundary_distancePtSegSqr2dResult.distSqr;
      imin = i;
    }
  }
  const j = (imin + 1) % verticesCount;
  const vaIndex = imin * 3;
  const vbIndex = j * 3;
  const va0 = vertices[vaIndex + 0];
  const va1 = vertices[vaIndex + 1];
  const va2 = vertices[vaIndex + 2];
  const vb0 = vertices[vbIndex + 0];
  const vb1 = vertices[vbIndex + 1];
  const vb2 = vertices[vbIndex + 2];
  const pqx = vb0 - va0;
  const pqz = vb2 - va2;
  const dx = point[0] - va0;
  const dz = point[2] - va2;
  const denom = pqx * pqx + pqz * pqz;
  let t = denom > 0 ? (pqx * dx + pqz * dz) / denom : 0;
  if (t < 0)
    t = 0;
  else if (t > 1)
    t = 1;
  out[0] = va0 + (vb0 - va0) * t;
  out[1] = va1 + (vb1 - va1) * t;
  out[2] = va2 + (vb2 - va2) * t;
  return true;
};
var createFindNearestPolyResult = () => {
  return {
    success: false,
    nodeRef: INVALID_NODE_REF,
    position: [0, 0, 0]
  };
};
var _findNearestPoly_closestPointResult = createGetClosestPointOnPolyResult();
var _findNearestPoly_diff = vec3_exports.create();
var _findNearestPoly_bounds = box3_exports.create();
var findNearestPoly = (result, navMesh, center2, halfExtents, queryFilter) => {
  result.success = false;
  result.nodeRef = 0;
  vec3_exports.copy(result.position, center2);
  const bounds = _findNearestPoly_bounds;
  bounds[0] = center2[0] - halfExtents[0];
  bounds[1] = center2[1] - halfExtents[1];
  bounds[2] = center2[2] - halfExtents[2];
  bounds[3] = center2[0] + halfExtents[0];
  bounds[4] = center2[1] + halfExtents[1];
  bounds[5] = center2[2] + halfExtents[2];
  const polys = queryPolygons(navMesh, bounds, queryFilter);
  let nearestDistSqr = Number.MAX_VALUE;
  for (const ref of polys) {
    const closestPoint = getClosestPointOnPoly(_findNearestPoly_closestPointResult, navMesh, ref, center2);
    if (!closestPoint.success)
      continue;
    const { tileId } = getNodeByRef(navMesh, ref);
    const tile = navMesh.tiles[tileId];
    if (!tile)
      continue;
    vec3_exports.sub(_findNearestPoly_diff, center2, closestPoint.position);
    let distSqr;
    if (closestPoint.isOverPoly) {
      const heightDiff = Math.abs(_findNearestPoly_diff[1]) - tile.walkableClimb;
      distSqr = heightDiff > 0 ? heightDiff * heightDiff : 0;
    } else {
      distSqr = vec3_exports.squaredLength(_findNearestPoly_diff);
    }
    if (distSqr < nearestDistSqr) {
      nearestDistSqr = distSqr;
      result.nodeRef = ref;
      vec3_exports.copy(result.position, closestPoint.position);
      result.success = true;
    }
  }
  return result;
};
var _queryPolygonsInTile_bmax = vec3_exports.create();
var _queryPolygonsInTile_bmin = vec3_exports.create();
var queryPolygonsInTile = (out, navMesh, tile, bounds, filter) => {
  let nodeIndex = 0;
  const endIndex = tile.bvTree.nodes.length;
  const qfac = tile.bvTree.quantFactor;
  const tbminX = tile.bounds[0], tbminY = tile.bounds[1], tbminZ = tile.bounds[2];
  const tbmaxX = tile.bounds[3], tbmaxY = tile.bounds[4], tbmaxZ = tile.bounds[5];
  const minx = Math.max(Math.min(bounds[0], tbmaxX), tbminX) - tbminX;
  const miny = Math.max(Math.min(bounds[1], tbmaxY), tbminY) - tbminY;
  const minz = Math.max(Math.min(bounds[2], tbmaxZ), tbminZ) - tbminZ;
  const maxx = Math.max(Math.min(bounds[3], tbmaxX), tbminX) - tbminX;
  const maxy = Math.max(Math.min(bounds[4], tbmaxY), tbminY) - tbminY;
  const maxz = Math.max(Math.min(bounds[5], tbmaxZ), tbminZ) - tbminZ;
  _queryPolygonsInTile_bmin[0] = Math.floor(qfac * minx) & 65534;
  _queryPolygonsInTile_bmin[1] = Math.floor(qfac * miny) & 65534;
  _queryPolygonsInTile_bmin[2] = Math.floor(qfac * minz) & 65534;
  _queryPolygonsInTile_bmax[0] = Math.floor(qfac * maxx + 1) | 1;
  _queryPolygonsInTile_bmax[1] = Math.floor(qfac * maxy + 1) | 1;
  _queryPolygonsInTile_bmax[2] = Math.floor(qfac * maxz + 1) | 1;
  while (nodeIndex < endIndex) {
    const bvNode = tile.bvTree.nodes[nodeIndex];
    const nodeBounds = bvNode.bounds;
    const overlap = _queryPolygonsInTile_bmin[0] <= nodeBounds[3] && _queryPolygonsInTile_bmax[0] >= nodeBounds[0] && _queryPolygonsInTile_bmin[1] <= nodeBounds[4] && _queryPolygonsInTile_bmax[1] >= nodeBounds[1] && _queryPolygonsInTile_bmin[2] <= nodeBounds[5] && _queryPolygonsInTile_bmax[2] >= nodeBounds[2];
    const isLeafNode = bvNode.i >= 0;
    if (isLeafNode && overlap) {
      const polyIndex = bvNode.i;
      const node = getNodeByTileAndPoly(navMesh, tile, polyIndex);
      if (filter.passFilter(node.ref, navMesh)) {
        out.push(node.ref);
      }
    }
    if (overlap || isLeafNode) {
      nodeIndex++;
    } else {
      const escapeIndex = -bvNode.i;
      nodeIndex += escapeIndex;
    }
  }
};
var _queryPolygons_minTile = vec2_exports.create();
var _queryPolygons_maxTile = vec2_exports.create();
var _queryPolygons_minPos = vec3_exports.create();
var _queryPolygons_maxPos = vec3_exports.create();
var queryPolygons = (navMesh, bounds, filter) => {
  const result = [];
  box3_exports.min(_queryPolygons_minPos, bounds);
  box3_exports.max(_queryPolygons_maxPos, bounds);
  const minTile = worldToTilePosition(_queryPolygons_minTile, navMesh, _queryPolygons_minPos);
  const maxTile = worldToTilePosition(_queryPolygons_maxTile, navMesh, _queryPolygons_maxPos);
  if (!vec2_exports.finite(minTile) || !vec2_exports.finite(maxTile)) {
    return result;
  }
  for (let x = minTile[0]; x <= maxTile[0]; x++) {
    for (let y = minTile[1]; y <= maxTile[1]; y++) {
      const tiles = getTilesAt(navMesh, x, y);
      for (const tile of tiles) {
        queryPolygonsInTile(result, navMesh, tile, bounds, filter);
      }
    }
  }
  return result;
};
var allocateNode = (navMesh) => {
  const nodeIndex = requestIndex(navMesh.nodeIndexPool);
  let node = navMesh.nodes[nodeIndex];
  if (!node) {
    node = navMesh.nodes[nodeIndex] = {
      allocated: true,
      index: nodeIndex,
      ref: 0,
      area: 0,
      flags: 0,
      links: [],
      type: 0,
      tileId: -1,
      polyIndex: -1,
      offMeshConnectionId: -1
    };
  }
  node.allocated = true;
  return node;
};
var releaseNode = (navMesh, index) => {
  const node = navMesh.nodes[index];
  node.allocated = false;
  node.links.length = 0;
  node.ref = 0;
  node.type = 0;
  node.area = -1;
  node.flags = -1;
  node.tileId = -1;
  node.polyIndex = -1;
  node.offMeshConnectionId = -1;
  releaseIndex(navMesh.nodeIndexPool, index);
};
var allocateLink = (navMesh) => {
  const linkIndex = requestIndex(navMesh.linkIndexPool);
  let link = navMesh.links[linkIndex];
  if (!link) {
    link = navMesh.links[linkIndex] = {
      allocated: true,
      index: linkIndex,
      fromNodeIndex: -1,
      fromNodeRef: INVALID_NODE_REF,
      toNodeIndex: -1,
      toNodeRef: INVALID_NODE_REF,
      edge: 0,
      side: 0,
      bmin: 0,
      bmax: 0
    };
  }
  link.allocated = true;
  return linkIndex;
};
var releaseLink = (navMesh, index) => {
  const link = navMesh.links[index];
  link.allocated = false;
  link.fromNodeIndex = -1;
  link.fromNodeRef = INVALID_NODE_REF;
  link.toNodeIndex = -1;
  link.toNodeRef = INVALID_NODE_REF;
  link.edge = 0;
  link.side = 0;
  link.bmin = 0;
  link.bmax = 0;
  releaseIndex(navMesh.linkIndexPool, index);
};
var connectInternalLinks = (navMesh, tile) => {
  for (let polyIndex = 0; polyIndex < tile.polys.length; polyIndex++) {
    const poly = tile.polys[polyIndex];
    const node = getNodeByTileAndPoly(navMesh, tile, polyIndex);
    for (let edgeIndex = 0; edgeIndex < poly.vertices.length; edgeIndex++) {
      const neiValue = poly.neis[edgeIndex];
      if (neiValue === 0 || neiValue & POLY_NEIS_FLAG_EXT_LINK) {
        continue;
      }
      const neighborPolyIndex = neiValue - 1;
      if (neighborPolyIndex >= 0 && neighborPolyIndex < tile.polys.length) {
        const linkIndex = allocateLink(navMesh);
        const link = navMesh.links[linkIndex];
        const neighbourNode = getNodeByTileAndPoly(navMesh, tile, neighborPolyIndex);
        link.fromNodeIndex = node.index;
        link.fromNodeRef = node.ref;
        link.toNodeIndex = neighbourNode.index;
        link.toNodeRef = neighbourNode.ref;
        link.edge = edgeIndex;
        link.side = 255;
        link.bmin = 0;
        link.bmax = 0;
        node.links.push(linkIndex);
      }
    }
  }
};
var oppositeTile = (side) => side + 4 & 7;
var getSlabCoord = (v, side) => {
  if (side === 0 || side === 4)
    return v[0];
  if (side === 2 || side === 6)
    return v[2];
  return 0;
};
var calcSlabEndPoints = (va, vb, bmin, bmax, side) => {
  if (side === 0 || side === 4) {
    if (va[2] < vb[2]) {
      bmin[0] = va[2];
      bmin[1] = va[1];
      bmax[0] = vb[2];
      bmax[1] = vb[1];
    } else {
      bmin[0] = vb[2];
      bmin[1] = vb[1];
      bmax[0] = va[2];
      bmax[1] = va[1];
    }
  } else if (side === 2 || side === 6) {
    if (va[0] < vb[0]) {
      bmin[0] = va[0];
      bmin[1] = va[1];
      bmax[0] = vb[0];
      bmax[1] = vb[1];
    } else {
      bmin[0] = vb[0];
      bmin[1] = vb[1];
      bmax[0] = va[0];
      bmax[1] = va[1];
    }
  }
};
var overlapSlabs = (amin, amax, bmin, bmax, px, py) => {
  const minx = Math.max(amin[0] + px, bmin[0] + px);
  const maxx = Math.min(amax[0] - px, bmax[0] - px);
  if (minx > maxx)
    return false;
  const ad = (amax[1] - amin[1]) / (amax[0] - amin[0]);
  const ak = amin[1] - ad * amin[0];
  const bd = (bmax[1] - bmin[1]) / (bmax[0] - bmin[0]);
  const bk = bmin[1] - bd * bmin[0];
  const aminy = ad * minx + ak;
  const amaxy = ad * maxx + ak;
  const bminy = bd * minx + bk;
  const bmaxy = bd * maxx + bk;
  const dmin = bminy - aminy;
  const dmax = bmaxy - amaxy;
  if (dmin * dmax < 0)
    return true;
  const thr = py * 2 * (py * 2);
  if (dmin * dmin <= thr || dmax * dmax <= thr)
    return true;
  return false;
};
var _amin = vec3_exports.create();
var _amax = vec3_exports.create();
var _bmin = vec3_exports.create();
var _bmax = vec3_exports.create();
var findConnectingPolys = (navMesh, va, vb, target, side) => {
  if (!target)
    return [];
  calcSlabEndPoints(va, vb, _amin, _amax, side);
  const apos = getSlabCoord(va, side);
  const results = [];
  for (let i = 0; i < target.polys.length; i++) {
    const poly = target.polys[i];
    const nv = poly.vertices.length;
    for (let j = 0; j < nv; j++) {
      const nei = poly.neis[j];
      if ((nei & POLY_NEIS_FLAG_EXT_LINK) === 0)
        continue;
      const dir = nei & POLY_NEIS_FLAG_EXT_LINK_DIR_MASK;
      if (dir !== side)
        continue;
      const vcIndex = poly.vertices[j];
      const vdIndex = poly.vertices[(j + 1) % nv];
      const vc = [target.vertices[vcIndex * 3], target.vertices[vcIndex * 3 + 1], target.vertices[vcIndex * 3 + 2]];
      const vd = [target.vertices[vdIndex * 3], target.vertices[vdIndex * 3 + 1], target.vertices[vdIndex * 3 + 2]];
      const bpos = getSlabCoord(vc, side);
      if (Math.abs(apos - bpos) > 0.01)
        continue;
      calcSlabEndPoints(vc, vd, _bmin, _bmax, side);
      if (!overlapSlabs(_amin, _amax, _bmin, _bmax, 0.01, target.walkableClimb))
        continue;
      const polyRef = getNodeByTileAndPoly(navMesh, target, i).ref;
      results.push({
        nodeRef: polyRef,
        umin: Math.max(_amin[0], _bmin[0]),
        umax: Math.min(_amax[0], _bmax[0])
      });
      break;
    }
  }
  return results;
};
var _va = vec3_exports.create();
var _vb = vec3_exports.create();
var connectExternalLinks = (navMesh, tile, target, side) => {
  for (let polyIndex = 0; polyIndex < tile.polys.length; polyIndex++) {
    const poly = tile.polys[polyIndex];
    const node = getNodeByTileAndPoly(navMesh, tile, polyIndex);
    const nv = poly.vertices.length;
    for (let j = 0; j < nv; j++) {
      if ((poly.neis[j] & POLY_NEIS_FLAG_EXT_LINK) === 0) {
        continue;
      }
      const dir = poly.neis[j] & POLY_NEIS_FLAG_EXT_LINK_DIR_MASK;
      if (side !== -1 && dir !== side) {
        continue;
      }
      const va = vec3_exports.fromBuffer(_va, tile.vertices, poly.vertices[j] * 3);
      const vb = vec3_exports.fromBuffer(_vb, tile.vertices, poly.vertices[(j + 1) % nv] * 3);
      const overlaps = findConnectingPolys(navMesh, va, vb, target, oppositeTile(dir));
      for (const o of overlaps) {
        let tmin;
        let tmax;
        if (dir === 0 || dir === 4) {
          tmin = (o.umin - va[2]) / (vb[2] - va[2]);
          tmax = (o.umax - va[2]) / (vb[2] - va[2]);
        } else {
          tmin = (o.umin - va[0]) / (vb[0] - va[0]);
          tmax = (o.umax - va[0]) / (vb[0] - va[0]);
        }
        if (tmin > tmax) {
          const tmp = tmin;
          tmin = tmax;
          tmax = tmp;
        }
        tmin = Math.max(0, Math.min(1, tmin));
        tmax = Math.max(0, Math.min(1, tmax));
        const linkIndex = allocateLink(navMesh);
        const link = navMesh.links[linkIndex];
        link.fromNodeIndex = node.index;
        link.fromNodeRef = node.ref;
        link.toNodeIndex = getNodeRefIndex(o.nodeRef);
        link.toNodeRef = o.nodeRef;
        link.edge = j;
        link.side = dir;
        link.bmin = Math.round(tmin * 255);
        link.bmax = Math.round(tmax * 255);
        node.links.push(linkIndex);
      }
    }
  }
};
var disconnectExternalLinks = (navMesh, tile, target) => {
  const targetId = target.id;
  for (let polyIndex = 0; polyIndex < tile.polys.length; polyIndex++) {
    const node = getNodeByTileAndPoly(navMesh, tile, polyIndex);
    const filteredLinks = [];
    for (let k = 0; k < node.links.length; k++) {
      const linkIndex = node.links[k];
      const link = navMesh.links[linkIndex];
      const neiNode = getNodeByRef(navMesh, link.toNodeRef);
      if (neiNode.tileId === targetId) {
        releaseLink(navMesh, linkIndex);
      } else {
        filteredLinks.push(linkIndex);
      }
    }
    node.links = filteredLinks;
  }
};
var createOffMeshLink = (navMesh, from, to, edge) => {
  const linkIndex = allocateLink(navMesh);
  const link = navMesh.links[linkIndex];
  link.fromNodeIndex = from.index;
  link.fromNodeRef = from.ref;
  link.toNodeIndex = to.index;
  link.toNodeRef = to.ref;
  link.edge = edge;
  link.side = 0;
  link.bmin = 0;
  link.bmax = 0;
  from.links.push(linkIndex);
};
var _connectOffMeshConnection_nearestPolyStart = createFindNearestPolyResult();
var _connectOffMeshConnection_nearestPolyEnd = createFindNearestPolyResult();
var _connectOffMeshConnection_halfExtents = vec3_exports.create();
var connectOffMeshConnection = (navMesh, offMeshConnection) => {
  const radiusHalfExtents = vec3_exports.set(_connectOffMeshConnection_halfExtents, offMeshConnection.radius, offMeshConnection.radius, offMeshConnection.radius);
  const startTilePolyResult = findNearestPoly(_connectOffMeshConnection_nearestPolyStart, navMesh, offMeshConnection.start, radiusHalfExtents, DEFAULT_QUERY_FILTER);
  const endTilePolyResult = findNearestPoly(_connectOffMeshConnection_nearestPolyEnd, navMesh, offMeshConnection.end, radiusHalfExtents, DEFAULT_QUERY_FILTER);
  if (!startTilePolyResult.success || !endTilePolyResult.success) {
    return false;
  }
  const startNodeRef = startTilePolyResult.nodeRef;
  const startNode = getNodeByRef(navMesh, startNodeRef);
  const endNodeRef = endTilePolyResult.nodeRef;
  const endNode = getNodeByRef(navMesh, endNodeRef);
  const offMeshConnectionState = {
    offMeshNode: -1,
    startPolyNode: startNodeRef,
    endPolyNode: endNodeRef
  };
  navMesh.offMeshConnectionAttachments[offMeshConnection.id] = offMeshConnectionState;
  const offMeshNode = allocateNode(navMesh);
  const offMeshNodeRef = serNodeRef(NodeType.OFFMESH, offMeshNode.index, offMeshConnection.sequence);
  offMeshNode.type = NodeType.OFFMESH;
  offMeshNode.ref = offMeshNodeRef;
  offMeshNode.area = offMeshConnection.area;
  offMeshNode.flags = offMeshConnection.flags;
  offMeshNode.offMeshConnectionId = offMeshConnection.id;
  offMeshConnectionState.offMeshNode = offMeshNodeRef;
  createOffMeshLink(navMesh, startNode, offMeshNode, 0);
  createOffMeshLink(navMesh, offMeshNode, endNode, 1);
  if (offMeshConnection.direction === OffMeshConnectionDirection.BIDIRECTIONAL) {
    createOffMeshLink(navMesh, endNode, offMeshNode, 1);
    createOffMeshLink(navMesh, offMeshNode, startNode, 0);
  }
  return true;
};
var disconnectOffMeshConnection = (navMesh, offMeshConnection) => {
  const offMeshConnectionState = navMesh.offMeshConnectionAttachments[offMeshConnection.id];
  if (!offMeshConnectionState)
    return false;
  const offMeshConnectionNodeRef = offMeshConnectionState.offMeshNode;
  const startPolyNode = offMeshConnectionState.startPolyNode;
  const endPolyNode = offMeshConnectionState.endPolyNode;
  const startNode = getNodeByRef(navMesh, startPolyNode);
  if (startNode) {
    for (let i = startNode.links.length - 1; i >= 0; i--) {
      const linkId = startNode.links[i];
      const link = navMesh.links[linkId];
      if (link.toNodeRef === offMeshConnectionNodeRef) {
        releaseLink(navMesh, linkId);
        startNode.links.splice(i, 1);
      }
    }
  }
  const endNode = getNodeByRef(navMesh, endPolyNode);
  if (endNode) {
    for (let i = endNode.links.length - 1; i >= 0; i--) {
      const linkId = endNode.links[i];
      const link = navMesh.links[linkId];
      if (link.toNodeRef === offMeshConnectionNodeRef) {
        releaseLink(navMesh, linkId);
        endNode.links.splice(i, 1);
      }
    }
  }
  const offMeshNode = getNodeByRef(navMesh, offMeshConnectionNodeRef);
  if (offMeshNode) {
    for (let i = offMeshNode.links.length - 1; i >= 0; i--) {
      const linkId = offMeshNode.links[i];
      releaseLink(navMesh, linkId);
    }
  }
  releaseNode(navMesh, getNodeRefIndex(offMeshConnectionNodeRef));
  delete navMesh.offMeshConnectionAttachments[offMeshConnection.id];
  return true;
};
var reconnectOffMeshConnection = (navMesh, offMeshConnection) => {
  disconnectOffMeshConnection(navMesh, offMeshConnection);
  return connectOffMeshConnection(navMesh, offMeshConnection);
};
var updateOffMeshConnections = (navMesh) => {
  for (const id in navMesh.offMeshConnections) {
    const offMeshConnection = navMesh.offMeshConnections[id];
    const connected = isOffMeshConnectionConnected(navMesh, offMeshConnection.id);
    if (!connected) {
      reconnectOffMeshConnection(navMesh, offMeshConnection);
    }
  }
};
var buildTile = (params) => {
  const bvTree = buildNavMeshBvTree(params);
  const tile = {
    ...params,
    id: -1,
    sequence: -1,
    bvTree,
    polyNodes: []
  };
  return tile;
};
var addTile = (navMesh, tile) => {
  const tilePositionHash = getTilePositionHash(tile.tileX, tile.tileY, tile.tileLayer);
  if (navMesh.tilePositionToTileId[tilePositionHash] !== void 0) {
    removeTile(navMesh, tile.tileX, tile.tileY, tile.tileLayer);
  }
  let sequence = navMesh.tilePositionToSequenceCounter[tilePositionHash];
  if (sequence === void 0) {
    sequence = 0;
  } else {
    sequence = (sequence + 1) % MAX_SEQUENCE;
  }
  navMesh.tilePositionToSequenceCounter[tilePositionHash] = sequence;
  const id = requestIndex(navMesh.tileIndexPool);
  tile.id = id;
  tile.sequence = sequence;
  navMesh.tiles[tile.id] = tile;
  navMesh.tilePositionToTileId[tilePositionHash] = tile.id;
  const tileColumnHash = getTileColumnHash(tile.tileX, tile.tileY);
  if (!navMesh.tileColumnToTileIds[tileColumnHash]) {
    navMesh.tileColumnToTileIds[tileColumnHash] = [];
  }
  navMesh.tileColumnToTileIds[tileColumnHash].push(tile.id);
  for (let i = 0; i < tile.polys.length; i++) {
    const node = allocateNode(navMesh);
    node.ref = serNodeRef(NodeType.POLY, node.index, tile.sequence);
    node.type = NodeType.POLY;
    node.area = tile.polys[i].area;
    node.flags = tile.polys[i].flags;
    node.tileId = tile.id;
    node.polyIndex = i;
    node.links.length = 0;
    tile.polyNodes.push(node.index);
  }
  connectInternalLinks(navMesh, tile);
  const tilesAtCurrentPosition = getTilesAt(navMesh, tile.tileX, tile.tileY);
  for (const tileAtCurrentPosition of tilesAtCurrentPosition) {
    if (tileAtCurrentPosition.id === tile.id)
      continue;
    connectExternalLinks(navMesh, tileAtCurrentPosition, tile, -1);
    connectExternalLinks(navMesh, tile, tileAtCurrentPosition, -1);
  }
  for (let side = 0; side < 8; side++) {
    const neighbourTiles = getNeighbourTilesAt(navMesh, tile.tileX, tile.tileY, side);
    for (const neighbourTile of neighbourTiles) {
      connectExternalLinks(navMesh, tile, neighbourTile, side);
      connectExternalLinks(navMesh, neighbourTile, tile, oppositeTile(side));
    }
  }
  updateOffMeshConnections(navMesh);
};
var removeTile = (navMesh, x, y, layer) => {
  const tileHash = getTilePositionHash(x, y, layer);
  const tileId = navMesh.tilePositionToTileId[tileHash];
  const tile = navMesh.tiles[tileId];
  if (!tile) {
    return false;
  }
  const tilesAtCurrentPosition = getTilesAt(navMesh, x, y);
  for (const tileAtCurrentPosition of tilesAtCurrentPosition) {
    if (tileAtCurrentPosition.id === tileId)
      continue;
    disconnectExternalLinks(navMesh, tileAtCurrentPosition, tile);
    disconnectExternalLinks(navMesh, tile, tileAtCurrentPosition);
  }
  for (let side = 0; side < 8; side++) {
    const neighbourTiles = getNeighbourTilesAt(navMesh, x, y, side);
    for (const neighbourTile of neighbourTiles) {
      disconnectExternalLinks(navMesh, neighbourTile, tile);
      disconnectExternalLinks(navMesh, tile, neighbourTile);
    }
  }
  for (let polyIndex = 0; polyIndex < tile.polys.length; polyIndex++) {
    const node = getNodeByTileAndPoly(navMesh, tile, polyIndex);
    for (const link of node.links) {
      releaseLink(navMesh, link);
    }
  }
  for (let i = 0; i < tile.polyNodes.length; i++) {
    releaseNode(navMesh, tile.polyNodes[i]);
  }
  tile.polyNodes.length = 0;
  delete navMesh.tiles[tileId];
  delete navMesh.tilePositionToTileId[tileHash];
  const tileColumnHash = getTileColumnHash(x, y);
  const tileColumn = navMesh.tileColumnToTileIds[tileColumnHash];
  if (tileColumn) {
    const tileIndexInColumn = tileColumn.indexOf(tileId);
    if (tileIndexInColumn !== -1) {
      tileColumn.splice(tileIndexInColumn, 1);
    }
    if (tileColumn.length === 0) {
      delete navMesh.tileColumnToTileIds[tileColumnHash];
    }
  }
  releaseIndex(navMesh.tileIndexPool, tileId);
  updateOffMeshConnections(navMesh);
  return true;
};
var addOffMeshConnection = (navMesh, offMeshConnectionParams) => {
  const id = requestIndex(navMesh.offMeshConnectionIndexPool);
  const sequence = navMesh.offMeshConnectionSequenceCounter;
  navMesh.offMeshConnectionSequenceCounter = (navMesh.offMeshConnectionSequenceCounter + 1) % MAX_SEQUENCE;
  const offMeshConnection = {
    ...offMeshConnectionParams,
    id,
    sequence
  };
  navMesh.offMeshConnections[id] = offMeshConnection;
  connectOffMeshConnection(navMesh, offMeshConnection);
  return id;
};
var removeOffMeshConnection = (navMesh, offMeshConnectionId) => {
  const offMeshConnection = navMesh.offMeshConnections[offMeshConnectionId];
  if (!offMeshConnection)
    return;
  releaseIndex(navMesh.offMeshConnectionIndexPool, offMeshConnection.id);
  disconnectOffMeshConnection(navMesh, offMeshConnection);
  delete navMesh.offMeshConnections[offMeshConnection.id];
};
var isOffMeshConnectionConnected = (navMesh, offMeshConnectionId) => {
  const offMeshConnectionState = navMesh.offMeshConnectionAttachments[offMeshConnectionId];
  if (!offMeshConnectionState)
    return false;
  const { startPolyNode, endPolyNode } = offMeshConnectionState;
  return isValidNodeRef(navMesh, startPolyNode) && isValidNodeRef(navMesh, endPolyNode);
};
var ANY_QUERY_FILTER = {
  getCost(pa, pb, _navMesh, _prevRef, _curRef, _nextRef) {
    return vec3_exports.distance(pa, pb);
  },
  passFilter(_nodeRef, _navMesh) {
    return true;
  }
};
var createDefaultQueryFilter = () => {
  return {
    includeFlags: 4294967295,
    excludeFlags: 0,
    getCost(pa, pb, _navMesh, _prevRef, _curRef, _nextRef) {
      return vec3_exports.distance(pa, pb);
    },
    passFilter(nodeRef, navMesh) {
      const { flags } = getNodeByRef(navMesh, nodeRef);
      return (flags & this.includeFlags) !== 0 && (flags & this.excludeFlags) === 0;
    }
  };
};
var DEFAULT_QUERY_FILTER = createDefaultQueryFilter();
var NODE_FLAG_OPEN = 1;
var NODE_FLAG_CLOSED = 2;
var NODE_FLAG_PARENT_DETACHED = 4;
var getSearchNode = (pool, nodeRef, state) => {
  const nodes = pool[nodeRef];
  if (!nodes)
    return void 0;
  for (let i = 0; i < nodes.length; i++) {
    if (nodes[i].state === state) {
      return nodes[i];
    }
  }
  return void 0;
};
var addSearchNode = (pool, node) => {
  if (!pool[node.nodeRef]) {
    pool[node.nodeRef] = [];
  }
  pool[node.nodeRef].push(node);
};
var bubbleUpQueue = (queue, i, node) => {
  let parent = Math.floor((i - 1) / 2);
  while (i > 0 && queue[parent].total > node.total) {
    queue[i] = queue[parent];
    i = parent;
    parent = Math.floor((i - 1) / 2);
  }
  queue[i] = node;
};
var trickleDownQueue = (queue, i, node) => {
  const count = queue.length;
  let child = 2 * i + 1;
  while (child < count) {
    if (child + 1 < count && queue[child + 1].total < queue[child].total) {
      child++;
    }
    if (node.total <= queue[child].total) {
      break;
    }
    queue[i] = queue[child];
    i = child;
    child = i * 2 + 1;
  }
  queue[i] = node;
};
var pushNodeToQueue = (queue, node) => {
  queue.push(node);
  bubbleUpQueue(queue, queue.length - 1, node);
};
var popNodeFromQueue = (queue) => {
  if (queue.length === 0) {
    return void 0;
  }
  const node = queue[0];
  const lastNode = queue.pop();
  if (queue.length > 0 && lastNode !== void 0) {
    queue[0] = lastNode;
    trickleDownQueue(queue, 0, lastNode);
  }
  return node;
};
var reindexNodeInQueue = (queue, node) => {
  for (let i = 0; i < queue.length; i++) {
    if (queue[i].nodeRef === node.nodeRef && queue[i].state === node.state) {
      queue[i] = node;
      bubbleUpQueue(queue, i, node);
      return;
    }
  }
};
var _getPortalPoints_start = vec3_exports.create();
var _getPortalPoints_end = vec3_exports.create();
var getPortalPoints = (navMesh, fromNodeRef, toNodeRef, outLeft, outRight) => {
  let toLink;
  const fromNode = getNodeByRef(navMesh, fromNodeRef);
  for (const linkIndex of fromNode.links) {
    const link = navMesh.links[linkIndex];
    if (link.toNodeRef === toNodeRef) {
      toLink = link;
      break;
    }
  }
  if (!toLink) {
    return false;
  }
  const fromNodeType = getNodeRefType(fromNodeRef);
  const toNodeType = getNodeRefType(toNodeRef);
  if (fromNodeType === NodeType.POLY && toNodeType === NodeType.POLY) {
    const { tileId: fromTileId, polyIndex: fromPolyIndex } = getNodeByRef(navMesh, fromNodeRef);
    const fromTile = navMesh.tiles[fromTileId];
    const fromPoly = fromTile.polys[fromPolyIndex];
    const v0Index = fromPoly.vertices[toLink.edge];
    const v1Index = fromPoly.vertices[(toLink.edge + 1) % fromPoly.vertices.length];
    const v0Offset = v0Index * 3;
    const v1Offset = v1Index * 3;
    if (toLink.side !== 255 && (toLink.bmin !== 0 || toLink.bmax !== 255)) {
      const s = 1 / 255;
      const tmin = toLink.bmin * s;
      const tmax = toLink.bmax * s;
      vec3_exports.fromBuffer(_getPortalPoints_start, fromTile.vertices, v0Offset);
      vec3_exports.fromBuffer(_getPortalPoints_end, fromTile.vertices, v1Offset);
      vec3_exports.lerp(outLeft, _getPortalPoints_start, _getPortalPoints_end, tmin);
      vec3_exports.lerp(outRight, _getPortalPoints_start, _getPortalPoints_end, tmax);
    } else {
      vec3_exports.fromBuffer(outLeft, fromTile.vertices, v0Offset);
      vec3_exports.fromBuffer(outRight, fromTile.vertices, v1Offset);
    }
    return true;
  }
  if (fromNodeType === NodeType.POLY && toNodeType === NodeType.OFFMESH) {
    const toNode = getNodeByRef(navMesh, toNodeRef);
    const offMeshConnection = navMesh.offMeshConnections[toNode.offMeshConnectionId];
    if (!offMeshConnection)
      return false;
    const position = toLink && toLink.edge === 0 ? offMeshConnection.start : offMeshConnection.end;
    vec3_exports.copy(outLeft, position);
    vec3_exports.copy(outRight, position);
    return true;
  }
  if (fromNodeType === NodeType.OFFMESH && toNodeType === NodeType.POLY) {
    const offMeshConnection = navMesh.offMeshConnections[fromNode.offMeshConnectionId];
    if (!offMeshConnection)
      return false;
    const position = toLink && toLink.edge === 0 ? offMeshConnection.start : offMeshConnection.end;
    vec3_exports.copy(outLeft, position);
    vec3_exports.copy(outRight, position);
    return true;
  }
  return false;
};
var _edgeMidPointPortalLeft = vec3_exports.create();
var _edgeMidPointPortalRight = vec3_exports.create();
var getEdgeMidPoint = (navMesh, fromNodeRef, toNodeRef, outMidPoint) => {
  if (!getPortalPoints(navMesh, fromNodeRef, toNodeRef, _edgeMidPointPortalLeft, _edgeMidPointPortalRight)) {
    return false;
  }
  outMidPoint[0] = (_edgeMidPointPortalLeft[0] + _edgeMidPointPortalRight[0]) * 0.5;
  outMidPoint[1] = (_edgeMidPointPortalLeft[1] + _edgeMidPointPortalRight[1]) * 0.5;
  outMidPoint[2] = (_edgeMidPointPortalLeft[2] + _edgeMidPointPortalRight[2]) * 0.5;
  return true;
};
var FindNodePathResultFlags;
(function(FindNodePathResultFlags2) {
  FindNodePathResultFlags2[FindNodePathResultFlags2["NONE"] = 0] = "NONE";
  FindNodePathResultFlags2[FindNodePathResultFlags2["SUCCESS"] = 1] = "SUCCESS";
  FindNodePathResultFlags2[FindNodePathResultFlags2["COMPLETE_PATH"] = 2] = "COMPLETE_PATH";
  FindNodePathResultFlags2[FindNodePathResultFlags2["PARTIAL_PATH"] = 4] = "PARTIAL_PATH";
  FindNodePathResultFlags2[FindNodePathResultFlags2["INVALID_INPUT"] = 8] = "INVALID_INPUT";
})(FindNodePathResultFlags || (FindNodePathResultFlags = {}));
var HEURISTIC_SCALE = 0.999;
var findNodePath = (navMesh, startNodeRef, endNodeRef, startPosition, endPosition, filter, options) => {
  const raycastDistance = options?.raycastDistance ?? 0;
  const nodes = {};
  const openList = [];
  if (!isValidNodeRef(navMesh, startNodeRef) || !isValidNodeRef(navMesh, endNodeRef) || !vec3_exports.finite(startPosition) || !vec3_exports.finite(endPosition)) {
    return {
      flags: FindNodePathResultFlags.NONE | FindNodePathResultFlags.INVALID_INPUT,
      success: false,
      path: [],
      nodes,
      openList
    };
  }
  if (startNodeRef === endNodeRef) {
    return {
      flags: FindNodePathResultFlags.SUCCESS | FindNodePathResultFlags.COMPLETE_PATH,
      success: true,
      path: [startNodeRef],
      nodes,
      openList
    };
  }
  const getCost = filter.getCost;
  const startNode = {
    cost: 0,
    total: vec3_exports.distance(startPosition, endPosition) * HEURISTIC_SCALE,
    parentNodeRef: null,
    parentState: null,
    nodeRef: startNodeRef,
    state: 0,
    flags: NODE_FLAG_OPEN,
    position: [startPosition[0], startPosition[1], startPosition[2]]
  };
  addSearchNode(nodes, startNode);
  pushNodeToQueue(openList, startNode);
  let lastBestNode = startNode;
  let lastBestNodeCost = startNode.total;
  while (openList.length > 0) {
    const bestSearchNode = popNodeFromQueue(openList);
    bestSearchNode.flags &= ~NODE_FLAG_OPEN;
    bestSearchNode.flags |= NODE_FLAG_CLOSED;
    const bestNodeRef = bestSearchNode.nodeRef;
    const bestNodeIsPoly = getNodeRefType(bestNodeRef) === NodeType.POLY;
    if (bestNodeRef === endNodeRef) {
      lastBestNode = bestSearchNode;
      break;
    }
    const bestNode = getNodeByRef(navMesh, bestNodeRef);
    const parentNodeRef = bestSearchNode.parentNodeRef ?? void 0;
    for (const linkIndex of bestNode.links) {
      const link = navMesh.links[linkIndex];
      const neighbourNodeRef = link.toNodeRef;
      if (neighbourNodeRef === parentNodeRef) {
        continue;
      }
      if (filter.passFilter(neighbourNodeRef, navMesh) === false) {
        continue;
      }
      let state = 0;
      if (link.side !== 255) {
        state = link.side >> 1;
      }
      let neighbourSearchNode = getSearchNode(nodes, neighbourNodeRef, state);
      if (!neighbourSearchNode) {
        neighbourSearchNode = {
          cost: 0,
          total: 0,
          parentNodeRef: null,
          parentState: null,
          nodeRef: neighbourNodeRef,
          state,
          flags: 0,
          position: [0, 0, 0]
        };
        addSearchNode(nodes, neighbourSearchNode);
        getEdgeMidPoint(navMesh, bestNodeRef, neighbourNodeRef, neighbourSearchNode.position);
      }
      let cost = 0;
      let heuristic = 0;
      let foundShortcut = false;
      if (raycastDistance > 0 && bestNodeIsPoly && parentNodeRef !== void 0 && getNodeRefType(parentNodeRef) === NodeType.POLY && bestSearchNode.parentState !== null) {
        const grandparentNode = getSearchNode(nodes, parentNodeRef, bestSearchNode.parentState);
        if (grandparentNode) {
          const rayLength = vec3_exports.distance(grandparentNode.position, neighbourSearchNode.position);
          if (rayLength < raycastDistance) {
            const rayResult = raycastWithCosts(navMesh, grandparentNode.nodeRef, grandparentNode.position, neighbourSearchNode.position, filter, grandparentNode.parentNodeRef ?? 0);
            if (rayResult.t >= 1) {
              foundShortcut = true;
              cost = grandparentNode.cost + rayResult.pathCost;
            }
          }
        }
      }
      if (!foundShortcut) {
        const curCost = getCost(bestSearchNode.position, neighbourSearchNode.position, navMesh, parentNodeRef, bestNodeRef, neighbourNodeRef);
        cost = bestSearchNode.cost + curCost;
      }
      if (neighbourNodeRef === endNodeRef) {
        const endCost = getCost(neighbourSearchNode.position, endPosition, navMesh, bestNodeRef, neighbourNodeRef, void 0);
        cost = cost + endCost;
        heuristic = 0;
      } else {
        heuristic = vec3_exports.distance(neighbourSearchNode.position, endPosition) * HEURISTIC_SCALE;
      }
      const total = cost + heuristic;
      if (neighbourSearchNode.flags & NODE_FLAG_OPEN && total >= neighbourSearchNode.total) {
        continue;
      }
      if (neighbourSearchNode.flags & NODE_FLAG_CLOSED && total >= neighbourSearchNode.total) {
        continue;
      }
      if (foundShortcut) {
        neighbourSearchNode.parentNodeRef = bestSearchNode.parentNodeRef;
        neighbourSearchNode.parentState = bestSearchNode.parentState;
      } else {
        neighbourSearchNode.parentNodeRef = bestSearchNode.nodeRef;
        neighbourSearchNode.parentState = bestSearchNode.state;
      }
      neighbourSearchNode.nodeRef = neighbourNodeRef;
      neighbourSearchNode.flags = neighbourSearchNode.flags & ~NODE_FLAG_CLOSED;
      neighbourSearchNode.cost = cost;
      neighbourSearchNode.total = total;
      if (neighbourSearchNode.flags & NODE_FLAG_OPEN) {
        reindexNodeInQueue(openList, neighbourSearchNode);
      } else {
        neighbourSearchNode.flags |= NODE_FLAG_OPEN;
        pushNodeToQueue(openList, neighbourSearchNode);
      }
      if (heuristic < lastBestNodeCost) {
        lastBestNode = neighbourSearchNode;
        lastBestNodeCost = heuristic;
      }
    }
  }
  const path = [];
  let currentNode = lastBestNode;
  while (currentNode) {
    path.push(currentNode.nodeRef);
    if (currentNode.parentNodeRef !== null && currentNode.parentState !== null) {
      currentNode = getSearchNode(nodes, currentNode.parentNodeRef, currentNode.parentState) ?? null;
    } else {
      currentNode = null;
    }
  }
  path.reverse();
  if (lastBestNode.nodeRef !== endNodeRef) {
    return {
      flags: FindNodePathResultFlags.PARTIAL_PATH,
      success: true,
      path,
      nodes,
      openList
    };
  }
  return {
    flags: FindNodePathResultFlags.SUCCESS | FindNodePathResultFlags.COMPLETE_PATH,
    success: true,
    path,
    nodes,
    openList
  };
};
var SlicedFindNodePathStatusFlags;
(function(SlicedFindNodePathStatusFlags2) {
  SlicedFindNodePathStatusFlags2[SlicedFindNodePathStatusFlags2["NOT_INITIALIZED"] = 0] = "NOT_INITIALIZED";
  SlicedFindNodePathStatusFlags2[SlicedFindNodePathStatusFlags2["IN_PROGRESS"] = 1] = "IN_PROGRESS";
  SlicedFindNodePathStatusFlags2[SlicedFindNodePathStatusFlags2["SUCCESS"] = 2] = "SUCCESS";
  SlicedFindNodePathStatusFlags2[SlicedFindNodePathStatusFlags2["PARTIAL_RESULT"] = 4] = "PARTIAL_RESULT";
  SlicedFindNodePathStatusFlags2[SlicedFindNodePathStatusFlags2["FAILURE"] = 8] = "FAILURE";
  SlicedFindNodePathStatusFlags2[SlicedFindNodePathStatusFlags2["INVALID_PARAM"] = 16] = "INVALID_PARAM";
})(SlicedFindNodePathStatusFlags || (SlicedFindNodePathStatusFlags = {}));
var SlicedFindNodePathInitFlags;
(function(SlicedFindNodePathInitFlags2) {
  SlicedFindNodePathInitFlags2[SlicedFindNodePathInitFlags2["ANY_ANGLE"] = 1] = "ANY_ANGLE";
})(SlicedFindNodePathInitFlags || (SlicedFindNodePathInitFlags = {}));
var createSlicedNodePathQuery = () => ({
  status: SlicedFindNodePathStatusFlags.NOT_INITIALIZED,
  startNodeRef: 0,
  endNodeRef: 0,
  startPosition: [0, 0, 0],
  endPosition: [0, 0, 0],
  filter: DEFAULT_QUERY_FILTER,
  nodes: {},
  openList: [],
  lastBestNode: null,
  lastBestNodeCost: Infinity,
  raycastLimitSqr: null
});
var initSlicedFindNodePath = (navMesh, query, startNodeRef, endNodeRef, startPosition, endPosition, filter, flags = 0) => {
  query.startNodeRef = startNodeRef;
  query.endNodeRef = endNodeRef;
  vec3_exports.copy(query.startPosition, startPosition);
  vec3_exports.copy(query.endPosition, endPosition);
  query.filter = filter;
  query.status = SlicedFindNodePathStatusFlags.FAILURE;
  query.nodes = {};
  query.openList = [];
  query.lastBestNode = null;
  query.lastBestNodeCost = Infinity;
  if (!isValidNodeRef(navMesh, startNodeRef) || !isValidNodeRef(navMesh, endNodeRef) || !vec3_exports.finite(startPosition) || !vec3_exports.finite(endPosition)) {
    query.status = SlicedFindNodePathStatusFlags.FAILURE | SlicedFindNodePathStatusFlags.INVALID_PARAM;
    return query.status;
  }
  if (flags & SlicedFindNodePathInitFlags.ANY_ANGLE) {
    query.raycastLimitSqr = 25;
  } else {
    query.raycastLimitSqr = null;
  }
  const startNode = {
    cost: 0,
    total: vec3_exports.distance(startPosition, endPosition) * HEURISTIC_SCALE,
    parentNodeRef: null,
    parentState: null,
    nodeRef: startNodeRef,
    state: 0,
    flags: NODE_FLAG_OPEN,
    position: [startPosition[0], startPosition[1], startPosition[2]]
  };
  addSearchNode(query.nodes, startNode);
  query.lastBestNode = startNode;
  query.lastBestNodeCost = startNode.total;
  if (startNodeRef === endNodeRef) {
    query.status = SlicedFindNodePathStatusFlags.SUCCESS;
    return query.status;
  }
  pushNodeToQueue(query.openList, startNode);
  query.status = SlicedFindNodePathStatusFlags.IN_PROGRESS;
  return query.status;
};
var updateSlicedFindNodePath = (navMesh, query, maxIterations) => {
  let itersDone = 0;
  if (!(query.status & SlicedFindNodePathStatusFlags.IN_PROGRESS)) {
    return itersDone;
  }
  if (!isValidNodeRef(navMesh, query.startNodeRef) || !isValidNodeRef(navMesh, query.endNodeRef)) {
    query.status = SlicedFindNodePathStatusFlags.FAILURE;
    return itersDone;
  }
  const getCost = query.filter.getCost;
  while (itersDone < maxIterations && query.openList.length > 0) {
    itersDone++;
    const bestSearchNode = popNodeFromQueue(query.openList);
    bestSearchNode.flags &= ~NODE_FLAG_OPEN;
    bestSearchNode.flags |= NODE_FLAG_CLOSED;
    if (bestSearchNode.nodeRef === query.endNodeRef) {
      query.lastBestNode = bestSearchNode;
      query.status = SlicedFindNodePathStatusFlags.SUCCESS;
      return itersDone;
    }
    const bestNodeRef = bestSearchNode.nodeRef;
    const bestNode = getNodeByRef(navMesh, bestNodeRef);
    const parentNodeRef = bestSearchNode.parentNodeRef ?? void 0;
    for (const linkIndex of bestNode.links) {
      const link = navMesh.links[linkIndex];
      const neighbourNodeRef = link.toNodeRef;
      if (neighbourNodeRef === parentNodeRef) {
        continue;
      }
      if (!query.filter.passFilter(neighbourNodeRef, navMesh)) {
        continue;
      }
      let state = 0;
      if (link.side !== 255) {
        state = link.side >> 1;
      }
      let neighbourSearchNode = getSearchNode(query.nodes, neighbourNodeRef, state);
      if (!neighbourSearchNode) {
        neighbourSearchNode = {
          cost: 0,
          total: 0,
          parentNodeRef: null,
          parentState: null,
          nodeRef: neighbourNodeRef,
          state,
          flags: 0,
          position: [0, 0, 0]
        };
        addSearchNode(query.nodes, neighbourSearchNode);
        getEdgeMidPoint(navMesh, bestNodeRef, neighbourNodeRef, neighbourSearchNode.position);
      }
      let cost = 0;
      let heuristic = 0;
      let foundShortcut = false;
      if (query.raycastLimitSqr && bestSearchNode.parentNodeRef !== null && bestSearchNode.parentState !== null) {
        const grandparentNode = getSearchNode(query.nodes, bestSearchNode.parentNodeRef, bestSearchNode.parentState);
        if (grandparentNode) {
          const rayLength = vec3_exports.distance(grandparentNode.position, neighbourSearchNode.position);
          if (rayLength < Math.sqrt(query.raycastLimitSqr)) {
            const rayResult = raycastWithCosts(navMesh, grandparentNode.nodeRef, grandparentNode.position, neighbourSearchNode.position, query.filter, grandparentNode.parentNodeRef ?? INVALID_NODE_REF);
            if (rayResult.t >= 1) {
              foundShortcut = true;
              cost = grandparentNode.cost + rayResult.pathCost;
            }
          }
        }
      }
      if (!foundShortcut) {
        const curCost = getCost(bestSearchNode.position, neighbourSearchNode.position, navMesh, parentNodeRef, bestNodeRef, neighbourNodeRef);
        cost = bestSearchNode.cost + curCost;
      }
      if (neighbourNodeRef === query.endNodeRef) {
        const endCost = getCost(neighbourSearchNode.position, query.endPosition, navMesh, bestNodeRef, neighbourNodeRef, void 0);
        cost = cost + endCost;
        heuristic = 0;
      } else {
        heuristic = vec3_exports.distance(neighbourSearchNode.position, query.endPosition) * HEURISTIC_SCALE;
      }
      const total = cost + heuristic;
      if (neighbourSearchNode.flags & NODE_FLAG_OPEN && total >= neighbourSearchNode.total || neighbourSearchNode.flags & NODE_FLAG_CLOSED && total >= neighbourSearchNode.total) {
        continue;
      }
      if (foundShortcut) {
        neighbourSearchNode.parentNodeRef = bestSearchNode.parentNodeRef;
        neighbourSearchNode.parentState = bestSearchNode.parentState;
      } else {
        neighbourSearchNode.parentNodeRef = bestSearchNode.nodeRef;
        neighbourSearchNode.parentState = bestSearchNode.state;
      }
      neighbourSearchNode.cost = cost;
      neighbourSearchNode.total = total;
      neighbourSearchNode.flags &= ~NODE_FLAG_CLOSED;
      if (foundShortcut) {
        neighbourSearchNode.flags |= NODE_FLAG_PARENT_DETACHED;
      } else {
        neighbourSearchNode.flags &= ~NODE_FLAG_PARENT_DETACHED;
      }
      if (neighbourSearchNode.flags & NODE_FLAG_OPEN) {
        reindexNodeInQueue(query.openList, neighbourSearchNode);
      } else {
        neighbourSearchNode.flags |= NODE_FLAG_OPEN;
        pushNodeToQueue(query.openList, neighbourSearchNode);
      }
      if (heuristic < query.lastBestNodeCost) {
        query.lastBestNodeCost = heuristic;
        query.lastBestNode = neighbourSearchNode;
      }
    }
  }
  if (query.openList.length === 0) {
    query.status = SlicedFindNodePathStatusFlags.SUCCESS | SlicedFindNodePathStatusFlags.PARTIAL_RESULT;
  }
  return itersDone;
};
var finalizeSlicedFindNodePath = (navMesh, query) => {
  const result = {
    status: SlicedFindNodePathStatusFlags.FAILURE,
    path: [],
    pathCount: 0
  };
  if (!query.lastBestNode) {
    query.status = SlicedFindNodePathStatusFlags.FAILURE;
    return { ...result, status: query.status };
  }
  if (query.startNodeRef === query.endNodeRef) {
    result.path.push(query.startNodeRef);
    result.pathCount = 1;
    result.status = SlicedFindNodePathStatusFlags.SUCCESS;
    query.status = SlicedFindNodePathStatusFlags.NOT_INITIALIZED;
    return result;
  }
  if (query.lastBestNode.nodeRef !== query.endNodeRef) {
    query.status |= SlicedFindNodePathStatusFlags.PARTIAL_RESULT;
  }
  const reversedPath = [];
  let currentNode = query.lastBestNode;
  while (currentNode) {
    const wasDetached = (currentNode.flags & NODE_FLAG_PARENT_DETACHED) !== 0;
    reversedPath.push({ node: currentNode, wasDetached });
    if (currentNode.parentNodeRef !== null && currentNode.parentState !== null) {
      currentNode = getSearchNode(query.nodes, currentNode.parentNodeRef, currentNode.parentState) ?? null;
    } else {
      currentNode = null;
    }
  }
  reversedPath.reverse();
  const finalPath = [];
  if (query.raycastLimitSqr !== null) {
    for (let i = 0; i < reversedPath.length; i++) {
      const current = reversedPath[i];
      const next2 = i + 1 < reversedPath.length ? reversedPath[i + 1] : null;
      if (next2 && current.wasDetached) {
        const rayResult = raycast(navMesh, current.node.nodeRef, current.node.position, next2.node.position, query.filter);
        for (const polyRef of rayResult.path) {
          finalPath.push(polyRef);
        }
        if (finalPath.length > 0 && finalPath[finalPath.length - 1] === next2.node.nodeRef) {
          finalPath.pop();
        }
      } else {
        finalPath.push(current.node.nodeRef);
      }
    }
  } else {
    for (let i = 0; i < reversedPath.length; i++) {
      finalPath.push(reversedPath[i].node.nodeRef);
    }
  }
  result.path = finalPath;
  result.pathCount = result.path.length;
  result.status = SlicedFindNodePathStatusFlags.SUCCESS | query.status & SlicedFindNodePathStatusFlags.PARTIAL_RESULT;
  query.status = SlicedFindNodePathStatusFlags.NOT_INITIALIZED;
  return result;
};
var finalizeSlicedFindNodePathPartial = (navMesh, query, existingPath) => {
  const result = {
    status: SlicedFindNodePathStatusFlags.FAILURE,
    path: [],
    pathCount: 0
  };
  let furthestNode = null;
  for (let i = existingPath.length - 1; i >= 0; i--) {
    const targetNodeRef = existingPath[i];
    const nodes = query.nodes[targetNodeRef];
    if (nodes) {
      for (let j = 0; j < nodes.length; j++) {
        const node = nodes[j];
        if (node.nodeRef === targetNodeRef) {
          furthestNode = node;
          break;
        }
      }
    }
    if (furthestNode) {
      break;
    }
  }
  if (!furthestNode) {
    furthestNode = query.lastBestNode;
    query.status |= SlicedFindNodePathStatusFlags.PARTIAL_RESULT;
  }
  if (!furthestNode) {
    query.status = SlicedFindNodePathStatusFlags.FAILURE;
    return { ...result, status: query.status };
  }
  if (query.startNodeRef === query.endNodeRef) {
    result.path.push(query.startNodeRef);
    result.pathCount = 1;
    result.status = SlicedFindNodePathStatusFlags.SUCCESS;
    query.status = SlicedFindNodePathStatusFlags.NOT_INITIALIZED;
    return result;
  }
  query.status |= SlicedFindNodePathStatusFlags.PARTIAL_RESULT;
  const reversedPath = [];
  let currentNode = furthestNode;
  while (currentNode) {
    const wasDetached = (currentNode.flags & NODE_FLAG_PARENT_DETACHED) !== 0;
    reversedPath.push({ node: currentNode, wasDetached });
    if (currentNode.parentNodeRef !== null && currentNode.parentState !== null) {
      currentNode = getSearchNode(query.nodes, currentNode.parentNodeRef, currentNode.parentState) ?? null;
    } else {
      currentNode = null;
    }
  }
  reversedPath.reverse();
  const finalPath = [];
  if (query.raycastLimitSqr !== null) {
    for (let i = 0; i < reversedPath.length; i++) {
      const current = reversedPath[i];
      const next2 = i + 1 < reversedPath.length ? reversedPath[i + 1] : null;
      if (next2 && current.wasDetached) {
        const rayResult = raycast(navMesh, current.node.nodeRef, current.node.position, next2.node.position, query.filter);
        for (const polyRef of rayResult.path) {
          finalPath.push(polyRef);
        }
        if (finalPath.length > 0 && finalPath[finalPath.length - 1] === next2.node.nodeRef) {
          finalPath.pop();
        }
      } else {
        finalPath.push(current.node.nodeRef);
      }
    }
  } else {
    for (let i = 0; i < reversedPath.length; i++) {
      finalPath.push(reversedPath[i].node.nodeRef);
    }
  }
  result.path = finalPath;
  result.pathCount = result.path.length;
  result.status = SlicedFindNodePathStatusFlags.SUCCESS | SlicedFindNodePathStatusFlags.PARTIAL_RESULT;
  query.status = SlicedFindNodePathStatusFlags.NOT_INITIALIZED;
  return result;
};
var _moveAlongSurface_vertices = [];
var _moveAlongSurface_polyHeightResult = createGetPolyHeightResult();
var _moveAlongSurface_wallEdgeVj = vec3_exports.create();
var _moveAlongSurface_wallEdgeVi = vec3_exports.create();
var _moveAlongSurface_linkVj = vec3_exports.create();
var _moveAlongSurface_linkVi = vec3_exports.create();
var _moveAlongSurface_distancePtSegSqr2dResult = createDistancePtSegSqr2dResult();
var moveAlongSurface = (navMesh, startNodeRef, startPosition, endPosition, filter) => {
  const result = {
    success: false,
    position: vec3_exports.clone(startPosition),
    nodeRef: startNodeRef,
    visited: []
  };
  if (!isValidNodeRef(navMesh, startNodeRef) || !vec3_exports.finite(startPosition) || !vec3_exports.finite(endPosition)) {
    return result;
  }
  result.success = true;
  const nodes = {};
  const startNode = {
    cost: 0,
    total: 0,
    parentNodeRef: null,
    parentState: null,
    nodeRef: startNodeRef,
    state: 0,
    flags: NODE_FLAG_CLOSED,
    position: [startPosition[0], startPosition[1], startPosition[2]]
  };
  addSearchNode(nodes, startNode);
  const bestPos = vec3_exports.clone(startPosition);
  let bestDist = Infinity;
  let bestNode = startNode;
  const searchPos = vec3_exports.create();
  vec3_exports.lerp(searchPos, startPosition, endPosition, 0.5);
  const searchRadSqr = (vec3_exports.distance(startPosition, endPosition) / 2 + 1e-3) ** 2;
  const queue = [startNode];
  while (queue.length > 0) {
    const curNode = queue.shift();
    const curRef = curNode.nodeRef;
    const tileAndPoly = getTileAndPolyByRef(curRef, navMesh);
    if (!tileAndPoly.success)
      continue;
    const { tile, poly } = tileAndPoly;
    const nv = poly.vertices.length;
    const vertices = _moveAlongSurface_vertices;
    for (let i = 0; i < nv; ++i) {
      const start2 = poly.vertices[i] * 3;
      vertices[i * 3] = tile.vertices[start2];
      vertices[i * 3 + 1] = tile.vertices[start2 + 1];
      vertices[i * 3 + 2] = tile.vertices[start2 + 2];
    }
    if (pointInPoly(endPosition, vertices, nv)) {
      bestNode = curNode;
      vec3_exports.copy(bestPos, endPosition);
      break;
    }
    for (let i = 0, j = nv - 1; i < nv; j = i++) {
      const neis = [];
      const node = getNodeByRef(navMesh, curRef);
      for (const linkIndex of node.links) {
        const link = navMesh.links[linkIndex];
        if (!link)
          continue;
        const neighbourRef = link.toNodeRef;
        if (link.edge === j) {
          if (!filter.passFilter(neighbourRef, navMesh)) {
            continue;
          }
          neis.push(neighbourRef);
        }
      }
      if (neis.length === 0) {
        const vj = vec3_exports.fromBuffer(_moveAlongSurface_wallEdgeVj, vertices, j * 3);
        const vi = vec3_exports.fromBuffer(_moveAlongSurface_wallEdgeVi, vertices, i * 3);
        const { distSqr, t: tSeg } = distancePtSegSqr2d(_moveAlongSurface_distancePtSegSqr2dResult, endPosition, vj, vi);
        if (distSqr < bestDist) {
          vec3_exports.lerp(bestPos, vj, vi, tSeg);
          bestDist = distSqr;
          bestNode = curNode;
        }
      } else {
        for (const neighbourRef of neis) {
          let neighbourNode = getSearchNode(nodes, neighbourRef, 0);
          if (!neighbourNode) {
            neighbourNode = {
              cost: 0,
              total: 0,
              parentNodeRef: null,
              parentState: null,
              nodeRef: neighbourRef,
              state: 0,
              flags: 0,
              position: [endPosition[0], endPosition[1], endPosition[2]]
            };
            addSearchNode(nodes, neighbourNode);
          }
          if (neighbourNode.flags & NODE_FLAG_CLOSED)
            continue;
          const vj = vec3_exports.fromBuffer(_moveAlongSurface_linkVj, vertices, j * 3);
          const vi = vec3_exports.fromBuffer(_moveAlongSurface_linkVi, vertices, i * 3);
          const distSqr = distancePtSegSqr2d(_moveAlongSurface_distancePtSegSqr2dResult, searchPos, vj, vi).distSqr;
          if (distSqr > searchRadSqr)
            continue;
          neighbourNode.parentNodeRef = curNode.nodeRef;
          neighbourNode.parentState = curNode.state;
          neighbourNode.flags |= NODE_FLAG_CLOSED;
          queue.push(neighbourNode);
        }
      }
    }
  }
  if (bestNode) {
    let currentNode = bestNode;
    while (currentNode) {
      result.visited.push(currentNode.nodeRef);
      if (currentNode.parentNodeRef !== null) {
        currentNode = getSearchNode(nodes, currentNode.parentNodeRef, 0) ?? null;
      } else {
        currentNode = null;
      }
    }
    result.visited.reverse();
    vec3_exports.copy(result.position, bestPos);
    result.nodeRef = bestNode.nodeRef;
    const tileAndPoly = getTileAndPolyByRef(result.nodeRef, navMesh);
    if (tileAndPoly.success) {
      const polyHeightResult = getPolyHeight(_moveAlongSurface_polyHeightResult, tileAndPoly.tile, tileAndPoly.poly, tileAndPoly.polyIndex, result.position);
      if (polyHeightResult.success) {
        result.position[1] = polyHeightResult.height;
      }
    }
  }
  return result;
};
var _raycast_vertices = [];
var _raycast_dir = vec3_exports.create();
var _raycast_curPos = vec3_exports.create();
var _raycast_lastPos = vec3_exports.create();
var _raycast_e1Vec = vec3_exports.create();
var _raycast_e0Vec = vec3_exports.create();
var _raycast_eDir = vec3_exports.create();
var _raycast_diff = vec3_exports.create();
var _raycast_hitNormal_va = vec3_exports.create();
var _raycast_hitNormal_vb = vec3_exports.create();
var raycastBase = (navMesh, startNodeRef, startPosition, endPosition, filter, calculateCosts, prevRef) => {
  const result = {
    t: 0,
    hitNormal: vec3_exports.create(),
    hitEdgeIndex: -1,
    path: [],
    pathCost: 0
  };
  if (!isValidNodeRef(navMesh, startNodeRef) || !vec3_exports.finite(startPosition) || !vec3_exports.finite(endPosition) || !filter) {
    return result;
  }
  let curRef = startNodeRef;
  let prevRefTracking = prevRef;
  const intersectSegmentPoly2DResult = createIntersectSegmentPoly2DResult();
  if (calculateCosts) {
    vec3_exports.sub(_raycast_dir, endPosition, startPosition);
    vec3_exports.copy(_raycast_curPos, startPosition);
  }
  while (curRef !== INVALID_NODE_REF) {
    const tileAndPolyResult = getTileAndPolyByRef(curRef, navMesh);
    if (!tileAndPolyResult.success)
      break;
    const { tile, poly } = tileAndPolyResult;
    const nv = poly.vertices.length;
    const vertices = _raycast_vertices;
    for (let i = 0; i < nv; i++) {
      const start2 = poly.vertices[i] * 3;
      vertices[i * 3] = tile.vertices[start2];
      vertices[i * 3 + 1] = tile.vertices[start2 + 1];
      vertices[i * 3 + 2] = tile.vertices[start2 + 2];
    }
    intersectSegmentPoly2D(intersectSegmentPoly2DResult, startPosition, endPosition, nv, vertices);
    if (!intersectSegmentPoly2DResult.intersects) {
      return result;
    }
    result.hitEdgeIndex = intersectSegmentPoly2DResult.segMax;
    if (intersectSegmentPoly2DResult.tmax > result.t) {
      result.t = intersectSegmentPoly2DResult.tmax;
    }
    result.path.push(curRef);
    if (intersectSegmentPoly2DResult.segMax === -1) {
      result.t = Number.MAX_VALUE;
      if (calculateCosts) {
        result.pathCost += filter.getCost(_raycast_curPos, endPosition, navMesh, prevRefTracking, curRef, void 0);
      }
      return result;
    }
    let nextRef;
    const curNode = getNodeByRef(navMesh, curRef);
    for (const linkIndex of curNode.links) {
      const link = navMesh.links[linkIndex];
      if (link.edge !== intersectSegmentPoly2DResult.segMax)
        continue;
      if (getNodeRefType(link.toNodeRef) === NodeType.OFFMESH)
        continue;
      const nextTileAndPolyResult = getTileAndPolyByRef(link.toNodeRef, navMesh);
      if (!nextTileAndPolyResult.success)
        continue;
      if (!filter.passFilter(link.toNodeRef, navMesh))
        continue;
      if (link.side === 255) {
        nextRef = link.toNodeRef;
        break;
      }
      if (link.bmin === 0 && link.bmax === 255) {
        nextRef = link.toNodeRef;
        break;
      }
      const v0 = poly.vertices[link.edge];
      const v1 = poly.vertices[(link.edge + 1) % poly.vertices.length];
      const left2 = [tile.vertices[v0 * 3], tile.vertices[v0 * 3 + 1], tile.vertices[v0 * 3 + 2]];
      const right = [tile.vertices[v1 * 3], tile.vertices[v1 * 3 + 1], tile.vertices[v1 * 3 + 2]];
      if (link.side === 0 || link.side === 4) {
        const s = 1 / 255;
        let lmin = left2[2] + (right[2] - left2[2]) * (link.bmin * s);
        let lmax = left2[2] + (right[2] - left2[2]) * (link.bmax * s);
        if (lmin > lmax)
          [lmin, lmax] = [lmax, lmin];
        const z = startPosition[2] + (endPosition[2] - startPosition[2]) * intersectSegmentPoly2DResult.tmax;
        if (z >= lmin && z <= lmax) {
          nextRef = link.toNodeRef;
          break;
        }
      } else if (link.side === 2 || link.side === 6) {
        const s = 1 / 255;
        let lmin = left2[0] + (right[0] - left2[0]) * (link.bmin * s);
        let lmax = left2[0] + (right[0] - left2[0]) * (link.bmax * s);
        if (lmin > lmax)
          [lmin, lmax] = [lmax, lmin];
        const x = startPosition[0] + (endPosition[0] - startPosition[0]) * intersectSegmentPoly2DResult.tmax;
        if (x >= lmin && x <= lmax) {
          nextRef = link.toNodeRef;
          break;
        }
      }
    }
    if (nextRef === void 0) {
      if (intersectSegmentPoly2DResult.segMax >= 0) {
        const a = intersectSegmentPoly2DResult.segMax;
        const b = intersectSegmentPoly2DResult.segMax + 1 < poly.vertices.length ? intersectSegmentPoly2DResult.segMax + 1 : 0;
        vec3_exports.fromBuffer(_raycast_hitNormal_va, vertices, a * 3);
        vec3_exports.fromBuffer(_raycast_hitNormal_vb, vertices, b * 3);
        const dx = _raycast_hitNormal_vb[0] - _raycast_hitNormal_va[0];
        const dz = _raycast_hitNormal_vb[2] - _raycast_hitNormal_va[2];
        result.hitNormal[0] = dz;
        result.hitNormal[1] = 0;
        result.hitNormal[2] = -dx;
        vec3_exports.normalize(result.hitNormal, result.hitNormal);
      }
      if (calculateCosts) {
        vec3_exports.copy(_raycast_lastPos, _raycast_curPos);
        vec3_exports.scaleAndAdd(_raycast_curPos, startPosition, _raycast_dir, result.t);
        result.pathCost += filter.getCost(_raycast_lastPos, _raycast_curPos, navMesh, prevRefTracking, curRef, void 0);
      }
      return result;
    }
    if (calculateCosts) {
      vec3_exports.copy(_raycast_lastPos, _raycast_curPos);
      vec3_exports.scaleAndAdd(_raycast_curPos, startPosition, _raycast_dir, result.t);
      const e0 = poly.vertices[intersectSegmentPoly2DResult.segMax];
      const e1 = poly.vertices[(intersectSegmentPoly2DResult.segMax + 1) % poly.vertices.length];
      const e1Offset = e1 * 3;
      const e0Offset = e0 * 3;
      vec3_exports.fromBuffer(_raycast_e1Vec, tile.vertices, e1Offset);
      vec3_exports.fromBuffer(_raycast_e0Vec, tile.vertices, e0Offset);
      vec3_exports.sub(_raycast_eDir, _raycast_e1Vec, _raycast_e0Vec);
      vec3_exports.sub(_raycast_diff, _raycast_curPos, _raycast_e0Vec);
      const s = _raycast_eDir[0] * _raycast_eDir[0] > _raycast_eDir[2] * _raycast_eDir[2] ? _raycast_diff[0] / _raycast_eDir[0] : _raycast_diff[2] / _raycast_eDir[2];
      _raycast_curPos[1] = _raycast_e0Vec[1] + _raycast_eDir[1] * s;
      result.pathCost += filter.getCost(_raycast_lastPos, _raycast_curPos, navMesh, prevRefTracking, curRef, nextRef);
    }
    prevRefTracking = curRef;
    curRef = nextRef;
  }
  return result;
};
var raycast = (navMesh, startNodeRef, startPosition, endPosition, filter) => {
  return raycastBase(navMesh, startNodeRef, startPosition, endPosition, filter, false, 0);
};
var raycastWithCosts = (navMesh, startNodeRef, startPosition, endPosition, filter, prevRef) => {
  return raycastBase(navMesh, startNodeRef, startPosition, endPosition, filter, true, prevRef);
};
var _findRandomPointVertices = [];
var _findRandomPointVa = vec3_exports.create();
var _findRandomPointVb = vec3_exports.create();
var _findRandomPointVc = vec3_exports.create();
var findRandomPoint = (navMesh, filter, rand) => {
  const result = {
    success: false,
    nodeRef: 0,
    position: [0, 0, 0]
  };
  let selectedTile = null;
  let tileSum = 0;
  const tiles = Object.values(navMesh.tiles);
  for (const tile of tiles) {
    if (!tile || !tile.polys)
      continue;
    const area = 1;
    tileSum += area;
    const u = rand();
    if (u * tileSum <= area) {
      selectedTile = tile;
    }
  }
  if (!selectedTile) {
    return result;
  }
  let selectedPoly = null;
  let selectedPolyRef = null;
  let areaSum = 0;
  for (let i = 0; i < selectedTile.polys.length; i++) {
    const poly = selectedTile.polys[i];
    const node = getNodeByTileAndPoly(navMesh, selectedTile, i);
    if (!filter.passFilter(node.ref, navMesh)) {
      continue;
    }
    let polyArea = 0;
    for (let j = 2; j < poly.vertices.length; j++) {
      vec3_exports.fromBuffer(_findRandomPointVa, selectedTile.vertices, poly.vertices[0] * 3);
      vec3_exports.fromBuffer(_findRandomPointVb, selectedTile.vertices, poly.vertices[j - 1] * 3);
      vec3_exports.fromBuffer(_findRandomPointVc, selectedTile.vertices, poly.vertices[j] * 3);
      polyArea += triArea2D(_findRandomPointVa, _findRandomPointVb, _findRandomPointVc);
    }
    areaSum += polyArea;
    const u = rand();
    if (u * areaSum <= polyArea) {
      selectedPoly = poly;
      selectedPolyRef = node.ref;
    }
  }
  if (!selectedPoly || !selectedPolyRef) {
    return result;
  }
  const nv = selectedPoly.vertices.length;
  const vertices = _findRandomPointVertices;
  for (let j = 0; j < nv; j++) {
    const start2 = selectedPoly.vertices[j] * 3;
    vertices[j * 3] = selectedTile.vertices[start2];
    vertices[j * 3 + 1] = selectedTile.vertices[start2 + 1];
    vertices[j * 3 + 2] = selectedTile.vertices[start2 + 2];
  }
  const s = rand();
  const t = rand();
  const areas = new Array(nv);
  const pt = [0, 0, 0];
  randomPointInConvexPoly(pt, nv, vertices, areas, s, t);
  const closestPointResult = createGetClosestPointOnPolyResult();
  getClosestPointOnPoly(closestPointResult, navMesh, selectedPolyRef, pt);
  if (closestPointResult.success) {
    vec3_exports.copy(result.position, closestPointResult.position);
  } else {
    vec3_exports.copy(result.position, pt);
  }
  result.nodeRef = selectedPolyRef;
  result.success = true;
  return result;
};
var _findRandomPointAroundCircleVertices = [];
var _findRandomPointAroundCircleV0 = vec3_exports.create();
var _findRandomPointAroundCircleV1 = vec3_exports.create();
var _findRandomPointAroundCircleV2 = vec3_exports.create();
var _findRandomPointAroundCircle_distancePtSegSqr2dResult = createDistancePtSegSqr2dResult();
var findRandomPointAroundCircle = (navMesh, startNodeRef, position, maxRadius, filter, rand) => {
  const result = {
    success: false,
    nodeRef: 0,
    position: [0, 0, 0]
  };
  if (!isValidNodeRef(navMesh, startNodeRef) || !vec3_exports.finite(position) || maxRadius < 0 || !Number.isFinite(maxRadius)) {
    return result;
  }
  const startTileAndPoly = getTileAndPolyByRef(startNodeRef, navMesh);
  if (!startTileAndPoly.success) {
    return result;
  }
  if (!filter.passFilter(startNodeRef, navMesh)) {
    return result;
  }
  const nodes = {};
  const openList = [];
  const startNode = {
    cost: 0,
    total: 0,
    parentNodeRef: null,
    parentState: null,
    nodeRef: startNodeRef,
    state: 0,
    flags: NODE_FLAG_OPEN,
    position: [position[0], position[1], position[2]]
  };
  addSearchNode(nodes, startNode);
  pushNodeToQueue(openList, startNode);
  const radiusSqr = maxRadius * maxRadius;
  let areaSum = 0;
  let randomTile = null;
  let randomPoly = null;
  let randomPolyRef = null;
  const va = vec3_exports.create();
  const vb = vec3_exports.create();
  while (openList.length > 0) {
    const bestNode = popNodeFromQueue(openList);
    bestNode.flags &= ~NODE_FLAG_OPEN;
    bestNode.flags |= NODE_FLAG_CLOSED;
    const bestRef = bestNode.nodeRef;
    const bestTileAndPoly = getTileAndPolyByRef(bestRef, navMesh);
    if (!bestTileAndPoly.success)
      continue;
    const { tile: bestTile, poly: bestPoly } = bestTileAndPoly;
    let polyArea = 0;
    for (let j = 2; j < bestPoly.vertices.length; j++) {
      vec3_exports.fromBuffer(_findRandomPointAroundCircleV0, bestTile.vertices, bestPoly.vertices[0] * 3);
      vec3_exports.fromBuffer(_findRandomPointAroundCircleV1, bestTile.vertices, bestPoly.vertices[j - 1] * 3);
      vec3_exports.fromBuffer(_findRandomPointAroundCircleV2, bestTile.vertices, bestPoly.vertices[j] * 3);
      polyArea += triArea2D(_findRandomPointAroundCircleV0, _findRandomPointAroundCircleV1, _findRandomPointAroundCircleV2);
    }
    areaSum += polyArea;
    const u = rand();
    if (u * areaSum <= polyArea) {
      randomTile = bestTile;
      randomPoly = bestPoly;
      randomPolyRef = bestRef;
    }
    const parentRef = bestNode.parentNodeRef;
    const node = getNodeByRef(navMesh, bestRef);
    for (const linkIndex of node.links) {
      const link = navMesh.links[linkIndex];
      if (!link)
        continue;
      const neighbourRef = link.toNodeRef;
      if (neighbourRef === INVALID_NODE_REF || neighbourRef === parentRef) {
        continue;
      }
      const neighbourTileAndPoly = getTileAndPolyByRef(neighbourRef, navMesh);
      if (!neighbourTileAndPoly.success)
        continue;
      if (!filter.passFilter(neighbourRef, navMesh)) {
        continue;
      }
      if (!getPortalPoints(navMesh, bestRef, neighbourRef, va, vb)) {
        continue;
      }
      const { distSqr } = distancePtSegSqr2d(_findRandomPointAroundCircle_distancePtSegSqr2dResult, position, va, vb);
      if (distSqr > radiusSqr) {
        continue;
      }
      let neighbourNode = getSearchNode(nodes, neighbourRef, 0);
      if (!neighbourNode) {
        neighbourNode = {
          cost: 0,
          total: 0,
          parentNodeRef: null,
          parentState: null,
          nodeRef: neighbourRef,
          state: 0,
          flags: 0,
          position: [0, 0, 0]
        };
        addSearchNode(nodes, neighbourNode);
      }
      if (neighbourNode.flags & NODE_FLAG_CLOSED) {
        continue;
      }
      if (neighbourNode.flags === 0) {
        vec3_exports.lerp(neighbourNode.position, va, vb, 0.5);
      }
      const total = bestNode.total + vec3_exports.distance(bestNode.position, neighbourNode.position);
      if (neighbourNode.flags & NODE_FLAG_OPEN && total >= neighbourNode.total) {
        continue;
      }
      neighbourNode.parentNodeRef = bestRef;
      neighbourNode.parentState = 0;
      neighbourNode.flags = neighbourNode.flags & ~NODE_FLAG_CLOSED;
      neighbourNode.total = total;
      if (neighbourNode.flags & NODE_FLAG_OPEN) {
        reindexNodeInQueue(openList, neighbourNode);
      } else {
        neighbourNode.flags = NODE_FLAG_OPEN;
        pushNodeToQueue(openList, neighbourNode);
      }
    }
  }
  if (!randomPoly || !randomTile || !randomPolyRef) {
    return result;
  }
  const nv = randomPoly.vertices.length;
  const vertices = _findRandomPointAroundCircleVertices;
  for (let j = 0; j < nv; j++) {
    const start2 = randomPoly.vertices[j] * 3;
    vertices[j * 3] = randomTile.vertices[start2];
    vertices[j * 3 + 1] = randomTile.vertices[start2 + 1];
    vertices[j * 3 + 2] = randomTile.vertices[start2 + 2];
  }
  const s = rand();
  const t = rand();
  const areas = new Array(nv);
  const pt = [0, 0, 0];
  randomPointInConvexPoly(pt, nv, vertices, areas, s, t);
  const closestPointResult = createGetClosestPointOnPolyResult();
  getClosestPointOnPoly(closestPointResult, navMesh, randomPolyRef, pt);
  if (closestPointResult.success) {
    vec3_exports.copy(result.position, closestPointResult.position);
  } else {
    vec3_exports.copy(result.position, pt);
  }
  result.nodeRef = randomPolyRef;
  result.success = true;
  return result;
};
var FindStraightPathOptions;
(function(FindStraightPathOptions2) {
  FindStraightPathOptions2[FindStraightPathOptions2["ALL_CROSSINGS"] = 1] = "ALL_CROSSINGS";
  FindStraightPathOptions2[FindStraightPathOptions2["AREA_CROSSINGS"] = 2] = "AREA_CROSSINGS";
})(FindStraightPathOptions || (FindStraightPathOptions = {}));
var StraightPathPointFlags;
(function(StraightPathPointFlags2) {
  StraightPathPointFlags2[StraightPathPointFlags2["START"] = 0] = "START";
  StraightPathPointFlags2[StraightPathPointFlags2["END"] = 1] = "END";
  StraightPathPointFlags2[StraightPathPointFlags2["OFFMESH"] = 2] = "OFFMESH";
})(StraightPathPointFlags || (StraightPathPointFlags = {}));
var FindStraightPathResultFlags;
(function(FindStraightPathResultFlags2) {
  FindStraightPathResultFlags2[FindStraightPathResultFlags2["NONE"] = 0] = "NONE";
  FindStraightPathResultFlags2[FindStraightPathResultFlags2["SUCCESS"] = 1] = "SUCCESS";
  FindStraightPathResultFlags2[FindStraightPathResultFlags2["PARTIAL_PATH"] = 4] = "PARTIAL_PATH";
  FindStraightPathResultFlags2[FindStraightPathResultFlags2["MAX_POINTS_REACHED"] = 8] = "MAX_POINTS_REACHED";
  FindStraightPathResultFlags2[FindStraightPathResultFlags2["INVALID_INPUT"] = 16] = "INVALID_INPUT";
})(FindStraightPathResultFlags || (FindStraightPathResultFlags = {}));
var AppendVertexStatus;
(function(AppendVertexStatus2) {
  AppendVertexStatus2[AppendVertexStatus2["SUCCESS"] = 1] = "SUCCESS";
  AppendVertexStatus2[AppendVertexStatus2["MAX_POINTS_REACHED"] = 2] = "MAX_POINTS_REACHED";
  AppendVertexStatus2[AppendVertexStatus2["IN_PROGRESS"] = 4] = "IN_PROGRESS";
})(AppendVertexStatus || (AppendVertexStatus = {}));
var appendVertex = (position, nodeRef, flags, outPoints, nodeType, maxPoints = null) => {
  if (outPoints.length > 0 && vec3_exports.equals(outPoints[outPoints.length - 1].position, position)) {
    const prevType = outPoints[outPoints.length - 1].type;
    if (prevType === NodeType.POLY && nodeType === NodeType.POLY) {
      outPoints[outPoints.length - 1].nodeRef = nodeRef;
      outPoints[outPoints.length - 1].type = nodeType;
      return AppendVertexStatus.IN_PROGRESS;
    }
  }
  outPoints.push({
    position: [position[0], position[1], position[2]],
    type: nodeType,
    nodeRef,
    flags
  });
  if (maxPoints !== null && outPoints.length >= maxPoints) {
    return AppendVertexStatus.SUCCESS | AppendVertexStatus.MAX_POINTS_REACHED;
  }
  if (flags & StraightPathPointFlags.END) {
    return AppendVertexStatus.SUCCESS;
  }
  return AppendVertexStatus.IN_PROGRESS;
};
var _intersectSegSeg2DResult = createIntersectSegSeg2DResult();
var _appendPortalsPoint = vec3_exports.create();
var _appendPortalsLeft = vec3_exports.create();
var _appendPortalsRight = vec3_exports.create();
var appendPortals = (navMesh, startIdx, endIdx, endPosition, path, outPoints, options, maxPoints = null) => {
  const left2 = _appendPortalsLeft;
  const right = _appendPortalsRight;
  const startPos = outPoints[outPoints.length - 1].position;
  for (let i = startIdx; i < endIdx; i++) {
    const from = path[i];
    const to = path[i + 1];
    if (options & FindStraightPathOptions.AREA_CROSSINGS) {
      const a = getNodeByRef(navMesh, from);
      const b = getNodeByRef(navMesh, to);
      if (a.area === b.area)
        continue;
    }
    if (!getPortalPoints(navMesh, from, to, left2, right)) {
      break;
    }
    const intersectResult = intersectSegSeg2D(_intersectSegSeg2DResult, startPos, endPosition, left2, right);
    if (!intersectResult.hit)
      continue;
    const point = vec3_exports.lerp(_appendPortalsPoint, left2, right, intersectResult.t);
    const toType = getNodeRefType(to);
    const stat = appendVertex(point, to, 0, outPoints, toType, maxPoints);
    if (stat !== AppendVertexStatus.IN_PROGRESS) {
      return stat;
    }
  }
  return AppendVertexStatus.IN_PROGRESS;
};
var _findStraightPathPortalApex = vec3_exports.create();
var _findStraightPathPortalLeft = vec3_exports.create();
var _findStraightPathPortalRight = vec3_exports.create();
var _findStraightPathLeftPortalPoint = vec3_exports.create();
var _findStraightPathRightPortalPoint = vec3_exports.create();
var _findStraightPath_distancePtSegSqr2dResult = createDistancePtSegSqr2dResult();
var makeFindStraightPathResult = (flags, path) => ({
  flags,
  success: (flags & FindStraightPathResultFlags.SUCCESS) !== 0,
  path
});
var findStraightPath = (navMesh, start2, end2, pathNodeRefs, maxPoints = null, straightPathOptions = 0) => {
  const path = [];
  if (!vec3_exports.finite(start2) || !vec3_exports.finite(end2) || pathNodeRefs.length === 0) {
    return makeFindStraightPathResult(FindStraightPathResultFlags.NONE | FindStraightPathResultFlags.INVALID_INPUT, path);
  }
  const closestStartPos = vec3_exports.create();
  if (!getClosestPointOnPolyBoundary(closestStartPos, navMesh, pathNodeRefs[0], start2))
    return makeFindStraightPathResult(FindStraightPathResultFlags.NONE | FindStraightPathResultFlags.INVALID_INPUT, path);
  const closestEndPos = vec3_exports.create();
  if (!getClosestPointOnPolyBoundary(closestEndPos, navMesh, pathNodeRefs[pathNodeRefs.length - 1], end2))
    return makeFindStraightPathResult(FindStraightPathResultFlags.NONE | FindStraightPathResultFlags.INVALID_INPUT, path);
  const startAppendStatus = appendVertex(closestStartPos, pathNodeRefs[0], StraightPathPointFlags.START, path, getNodeRefType(pathNodeRefs[0]), maxPoints);
  if (startAppendStatus !== AppendVertexStatus.IN_PROGRESS) {
    const maxPointsReached2 = (startAppendStatus & AppendVertexStatus.MAX_POINTS_REACHED) !== 0;
    let flags = FindStraightPathResultFlags.SUCCESS | FindStraightPathResultFlags.PARTIAL_PATH;
    if (maxPointsReached2)
      flags |= FindStraightPathResultFlags.MAX_POINTS_REACHED;
    return makeFindStraightPathResult(flags, path);
  }
  const portalApex = _findStraightPathPortalApex;
  const portalLeft = _findStraightPathPortalLeft;
  const portalRight = _findStraightPathPortalRight;
  const left2 = _findStraightPathLeftPortalPoint;
  const right = _findStraightPathRightPortalPoint;
  const pathSize = pathNodeRefs.length;
  if (pathSize > 1) {
    vec3_exports.copy(portalApex, closestStartPos);
    vec3_exports.copy(portalLeft, portalApex);
    vec3_exports.copy(portalRight, portalApex);
    let apexIndex = 0;
    let leftIndex = 0;
    let rightIndex = 0;
    let leftNodeRef = pathNodeRefs[0];
    let rightNodeRef = pathNodeRefs[0];
    let leftNodeType = NodeType.POLY;
    let rightNodeType = NodeType.POLY;
    for (let i = 0; i < pathSize; ++i) {
      let toType = NodeType.POLY;
      if (i + 1 < pathSize) {
        const toRef = pathNodeRefs[i + 1];
        toType = getNodeRefType(toRef);
        if (!getPortalPoints(navMesh, pathNodeRefs[i], toRef, left2, right)) {
          const endClamp = vec3_exports.create();
          if (!getClosestPointOnPolyBoundary(endClamp, navMesh, pathNodeRefs[i], end2))
            return makeFindStraightPathResult(FindStraightPathResultFlags.NONE | FindStraightPathResultFlags.INVALID_INPUT, path);
          if (straightPathOptions & (FindStraightPathOptions.AREA_CROSSINGS | FindStraightPathOptions.ALL_CROSSINGS)) {
            appendPortals(navMesh, apexIndex, i, endClamp, pathNodeRefs, path, straightPathOptions, maxPoints);
          }
          const nodeType = getNodeRefType(pathNodeRefs[i]);
          appendVertex(endClamp, pathNodeRefs[i], 0, path, nodeType, maxPoints);
          return makeFindStraightPathResult(FindStraightPathResultFlags.SUCCESS | FindStraightPathResultFlags.PARTIAL_PATH, path);
        }
        if (i === 0 && toType === NodeType.POLY) {
          const result = distancePtSegSqr2d(_findStraightPath_distancePtSegSqr2dResult, portalApex, left2, right);
          if (result.distSqr < 1e-6)
            continue;
        }
        if (toType === NodeType.OFFMESH) {
          const node = getNodeByRef(navMesh, toRef);
          const offMeshConnection = navMesh.offMeshConnections[node.offMeshConnectionId];
          const offMeshConnectionAttachment = navMesh.offMeshConnectionAttachments[node.offMeshConnectionId];
          const prevPolyRef = pathNodeRefs[i];
          const prevNode = getNodeByRef(navMesh, prevPolyRef);
          let linkEdge = 0;
          for (const linkIndex of prevNode.links) {
            const link = navMesh.links[linkIndex];
            if (link.toNodeRef === toRef) {
              linkEdge = link.edge;
              break;
            }
          }
          const enteringFromStart = linkEdge === 0;
          const offMeshStart = enteringFromStart ? offMeshConnection.start : offMeshConnection.end;
          const offMeshEnd = enteringFromStart ? offMeshConnection.end : offMeshConnection.start;
          const toPolyRef = enteringFromStart ? offMeshConnectionAttachment.endPolyNode : offMeshConnectionAttachment.startPolyNode;
          if (straightPathOptions & (FindStraightPathOptions.AREA_CROSSINGS | FindStraightPathOptions.ALL_CROSSINGS)) {
            const appendPortalsStatus = appendPortals(navMesh, apexIndex, i, offMeshStart, pathNodeRefs, path, straightPathOptions, maxPoints);
            if (appendPortalsStatus !== AppendVertexStatus.IN_PROGRESS) {
              const maxPointsReached2 = (appendPortalsStatus & AppendVertexStatus.MAX_POINTS_REACHED) !== 0;
              let flags = FindStraightPathResultFlags.SUCCESS | FindStraightPathResultFlags.PARTIAL_PATH;
              if (maxPointsReached2)
                flags |= FindStraightPathResultFlags.MAX_POINTS_REACHED;
              return makeFindStraightPathResult(flags, path);
            }
          }
          const lastPointAdded = path[path.length - 1].position;
          if (!vec3_exports.equals(lastPointAdded, portalRight) && !vec3_exports.equals(lastPointAdded, portalLeft)) {
            const rightArea = triArea2D(lastPointAdded, portalRight, offMeshStart);
            const leftArea = triArea2D(lastPointAdded, portalLeft, offMeshStart);
            let appendStatus;
            if (rightArea <= 0 && leftArea < 0) {
              appendStatus = appendVertex(portalLeft, leftNodeRef, 0, path, leftNodeRef !== null ? leftNodeType : NodeType.POLY, maxPoints);
            } else if (leftArea >= 0 && rightArea > 0) {
              appendStatus = appendVertex(portalRight, rightNodeRef, 0, path, rightNodeRef !== null ? rightNodeType : NodeType.POLY, maxPoints);
            }
            if (appendStatus && appendStatus !== AppendVertexStatus.IN_PROGRESS) {
              const maxPointsReached2 = (appendStatus & AppendVertexStatus.MAX_POINTS_REACHED) !== 0;
              let resultFlags2 = FindStraightPathResultFlags.SUCCESS;
              if (maxPointsReached2)
                resultFlags2 |= FindStraightPathResultFlags.MAX_POINTS_REACHED;
              return makeFindStraightPathResult(resultFlags2, path);
            }
          }
          const appendStartStatus = appendVertex(offMeshStart, toRef, StraightPathPointFlags.OFFMESH, path, NodeType.OFFMESH, maxPoints);
          if (appendStartStatus !== AppendVertexStatus.IN_PROGRESS) {
            const maxPointsReached2 = (appendStartStatus & AppendVertexStatus.MAX_POINTS_REACHED) !== 0;
            let resultFlags2 = FindStraightPathResultFlags.SUCCESS;
            if (maxPointsReached2)
              resultFlags2 |= FindStraightPathResultFlags.MAX_POINTS_REACHED;
            return makeFindStraightPathResult(resultFlags2, path);
          }
          const appendEndStatus = appendVertex(offMeshEnd, toPolyRef, 0, path, NodeType.POLY, maxPoints);
          if (appendEndStatus !== AppendVertexStatus.IN_PROGRESS) {
            const maxPointsReached2 = (appendEndStatus & AppendVertexStatus.MAX_POINTS_REACHED) !== 0;
            let resultFlags2 = FindStraightPathResultFlags.SUCCESS;
            if (maxPointsReached2)
              resultFlags2 |= FindStraightPathResultFlags.MAX_POINTS_REACHED;
            return makeFindStraightPathResult(resultFlags2, path);
          }
          vec3_exports.copy(portalApex, offMeshEnd);
          vec3_exports.copy(portalLeft, offMeshEnd);
          vec3_exports.copy(portalRight, offMeshEnd);
          apexIndex = i + 1;
          leftIndex = i + 1;
          rightIndex = i + 1;
          leftNodeRef = toPolyRef;
          rightNodeRef = toPolyRef;
          leftNodeType = NodeType.POLY;
          rightNodeType = NodeType.POLY;
          continue;
        }
      } else {
        vec3_exports.copy(left2, closestEndPos);
        vec3_exports.copy(right, closestEndPos);
        toType = NodeType.POLY;
      }
      if (triArea2D(portalApex, portalRight, right) <= 0) {
        if (vec3_exports.equals(portalApex, portalRight) || triArea2D(portalApex, portalLeft, right) > 0) {
          vec3_exports.copy(portalRight, right);
          rightNodeRef = i + 1 < pathSize ? pathNodeRefs[i + 1] : null;
          rightNodeType = toType;
          rightIndex = i;
        } else {
          if (straightPathOptions & (FindStraightPathOptions.AREA_CROSSINGS | FindStraightPathOptions.ALL_CROSSINGS)) {
            const appendStatus2 = appendPortals(navMesh, apexIndex, leftIndex, portalLeft, pathNodeRefs, path, straightPathOptions, maxPoints);
            if (appendStatus2 !== AppendVertexStatus.IN_PROGRESS) {
              const maxPointsReached2 = (appendStatus2 & AppendVertexStatus.MAX_POINTS_REACHED) !== 0;
              let flags = FindStraightPathResultFlags.SUCCESS | FindStraightPathResultFlags.PARTIAL_PATH;
              if (maxPointsReached2)
                flags |= FindStraightPathResultFlags.MAX_POINTS_REACHED;
              return makeFindStraightPathResult(flags, path);
            }
          }
          vec3_exports.copy(portalApex, portalLeft);
          apexIndex = leftIndex;
          let pointFlags = 0;
          if (leftNodeRef === null) {
            pointFlags = StraightPathPointFlags.END;
          }
          const appendStatus = appendVertex(portalApex, leftNodeRef, pointFlags, path, leftNodeRef !== null ? leftNodeType : NodeType.POLY, maxPoints);
          if (appendStatus !== AppendVertexStatus.IN_PROGRESS) {
            const maxPointsReached2 = (appendStatus & AppendVertexStatus.MAX_POINTS_REACHED) !== 0;
            let resultFlags2 = FindStraightPathResultFlags.SUCCESS;
            if (maxPointsReached2)
              resultFlags2 |= FindStraightPathResultFlags.MAX_POINTS_REACHED;
            return makeFindStraightPathResult(resultFlags2, path);
          }
          vec3_exports.copy(portalLeft, portalApex);
          vec3_exports.copy(portalRight, portalApex);
          leftIndex = apexIndex;
          rightIndex = apexIndex;
          i = apexIndex;
          continue;
        }
      }
      if (triArea2D(portalApex, portalLeft, left2) >= 0) {
        if (vec3_exports.equals(portalApex, portalLeft) || triArea2D(portalApex, portalRight, left2) < 0) {
          vec3_exports.copy(portalLeft, left2);
          leftNodeRef = i + 1 < pathSize ? pathNodeRefs[i + 1] : null;
          leftNodeType = toType;
          leftIndex = i;
        } else {
          if (straightPathOptions & (FindStraightPathOptions.AREA_CROSSINGS | FindStraightPathOptions.ALL_CROSSINGS)) {
            const appendStatus2 = appendPortals(navMesh, apexIndex, rightIndex, portalRight, pathNodeRefs, path, straightPathOptions, maxPoints);
            if (appendStatus2 !== AppendVertexStatus.IN_PROGRESS) {
              const maxPointsReached2 = (appendStatus2 & AppendVertexStatus.MAX_POINTS_REACHED) !== 0;
              let flags = FindStraightPathResultFlags.SUCCESS | FindStraightPathResultFlags.PARTIAL_PATH;
              if (maxPointsReached2)
                flags |= FindStraightPathResultFlags.MAX_POINTS_REACHED;
              return makeFindStraightPathResult(flags, path);
            }
          }
          vec3_exports.copy(portalApex, portalRight);
          apexIndex = rightIndex;
          let pointFlags = 0;
          if (rightNodeRef === null) {
            pointFlags = StraightPathPointFlags.END;
          }
          const appendStatus = appendVertex(portalApex, rightNodeRef, pointFlags, path, rightNodeRef !== null ? rightNodeType : NodeType.POLY, maxPoints);
          if (appendStatus !== AppendVertexStatus.IN_PROGRESS) {
            const maxPointsReached2 = (appendStatus & AppendVertexStatus.MAX_POINTS_REACHED) !== 0;
            let resultFlags2 = FindStraightPathResultFlags.SUCCESS;
            if (maxPointsReached2)
              resultFlags2 |= FindStraightPathResultFlags.MAX_POINTS_REACHED;
            return makeFindStraightPathResult(resultFlags2, path);
          }
          vec3_exports.copy(portalLeft, portalApex);
          vec3_exports.copy(portalRight, portalApex);
          leftIndex = apexIndex;
          rightIndex = apexIndex;
          i = apexIndex;
          continue;
        }
      }
    }
    if (straightPathOptions & (FindStraightPathOptions.AREA_CROSSINGS | FindStraightPathOptions.ALL_CROSSINGS)) {
      const appendStatus = appendPortals(navMesh, apexIndex, pathSize - 1, closestEndPos, pathNodeRefs, path, straightPathOptions, maxPoints);
      if (appendStatus !== AppendVertexStatus.IN_PROGRESS) {
        const maxPointsReached2 = (appendStatus & AppendVertexStatus.MAX_POINTS_REACHED) !== 0;
        let flags = FindStraightPathResultFlags.SUCCESS | FindStraightPathResultFlags.PARTIAL_PATH;
        if (maxPointsReached2)
          flags |= FindStraightPathResultFlags.MAX_POINTS_REACHED;
        return makeFindStraightPathResult(flags, path);
      }
    }
  }
  const endRef = pathNodeRefs.length > 0 ? pathNodeRefs[pathNodeRefs.length - 1] : null;
  const endAppendStatus = appendVertex(closestEndPos, endRef, StraightPathPointFlags.END, path, NodeType.POLY, maxPoints);
  const maxPointsReached = (endAppendStatus & AppendVertexStatus.MAX_POINTS_REACHED) !== 0;
  let resultFlags = FindStraightPathResultFlags.SUCCESS;
  if (maxPointsReached)
    resultFlags |= FindStraightPathResultFlags.MAX_POINTS_REACHED;
  return makeFindStraightPathResult(resultFlags, path);
};
var FindPathResultFlags;
(function(FindPathResultFlags2) {
  FindPathResultFlags2[FindPathResultFlags2["NONE"] = 0] = "NONE";
  FindPathResultFlags2[FindPathResultFlags2["SUCCESS"] = 1] = "SUCCESS";
  FindPathResultFlags2[FindPathResultFlags2["COMPLETE_PATH"] = 2] = "COMPLETE_PATH";
  FindPathResultFlags2[FindPathResultFlags2["PARTIAL_PATH"] = 4] = "PARTIAL_PATH";
  FindPathResultFlags2[FindPathResultFlags2["MAX_POINTS_REACHED"] = 8] = "MAX_POINTS_REACHED";
  FindPathResultFlags2[FindPathResultFlags2["INVALID_INPUT"] = 16] = "INVALID_INPUT";
  FindPathResultFlags2[FindPathResultFlags2["FIND_NODE_PATH_FAILED"] = 32] = "FIND_NODE_PATH_FAILED";
  FindPathResultFlags2[FindPathResultFlags2["FIND_STRAIGHT_PATH_FAILED"] = 64] = "FIND_STRAIGHT_PATH_FAILED";
})(FindPathResultFlags || (FindPathResultFlags = {}));
var _findPathStartNearestPolyResult = createFindNearestPolyResult();
var _findPathEndNearestPolyResult = createFindNearestPolyResult();
var findPath = (navMesh, start2, end2, halfExtents, queryFilter, options) => {
  const result = {
    success: false,
    flags: FindPathResultFlags.NONE | FindPathResultFlags.INVALID_INPUT,
    nodePathFlags: FindNodePathResultFlags.NONE,
    straightPathFlags: FindStraightPathResultFlags.NONE,
    path: [],
    startNodeRef: null,
    startPosition: [0, 0, 0],
    endNodeRef: null,
    endPosition: [0, 0, 0],
    nodePath: null
  };
  const startNearestPolyResult = findNearestPoly(_findPathStartNearestPolyResult, navMesh, start2, halfExtents, queryFilter);
  if (!startNearestPolyResult.success)
    return result;
  vec3_exports.copy(result.startPosition, startNearestPolyResult.position);
  result.startNodeRef = startNearestPolyResult.nodeRef;
  const endNearestPolyResult = findNearestPoly(_findPathEndNearestPolyResult, navMesh, end2, halfExtents, queryFilter);
  if (!endNearestPolyResult.success)
    return result;
  vec3_exports.copy(result.endPosition, endNearestPolyResult.position);
  result.endNodeRef = endNearestPolyResult.nodeRef;
  const nodePath = findNodePath(navMesh, result.startNodeRef, result.endNodeRef, result.startPosition, result.endPosition, queryFilter, options?.raycastDistance ? { raycastDistance: options.raycastDistance } : void 0);
  result.nodePath = nodePath;
  result.nodePathFlags = nodePath.flags;
  if (!nodePath.success) {
    result.flags = FindPathResultFlags.FIND_NODE_PATH_FAILED;
    return result;
  }
  const straightPath = findStraightPath(navMesh, result.startPosition, result.endPosition, nodePath.path);
  if (!straightPath.success) {
    result.flags = FindPathResultFlags.FIND_STRAIGHT_PATH_FAILED;
    return result;
  }
  result.success = true;
  result.path = straightPath.path;
  result.straightPathFlags = straightPath.flags;
  let flags = FindPathResultFlags.SUCCESS;
  if (nodePath.flags & FindNodePathResultFlags.COMPLETE_PATH && (straightPath.flags & FindStraightPathResultFlags.PARTIAL_PATH) === 0) {
    flags |= FindPathResultFlags.COMPLETE_PATH;
  } else {
    flags |= FindPathResultFlags.PARTIAL_PATH;
  }
  if (straightPath.flags & FindStraightPathResultFlags.MAX_POINTS_REACHED) {
    flags |= FindPathResultFlags.MAX_POINTS_REACHED;
  }
  result.flags = flags;
  return result;
};
var _findSmoothPath_delta = vec3_exports.create();
var _findSmoothPath_moveTarget = vec3_exports.create();
var _findSmoothPath_startNearestPolyResult = createFindNearestPolyResult();
var _findSmoothPath_endNearestPolyResult = createFindNearestPolyResult();
var FindSmoothPathResultFlags;
(function(FindSmoothPathResultFlags2) {
  FindSmoothPathResultFlags2[FindSmoothPathResultFlags2["NONE"] = 0] = "NONE";
  FindSmoothPathResultFlags2[FindSmoothPathResultFlags2["SUCCESS"] = 1] = "SUCCESS";
  FindSmoothPathResultFlags2[FindSmoothPathResultFlags2["COMPLETE_PATH"] = 2] = "COMPLETE_PATH";
  FindSmoothPathResultFlags2[FindSmoothPathResultFlags2["PARTIAL_PATH"] = 4] = "PARTIAL_PATH";
  FindSmoothPathResultFlags2[FindSmoothPathResultFlags2["INVALID_INPUT"] = 8] = "INVALID_INPUT";
  FindSmoothPathResultFlags2[FindSmoothPathResultFlags2["FIND_NODE_PATH_FAILED"] = 16] = "FIND_NODE_PATH_FAILED";
  FindSmoothPathResultFlags2[FindSmoothPathResultFlags2["FIND_STRAIGHT_PATH_FAILED"] = 32] = "FIND_STRAIGHT_PATH_FAILED";
})(FindSmoothPathResultFlags || (FindSmoothPathResultFlags = {}));
var SmoothPathPointFlags;
(function(SmoothPathPointFlags2) {
  SmoothPathPointFlags2[SmoothPathPointFlags2["START"] = 0] = "START";
  SmoothPathPointFlags2[SmoothPathPointFlags2["END"] = 1] = "END";
  SmoothPathPointFlags2[SmoothPathPointFlags2["OFFMESH"] = 2] = "OFFMESH";
})(SmoothPathPointFlags || (SmoothPathPointFlags = {}));
var findSmoothPath = (navMesh, start2, end2, halfExtents, queryFilter, options) => {
  const { stepSize, slop, maxPoints, raycastDistance } = options;
  const result = {
    success: false,
    flags: FindSmoothPathResultFlags.NONE | FindSmoothPathResultFlags.INVALID_INPUT,
    path: [],
    startNodeRef: null,
    startPosition: [0, 0, 0],
    endNodeRef: null,
    endPosition: [0, 0, 0],
    nodePath: null
  };
  const startNearestPolyResult = findNearestPoly(_findSmoothPath_startNearestPolyResult, navMesh, start2, halfExtents, queryFilter);
  if (!startNearestPolyResult.success)
    return result;
  vec3_exports.copy(result.startPosition, startNearestPolyResult.position);
  result.startNodeRef = startNearestPolyResult.nodeRef;
  const endNearestPolyResult = findNearestPoly(_findSmoothPath_endNearestPolyResult, navMesh, end2, halfExtents, queryFilter);
  if (!endNearestPolyResult.success)
    return result;
  vec3_exports.copy(result.endPosition, endNearestPolyResult.position);
  result.endNodeRef = endNearestPolyResult.nodeRef;
  const nodePath = findNodePath(navMesh, result.startNodeRef, result.endNodeRef, result.startPosition, result.endPosition, queryFilter, raycastDistance ? { raycastDistance } : void 0);
  result.nodePath = nodePath;
  if (!nodePath.success || nodePath.path.length === 0) {
    result.flags = FindSmoothPathResultFlags.FIND_NODE_PATH_FAILED;
    return result;
  }
  const iterPos = vec3_exports.clone(result.startPosition);
  const targetPos = vec3_exports.clone(result.endPosition);
  let polys = [...nodePath.path];
  result.path.push({
    position: vec3_exports.clone(iterPos),
    type: NodeType.POLY,
    nodeRef: result.startNodeRef,
    flags: SmoothPathPointFlags.START
  });
  while (polys.length > 0 && result.path.length < maxPoints) {
    const steerTarget = getSteerTarget(navMesh, iterPos, targetPos, slop, polys);
    if (!steerTarget.success) {
      break;
    }
    const isEndOfPath = steerTarget.steerPosFlags & StraightPathPointFlags.END;
    const isOffMeshConnection = steerTarget.steerPosFlags & StraightPathPointFlags.OFFMESH;
    const steerPos = steerTarget.steerPos;
    const delta = vec3_exports.subtract(_findSmoothPath_delta, steerPos, iterPos);
    let len3 = vec3_exports.length(delta);
    len3 = Math.min(stepSize, len3) / len3;
    const moveTarget = vec3_exports.scaleAndAdd(_findSmoothPath_moveTarget, iterPos, delta, len3);
    const moveAlongSurfaceResult = moveAlongSurface(navMesh, polys[0], iterPos, moveTarget, queryFilter);
    if (!moveAlongSurfaceResult.success) {
      break;
    }
    const resultPosition = moveAlongSurfaceResult.position;
    polys = mergeCorridorStartMoved(polys, moveAlongSurfaceResult.visited, 256);
    fixupShortcuts(polys, navMesh);
    vec3_exports.copy(iterPos, resultPosition);
    if (isEndOfPath && inRange(iterPos, steerTarget.steerPos, slop, 1)) {
      vec3_exports.copy(iterPos, targetPos);
      if (result.path.length < maxPoints) {
        result.path.push({
          position: vec3_exports.clone(iterPos),
          type: NodeType.POLY,
          nodeRef: result.endNodeRef,
          flags: SmoothPathPointFlags.END
        });
      }
      break;
    } else if (isOffMeshConnection && inRange(iterPos, steerTarget.steerPos, slop, 1)) {
      const offMeshConRef = steerTarget.steerPosRef;
      let prevNodeRef = null;
      let nodeRef = polys[0];
      let npos = 0;
      while (npos < polys.length && nodeRef !== offMeshConRef) {
        prevNodeRef = nodeRef;
        nodeRef = polys[npos];
        npos++;
      }
      polys.splice(0, npos);
      const offMeshNode = getNodeByRef(navMesh, offMeshConRef);
      const offMeshConnection = navMesh.offMeshConnections[offMeshNode.offMeshConnectionId];
      if (offMeshConnection && prevNodeRef !== null) {
        const prevNode = getNodeByRef(navMesh, prevNodeRef);
        let linkEdge = 0;
        for (const linkIndex of prevNode.links) {
          const link = navMesh.links[linkIndex];
          if (link.toNodeRef === offMeshConRef) {
            linkEdge = link.edge;
            break;
          }
        }
        const enteringFromStart = linkEdge === 0;
        if (result.path.length < maxPoints) {
          result.path.push({
            position: vec3_exports.clone(iterPos),
            type: NodeType.OFFMESH,
            nodeRef: offMeshConRef,
            flags: SmoothPathPointFlags.OFFMESH
          });
          const endPosition = enteringFromStart ? offMeshConnection.end : offMeshConnection.start;
          vec3_exports.copy(iterPos, endPosition);
        }
      }
    }
    if (result.path.length < maxPoints) {
      const currentNodeRef = polys.length > 0 ? polys[0] : result.endNodeRef;
      result.path.push({
        position: vec3_exports.clone(iterPos),
        type: NodeType.POLY,
        nodeRef: currentNodeRef,
        flags: 0
      });
    }
  }
  let flags = FindSmoothPathResultFlags.SUCCESS;
  if (nodePath.flags & FindNodePathResultFlags.COMPLETE_PATH) {
    flags |= FindSmoothPathResultFlags.COMPLETE_PATH;
  } else if (nodePath.flags & FindNodePathResultFlags.PARTIAL_PATH) {
    flags |= FindSmoothPathResultFlags.PARTIAL_PATH;
  }
  result.success = true;
  result.flags = flags;
  return result;
};
var getSteerTarget = (navMesh, start2, end2, minTargetDist, pathPolys) => {
  const result = {
    success: false,
    steerPos: [0, 0, 0],
    steerPosRef: INVALID_NODE_REF,
    steerPosFlags: 0
  };
  const maxStraightPathPoints = 3;
  const straightPath = findStraightPath(navMesh, start2, end2, pathPolys, maxStraightPathPoints, 0);
  if (!straightPath.success || straightPath.path.length === 0) {
    return result;
  }
  let ns = 0;
  while (ns < straightPath.path.length) {
    const point = straightPath.path[ns];
    if (point.type === NodeType.OFFMESH) {
      break;
    }
    if (!inRange(point.position, start2, minTargetDist, 1e3)) {
      break;
    }
    ns++;
  }
  if (ns >= straightPath.path.length) {
    return result;
  }
  const steerPoint = straightPath.path[ns];
  vec3_exports.copy(result.steerPos, steerPoint.position);
  result.steerPosRef = steerPoint.nodeRef ?? INVALID_NODE_REF;
  result.steerPosFlags = steerPoint.flags;
  result.success = true;
  return result;
};
var inRange = (a, b, r, h) => {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const dz = b[2] - a[2];
  return dx * dx + dz * dz < r * r && Math.abs(dy) < h;
};
var mergeCorridorStartMoved = (currentPath, visited, maxPath) => {
  if (visited.length === 0)
    return currentPath;
  let furthestPath = -1;
  let furthestVisited = -1;
  for (let i = currentPath.length - 1; i >= 0; i--) {
    for (let j = visited.length - 1; j >= 0; j--) {
      if (currentPath[i] === visited[j]) {
        furthestPath = i;
        furthestVisited = j;
        break;
      }
    }
    if (furthestPath !== -1)
      break;
  }
  if (furthestPath === -1 || furthestVisited === -1) {
    return currentPath;
  }
  const req = visited.length - furthestVisited;
  const orig = Math.min(furthestPath + 1, currentPath.length);
  let size2 = Math.max(0, currentPath.length - orig);
  if (req + size2 > maxPath) {
    size2 = maxPath - req;
  }
  const newPath = [];
  for (let i = 0; i < Math.min(req, maxPath); i++) {
    newPath[i] = visited[visited.length - 1 - i];
  }
  if (size2 > 0) {
    for (let i = 0; i < size2; i++) {
      newPath[req + i] = currentPath[orig + i];
    }
  }
  return newPath.slice(0, req + size2);
};
var fixupShortcuts = (pathPolys, navMesh) => {
  if (pathPolys.length < 3) {
    return;
  }
  const maxNeis = 16;
  let nneis = 0;
  const neis = [];
  const firstNode = getNodeByRef(navMesh, pathPolys[0]);
  for (const linkIndex of firstNode.links) {
    const link = navMesh.links[linkIndex];
    if (link && nneis < maxNeis) {
      neis.push(link.toNodeRef);
      nneis++;
    }
  }
  const maxLookAhead = 6;
  let cut = 0;
  for (let i = Math.min(maxLookAhead, pathPolys.length) - 1; i > 1 && cut === 0; i--) {
    for (let j = 0; j < nneis; j++) {
      if (pathPolys[i] === neis[j]) {
        cut = i;
        break;
      }
    }
  }
  if (cut > 1) {
    pathPolys.splice(1, cut - 1);
  }
};
var insertInterval = (intervals, tmin, tmax, nodeRef) => {
  let idx = 0;
  while (idx < intervals.length && tmax > intervals[idx].tmin) {
    idx++;
  }
  intervals.splice(idx, 0, { nodeRef, tmin, tmax });
};
var _findLocalNeighbourhoodPolyVerticesA = [];
var _findLocalNeighbourhoodPolyVerticesB = [];
var _findLocalNeighbourhood_distancePtSegSqr2dResult = createDistancePtSegSqr2dResult();
var findLocalNeighbourhood = (navMesh, startNodeRef, position, radius, filter) => {
  const nodes = {};
  const stack = [];
  const result = {
    success: false,
    nodeRefs: [],
    searchNodes: nodes
  };
  if (!isValidNodeRef(navMesh, startNodeRef) || !vec3_exports.finite(position) || radius < 0 || !Number.isFinite(radius) || !filter) {
    return result;
  }
  const startNode = {
    cost: 0,
    total: 0,
    parentNodeRef: null,
    parentState: null,
    nodeRef: startNodeRef,
    state: 0,
    flags: NODE_FLAG_CLOSED,
    position: [position[0], position[1], position[2]]
  };
  addSearchNode(nodes, startNode);
  stack.push(startNode);
  const radiusSqr = radius * radius;
  result.nodeRefs.push(startNodeRef);
  const polyVerticesA = _findLocalNeighbourhoodPolyVerticesA;
  const polyVerticesB = _findLocalNeighbourhoodPolyVerticesB;
  while (stack.length > 0) {
    const curNode = stack.shift();
    const curRef = curNode.nodeRef;
    const curTileAndPoly = getTileAndPolyByRef(curRef, navMesh);
    if (!curTileAndPoly.success)
      continue;
    const node = getNodeByRef(navMesh, curRef);
    for (const linkIndex of node.links) {
      const link = navMesh.links[linkIndex];
      if (!link || !link.toNodeRef)
        continue;
      const neighbourRef = link.toNodeRef;
      const existingNode = getSearchNode(nodes, neighbourRef, 0);
      if (existingNode && existingNode.flags & NODE_FLAG_CLOSED)
        continue;
      const neighbourTileAndPoly = getTileAndPolyByRef(neighbourRef, navMesh);
      if (!neighbourTileAndPoly.success)
        continue;
      const { tile: neighbourTile, poly: neighbourPoly } = neighbourTileAndPoly;
      if (getNodeRefType(neighbourRef) === NodeType.OFFMESH)
        continue;
      if (!filter.passFilter(neighbourRef, navMesh))
        continue;
      const va = vec3_exports.create();
      const vb = vec3_exports.create();
      if (!getPortalPoints(navMesh, curRef, neighbourRef, va, vb))
        continue;
      distancePtSegSqr2d(_findLocalNeighbourhood_distancePtSegSqr2dResult, position, va, vb);
      if (_findLocalNeighbourhood_distancePtSegSqr2dResult.distSqr > radiusSqr)
        continue;
      const neighbourNode = {
        cost: 0,
        total: 0,
        parentNodeRef: curRef,
        parentState: 0,
        nodeRef: neighbourRef,
        state: 0,
        flags: NODE_FLAG_CLOSED,
        position: [position[0], position[1], position[2]]
      };
      addSearchNode(nodes, neighbourNode);
      const npa = neighbourPoly.vertices.length;
      for (let k = 0; k < npa; ++k) {
        const start2 = neighbourPoly.vertices[k] * 3;
        polyVerticesA[k * 3] = neighbourTile.vertices[start2];
        polyVerticesA[k * 3 + 1] = neighbourTile.vertices[start2 + 1];
        polyVerticesA[k * 3 + 2] = neighbourTile.vertices[start2 + 2];
      }
      let overlap = false;
      for (let j = 0; j < result.nodeRefs.length; ++j) {
        const pastRef = result.nodeRefs[j];
        let connected = false;
        const curNode2 = getNodeByRef(navMesh, curRef);
        for (const pastLinkIndex of curNode2.links) {
          if (navMesh.links[pastLinkIndex]?.toNodeRef === pastRef) {
            connected = true;
            break;
          }
        }
        if (connected)
          continue;
        const pastTileAndPoly = getTileAndPolyByRef(pastRef, navMesh);
        if (!pastTileAndPoly.success)
          continue;
        const { tile: pastTile, poly: pastPoly } = pastTileAndPoly;
        const npb = pastPoly.vertices.length;
        for (let k = 0; k < npb; ++k) {
          const start2 = pastPoly.vertices[k] * 3;
          polyVerticesB[k * 3] = pastTile.vertices[start2];
          polyVerticesB[k * 3 + 1] = pastTile.vertices[start2 + 1];
          polyVerticesB[k * 3 + 2] = pastTile.vertices[start2 + 2];
        }
        if (overlapPolyPoly2D(polyVerticesA, npa, polyVerticesB, npb)) {
          overlap = true;
          break;
        }
      }
      if (overlap)
        continue;
      result.nodeRefs.push(neighbourRef);
      stack.push(neighbourNode);
    }
  }
  result.success = true;
  return result;
};
var getPolyWallSegments = (navMesh, nodeRef, filter, includePortals) => {
  const result = {
    success: false,
    segmentVerts: [],
    segmentRefs: []
  };
  const tileAndPoly = getTileAndPolyByRef(nodeRef, navMesh);
  if (!tileAndPoly.success || !filter) {
    return result;
  }
  const { tile, poly } = tileAndPoly;
  const segmentVerts = result.segmentVerts;
  const segmentRefs = result.segmentRefs;
  for (let i = 0, j = poly.vertices.length - 1; i < poly.vertices.length; j = i++) {
    const intervals = [];
    if (poly.neis[j] & POLY_NEIS_FLAG_EXT_LINK) {
      const node = getNodeByRef(navMesh, nodeRef);
      for (const linkIndex of node.links) {
        const link = navMesh.links[linkIndex];
        if (!link || link.edge !== j)
          continue;
        if (link.toNodeRef) {
          const neighbourTileAndPoly = getTileAndPolyByRef(link.toNodeRef, navMesh);
          if (neighbourTileAndPoly.success) {
            if (filter.passFilter(link.toNodeRef, navMesh)) {
              insertInterval(intervals, link.bmin, link.bmax, link.toNodeRef);
            }
          }
        }
      }
    } else {
      let neiRef = null;
      if (poly.neis[j]) {
        const idx = poly.neis[j] - 1;
        neiRef = getNodeByTileAndPoly(navMesh, tile, idx).ref;
        const neighbourTileAndPoly = getTileAndPolyByRef(neiRef, navMesh);
        if (neighbourTileAndPoly.success) {
          if (!filter.passFilter(neiRef, navMesh)) {
            neiRef = null;
          }
        }
      }
      if (neiRef !== null && !includePortals) {
        continue;
      }
      const vj2 = vec3_exports.fromBuffer(vec3_exports.create(), tile.vertices, poly.vertices[j] * 3);
      const vi2 = vec3_exports.fromBuffer(vec3_exports.create(), tile.vertices, poly.vertices[i] * 3);
      segmentVerts.push(vj2[0], vj2[1], vj2[2], vi2[0], vi2[1], vi2[2]);
      segmentRefs.push(neiRef);
      continue;
    }
    insertInterval(intervals, -1, 0, null);
    insertInterval(intervals, 255, 256, null);
    const vj = vec3_exports.fromBuffer(vec3_exports.create(), tile.vertices, poly.vertices[j] * 3);
    const vi = vec3_exports.fromBuffer(vec3_exports.create(), tile.vertices, poly.vertices[i] * 3);
    for (let k = 1; k < intervals.length; ++k) {
      if (includePortals && intervals[k].nodeRef) {
        const tmin = intervals[k].tmin / 255;
        const tmax = intervals[k].tmax / 255;
        const segStart = vec3_exports.create();
        const segEnd = vec3_exports.create();
        vec3_exports.lerp(segStart, vj, vi, tmin);
        vec3_exports.lerp(segEnd, vj, vi, tmax);
        segmentVerts.push(segStart[0], segStart[1], segStart[2], segEnd[0], segEnd[1], segEnd[2]);
        segmentRefs.push(intervals[k].nodeRef);
      }
      const imin = intervals[k - 1].tmax;
      const imax = intervals[k].tmin;
      if (imin !== imax) {
        const tmin = imin / 255;
        const tmax = imax / 255;
        const segStart = vec3_exports.create();
        const segEnd = vec3_exports.create();
        vec3_exports.lerp(segStart, vj, vi, tmin);
        vec3_exports.lerp(segEnd, vj, vi, tmax);
        segmentVerts.push(segStart[0], segStart[1], segStart[2], segEnd[0], segEnd[1], segEnd[2]);
        segmentRefs.push(null);
      }
    }
  }
  result.success = true;
  return result;
};
var DebugPrimitiveType;
(function(DebugPrimitiveType2) {
  DebugPrimitiveType2[DebugPrimitiveType2["Triangles"] = 0] = "Triangles";
  DebugPrimitiveType2[DebugPrimitiveType2["Lines"] = 1] = "Lines";
  DebugPrimitiveType2[DebugPrimitiveType2["Points"] = 2] = "Points";
  DebugPrimitiveType2[DebugPrimitiveType2["Boxes"] = 3] = "Boxes";
})(DebugPrimitiveType || (DebugPrimitiveType = {}));
var hslToRgb = (out, h, s, l) => {
  h /= 360;
  const a = s * Math.min(l, 1 - l);
  const f = (n) => {
    const k = (n + h * 12) % 12;
    return l - a * Math.max(Math.min(k - 3, 9 - k, 1), -1);
  };
  out[0] = f(0);
  out[1] = f(8);
  out[2] = f(4);
  return out;
};
var regionToColor = (out, regionId, alpha = 1) => {
  if (regionId === 0) {
    out[0] = 0;
    out[1] = 0;
    out[2] = 0;
    return out;
  }
  const hash = regionId * 137.5;
  const hue = hash % 360;
  hslToRgb(out, hue, 0.7, 0.6);
  out[0] *= alpha;
  out[1] *= alpha;
  out[2] *= alpha;
  return out;
};
var areaToColor = (out, area, alpha = 1) => {
  if (area === WALKABLE_AREA) {
    out[0] = 0;
    out[1] = 192 / 255;
    out[2] = 1;
    return out;
  }
  if (area === NULL_AREA) {
    out[0] = 0;
    out[1] = 0;
    out[2] = 0;
    return out;
  }
  const hash = area * 137.5;
  const hue = hash % 360;
  hslToRgb(out, hue, 0.7, 0.6);
  out[0] *= alpha;
  out[1] *= alpha;
  out[2] *= alpha;
  return out;
};
var _color = vec3_exports.create();
var createTriangleAreaIdsHelper = (input, triAreaIds) => {
  const areaToColorMap = {};
  const positions = [];
  const indices = [];
  const vertexColors = [];
  let positionsIndex = 0;
  let indicesIndex = 0;
  let vertexColorsIndex = 0;
  for (let triangle = 0; triangle < input.indices.length / 3; triangle++) {
    const areaId = triAreaIds[triangle];
    let color = areaToColorMap[areaId];
    if (!color) {
      if (areaId === WALKABLE_AREA) {
        color = [0, 1, 0];
      } else if (areaId === NULL_AREA) {
        color = [1, 0, 0];
      } else {
        areaToColor(_color, areaId);
        color = [_color[0], _color[1], _color[2]];
      }
      areaToColorMap[areaId] = color;
    }
    positions[positionsIndex++] = input.positions[input.indices[triangle * 3] * 3];
    positions[positionsIndex++] = input.positions[input.indices[triangle * 3] * 3 + 1];
    positions[positionsIndex++] = input.positions[input.indices[triangle * 3] * 3 + 2];
    positions[positionsIndex++] = input.positions[input.indices[triangle * 3 + 1] * 3];
    positions[positionsIndex++] = input.positions[input.indices[triangle * 3 + 1] * 3 + 1];
    positions[positionsIndex++] = input.positions[input.indices[triangle * 3 + 1] * 3 + 2];
    positions[positionsIndex++] = input.positions[input.indices[triangle * 3 + 2] * 3];
    positions[positionsIndex++] = input.positions[input.indices[triangle * 3 + 2] * 3 + 1];
    positions[positionsIndex++] = input.positions[input.indices[triangle * 3 + 2] * 3 + 2];
    indices[indicesIndex++] = triangle * 3;
    indices[indicesIndex++] = triangle * 3 + 1;
    indices[indicesIndex++] = triangle * 3 + 2;
    for (let i = 0; i < 3; i++) {
      vertexColors[vertexColorsIndex++] = color[0];
      vertexColors[vertexColorsIndex++] = color[1];
      vertexColors[vertexColorsIndex++] = color[2];
    }
  }
  if (positions.length === 0) {
    return [];
  }
  return [
    {
      type: DebugPrimitiveType.Triangles,
      positions,
      colors: vertexColors,
      indices,
      transparent: true,
      opacity: 1
    }
  ];
};
var createHeightfieldHelper = (heightfield) => {
  let totalSpans = 0;
  for (let z = 0; z < heightfield.height; z++) {
    for (let x = 0; x < heightfield.width; x++) {
      const columnIndex = x + z * heightfield.width;
      let span = heightfield.spans[columnIndex];
      while (span) {
        totalSpans++;
        span = span.next || null;
      }
    }
  }
  if (totalSpans === 0) {
    return [];
  }
  const positions = [];
  const colors = [];
  const scales = [];
  const heightfieldBoundsMin = [heightfield.bounds[0], heightfield.bounds[1], heightfield.bounds[2]];
  const cellSize = heightfield.cellSize;
  const cellHeight = heightfield.cellHeight;
  const areaToColorMap = {};
  for (let z = 0; z < heightfield.height; z++) {
    for (let x = 0; x < heightfield.width; x++) {
      const columnIndex = x + z * heightfield.width;
      let span = heightfield.spans[columnIndex];
      while (span) {
        const worldX = heightfieldBoundsMin[0] + (x + 0.5) * cellSize;
        const worldZ = heightfieldBoundsMin[2] + (z + 0.5) * cellSize;
        const spanHeight = (span.max - span.min) * cellHeight;
        const worldY = heightfieldBoundsMin[1] + (span.min + (span.max - span.min) * 0.5) * cellHeight;
        positions.push(worldX, worldY, worldZ);
        scales.push(cellSize * 0.9, spanHeight, cellSize * 0.9);
        let color = areaToColorMap[span.area];
        if (!color) {
          if (span.area === WALKABLE_AREA) {
            color = [0, 1, 0];
          } else if (span.area === NULL_AREA) {
            color = [1, 0, 0];
          } else {
            areaToColor(_color, span.area);
            color = [_color[0], _color[1], _color[2]];
          }
          areaToColorMap[span.area] = color;
        }
        colors.push(color[0], color[1], color[2]);
        span = span.next || null;
      }
    }
  }
  return [
    {
      type: DebugPrimitiveType.Boxes,
      positions,
      colors,
      scales
    }
  ];
};
var createCompactHeightfieldSolidHelper = (compactHeightfield) => {
  const chf = compactHeightfield;
  let totalQuads = 0;
  for (let y = 0; y < chf.height; y++) {
    for (let x = 0; x < chf.width; x++) {
      const cell = chf.cells[x + y * chf.width];
      totalQuads += cell.count;
    }
  }
  if (totalQuads === 0) {
    return [];
  }
  const positions = [];
  const indices = [];
  const colors = [];
  let indexOffset = 0;
  for (let y = 0; y < chf.height; y++) {
    for (let x = 0; x < chf.width; x++) {
      const fx = chf.bounds[0] + x * chf.cellSize;
      const fz = chf.bounds[2] + y * chf.cellSize;
      const cell = chf.cells[x + y * chf.width];
      for (let i = cell.index; i < cell.index + cell.count; i++) {
        const span = chf.spans[i];
        const area = chf.areas[i];
        areaToColor(_color, area);
        const fy = chf.bounds[1] + (span.y + 1) * chf.cellHeight;
        positions.push(fx, fy, fz);
        colors.push(_color[0], _color[1], _color[2]);
        positions.push(fx, fy, fz + chf.cellSize);
        colors.push(_color[0], _color[1], _color[2]);
        positions.push(fx + chf.cellSize, fy, fz + chf.cellSize);
        colors.push(_color[0], _color[1], _color[2]);
        positions.push(fx + chf.cellSize, fy, fz);
        colors.push(_color[0], _color[1], _color[2]);
        indices.push(indexOffset, indexOffset + 1, indexOffset + 2);
        indices.push(indexOffset, indexOffset + 2, indexOffset + 3);
        indexOffset += 4;
      }
    }
  }
  return [
    {
      type: DebugPrimitiveType.Triangles,
      positions,
      colors,
      indices,
      transparent: true,
      opacity: 0.6,
      doubleSided: true
    }
  ];
};
var createCompactHeightfieldDistancesHelper = (compactHeightfield) => {
  const chf = compactHeightfield;
  if (!chf.distances) {
    return [];
  }
  let maxd = chf.maxDistance;
  if (maxd < 1)
    maxd = 1;
  const dscale = 255 / maxd;
  let totalQuads = 0;
  for (let y = 0; y < chf.height; y++) {
    for (let x = 0; x < chf.width; x++) {
      const cell = chf.cells[x + y * chf.width];
      totalQuads += cell.count;
    }
  }
  if (totalQuads === 0) {
    return [];
  }
  const positions = [];
  const indices = [];
  const colors = [];
  let indexOffset = 0;
  for (let y = 0; y < chf.height; y++) {
    for (let x = 0; x < chf.width; x++) {
      const fx = chf.bounds[0] + x * chf.cellSize;
      const fz = chf.bounds[2] + y * chf.cellSize;
      const cell = chf.cells[x + y * chf.width];
      for (let i = cell.index; i < cell.index + cell.count; i++) {
        const span = chf.spans[i];
        const fy = chf.bounds[1] + (span.y + 1) * chf.cellHeight;
        const cd = Math.min(255, Math.floor(chf.distances[i] * dscale)) / 255;
        positions.push(fx, fy, fz);
        colors.push(cd, cd, cd);
        positions.push(fx, fy, fz + chf.cellSize);
        colors.push(cd, cd, cd);
        positions.push(fx + chf.cellSize, fy, fz + chf.cellSize);
        colors.push(cd, cd, cd);
        positions.push(fx + chf.cellSize, fy, fz);
        colors.push(cd, cd, cd);
        indices.push(indexOffset, indexOffset + 1, indexOffset + 2);
        indices.push(indexOffset, indexOffset + 2, indexOffset + 3);
        indexOffset += 4;
      }
    }
  }
  return [
    {
      type: DebugPrimitiveType.Triangles,
      positions,
      colors,
      indices,
      transparent: true,
      opacity: 0.8,
      doubleSided: true
    }
  ];
};
var createCompactHeightfieldRegionsHelper = (compactHeightfield) => {
  const chf = compactHeightfield;
  let totalQuads = 0;
  for (let y = 0; y < chf.height; y++) {
    for (let x = 0; x < chf.width; x++) {
      const cell = chf.cells[x + y * chf.width];
      totalQuads += cell.count;
    }
  }
  if (totalQuads === 0) {
    return [];
  }
  const positions = [];
  const indices = [];
  const colors = [];
  let indexOffset = 0;
  for (let y = 0; y < chf.height; y++) {
    for (let x = 0; x < chf.width; x++) {
      const fx = chf.bounds[0] + x * chf.cellSize;
      const fz = chf.bounds[2] + y * chf.cellSize;
      const cell = chf.cells[x + y * chf.width];
      for (let i = cell.index; i < cell.index + cell.count; i++) {
        const span = chf.spans[i];
        const fy = chf.bounds[1] + span.y * chf.cellHeight;
        regionToColor(_color, span.region);
        positions.push(fx, fy, fz);
        colors.push(_color[0], _color[1], _color[2]);
        positions.push(fx, fy, fz + chf.cellSize);
        colors.push(_color[0], _color[1], _color[2]);
        positions.push(fx + chf.cellSize, fy, fz + chf.cellSize);
        colors.push(_color[0], _color[1], _color[2]);
        positions.push(fx + chf.cellSize, fy, fz);
        colors.push(_color[0], _color[1], _color[2]);
        indices.push(indexOffset, indexOffset + 1, indexOffset + 2);
        indices.push(indexOffset, indexOffset + 2, indexOffset + 3);
        indexOffset += 4;
      }
    }
  }
  return [
    {
      type: DebugPrimitiveType.Triangles,
      positions,
      colors,
      indices,
      transparent: true,
      opacity: 0.9,
      doubleSided: true
    }
  ];
};
var createRawContoursHelper = (contourSet) => {
  if (!contourSet || contourSet.contours.length === 0) {
    return [];
  }
  const orig = [contourSet.bounds[0], contourSet.bounds[1], contourSet.bounds[2]];
  const cs = contourSet.cellSize;
  const ch = contourSet.cellHeight;
  const linePositions = [];
  const lineColors = [];
  const pointPositions = [];
  const pointColors = [];
  for (let i = 0; i < contourSet.contours.length; ++i) {
    const c = contourSet.contours[i];
    regionToColor(_color, c.reg, 0.8);
    for (let j = 0; j < c.nRawVertices; ++j) {
      const v = c.rawVertices.slice(j * 4, j * 4 + 4);
      const fx = orig[0] + v[0] * cs;
      const fy = orig[1] + (v[1] + 1 + (i & 1)) * ch;
      const fz = orig[2] + v[2] * cs;
      linePositions.push(fx, fy, fz);
      lineColors.push(_color[0], _color[1], _color[2]);
      if (j > 0) {
        linePositions.push(fx, fy, fz);
        lineColors.push(_color[0], _color[1], _color[2]);
      }
    }
    if (c.nRawVertices > 0) {
      const v = c.rawVertices.slice(0, 4);
      const fx = orig[0] + v[0] * cs;
      const fy = orig[1] + (v[1] + 1 + (i & 1)) * ch;
      const fz = orig[2] + v[2] * cs;
      linePositions.push(fx, fy, fz);
      lineColors.push(_color[0], _color[1], _color[2]);
    }
  }
  for (let i = 0; i < contourSet.contours.length; ++i) {
    const c = contourSet.contours[i];
    regionToColor(_color, c.reg, 0.8);
    const darkenedColor = [_color[0] * 0.5, _color[1] * 0.5, _color[2] * 0.5];
    for (let j = 0; j < c.nRawVertices; ++j) {
      const v = c.rawVertices.slice(j * 4, j * 4 + 4);
      let off = 0;
      let colv = darkenedColor;
      if (v[3] & 65536) {
        colv = [1, 1, 1];
        off = ch * 2;
      }
      const fx = orig[0] + v[0] * cs;
      const fy = orig[1] + (v[1] + 1 + (i & 1)) * ch + off;
      const fz = orig[2] + v[2] * cs;
      pointPositions.push(fx, fy, fz);
      pointColors.push(colv[0], colv[1], colv[2]);
    }
  }
  const primitives = [];
  if (linePositions.length > 0) {
    primitives.push({
      type: DebugPrimitiveType.Lines,
      positions: linePositions,
      colors: lineColors,
      transparent: true,
      opacity: 0.8,
      lineWidth: 2
    });
  }
  if (pointPositions.length > 0) {
    primitives.push({
      type: DebugPrimitiveType.Points,
      positions: pointPositions,
      colors: pointColors,
      size: 0.01,
      transparent: true
    });
  }
  return primitives;
};
var createSimplifiedContoursHelper = (contourSet) => {
  if (!contourSet || contourSet.contours.length === 0) {
    return [];
  }
  const orig = [contourSet.bounds[0], contourSet.bounds[1], contourSet.bounds[2]];
  const cs = contourSet.cellSize;
  const ch = contourSet.cellHeight;
  const linePositions = [];
  const lineColors = [];
  const pointPositions = [];
  const pointColors = [];
  for (let i = 0; i < contourSet.contours.length; ++i) {
    const c = contourSet.contours[i];
    if (c.nVertices === 0)
      continue;
    regionToColor(_color, c.reg, 0.8);
    const baseColor = [_color[0], _color[1], _color[2]];
    const whiteColor = [1, 1, 1];
    const f = 128 / 255;
    const borderColor = [
      baseColor[0] * (1 - f) + whiteColor[0] * f,
      baseColor[1] * (1 - f) + whiteColor[1] * f,
      baseColor[2] * (1 - f) + whiteColor[2] * f
    ];
    for (let j = 0, k = c.nVertices - 1; j < c.nVertices; k = j++) {
      const va = c.vertices.slice(k * 4, k * 4 + 4);
      const vb = c.vertices.slice(j * 4, j * 4 + 4);
      const isAreaBorder = (va[3] & 131072) !== 0;
      const col = isAreaBorder ? borderColor : baseColor;
      const fx1 = orig[0] + va[0] * cs;
      const fy1 = orig[1] + (va[1] + 1 + (i & 1)) * ch;
      const fz1 = orig[2] + va[2] * cs;
      const fx2 = orig[0] + vb[0] * cs;
      const fy2 = orig[1] + (vb[1] + 1 + (i & 1)) * ch;
      const fz2 = orig[2] + vb[2] * cs;
      linePositions.push(fx1, fy1, fz1);
      lineColors.push(col[0], col[1], col[2]);
      linePositions.push(fx2, fy2, fz2);
      lineColors.push(col[0], col[1], col[2]);
    }
  }
  for (let i = 0; i < contourSet.contours.length; ++i) {
    const c = contourSet.contours[i];
    regionToColor(_color, c.reg, 0.8);
    const darkenedColor = [_color[0] * 0.5, _color[1] * 0.5, _color[2] * 0.5];
    for (let j = 0; j < c.nVertices; ++j) {
      const v = c.vertices.slice(j * 4, j * 4 + 4);
      let off = 0;
      let colv = darkenedColor;
      if (v[3] & 65536) {
        colv = [1, 1, 1];
        off = ch * 2;
      }
      const fx = orig[0] + v[0] * cs;
      const fy = orig[1] + (v[1] + 1 + (i & 1)) * ch + off;
      const fz = orig[2] + v[2] * cs;
      pointPositions.push(fx, fy, fz);
      pointColors.push(colv[0], colv[1], colv[2]);
    }
  }
  const primitives = [];
  if (linePositions.length > 0) {
    primitives.push({
      type: DebugPrimitiveType.Lines,
      positions: linePositions,
      colors: lineColors,
      transparent: true,
      opacity: 0.9,
      lineWidth: 2.5
    });
  }
  if (pointPositions.length > 0) {
    primitives.push({
      type: DebugPrimitiveType.Points,
      positions: pointPositions,
      colors: pointColors,
      size: 0.01,
      transparent: true
    });
  }
  return primitives;
};
var createPolyMeshHelper = (polyMesh) => {
  if (!polyMesh || polyMesh.nPolys === 0) {
    return [];
  }
  const nvp = polyMesh.maxVerticesPerPoly;
  const cs = polyMesh.cellSize;
  const ch = polyMesh.cellHeight;
  const orig = [polyMesh.bounds[0], polyMesh.bounds[1], polyMesh.bounds[2]];
  const triPositions = [];
  const triColors = [];
  const triIndices = [];
  const edgeLinePositions = [];
  const edgeLineColors = [];
  const vertexPositions = [];
  const vertexColors = [];
  let triVertexIndex = 0;
  for (let i = 0; i < polyMesh.nPolys; i++) {
    const polyBase = i * nvp;
    const area = polyMesh.areas[i];
    areaToColor(_color, area);
    for (let j = 2; j < nvp; j++) {
      const v0 = polyMesh.polys[polyBase + 0];
      const v1 = polyMesh.polys[polyBase + j - 1];
      const v2 = polyMesh.polys[polyBase + j];
      if (v2 === MESH_NULL_IDX)
        break;
      const vertices = [v0, v1, v2];
      for (let k = 0; k < 3; k++) {
        const vertIndex = vertices[k] * 3;
        const x = orig[0] + polyMesh.vertices[vertIndex] * cs;
        const y = orig[1] + (polyMesh.vertices[vertIndex + 1] + 1) * ch;
        const z = orig[2] + polyMesh.vertices[vertIndex + 2] * cs;
        triPositions.push(x, y, z);
        triColors.push(_color[0], _color[1], _color[2]);
      }
      triIndices.push(triVertexIndex, triVertexIndex + 1, triVertexIndex + 2);
      triVertexIndex += 3;
    }
  }
  const edgeColor = [0, 48 / 255, 64 / 255];
  for (let i = 0; i < polyMesh.nPolys; i++) {
    const polyBase = i * nvp;
    for (let j = 0; j < nvp; j++) {
      const v0 = polyMesh.polys[polyBase + j];
      if (v0 === MESH_NULL_IDX)
        break;
      const nj = j + 1 >= nvp || polyMesh.polys[polyBase + j + 1] === MESH_NULL_IDX ? 0 : j + 1;
      const v1 = polyMesh.polys[polyBase + nj];
      const vertices = [v0, v1];
      for (let k = 0; k < 2; k++) {
        const vertIndex = vertices[k] * 3;
        const x = orig[0] + polyMesh.vertices[vertIndex] * cs;
        const y = orig[1] + (polyMesh.vertices[vertIndex + 1] + 1) * ch + 0.01;
        const z = orig[2] + polyMesh.vertices[vertIndex + 2] * cs;
        edgeLinePositions.push(x, y, z);
        edgeLineColors.push(edgeColor[0], edgeColor[1], edgeColor[2]);
      }
    }
  }
  const vertexColor = [1, 1, 1];
  for (let i = 0; i < polyMesh.nVertices; i++) {
    const vertIndex = i * 3;
    const x = orig[0] + polyMesh.vertices[vertIndex] * cs;
    const y = orig[1] + (polyMesh.vertices[vertIndex + 1] + 1) * ch + 0.01;
    const z = orig[2] + polyMesh.vertices[vertIndex + 2] * cs;
    vertexPositions.push(x, y, z);
    vertexColors.push(vertexColor[0], vertexColor[1], vertexColor[2]);
  }
  const primitives = [];
  if (triPositions.length > 0) {
    primitives.push({
      type: DebugPrimitiveType.Triangles,
      positions: triPositions,
      colors: triColors,
      indices: triIndices,
      transparent: false,
      opacity: 1,
      doubleSided: true
    });
  }
  if (edgeLinePositions.length > 0) {
    primitives.push({
      type: DebugPrimitiveType.Lines,
      positions: edgeLinePositions,
      colors: edgeLineColors,
      transparent: true,
      opacity: 0.5,
      lineWidth: 1.5
    });
  }
  if (vertexPositions.length > 0) {
    primitives.push({
      type: DebugPrimitiveType.Points,
      positions: vertexPositions,
      colors: vertexColors,
      size: 0.025,
      transparent: true
    });
  }
  return primitives;
};
var createPolyMeshDetailHelper = (polyMeshDetail) => {
  if (!polyMeshDetail || polyMeshDetail.nMeshes === 0) {
    return [];
  }
  const primitives = [];
  const edgeColor = [0, 0, 0];
  const vertexColor = [1, 1, 1];
  const submeshToColor = (out, submeshIndex) => {
    const hash = submeshIndex * 137.5;
    const hue = hash % 360;
    hslToRgb(out, hue, 0.7, 0.6);
    out[0] *= 0.3;
    out[1] *= 0.3;
    out[2] *= 0.3;
    return out;
  };
  const triPositions = [];
  const triColors = [];
  const triIndices = [];
  let triVertexIndex = 0;
  for (let i = 0; i < polyMeshDetail.nMeshes; ++i) {
    const m = i * 4;
    const bverts = polyMeshDetail.meshes[m + 0];
    const btris = polyMeshDetail.meshes[m + 2];
    const ntris = polyMeshDetail.meshes[m + 3];
    const verts = bverts * 3;
    const tris = btris * 4;
    submeshToColor(_color, i);
    for (let j = 0; j < ntris; ++j) {
      const triBase = tris + j * 4;
      const t0 = polyMeshDetail.triangles[triBase + 0];
      const t1 = polyMeshDetail.triangles[triBase + 1];
      const t2 = polyMeshDetail.triangles[triBase + 2];
      const v0Base = verts + t0 * 3;
      const v1Base = verts + t1 * 3;
      const v2Base = verts + t2 * 3;
      triPositions.push(polyMeshDetail.vertices[v0Base], polyMeshDetail.vertices[v0Base + 1], polyMeshDetail.vertices[v0Base + 2], polyMeshDetail.vertices[v1Base], polyMeshDetail.vertices[v1Base + 1], polyMeshDetail.vertices[v1Base + 2], polyMeshDetail.vertices[v2Base], polyMeshDetail.vertices[v2Base + 1], polyMeshDetail.vertices[v2Base + 2]);
      for (let k = 0; k < 3; k++) {
        triColors.push(_color[0], _color[1], _color[2]);
      }
      triIndices.push(triVertexIndex, triVertexIndex + 1, triVertexIndex + 2);
      triVertexIndex += 3;
    }
  }
  if (triPositions.length > 0) {
    primitives.push({
      type: DebugPrimitiveType.Triangles,
      positions: triPositions,
      colors: triColors,
      indices: triIndices,
      transparent: false,
      opacity: 1
    });
  }
  const internalLinePositions = [];
  const internalLineColors = [];
  for (let i = 0; i < polyMeshDetail.nMeshes; ++i) {
    const m = i * 4;
    const bverts = polyMeshDetail.meshes[m + 0];
    const btris = polyMeshDetail.meshes[m + 2];
    const ntris = polyMeshDetail.meshes[m + 3];
    const verts = bverts * 3;
    const tris = btris * 4;
    for (let j = 0; j < ntris; ++j) {
      const t = tris + j * 4;
      const triVertices = [
        polyMeshDetail.triangles[t + 0],
        polyMeshDetail.triangles[t + 1],
        polyMeshDetail.triangles[t + 2]
      ];
      for (let k = 0, kp = 2; k < 3; kp = k++) {
        const ef = polyMeshDetail.triangles[t + 3] >> kp * 2 & 3;
        if (ef === 0) {
          const tkp = triVertices[kp];
          const tk = triVertices[k];
          if (tkp < tk) {
            const vkpBase = verts + tkp * 3;
            const vkBase = verts + tk * 3;
            internalLinePositions.push(polyMeshDetail.vertices[vkpBase], polyMeshDetail.vertices[vkpBase + 1], polyMeshDetail.vertices[vkpBase + 2], polyMeshDetail.vertices[vkBase], polyMeshDetail.vertices[vkBase + 1], polyMeshDetail.vertices[vkBase + 2]);
            for (let l = 0; l < 2; l++) {
              internalLineColors.push(edgeColor[0], edgeColor[1], edgeColor[2]);
            }
          }
        }
      }
    }
  }
  if (internalLinePositions.length > 0) {
    primitives.push({
      type: DebugPrimitiveType.Lines,
      positions: internalLinePositions,
      colors: internalLineColors,
      transparent: true,
      opacity: 0.4,
      lineWidth: 1
    });
  }
  const externalLinePositions = [];
  const externalLineColors = [];
  for (let i = 0; i < polyMeshDetail.nMeshes; ++i) {
    const m = i * 4;
    const bverts = polyMeshDetail.meshes[m + 0];
    const btris = polyMeshDetail.meshes[m + 2];
    const ntris = polyMeshDetail.meshes[m + 3];
    const verts = bverts * 3;
    const tris = btris * 4;
    for (let j = 0; j < ntris; ++j) {
      const t = tris + j * 4;
      const triVertices = [
        polyMeshDetail.triangles[t + 0],
        polyMeshDetail.triangles[t + 1],
        polyMeshDetail.triangles[t + 2]
      ];
      for (let k = 0, kp = 2; k < 3; kp = k++) {
        const ef = polyMeshDetail.triangles[t + 3] >> kp * 2 & 3;
        if (ef !== 0) {
          const tkp = triVertices[kp];
          const tk = triVertices[k];
          const vkpBase = verts + tkp * 3;
          const vkBase = verts + tk * 3;
          externalLinePositions.push(polyMeshDetail.vertices[vkpBase], polyMeshDetail.vertices[vkpBase + 1], polyMeshDetail.vertices[vkpBase + 2], polyMeshDetail.vertices[vkBase], polyMeshDetail.vertices[vkBase + 1], polyMeshDetail.vertices[vkBase + 2]);
          for (let l = 0; l < 2; l++) {
            externalLineColors.push(edgeColor[0], edgeColor[1], edgeColor[2]);
          }
        }
      }
    }
  }
  if (externalLinePositions.length > 0) {
    primitives.push({
      type: DebugPrimitiveType.Lines,
      positions: externalLinePositions,
      colors: externalLineColors,
      transparent: true,
      opacity: 0.8,
      lineWidth: 10
    });
  }
  const vertexPositions = [];
  const vertexColors = [];
  for (let i = 0; i < polyMeshDetail.nMeshes; ++i) {
    const m = i * 4;
    const bverts = polyMeshDetail.meshes[m];
    const nverts = polyMeshDetail.meshes[m + 1];
    const verts = bverts * 3;
    for (let j = 0; j < nverts; ++j) {
      const vBase = verts + j * 3;
      vertexPositions.push(polyMeshDetail.vertices[vBase], polyMeshDetail.vertices[vBase + 1], polyMeshDetail.vertices[vBase + 2]);
      vertexColors.push(vertexColor[0], vertexColor[1], vertexColor[2]);
    }
  }
  if (vertexPositions.length > 0) {
    primitives.push({
      type: DebugPrimitiveType.Points,
      positions: vertexPositions,
      colors: vertexColors,
      size: 0.025
    });
  }
  return primitives;
};
var createNavMeshHelper = (navMesh) => {
  const primitives = [];
  const triPositions = [];
  const triColors = [];
  const triIndices = [];
  let triVertexIndex = 0;
  const interPolyLinePositions = [];
  const interPolyLineColors = [];
  const outerPolyLinePositions = [];
  const outerPolyLineColors = [];
  const vertexPositions = [];
  const vertexColors = [];
  for (const tileId in navMesh.tiles) {
    const tile = navMesh.tiles[tileId];
    if (!tile)
      continue;
    for (let polyId = 0; polyId < tile.polys.length; polyId++) {
      const poly = tile.polys[polyId];
      const polyDetail = tile.detailMeshes[polyId];
      if (!polyDetail)
        continue;
      areaToColor(_color, poly.area, 0.4);
      const col = [_color[0], _color[1], _color[2]];
      for (let j = 0; j < polyDetail.trianglesCount; j++) {
        const triBase = (polyDetail.trianglesBase + j) * 4;
        const t0 = tile.detailTriangles[triBase];
        const t1 = tile.detailTriangles[triBase + 1];
        const t2 = tile.detailTriangles[triBase + 2];
        for (let k = 0; k < 3; k++) {
          const vertIndex = k === 0 ? t0 : k === 1 ? t1 : t2;
          let vx;
          let vy;
          let vz;
          if (vertIndex < poly.vertices.length) {
            const polyVertIndex = poly.vertices[vertIndex];
            const vBase = polyVertIndex * 3;
            vx = tile.vertices[vBase];
            vy = tile.vertices[vBase + 1];
            vz = tile.vertices[vBase + 2];
          } else {
            const detailVertIndex = (polyDetail.verticesBase + vertIndex - poly.vertices.length) * 3;
            vx = tile.detailVertices[detailVertIndex];
            vy = tile.detailVertices[detailVertIndex + 1];
            vz = tile.detailVertices[detailVertIndex + 2];
          }
          triPositions.push(vx, vy, vz);
          triColors.push(...col);
        }
        triIndices.push(triVertexIndex, triVertexIndex + 1, triVertexIndex + 2);
        triVertexIndex += 3;
      }
    }
    const innerColor = [0.2, 0.2, 0.2];
    const outerColor = [0.6, 0.6, 1];
    for (let polyId = 0; polyId < tile.polys.length; polyId++) {
      const poly = tile.polys[polyId];
      for (let j = 0; j < poly.vertices.length; j++) {
        const nj = (j + 1) % poly.vertices.length;
        const nei = poly.neis[j];
        const isBoundary = (nei & POLY_NEIS_FLAG_EXT_LINK) !== 0;
        const polyVertIndex1 = poly.vertices[j];
        const polyVertIndex2 = poly.vertices[nj];
        const v1Base = polyVertIndex1 * 3;
        const v2Base = polyVertIndex2 * 3;
        const v1x = tile.vertices[v1Base];
        const v1y = tile.vertices[v1Base + 1] + 0.01;
        const v1z = tile.vertices[v1Base + 2];
        const v2x = tile.vertices[v2Base];
        const v2y = tile.vertices[v2Base + 1] + 0.01;
        const v2z = tile.vertices[v2Base + 2];
        if (isBoundary) {
          outerPolyLinePositions.push(v1x, v1y, v1z);
          outerPolyLineColors.push(outerColor[0], outerColor[1], outerColor[2]);
          outerPolyLinePositions.push(v2x, v2y, v2z);
          outerPolyLineColors.push(outerColor[0], outerColor[1], outerColor[2]);
        } else {
          interPolyLinePositions.push(v1x, v1y, v1z);
          interPolyLineColors.push(innerColor[0], innerColor[1], innerColor[2]);
          interPolyLinePositions.push(v2x, v2y, v2z);
          interPolyLineColors.push(innerColor[0], innerColor[1], innerColor[2]);
        }
      }
    }
    const vertexColor = [1, 1, 1];
    for (let i = 0; i < tile.vertices.length; i += 3) {
      const worldX = tile.vertices[i];
      const worldY = tile.vertices[i + 1];
      const worldZ = tile.vertices[i + 2];
      vertexPositions.push(worldX, worldY, worldZ);
      vertexColors.push(vertexColor[0], vertexColor[1], vertexColor[2]);
    }
  }
  if (triPositions.length > 0) {
    primitives.push({
      type: DebugPrimitiveType.Triangles,
      positions: triPositions,
      colors: triColors,
      indices: triIndices,
      transparent: true,
      opacity: 0.8,
      doubleSided: true
    });
  }
  if (interPolyLinePositions.length > 0) {
    primitives.push({
      type: DebugPrimitiveType.Lines,
      positions: interPolyLinePositions,
      colors: interPolyLineColors,
      transparent: true,
      opacity: 0.3,
      lineWidth: 1.5
    });
  }
  if (outerPolyLinePositions.length > 0) {
    primitives.push({
      type: DebugPrimitiveType.Lines,
      positions: outerPolyLinePositions,
      colors: outerPolyLineColors,
      transparent: true,
      opacity: 0.9,
      lineWidth: 2.5
    });
  }
  if (vertexPositions.length > 0) {
    primitives.push({
      type: DebugPrimitiveType.Points,
      positions: vertexPositions,
      colors: vertexColors,
      size: 0.025
    });
  }
  return primitives;
};
var createNavMeshTileHelper = (tile) => {
  const primitives = [];
  const triPositions = [];
  const triColors = [];
  const triIndices = [];
  let triVertexIndex = 0;
  const interPolyLinePositions = [];
  const interPolyLineColors = [];
  const outerPolyLinePositions = [];
  const outerPolyLineColors = [];
  const vertexPositions = [];
  const vertexColors = [];
  for (let polyId = 0; polyId < tile.polys.length; polyId++) {
    const poly = tile.polys[polyId];
    const polyDetail = tile.detailMeshes[polyId];
    if (!polyDetail)
      continue;
    areaToColor(_color, poly.area, 0.4);
    const col = [_color[0], _color[1], _color[2]];
    for (let j = 0; j < polyDetail.trianglesCount; j++) {
      const triBase = (polyDetail.trianglesBase + j) * 4;
      const t0 = tile.detailTriangles[triBase];
      const t1 = tile.detailTriangles[triBase + 1];
      const t2 = tile.detailTriangles[triBase + 2];
      for (let k = 0; k < 3; k++) {
        const vertIndex = k === 0 ? t0 : k === 1 ? t1 : t2;
        let vx;
        let vy;
        let vz;
        if (vertIndex < poly.vertices.length) {
          const polyVertIndex = poly.vertices[vertIndex];
          const vBase = polyVertIndex * 3;
          vx = tile.vertices[vBase];
          vy = tile.vertices[vBase + 1];
          vz = tile.vertices[vBase + 2];
        } else {
          const detailVertIndex = (polyDetail.verticesBase + vertIndex - poly.vertices.length) * 3;
          vx = tile.detailVertices[detailVertIndex];
          vy = tile.detailVertices[detailVertIndex + 1];
          vz = tile.detailVertices[detailVertIndex + 2];
        }
        triPositions.push(vx, vy, vz);
        triColors.push(...col);
      }
      triIndices.push(triVertexIndex, triVertexIndex + 1, triVertexIndex + 2);
      triVertexIndex += 3;
    }
  }
  const innerColor = [0.2, 0.2, 0.2];
  const outerColor = [0.6, 0.6, 1];
  for (let polyId = 0; polyId < tile.polys.length; polyId++) {
    const poly = tile.polys[polyId];
    for (let j = 0; j < poly.vertices.length; j++) {
      const nj = (j + 1) % poly.vertices.length;
      const nei = poly.neis[j];
      const isBoundary = (nei & POLY_NEIS_FLAG_EXT_LINK) !== 0;
      const polyVertIndex1 = poly.vertices[j];
      const polyVertIndex2 = poly.vertices[nj];
      const v1Base = polyVertIndex1 * 3;
      const v2Base = polyVertIndex2 * 3;
      const v1x = tile.vertices[v1Base];
      const v1y = tile.vertices[v1Base + 1] + 0.01;
      const v1z = tile.vertices[v1Base + 2];
      const v2x = tile.vertices[v2Base];
      const v2y = tile.vertices[v2Base + 1] + 0.01;
      const v2z = tile.vertices[v2Base + 2];
      if (isBoundary) {
        outerPolyLinePositions.push(v1x, v1y, v1z);
        outerPolyLineColors.push(outerColor[0], outerColor[1], outerColor[2]);
        outerPolyLinePositions.push(v2x, v2y, v2z);
        outerPolyLineColors.push(outerColor[0], outerColor[1], outerColor[2]);
      } else {
        interPolyLinePositions.push(v1x, v1y, v1z);
        interPolyLineColors.push(innerColor[0], innerColor[1], innerColor[2]);
        interPolyLinePositions.push(v2x, v2y, v2z);
        interPolyLineColors.push(innerColor[0], innerColor[1], innerColor[2]);
      }
    }
  }
  const vertexColor = [1, 1, 1];
  for (let i = 0; i < tile.vertices.length; i += 3) {
    const worldX = tile.vertices[i];
    const worldY = tile.vertices[i + 1];
    const worldZ = tile.vertices[i + 2];
    vertexPositions.push(worldX, worldY, worldZ);
    vertexColors.push(vertexColor[0], vertexColor[1], vertexColor[2]);
  }
  if (triPositions.length > 0) {
    primitives.push({
      type: DebugPrimitiveType.Triangles,
      positions: triPositions,
      colors: triColors,
      indices: triIndices,
      transparent: true,
      opacity: 0.8,
      doubleSided: true
    });
  }
  if (interPolyLinePositions.length > 0) {
    primitives.push({
      type: DebugPrimitiveType.Lines,
      positions: interPolyLinePositions,
      colors: interPolyLineColors,
      transparent: true,
      opacity: 0.3,
      lineWidth: 1.5
    });
  }
  if (outerPolyLinePositions.length > 0) {
    primitives.push({
      type: DebugPrimitiveType.Lines,
      positions: outerPolyLinePositions,
      colors: outerPolyLineColors,
      transparent: true,
      opacity: 0.9,
      lineWidth: 2.5
    });
  }
  if (vertexPositions.length > 0) {
    primitives.push({
      type: DebugPrimitiveType.Points,
      positions: vertexPositions,
      colors: vertexColors,
      size: 0.025
    });
  }
  return primitives;
};
var createNavMeshPolyHelper = (navMesh, nodeRef, color = [0, 0.75, 1]) => {
  const primitives = [];
  const { tileId, polyIndex } = getNodeByRef(navMesh, nodeRef);
  const tile = navMesh.tiles[tileId];
  if (!tile || !tile.polys[polyIndex]) {
    return primitives;
  }
  const poly = tile.polys[polyIndex];
  const detailMesh = tile.detailMeshes?.[polyIndex];
  if (!detailMesh) {
    const triPositions2 = [];
    const triColors2 = [];
    const triIndices2 = [];
    if (poly.vertices.length >= 3) {
      const baseColor2 = [color[0] * 0.25, color[1] * 0.25, color[2] * 0.25];
      for (let i = 2; i < poly.vertices.length; i++) {
        const v0Index = poly.vertices[0] * 3;
        const v1Index = poly.vertices[i - 1] * 3;
        const v2Index = poly.vertices[i] * 3;
        triPositions2.push(tile.vertices[v0Index], tile.vertices[v0Index + 1], tile.vertices[v0Index + 2]);
        triPositions2.push(tile.vertices[v1Index], tile.vertices[v1Index + 1], tile.vertices[v1Index + 2]);
        triPositions2.push(tile.vertices[v2Index], tile.vertices[v2Index + 1], tile.vertices[v2Index + 2]);
        for (let j = 0; j < 3; j++) {
          triColors2.push(baseColor2[0], baseColor2[1], baseColor2[2]);
        }
        const baseIndex = (i - 2) * 3;
        triIndices2.push(baseIndex, baseIndex + 1, baseIndex + 2);
      }
    }
    if (triPositions2.length > 0) {
      primitives.push({
        type: DebugPrimitiveType.Triangles,
        positions: triPositions2,
        colors: triColors2,
        indices: triIndices2,
        transparent: true,
        opacity: 0.6,
        doubleSided: true
      });
    }
    return primitives;
  }
  const triPositions = [];
  const triColors = [];
  const triIndices = [];
  const baseColor = [color[0] * 0.25, color[1] * 0.25, color[2] * 0.25];
  for (let i = 0; i < detailMesh.trianglesCount; ++i) {
    const t = (detailMesh.trianglesBase + i) * 4;
    const detailTriangles = tile.detailTriangles;
    for (let j = 0; j < 3; ++j) {
      const vertIndex = detailTriangles[t + j];
      if (vertIndex < poly.vertices.length) {
        const polyVertIndex = poly.vertices[vertIndex] * 3;
        triPositions.push(tile.vertices[polyVertIndex], tile.vertices[polyVertIndex + 1], tile.vertices[polyVertIndex + 2]);
      } else {
        const detailVertIndex = (detailMesh.verticesBase + vertIndex - poly.vertices.length) * 3;
        triPositions.push(tile.detailVertices[detailVertIndex], tile.detailVertices[detailVertIndex + 1], tile.detailVertices[detailVertIndex + 2]);
      }
      triColors.push(baseColor[0], baseColor[1], baseColor[2]);
    }
    const baseIndex = i * 3;
    triIndices.push(baseIndex, baseIndex + 1, baseIndex + 2);
  }
  if (triPositions.length > 0) {
    primitives.push({
      type: DebugPrimitiveType.Triangles,
      positions: triPositions,
      colors: triColors,
      indices: triIndices,
      transparent: true,
      opacity: 0.6,
      doubleSided: true
    });
  }
  return primitives;
};
var createNavMeshTileBvTreeHelper = (navMeshTile) => {
  const primitives = [];
  if (navMeshTile.bvTree.nodes.length === 0) {
    return primitives;
  }
  const linePositions = [];
  const lineColors = [];
  const nodeColor = [1, 1, 1];
  const cs = 1 / navMeshTile.bvTree.quantFactor;
  for (let i = 0; i < navMeshTile.bvTree.nodes.length; i++) {
    const node = navMeshTile.bvTree.nodes[i];
    if (node.i < 0)
      continue;
    const minX = navMeshTile.bounds[0] + node.bounds[0] * cs;
    const minY = navMeshTile.bounds[1] + node.bounds[1] * cs;
    const minZ = navMeshTile.bounds[2] + node.bounds[2] * cs;
    const maxX = navMeshTile.bounds[0] + node.bounds[3] * cs;
    const maxY = navMeshTile.bounds[1] + node.bounds[4] * cs;
    const maxZ = navMeshTile.bounds[2] + node.bounds[5] * cs;
    linePositions.push(minX, minY, minZ, maxX, minY, minZ);
    linePositions.push(maxX, minY, minZ, maxX, minY, maxZ);
    linePositions.push(maxX, minY, maxZ, minX, minY, maxZ);
    linePositions.push(minX, minY, maxZ, minX, minY, minZ);
    linePositions.push(minX, maxY, minZ, maxX, maxY, minZ);
    linePositions.push(maxX, maxY, minZ, maxX, maxY, maxZ);
    linePositions.push(maxX, maxY, maxZ, minX, maxY, maxZ);
    linePositions.push(minX, maxY, maxZ, minX, maxY, minZ);
    linePositions.push(minX, minY, minZ, minX, maxY, minZ);
    linePositions.push(maxX, minY, minZ, maxX, maxY, minZ);
    linePositions.push(maxX, minY, maxZ, maxX, maxY, maxZ);
    linePositions.push(minX, minY, maxZ, minX, maxY, maxZ);
    for (let j = 0; j < 24; j++) {
      lineColors.push(nodeColor[0], nodeColor[1], nodeColor[2]);
    }
  }
  if (linePositions.length > 0) {
    primitives.push({
      type: DebugPrimitiveType.Lines,
      positions: linePositions,
      colors: lineColors,
      transparent: true,
      opacity: 0.5,
      lineWidth: 1
    });
  }
  return primitives;
};
var createNavMeshBvTreeHelper = (navMesh) => {
  const primitives = [];
  for (const tileId in navMesh.tiles) {
    const tile = navMesh.tiles[tileId];
    if (!tile)
      continue;
    const tilePrimitives = createNavMeshTileBvTreeHelper(tile);
    primitives.push(...tilePrimitives);
  }
  return primitives;
};
var _createNavMeshLinksHelper_sourceCenter = vec3_exports.create();
var _createNavMeshLinksHelper_targetCenter = vec3_exports.create();
var _createNavMeshLinksHelper_edgeStart = vec3_exports.create();
var _createNavMeshLinksHelper_edgeEnd = vec3_exports.create();
var _createNavMeshLinksHelper_edgeMidpoint = vec3_exports.create();
var _createNavMeshLinksHelper_sourcePoint = vec3_exports.create();
var _createNavMeshLinksHelper_targetPoint = vec3_exports.create();
var createNavMeshLinksHelper = (navMesh) => {
  const primitives = [];
  const linePositions = [];
  const lineColors = [];
  const linkColor = [1, 1, 0];
  const lerp4 = (start2, end2, t) => start2 + (end2 - start2) * t;
  const getPolyCenter = (out, tile, poly) => {
    let centerX = 0;
    let centerY = 0;
    let centerZ = 0;
    const nv = poly.vertices.length;
    for (let i = 0; i < nv; i++) {
      const vertIndex = poly.vertices[i] * 3;
      centerX += tile.vertices[vertIndex];
      centerY += tile.vertices[vertIndex + 1];
      centerZ += tile.vertices[vertIndex + 2];
    }
    out[0] = centerX / nv;
    out[1] = centerY / nv;
    out[2] = centerZ / nv;
    return out;
  };
  for (const link of navMesh.links) {
    if (!link.allocated)
      continue;
    const { tileId: sourceTileId, polyIndex: sourcePolyId } = navMesh.nodes[link.fromNodeIndex];
    const sourceTile = navMesh.tiles[sourceTileId];
    const sourcePoly = sourceTile?.polys[sourcePolyId];
    const { tileId: targetTileId, polyIndex: targetPolyId } = navMesh.nodes[link.toNodeIndex];
    const targetTile = navMesh.tiles[targetTileId];
    const targetPoly = targetTile?.polys[targetPolyId];
    if (!sourceTile || !sourcePoly || !targetTile || !targetPoly) {
      continue;
    }
    const sourceCenter = getPolyCenter(_createNavMeshLinksHelper_sourceCenter, sourceTile, sourcePoly);
    const targetCenter = getPolyCenter(_createNavMeshLinksHelper_targetCenter, targetTile, targetPoly);
    const edgeIndex = link.edge;
    const nextEdgeIndex = (edgeIndex + 1) % sourcePoly.vertices.length;
    const v0Index = sourcePoly.vertices[edgeIndex] * 3;
    const v1Index = sourcePoly.vertices[nextEdgeIndex] * 3;
    const edgeStart = vec3_exports.fromBuffer(_createNavMeshLinksHelper_edgeStart, sourceTile.vertices, v0Index);
    const edgeEnd = vec3_exports.fromBuffer(_createNavMeshLinksHelper_edgeEnd, sourceTile.vertices, v1Index);
    const edgeMidpoint = vec3_exports.add(_createNavMeshLinksHelper_edgeMidpoint, edgeStart, edgeEnd);
    vec3_exports.scale(edgeMidpoint, edgeMidpoint, 0.5);
    const inwardFactor = 0.1;
    const sourcePoint = vec3_exports.lerp(_createNavMeshLinksHelper_sourcePoint, edgeMidpoint, sourceCenter, inwardFactor);
    sourcePoint[1] += 0.05;
    const targetPoint = vec3_exports.copy(_createNavMeshLinksHelper_targetPoint, targetCenter);
    targetPoint[1] += 0.05;
    const numSegments = 12;
    const arcHeight = 0.3;
    for (let i = 0; i < numSegments; i++) {
      const t0 = i / numSegments;
      const t1 = (i + 1) / numSegments;
      const x0 = lerp4(sourcePoint[0], targetPoint[0], t0);
      const y0 = lerp4(sourcePoint[1], targetPoint[1], t0) + Math.sin(t0 * Math.PI) * arcHeight;
      const z0 = lerp4(sourcePoint[2], targetPoint[2], t0);
      const x1 = lerp4(sourcePoint[0], targetPoint[0], t1);
      const y1 = lerp4(sourcePoint[1], targetPoint[1], t1) + Math.sin(t1 * Math.PI) * arcHeight;
      const z1 = lerp4(sourcePoint[2], targetPoint[2], t1);
      linePositions.push(x0, y0, z0, x1, y1, z1);
      lineColors.push(linkColor[0], linkColor[1], linkColor[2]);
      lineColors.push(linkColor[0], linkColor[1], linkColor[2]);
    }
    const arrowT = 0.85;
    const arrowX = lerp4(sourcePoint[0], targetPoint[0], arrowT);
    const arrowY = lerp4(sourcePoint[1], targetPoint[1], arrowT) + Math.sin(arrowT * Math.PI) * arcHeight;
    const arrowZ = lerp4(sourcePoint[2], targetPoint[2], arrowT);
    const nextT = 0.95;
    const nextX = lerp4(sourcePoint[0], targetPoint[0], nextT);
    const nextY = lerp4(sourcePoint[1], targetPoint[1], nextT) + Math.sin(nextT * Math.PI) * arcHeight;
    const nextZ = lerp4(sourcePoint[2], targetPoint[2], nextT);
    const dirX = nextX - arrowX;
    const dirY = nextY - arrowY;
    const dirZ = nextZ - arrowZ;
    const len3 = Math.sqrt(dirX * dirX + dirY * dirY + dirZ * dirZ) || 1;
    const nx = dirX / len3;
    const ny = dirY / len3;
    const nz = dirZ / len3;
    const arrowLength = 0.15;
    const arrowWidth = 0.08;
    const perpX = -nz;
    const perpZ = nx;
    linePositions.push(arrowX, arrowY, arrowZ, arrowX - nx * arrowLength + perpX * arrowWidth, arrowY - ny * arrowLength, arrowZ - nz * arrowLength + perpZ * arrowWidth);
    linePositions.push(arrowX, arrowY, arrowZ, arrowX - nx * arrowLength - perpX * arrowWidth, arrowY - ny * arrowLength, arrowZ - nz * arrowLength - perpZ * arrowWidth);
    for (let k = 0; k < 4; k++) {
      lineColors.push(linkColor[0], linkColor[1], linkColor[2]);
    }
  }
  if (linePositions.length > 0) {
    primitives.push({
      type: DebugPrimitiveType.Lines,
      positions: linePositions,
      colors: lineColors,
      transparent: true,
      opacity: 0.9,
      lineWidth: 3
    });
  }
  return primitives;
};
var createNavMeshTilePortalsHelper = (navMeshTile) => {
  const primitives = [];
  const padx = 0.04;
  const pady = navMeshTile.walkableClimb;
  const sideColors = {
    0: [128 / 255, 0, 0],
    // red
    2: [0, 128 / 255, 0],
    // green
    4: [128 / 255, 0, 128 / 255],
    // magenta
    6: [0, 128 / 255, 128 / 255]
    // cyan
  };
  const positions = [];
  const colors = [];
  const drawSides = [0, 2, 4, 6];
  for (const side of drawSides) {
    const matchMask = POLY_NEIS_FLAG_EXT_LINK | side;
    const color = sideColors[side];
    if (!color)
      continue;
    for (let polyId = 0; polyId < navMeshTile.polys.length; polyId++) {
      const poly = navMeshTile.polys[polyId];
      const nv = poly.vertices.length;
      for (let j = 0; j < nv; j++) {
        if (poly.neis[j] !== matchMask)
          continue;
        const v0Index = poly.vertices[j];
        const v1Index = poly.vertices[(j + 1) % nv];
        const aBase = v0Index * 3;
        const bBase = v1Index * 3;
        const ax = navMeshTile.vertices[aBase];
        const ay = navMeshTile.vertices[aBase + 1];
        const az = navMeshTile.vertices[aBase + 2];
        const bx = navMeshTile.vertices[bBase];
        const by = navMeshTile.vertices[bBase + 1];
        const bz = navMeshTile.vertices[bBase + 2];
        if (side === 0 || side === 4) {
          const x = ax + (side === 0 ? -padx : padx);
          positions.push(x, ay - pady, az, x, ay + pady, az);
          positions.push(x, ay + pady, az, x, by + pady, bz);
          positions.push(x, by + pady, bz, x, by - pady, bz);
          positions.push(x, by - pady, bz, x, ay - pady, az);
        } else if (side === 2 || side === 6) {
          const z = az + (side === 2 ? -padx : padx);
          positions.push(ax, ay - pady, z, ax, ay + pady, z);
          positions.push(ax, ay + pady, z, bx, by + pady, z);
          positions.push(bx, by + pady, z, bx, by - pady, z);
          positions.push(bx, by - pady, z, ax, ay - pady, z);
        }
        for (let k = 0; k < 8; k++) {
          colors.push(color[0], color[1], color[2]);
        }
      }
    }
  }
  if (positions.length > 0) {
    primitives.push({
      type: DebugPrimitiveType.Lines,
      positions,
      colors,
      transparent: true,
      opacity: 0.5,
      lineWidth: 2
    });
  }
  return primitives;
};
var createNavMeshPortalsHelper = (navMesh) => {
  const primitives = [];
  for (const tileId in navMesh.tiles) {
    const tile = navMesh.tiles[tileId];
    if (!tile)
      continue;
    const tilePrimitives = createNavMeshTilePortalsHelper(tile);
    primitives.push(...tilePrimitives);
  }
  return primitives;
};
var createSearchNodesHelper = (nodePool) => {
  const primitives = [];
  if (!nodePool || Object.keys(nodePool).length === 0) {
    return primitives;
  }
  const yOffset = 0.5;
  const pointPositions = [];
  const pointColors = [];
  const linePositions = [];
  const lineColors = [];
  const pointColor = [1, 192 / 255, 0];
  const lineColor = [1, 192 / 255, 0];
  for (const nodeRef in nodePool) {
    const nodes = nodePool[nodeRef];
    for (let i = 0; i < nodes.length; i++) {
      const node = nodes[i];
      const [x, y, z] = node.position;
      pointPositions.push(x, y + yOffset, z);
      pointColors.push(pointColor[0], pointColor[1], pointColor[2]);
    }
  }
  for (const nodeRef in nodePool) {
    const nodes = nodePool[nodeRef];
    for (let i = 0; i < nodes.length; i++) {
      const node = nodes[i];
      if (node.parentNodeRef === null || node.parentState === null)
        continue;
      const parentNodes = nodePool[node.parentNodeRef];
      if (!parentNodes)
        continue;
      let parent;
      for (let j = 0; j < parentNodes.length; j++) {
        if (parentNodes[j].state === node.parentState) {
          parent = parentNodes[j];
          break;
        }
      }
      if (!parent)
        continue;
      const [cx, cy, cz] = node.position;
      const [px, py, pz] = parent.position;
      linePositions.push(cx, cy + yOffset, cz, px, py + yOffset, pz);
      lineColors.push(lineColor[0], lineColor[1], lineColor[2], lineColor[0], lineColor[1], lineColor[2]);
    }
  }
  if (pointPositions.length > 0) {
    primitives.push({
      type: DebugPrimitiveType.Points,
      positions: pointPositions,
      colors: pointColors,
      size: 0.01,
      transparent: true,
      opacity: 1
    });
  }
  if (linePositions.length > 0) {
    primitives.push({
      type: DebugPrimitiveType.Lines,
      positions: linePositions,
      colors: lineColors,
      transparent: true,
      opacity: 0.5,
      lineWidth: 2
    });
  }
  return primitives;
};
var createNavMeshOffMeshConnectionsHelper = (navMesh) => {
  const primitives = [];
  const arcSegments = 16;
  const circleSegments = 20;
  const arcPositions = [];
  const arcColors = [];
  const circlePositions = [];
  const circleColors = [];
  const arcColor = [255 / 255, 196 / 255, 0 / 255];
  const pillarColor = [0 / 255, 48 / 255, 64 / 255];
  const oneWayEndColor = [220 / 255, 32 / 255, 16 / 255];
  const lerp4 = (start2, end2, t) => start2 + (end2 - start2) * t;
  for (const id in navMesh.offMeshConnections) {
    const con = navMesh.offMeshConnections[id];
    if (!con)
      continue;
    const start2 = con.start;
    const end2 = con.end;
    const radius = con.radius;
    for (let i = 0; i < arcSegments; i++) {
      const t0 = i / arcSegments;
      const t1 = (i + 1) / arcSegments;
      const x0 = lerp4(start2[0], end2[0], t0);
      const y0 = lerp4(start2[1], end2[1], t0) + Math.sin(t0 * Math.PI) * 0.25;
      const z0 = lerp4(start2[2], end2[2], t0);
      const x1 = lerp4(start2[0], end2[0], t1);
      const y1 = lerp4(start2[1], end2[1], t1) + Math.sin(t1 * Math.PI) * 0.25;
      const z1 = lerp4(start2[2], end2[2], t1);
      arcPositions.push(x0, y0, z0, x1, y1, z1);
      for (let k = 0; k < 2; k++)
        arcColors.push(arcColor[0], arcColor[1], arcColor[2]);
    }
    if (con.direction === OffMeshConnectionDirection.START_TO_END) {
      const tMid = 0.5;
      const xMid = lerp4(start2[0], end2[0], tMid);
      const yMid = lerp4(start2[1], end2[1], tMid) + 0.25;
      const zMid = lerp4(start2[2], end2[2], tMid);
      const dirX = end2[0] - start2[0];
      const dirZ = end2[2] - start2[2];
      const len3 = Math.hypot(dirX, dirZ) || 1;
      const nx = dirX / len3;
      const nz = dirZ / len3;
      const back = 0.3;
      arcPositions.push(xMid, yMid, zMid, xMid - nx * back + nz * back * 0.5, yMid - 0.05, zMid - nz * back - nx * back * 0.5, xMid, yMid, zMid, xMid - nx * back - nz * back * 0.5, yMid - 0.05, zMid - nz * back + nx * back * 0.5);
      for (let k = 0; k < 4; k++)
        arcColors.push(arcColor[0], arcColor[1], arcColor[2]);
    }
    const addCircle = (center2, color) => {
      for (let i = 0; i < circleSegments; i++) {
        const a0 = i / circleSegments * Math.PI * 2;
        const a1 = (i + 1) / circleSegments * Math.PI * 2;
        const x0 = center2[0] + Math.cos(a0) * radius;
        const z0 = center2[2] + Math.sin(a0) * radius;
        const x1 = center2[0] + Math.cos(a1) * radius;
        const z1 = center2[2] + Math.sin(a1) * radius;
        circlePositions.push(x0, center2[1] + 0.1, z0, x1, center2[1] + 0.1, z1);
        for (let k = 0; k < 2; k++)
          circleColors.push(color[0], color[1], color[2]);
      }
      circlePositions.push(center2[0], center2[1], center2[2], center2[0], center2[1] + 0.2, center2[2]);
      for (let k = 0; k < 2; k++)
        circleColors.push(pillarColor[0], pillarColor[1], pillarColor[2]);
    };
    addCircle(start2, arcColor);
    addCircle(end2, con.direction === OffMeshConnectionDirection.BIDIRECTIONAL ? arcColor : oneWayEndColor);
  }
  if (arcPositions.length > 0) {
    primitives.push({
      type: DebugPrimitiveType.Lines,
      positions: arcPositions,
      colors: arcColors,
      transparent: true,
      opacity: 0.9,
      lineWidth: 2
    });
  }
  if (circlePositions.length > 0) {
    primitives.push({
      type: DebugPrimitiveType.Lines,
      positions: circlePositions,
      colors: circleColors,
      transparent: true,
      opacity: 0.8,
      lineWidth: 1.5
    });
  }
  return primitives;
};

// ../../../../private/tmp/navcat-bundle/node_modules/navcat/dist/blocks.js
var blocks_exports = {};
__export(blocks_exports, {
  chunkyTriMesh: () => chunkyTriMesh,
  crowd: () => crowd,
  floodFillNavMesh: () => floodFillNavMesh,
  generateSoloNavMesh: () => generateSoloNavMesh,
  generateTiledNavMesh: () => generateTiledNavMesh,
  localBoundary: () => localBoundary,
  mergePositionsAndIndices: () => mergePositionsAndIndices,
  obstacleAvoidance: () => obstacleAvoidance,
  pathCorridor: () => pathCorridor
});
var MAX_LOCAL_SEGS = 8;
var MAX_LOCAL_POLYS = 16;
var create$3 = () => ({
  center: [Number.MAX_VALUE, Number.MAX_VALUE, Number.MAX_VALUE],
  segments: [],
  polys: []
});
var resetLocalBoundary = (boundary) => {
  vec3_exports.set(boundary.center, Number.MAX_VALUE, Number.MAX_VALUE, Number.MAX_VALUE);
  boundary.segments.length = 0;
  boundary.polys.length = 0;
};
var distancePtSegSqr2d2 = (pt, segStart, segEnd) => {
  const pqx = segEnd[0] - segStart[0];
  const pqz = segEnd[2] - segStart[2];
  const dx = pt[0] - segStart[0];
  const dz = pt[2] - segStart[2];
  const d = pqx * pqx + pqz * pqz;
  let t = pqx * dx + pqz * dz;
  if (d > 0)
    t /= d;
  if (t < 0)
    t = 0;
  else if (t > 1)
    t = 1;
  const nearestX = segStart[0] + t * pqx;
  const nearestZ = segStart[2] + t * pqz;
  const distX = pt[0] - nearestX;
  const distZ = pt[2] - nearestZ;
  return distX * distX + distZ * distZ;
};
var addSegmentToBoundary = (boundary, dist3, s) => {
  let insertIdx = 0;
  for (let i = 0; i < boundary.segments.length; i++) {
    if (dist3 <= boundary.segments[i].d) {
      insertIdx = i;
      break;
    }
    insertIdx = i + 1;
  }
  if (boundary.segments.length >= MAX_LOCAL_SEGS) {
    if (insertIdx >= MAX_LOCAL_SEGS)
      return;
    boundary.segments.pop();
  }
  const segment = {
    d: dist3,
    s: [s[0], s[1], s[2], s[3], s[4], s[5]]
  };
  boundary.segments.splice(insertIdx, 0, segment);
};
var updateLocalBoundary = (boundary, nodeRef, position, collisionQueryRange, navMesh, filter) => {
  if (!isValidNodeRef(navMesh, nodeRef)) {
    resetLocalBoundary(boundary);
    return;
  }
  vec3_exports.copy(boundary.center, position);
  const neighbourhoodResult = findLocalNeighbourhood(navMesh, nodeRef, position, collisionQueryRange, filter);
  if (!neighbourhoodResult.success) {
    boundary.segments.length = 0;
    boundary.polys.length = 0;
    return;
  }
  boundary.polys = neighbourhoodResult.nodeRefs.slice(0, MAX_LOCAL_POLYS);
  boundary.segments.length = 0;
  const collisionQueryRangeSqr = collisionQueryRange * collisionQueryRange;
  for (const polyRef of boundary.polys) {
    const wallSegmentsResult = getPolyWallSegments(navMesh, polyRef, filter, false);
    if (!wallSegmentsResult.success)
      continue;
    const segmentCount = wallSegmentsResult.segmentVerts.length / 6;
    for (let k = 0; k < segmentCount; ++k) {
      const segStart = k * 6;
      const s = wallSegmentsResult.segmentVerts.slice(segStart, segStart + 6);
      const segmentStart = [s[0], s[1], s[2]];
      const segmentEnd = [s[3], s[4], s[5]];
      const distSqr = distancePtSegSqr2d2(position, segmentStart, segmentEnd);
      if (distSqr > collisionQueryRangeSqr) {
        continue;
      }
      addSegmentToBoundary(boundary, distSqr, s);
    }
  }
};
var isLocalBoundaryValid = (boundary, navMesh, filter) => {
  if (boundary.polys.length === 0) {
    return false;
  }
  for (const polyRef of boundary.polys) {
    if (!isValidNodeRef(navMesh, polyRef)) {
      return false;
    }
    if (!filter.passFilter(polyRef, navMesh)) {
      return false;
    }
  }
  return true;
};
var localBoundary = /* @__PURE__ */ Object.freeze({
  __proto__: null,
  create: create$3,
  isLocalBoundaryValid,
  resetLocalBoundary,
  updateLocalBoundary
});
var DT_PI = Math.PI;
var DT_MAX_PATTERN_DIVS = 32;
var DT_MAX_PATTERN_RINGS = 4;
var createObstacleAvoidanceQuery = (maxCircles, maxSegments) => {
  const circles = [];
  const segments = [];
  for (let i = 0; i < maxCircles; i++) {
    circles.push({
      p: [0, 0, 0],
      vel: [0, 0, 0],
      dvel: [0, 0, 0],
      rad: 0,
      dp: [0, 0, 0],
      np: [0, 0, 0]
    });
  }
  for (let i = 0; i < maxSegments; i++) {
    segments.push({
      p: [0, 0, 0],
      q: [0, 0, 0],
      touch: false
    });
  }
  return {
    circles,
    segments,
    maxCircles,
    maxSegments,
    circleCount: 0,
    segmentCount: 0,
    params: {
      velBias: 0.4,
      weightDesVel: 2,
      weightCurVel: 0.75,
      weightSide: 0.75,
      weightToi: 2.5,
      horizTime: 2.5,
      gridSize: 33,
      adaptiveDivs: 7,
      adaptiveRings: 2,
      adaptiveDepth: 5
    },
    invHorizTime: 0,
    vmax: 0,
    invVmax: 0,
    pattern: new Float32Array((DT_MAX_PATTERN_DIVS * DT_MAX_PATTERN_RINGS + 1) * 2)
  };
};
var createObstacleAvoidanceDebugData = () => ({
  samples: []
});
var resetObstacleAvoidanceQuery = (query) => {
  query.circleCount = 0;
  query.segmentCount = 0;
};
var resetObstacleAvoidanceDebugData = (debug) => {
  debug.samples.length = 0;
};
var addCircleObstacle = (query, pos, rad, vel, dvel) => {
  if (query.circleCount >= query.maxCircles)
    return;
  const circle = query.circles[query.circleCount];
  vec3_exports.copy(circle.p, pos);
  vec3_exports.copy(circle.vel, vel);
  vec3_exports.copy(circle.dvel, dvel);
  circle.rad = rad;
  vec3_exports.set(circle.dp, 0, 0, 0);
  vec3_exports.set(circle.np, 0, 0, 0);
  query.circleCount++;
};
var addSegmentObstacle = (query, p, q) => {
  if (query.segmentCount >= query.maxSegments)
    return;
  const segment = query.segments[query.segmentCount];
  vec3_exports.copy(segment.p, p);
  vec3_exports.copy(segment.q, q);
  segment.touch = false;
  query.segmentCount++;
};
var triArea2D2 = (a, b, c) => {
  const abx = b[0] - a[0];
  const abz = b[2] - a[2];
  const acx = c[0] - a[0];
  const acz = c[2] - a[2];
  return acx * abz - abx * acz;
};
var vdot2D = (a, b) => a[0] * b[0] + a[2] * b[2];
var vperp2D2 = (a, b) => a[0] * b[2] - a[2] * b[0];
var vdist2D = (a, b) => {
  const dx = b[0] - a[0];
  const dz = b[2] - a[2];
  return Math.sqrt(dx * dx + dz * dz);
};
var distancePtSegSqr2D = (pt, p, q) => {
  const pqx = q[0] - p[0];
  const pqz = q[2] - p[2];
  const dx = pt[0] - p[0];
  const dz = pt[2] - p[2];
  const d = pqx * pqx + pqz * pqz;
  let t = pqx * dx + pqz * dz;
  if (d > 0)
    t /= d;
  if (t < 0)
    t = 0;
  else if (t > 1)
    t = 1;
  const nearestX = p[0] + t * pqx;
  const nearestZ = p[2] + t * pqz;
  const distX = pt[0] - nearestX;
  const distZ = pt[2] - nearestZ;
  return distX * distX + distZ * distZ;
};
var _sweepCircleCircle_s = vec3_exports.create();
var sweepCircleCircle = (c0, r0, v, c1, r1, out) => {
  const EPS2 = 1e-4;
  const s = _sweepCircleCircle_s;
  const sx = c1[0] - c0[0];
  const sz = c1[2] - c0[2];
  s[0] = sx;
  s[1] = 0;
  s[2] = sz;
  const r = r0 + r1;
  const sSqr = sx * sx + sz * sz;
  const c = sSqr - r * r;
  const a = v[0] * v[0] + v[2] * v[2];
  if (a < EPS2) {
    out.hit = false;
    out.tmin = 0;
    out.tmax = 0;
    return;
  }
  const b = v[0] * sx + v[2] * sz;
  const d = b * b - a * c;
  if (d < 0) {
    out.hit = false;
    out.tmin = 0;
    out.tmax = 0;
    return;
  }
  const invA = 1 / a;
  const rd = Math.sqrt(d);
  out.hit = true;
  out.tmin = (b - rd) * invA;
  out.tmax = (b + rd) * invA;
};
var _intersectRaySegment_v = vec3_exports.create();
var _intersectRaySegment_w = vec3_exports.create();
var intersectRaySegment = (ap, u, bp, bq, out) => {
  const v = _intersectRaySegment_v;
  v[0] = bq[0] - bp[0];
  v[1] = bq[1] - bp[1];
  v[2] = bq[2] - bp[2];
  const w = _intersectRaySegment_w;
  w[0] = ap[0] - bp[0];
  w[1] = ap[1] - bp[1];
  w[2] = ap[2] - bp[2];
  const d = vperp2D2(u, v);
  if (Math.abs(d) < 1e-6) {
    out.hit = false;
    out.t = 0;
    return;
  }
  const invD = 1 / d;
  const t = vperp2D2(v, w) * invD;
  if (t < 0 || t > 1) {
    out.hit = false;
    out.t = 0;
    return;
  }
  const s = vperp2D2(u, w) * invD;
  if (s < 0 || s > 1) {
    out.hit = false;
    out.t = 0;
    return;
  }
  out.hit = true;
  out.t = t;
};
var _prepareObstacles_orig = vec3_exports.create();
var _prepareObstacles_dv = vec3_exports.create();
var prepareObstacles = (query, pos, dvel) => {
  for (let i = 0; i < query.circleCount; i++) {
    const cir = query.circles[i];
    const pa = pos;
    const pb = cir.p;
    const orig = vec3_exports.set(_prepareObstacles_orig, 0, 0, 0);
    vec3_exports.sub(cir.dp, pb, pa);
    vec3_exports.normalize(cir.dp, cir.dp);
    const dv = vec3_exports.sub(_prepareObstacles_dv, cir.dvel, dvel);
    const a = triArea2D2(orig, cir.dp, dv);
    if (a < 0.01) {
      cir.np[0] = -cir.dp[2];
      cir.np[1] = 0;
      cir.np[2] = cir.dp[0];
    } else {
      cir.np[0] = cir.dp[2];
      cir.np[1] = 0;
      cir.np[2] = -cir.dp[0];
    }
  }
  for (let i = 0; i < query.segmentCount; i++) {
    const seg = query.segments[i];
    const r = 0.01;
    const distSqr = distancePtSegSqr2D(pos, seg.p, seg.q);
    seg.touch = distSqr < r * r;
  }
};
var copyParams = (dest, src) => {
  dest.velBias = src.velBias;
  dest.weightDesVel = src.weightDesVel;
  dest.weightCurVel = src.weightCurVel;
  dest.weightSide = src.weightSide;
  dest.weightToi = src.weightToi;
  dest.horizTime = src.horizTime;
  dest.gridSize = src.gridSize;
  dest.adaptiveDivs = src.adaptiveDivs;
  dest.adaptiveRings = src.adaptiveRings;
  dest.adaptiveDepth = src.adaptiveDepth;
};
var _vab = vec3_exports.create();
var _sdir = vec3_exports.create();
var _snorm = vec3_exports.create();
var _sweepResult = { hit: false, tmin: 0, tmax: 0 };
var _intersectionResult = { hit: false, t: 0 };
var processSample = (query, vcand, cs, pos, rad, vel, dvel, minPenalty, debug) => {
  const params = query.params;
  const vpen = params.weightDesVel * (vdist2D(vcand, dvel) * query.invVmax);
  const vcpen = params.weightCurVel * (vdist2D(vcand, vel) * query.invVmax);
  const minPen = minPenalty - vpen - vcpen;
  const tThreshold = (params.weightToi / minPen - 0.1) * params.horizTime;
  if (tThreshold - params.horizTime > -Number.EPSILON) {
    return minPenalty;
  }
  let tmin = params.horizTime;
  let side = 0;
  let nside = 0;
  for (let i = 0; i < query.circleCount; i++) {
    const cir = query.circles[i];
    const vab = _vab;
    vab[0] = vcand[0] * 2 - vel[0] - cir.vel[0];
    vab[1] = vcand[1] * 2 - vel[1] - cir.vel[1];
    vab[2] = vcand[2] * 2 - vel[2] - cir.vel[2];
    side += Math.max(0, Math.min(1, Math.min(vdot2D(cir.dp, vab) * 0.5 + 0.5, vdot2D(cir.np, vab) * 2)));
    nside++;
    sweepCircleCircle(pos, rad, vab, cir.p, cir.rad, _sweepResult);
    if (!_sweepResult.hit)
      continue;
    let htmin = _sweepResult.tmin;
    const htmax = _sweepResult.tmax;
    if (htmin < 0 && htmax > 0) {
      htmin = -htmin * 0.5;
    }
    if (htmin >= 0) {
      if (htmin < tmin) {
        tmin = htmin;
        if (tmin < tThreshold) {
          return minPenalty;
        }
      }
    }
  }
  for (let i = 0; i < query.segmentCount; i++) {
    const seg = query.segments[i];
    let htmin = 0;
    if (seg.touch) {
      const sdir = vec3_exports.set(_sdir, seg.q[0] - seg.p[0], seg.q[1] - seg.p[1], seg.q[2] - seg.p[2]);
      const snorm = vec3_exports.set(_snorm, -sdir[2], sdir[1], sdir[0]);
      if (vdot2D(snorm, vcand) < 0)
        continue;
      htmin = 0;
    } else {
      intersectRaySegment(pos, vcand, seg.p, seg.q, _intersectionResult);
      if (!_intersectionResult.hit)
        continue;
      htmin = _intersectionResult.t;
    }
    htmin *= 2;
    if (htmin < tmin) {
      tmin = htmin;
      if (tmin < tThreshold) {
        return minPenalty;
      }
    }
  }
  if (nside > 0) {
    side /= nside;
  }
  const spen = params.weightSide * side;
  const tpen = params.weightToi * (1 / (0.1 + tmin * query.invHorizTime));
  const penalty = vpen + vcpen + spen + tpen;
  if (debug) {
    debug.samples.push({
      vel: vec3_exports.clone(vcand),
      ssize: cs,
      pen: penalty,
      vpen,
      vcpen,
      spen,
      tpen
    });
  }
  return penalty;
};
var _sampleVelocityGrid_vcand = vec3_exports.create();
var sampleVelocityGrid = (query, pos, rad, vmax, vel, dvel, params, debug) => {
  prepareObstacles(query, pos, dvel);
  copyParams(query.params, params);
  query.invHorizTime = 1 / query.params.horizTime;
  query.vmax = vmax;
  query.invVmax = vmax > 0 ? 1 / vmax : Number.MAX_VALUE;
  const nvel = [0, 0, 0];
  if (debug) {
    resetObstacleAvoidanceDebugData(debug);
  }
  const cvx = dvel[0] * params.velBias;
  const cvz = dvel[2] * params.velBias;
  const cs = vmax * 2 * (1 - params.velBias) / (params.gridSize - 1);
  const half = (params.gridSize - 1) * cs * 0.5;
  let minPenalty = Number.MAX_VALUE;
  let ns = 0;
  const vmaxPlusHalfCs = vmax + cs / 2;
  const vmaxSqr = vmaxPlusHalfCs * vmaxPlusHalfCs;
  for (let y = 0; y < params.gridSize; ++y) {
    for (let x = 0; x < params.gridSize; ++x) {
      const vcand = _sampleVelocityGrid_vcand;
      vcand[0] = cvx + x * cs - half;
      vcand[1] = 0;
      vcand[2] = cvz + y * cs - half;
      if (vcand[0] * vcand[0] + vcand[2] * vcand[2] > vmaxSqr) {
        continue;
      }
      const penalty = processSample(query, vcand, cs, pos, rad, vel, dvel, minPenalty, debug);
      ns++;
      if (penalty < minPenalty) {
        minPenalty = penalty;
        vec3_exports.copy(nvel, vcand);
      }
    }
  }
  return { nvel, samples: ns };
};
var normalize2D = (v) => {
  const d = Math.sqrt(v[0] * v[0] + v[2] * v[2]);
  if (d === 0)
    return;
  const invD = 1 / d;
  v[0] *= invD;
  v[2] *= invD;
};
var rotate2D = (dest, v, ang) => {
  const c = Math.cos(ang);
  const s = Math.sin(ang);
  dest[0] = v[0] * c - v[2] * s;
  dest[2] = v[0] * s + v[2] * c;
  dest[1] = v[1];
};
var _sampleVelocityAdaptive_ddir = vec3_exports.create();
var _sampleVelocityAdaptive_ddir2 = vec3_exports.create();
var _sampleVelocityAdaptive_res = vec3_exports.create();
var _sampleVelocityAdaptive_bvel = vec3_exports.create();
var _sampleVelocityAdaptive_vcand = vec3_exports.create();
var sampleVelocityAdaptive = (query, pos, rad, vmax, vel, dvel, params, outVelocity, debug) => {
  prepareObstacles(query, pos, dvel);
  copyParams(query.params, params);
  query.invHorizTime = 1 / query.params.horizTime;
  query.vmax = vmax;
  query.invVmax = vmax > 0 ? 1 / vmax : Number.MAX_VALUE;
  if (debug) {
    resetObstacleAvoidanceDebugData(debug);
  }
  const pat = query.pattern;
  let npat = 0;
  const ndivs = Math.max(1, Math.min(query.params.adaptiveDivs, DT_MAX_PATTERN_DIVS));
  const nrings = Math.max(1, Math.min(query.params.adaptiveRings, DT_MAX_PATTERN_RINGS));
  const depth = query.params.adaptiveDepth;
  const da = 1 / ndivs * DT_PI * 2;
  const ca = Math.cos(da);
  const sa = Math.sin(da);
  const ddir = _sampleVelocityAdaptive_ddir;
  vec3_exports.copy(ddir, dvel);
  normalize2D(ddir);
  const ddir2 = _sampleVelocityAdaptive_ddir2;
  rotate2D(ddir2, ddir, da * 0.5);
  pat[npat * 2] = 0;
  pat[npat * 2 + 1] = 0;
  npat++;
  for (let j = 0; j < nrings; ++j) {
    const r = (nrings - j) / nrings;
    const baseDir = j % 2 === 0 ? ddir : ddir2;
    pat[npat * 2] = baseDir[0] * r;
    pat[npat * 2 + 1] = baseDir[2] * r;
    let last1 = npat * 2;
    let last2 = last1;
    npat++;
    for (let i = 1; i < ndivs - 1; i += 2) {
      pat[npat * 2] = pat[last1] * ca + pat[last1 + 1] * sa;
      pat[npat * 2 + 1] = -pat[last1] * sa + pat[last1 + 1] * ca;
      pat[npat * 2 + 2] = pat[last2] * ca - pat[last2 + 1] * sa;
      pat[npat * 2 + 3] = pat[last2] * sa + pat[last2 + 1] * ca;
      last1 = npat * 2;
      last2 = last1 + 2;
      npat += 2;
    }
    if ((ndivs & 1) === 0) {
      pat[npat * 2] = pat[last2] * ca - pat[last2 + 1] * sa;
      pat[npat * 2 + 1] = pat[last2] * sa + pat[last2 + 1] * ca;
      npat++;
    }
  }
  let cr = vmax * (1 - query.params.velBias);
  const res = _sampleVelocityAdaptive_res;
  res[0] = dvel[0] * query.params.velBias;
  res[1] = 0;
  res[2] = dvel[2] * query.params.velBias;
  let ns = 0;
  const vmaxPlusEpsilon = vmax + 1e-3;
  const vmaxSqr = vmaxPlusEpsilon * vmaxPlusEpsilon;
  for (let k = 0; k < depth; ++k) {
    let minPenalty = Number.MAX_VALUE;
    const bvel = _sampleVelocityAdaptive_bvel;
    vec3_exports.set(bvel, 0, 0, 0);
    const crOverTen = cr * 0.1;
    for (let i = 0; i < npat; ++i) {
      const vcand = _sampleVelocityAdaptive_vcand;
      vcand[0] = res[0] + pat[i * 2] * cr;
      vcand[1] = 0;
      vcand[2] = res[2] + pat[i * 2 + 1] * cr;
      if (vcand[0] * vcand[0] + vcand[2] * vcand[2] > vmaxSqr) {
        continue;
      }
      const penalty = processSample(query, vcand, crOverTen, pos, rad, vel, dvel, minPenalty, debug);
      ns++;
      if (penalty < minPenalty) {
        minPenalty = penalty;
        vec3_exports.copy(bvel, vcand);
      }
    }
    vec3_exports.copy(res, bvel);
    cr *= 0.5;
  }
  vec3_exports.copy(outVelocity, res);
  return ns;
};
var obstacleAvoidance = /* @__PURE__ */ Object.freeze({
  __proto__: null,
  addCircleObstacle,
  addSegmentObstacle,
  createObstacleAvoidanceDebugData,
  createObstacleAvoidanceQuery,
  resetObstacleAvoidanceDebugData,
  resetObstacleAvoidanceQuery,
  sampleVelocityAdaptive,
  sampleVelocityGrid
});
var create$2 = () => ({
  position: [0, 0, 0],
  target: [0, 0, 0],
  path: []
});
var reset = (corridor, ref, position) => {
  vec3_exports.copy(corridor.position, position);
  vec3_exports.copy(corridor.target, position);
  corridor.path = [ref];
};
var setPath = (corridor, target, path) => {
  vec3_exports.copy(corridor.target, target);
  corridor.path = path;
};
var mergeStartMoved = (currentPath, visited) => {
  if (visited.length === 0)
    return currentPath;
  let furthestPath = -1;
  let furthestVisited = -1;
  for (let i = currentPath.length - 1; i >= 0; i--) {
    for (let j = visited.length - 1; j >= 0; j--) {
      if (currentPath[i] === visited[j]) {
        furthestPath = i;
        furthestVisited = j;
        break;
      }
    }
    if (furthestPath !== -1)
      break;
  }
  if (furthestPath === -1 || furthestVisited === -1) {
    return currentPath;
  }
  const req = visited.length - furthestVisited;
  const orig = Math.min(furthestPath + 1, currentPath.length);
  const size2 = Math.max(0, currentPath.length - orig);
  const newPath = [];
  for (let i = 0; i < req; i++) {
    newPath[i] = visited[visited.length - 1 - i];
  }
  if (size2 > 0) {
    for (let i = 0; i < size2; i++) {
      newPath[req + i] = currentPath[orig + i];
    }
  }
  return newPath;
};
var mergeStartShortcut = (currentPath, visited) => {
  if (visited.length === 0)
    return currentPath;
  let furthestPath = -1;
  let furthestVisited = -1;
  for (let i = currentPath.length - 1; i >= 0; i--) {
    for (let j = visited.length - 1; j >= 0; j--) {
      if (currentPath[i] === visited[j]) {
        furthestPath = i;
        furthestVisited = j;
        break;
      }
    }
    if (furthestPath !== -1)
      break;
  }
  if (furthestPath === -1 || furthestVisited === -1) {
    return currentPath;
  }
  const req = furthestVisited;
  if (req <= 0) {
    return currentPath;
  }
  const orig = furthestPath;
  const size2 = Math.max(0, currentPath.length - orig);
  const newPath = [];
  for (let i = 0; i < req; i++) {
    newPath[i] = visited[i];
  }
  if (size2 > 0) {
    for (let i = 0; i < size2; i++) {
      newPath[req + i] = currentPath[orig + i];
    }
  }
  return newPath;
};
var movePosition = (corridor, newPos, navMesh, filter) => {
  if (corridor.path.length === 0)
    return false;
  const result = moveAlongSurface(navMesh, corridor.path[0], corridor.position, newPos, filter);
  if (result.success) {
    corridor.path = mergeStartMoved(corridor.path, result.visited);
    vec3_exports.copy(corridor.position, result.position);
    return true;
  }
  return false;
};
var MIN_TARGET_DIST = 0.01;
var findCorners = (corridor, navMesh, maxCorners) => {
  if (corridor.path.length === 0)
    return false;
  const straightPathResult = findStraightPath(navMesh, corridor.position, corridor.target, corridor.path, maxCorners);
  if (!straightPathResult.success || straightPathResult.path.length === 0) {
    return false;
  }
  let corners = straightPathResult.path;
  while (corners.length > 0) {
    const firstCorner = corners[0];
    const distance3 = vec3_exports.distance(corridor.position, firstCorner.position);
    if (firstCorner.type === NodeType.OFFMESH || distance3 > MIN_TARGET_DIST) {
      break;
    }
    corners = corners.slice(1);
  }
  let firstOffMeshConnectionIndex = -1;
  for (let i = 0; i < corners.length; i++) {
    if (corners[i].type === NodeType.OFFMESH) {
      firstOffMeshConnectionIndex = i;
      break;
    }
  }
  if (firstOffMeshConnectionIndex !== -1) {
    corners = corners.slice(0, firstOffMeshConnectionIndex + 1);
  }
  return corners;
};
var corridorIsValid = (corridor, maxLookAhead, navMesh, filter) => {
  const n = Math.min(corridor.path.length, maxLookAhead);
  for (let i = 0; i < n; i++) {
    const nodeRef = corridor.path[i];
    if (!isValidNodeRef(navMesh, nodeRef) || !filter.passFilter(nodeRef, navMesh)) {
      return false;
    }
  }
  return true;
};
var fixPathStart = (corridor, safeRef, safePos) => {
  vec3_exports.copy(corridor.position, safePos);
  if (corridor.path.length < 3 && corridor.path.length > 0) {
    const lastPoly = corridor.path[corridor.path.length - 1];
    corridor.path[2] = lastPoly;
    corridor.path[0] = safeRef;
    corridor.path[1] = INVALID_NODE_REF;
    corridor.path.length = 3;
  } else {
    corridor.path[0] = safeRef;
    corridor.path[1] = INVALID_NODE_REF;
  }
  return true;
};
var moveOverOffMeshConnection = (corridor, offMeshNodeRef, navMesh) => {
  if (corridor.path.length === 0)
    return false;
  let prevNodeRef = null;
  let nodeRef = corridor.path[0];
  let i = 0;
  while (i < corridor.path.length && nodeRef !== offMeshNodeRef) {
    prevNodeRef = nodeRef;
    i++;
    if (i < corridor.path.length) {
      nodeRef = corridor.path[i];
    }
  }
  if (i === corridor.path.length) {
    return false;
  }
  corridor.path = corridor.path.slice(i + 1);
  if (prevNodeRef === null) {
    return false;
  }
  const { offMeshConnectionId } = getNodeByRef(navMesh, offMeshNodeRef);
  const offMeshConnection = navMesh.offMeshConnections[offMeshConnectionId];
  const offMeshConnectionAttachment = navMesh.offMeshConnectionAttachments[offMeshConnectionId];
  if (!offMeshConnection || !offMeshConnectionAttachment)
    return false;
  const onStart = offMeshConnectionAttachment.startPolyNode === prevNodeRef;
  const endPosition = onStart ? offMeshConnection.end : offMeshConnection.start;
  const endNodeRef = onStart ? offMeshConnectionAttachment.endPolyNode : offMeshConnectionAttachment.startPolyNode;
  vec3_exports.copy(corridor.position, endPosition);
  return {
    startPosition: onStart ? offMeshConnection.start : offMeshConnection.end,
    endPosition,
    endNodeRef,
    prevNodeRef,
    offMeshNodeRef
  };
};
var optimizePathTopology = (corridor, navMesh, filter) => {
  if (corridor.path.length < 3) {
    return false;
  }
  const MAX_ITER = 32;
  const query = createSlicedNodePathQuery();
  initSlicedFindNodePath(navMesh, query, corridor.path[0], corridor.path[corridor.path.length - 1], corridor.position, corridor.target, filter);
  updateSlicedFindNodePath(navMesh, query, MAX_ITER);
  const result = finalizeSlicedFindNodePathPartial(navMesh, query, corridor.path);
  if ((result.status & SlicedFindNodePathStatusFlags.SUCCESS) !== 0 && result.path.length > 0) {
    corridor.path = mergeStartShortcut(corridor.path, result.path);
    return true;
  }
  return false;
};
var _optimizePathVisibility_goal = vec3_exports.create();
var _optimizePathVisibility_delta = vec3_exports.create();
var optimizePathVisibility = (corridor, next2, pathOptimizationRange, navMesh, filter) => {
  if (corridor.path.length === 0) {
    return;
  }
  const goal = vec3_exports.copy(_optimizePathVisibility_goal, next2);
  const dx = goal[0] - corridor.position[0];
  const dz = goal[2] - corridor.position[2];
  let dist3 = Math.sqrt(dx * dx + dz * dz);
  if (dist3 < 0.01) {
    return;
  }
  dist3 = Math.min(dist3 + 0.01, pathOptimizationRange);
  const delta = vec3_exports.subtract(_optimizePathVisibility_delta, goal, corridor.position);
  vec3_exports.scaleAndAdd(goal, corridor.position, delta, pathOptimizationRange / dist3);
  const result = raycast(navMesh, corridor.path[0], corridor.position, goal, filter);
  if (result.path.length > 1 && result.t > 0.99) {
    corridor.path = mergeStartShortcut(corridor.path, result.path);
  }
};
var pathCorridor = /* @__PURE__ */ Object.freeze({
  __proto__: null,
  corridorIsValid,
  create: create$2,
  findCorners,
  fixPathStart,
  mergeStartMoved,
  mergeStartShortcut,
  moveOverOffMeshConnection,
  movePosition,
  optimizePathTopology,
  optimizePathVisibility,
  reset,
  setPath
});
var AgentState;
(function(AgentState2) {
  AgentState2[AgentState2["INVALID"] = 0] = "INVALID";
  AgentState2[AgentState2["WALKING"] = 1] = "WALKING";
  AgentState2[AgentState2["OFFMESH"] = 2] = "OFFMESH";
})(AgentState || (AgentState = {}));
var AgentTargetState;
(function(AgentTargetState2) {
  AgentTargetState2[AgentTargetState2["NONE"] = 0] = "NONE";
  AgentTargetState2[AgentTargetState2["FAILED"] = 1] = "FAILED";
  AgentTargetState2[AgentTargetState2["VALID"] = 2] = "VALID";
  AgentTargetState2[AgentTargetState2["REQUESTING"] = 3] = "REQUESTING";
  AgentTargetState2[AgentTargetState2["WAITING_FOR_QUEUE"] = 4] = "WAITING_FOR_QUEUE";
  AgentTargetState2[AgentTargetState2["WAITING_FOR_PATH"] = 5] = "WAITING_FOR_PATH";
  AgentTargetState2[AgentTargetState2["VELOCITY"] = 6] = "VELOCITY";
})(AgentTargetState || (AgentTargetState = {}));
var CrowdUpdateFlags;
(function(CrowdUpdateFlags2) {
  CrowdUpdateFlags2[CrowdUpdateFlags2["ANTICIPATE_TURNS"] = 1] = "ANTICIPATE_TURNS";
  CrowdUpdateFlags2[CrowdUpdateFlags2["OBSTACLE_AVOIDANCE"] = 2] = "OBSTACLE_AVOIDANCE";
  CrowdUpdateFlags2[CrowdUpdateFlags2["SEPARATION"] = 4] = "SEPARATION";
  CrowdUpdateFlags2[CrowdUpdateFlags2["OPTIMIZE_VIS"] = 8] = "OPTIMIZE_VIS";
  CrowdUpdateFlags2[CrowdUpdateFlags2["OPTIMIZE_TOPO"] = 16] = "OPTIMIZE_TOPO";
})(CrowdUpdateFlags || (CrowdUpdateFlags = {}));
var DEFAULT_OBSTACLE_AVOIDANCE_PARAMS = {
  velBias: 0.4,
  weightDesVel: 2,
  weightCurVel: 0.75,
  weightSide: 0.75,
  weightToi: 2.5,
  horizTime: 2.5,
  gridSize: 33,
  adaptiveDivs: 7,
  adaptiveRings: 2,
  adaptiveDepth: 5
};
var create$1 = (maxAgentRadius) => {
  return {
    agents: {},
    agentIdCounter: 0,
    maxAgentRadius,
    agentPlacementHalfExtents: [maxAgentRadius, maxAgentRadius, maxAgentRadius],
    maxIterationsPerUpdate: 600,
    maxIterationsPerAgent: 200,
    quickSearchIterations: 20
  };
};
var addAgent = (crowd2, navMesh, position, agentParams) => {
  const agentId = String(crowd2.agentIdCounter++);
  const agent = {
    radius: agentParams.radius,
    height: agentParams.height,
    maxAcceleration: agentParams.maxAcceleration,
    maxSpeed: agentParams.maxSpeed,
    collisionQueryRange: agentParams.collisionQueryRange,
    pathOptimizationRange: agentParams.pathOptimizationRange ?? agentParams.radius * 30,
    separationWeight: agentParams.separationWeight,
    updateFlags: agentParams.updateFlags,
    queryFilter: agentParams.queryFilter,
    obstacleAvoidance: agentParams.obstacleAvoidance ?? DEFAULT_OBSTACLE_AVOIDANCE_PARAMS,
    autoTraverseOffMeshConnections: agentParams.autoTraverseOffMeshConnections ?? true,
    state: AgentState.WALKING,
    corridor: create$2(),
    slicedQuery: createSlicedNodePathQuery(),
    boundary: create$3(),
    obstacleAvoidanceQuery: createObstacleAvoidanceQuery(32, 32),
    obstacleAvoidanceDebugData: agentParams.debugObstacleAvoidance ? createObstacleAvoidanceDebugData() : void 0,
    neis: [],
    corners: [],
    position,
    desiredSpeed: 0,
    desiredVelocity: [0, 0, 0],
    newVelocity: [0, 0, 0],
    velocity: [0, 0, 0],
    displacement: [0, 0, 0],
    targetState: AgentTargetState.NONE,
    targetRef: null,
    targetPosition: [0, 0, 0],
    targetReplan: false,
    targetPathfindingTime: 0,
    targetPathIsPartial: false,
    topologyOptTime: 0,
    offMeshAnimation: null
  };
  crowd2.agents[agentId] = agent;
  const nearestPolyResult = createFindNearestPolyResult();
  findNearestPoly(nearestPolyResult, navMesh, position, crowd2.agentPlacementHalfExtents, agent.queryFilter);
  let nearestPos = position;
  let nearestRef = INVALID_NODE_REF;
  if (nearestPolyResult.success) {
    nearestPos = nearestPolyResult.position;
    nearestRef = nearestPolyResult.nodeRef;
  }
  vec3_exports.copy(agent.position, nearestPos);
  reset(agent.corridor, nearestRef, nearestPos);
  if (nearestRef !== INVALID_NODE_REF) {
    agent.state = AgentState.WALKING;
  } else {
    agent.state = AgentState.INVALID;
  }
  return agentId;
};
var removeAgent = (crowd2, agentId) => {
  if (crowd2.agents[agentId]) {
    delete crowd2.agents[agentId];
    return true;
  }
  return false;
};
var requestMoveTarget = (crowd2, agentId, targetRef, targetPos) => {
  const agent = crowd2.agents[agentId];
  if (!agent)
    return false;
  agent.targetRef = targetRef;
  vec3_exports.copy(agent.targetPosition, targetPos);
  agent.targetReplan = false;
  agent.targetState = AgentTargetState.REQUESTING;
  agent.targetPathIsPartial = false;
  agent.targetPathfindingTime = 0;
  return true;
};
var requestMoveTargetReplan = (crowd2, agentId, targetRef, targetPos) => {
  const agent = crowd2.agents[agentId];
  if (!agent)
    return false;
  agent.targetRef = targetRef;
  vec3_exports.copy(agent.targetPosition, targetPos);
  agent.targetReplan = true;
  agent.targetState = AgentTargetState.REQUESTING;
  return true;
};
var requestMoveVelocity = (crowd2, agentId, velocity) => {
  const agent = crowd2.agents[agentId];
  if (!agent)
    return false;
  vec3_exports.copy(agent.targetPosition, velocity);
  agent.targetState = AgentTargetState.VELOCITY;
  agent.targetReplan = false;
  agent.targetRef = INVALID_NODE_REF;
  return true;
};
var resetMoveTarget = (crowd2, agentId) => {
  const agent = crowd2.agents[agentId];
  if (!agent)
    return false;
  agent.targetRef = null;
  vec3_exports.set(agent.targetPosition, 0, 0, 0);
  vec3_exports.set(agent.desiredVelocity, 0, 0, 0);
  agent.targetReplan = false;
  agent.targetState = AgentTargetState.NONE;
  agent.targetPathIsPartial = false;
  return true;
};
var CHECK_LOOKAHEAD = 10;
var TARGET_REPLAN_DELAY_SECONDS = 1;
var _checkPathValidityNearestPolyResult = createFindNearestPolyResult();
var checkPathValidity = (crowd2, navMesh, deltaTime) => {
  for (const agentId in crowd2.agents) {
    const agent = crowd2.agents[agentId];
    if (agent.state !== AgentState.WALKING)
      continue;
    agent.targetPathfindingTime += deltaTime;
    let replan = false;
    const agentNodeRef = agent.corridor.path[0];
    if (!isValidNodeRef(navMesh, agentNodeRef)) {
      const nearestPolyResult = findNearestPoly(_checkPathValidityNearestPolyResult, navMesh, agent.position, crowd2.agentPlacementHalfExtents, agent.queryFilter);
      if (!nearestPolyResult.success) {
        agent.state = AgentState.INVALID;
        reset(agent.corridor, INVALID_NODE_REF, agent.position);
        resetLocalBoundary(agent.boundary);
        continue;
      }
      fixPathStart(agent.corridor, nearestPolyResult.nodeRef, nearestPolyResult.position);
      resetLocalBoundary(agent.boundary);
      vec3_exports.copy(agent.position, nearestPolyResult.position);
      replan = true;
    }
    if (agent.targetState === AgentTargetState.NONE || agent.targetState === AgentTargetState.VELOCITY) {
      continue;
    }
    if (agent.targetState !== AgentTargetState.NONE && agent.targetState !== AgentTargetState.FAILED) {
      if (agent.targetRef === null || !isValidNodeRef(navMesh, agent.targetRef) || !agent.queryFilter.passFilter(agent.targetRef, navMesh)) {
        const nearestPolyResult = findNearestPoly(_checkPathValidityNearestPolyResult, navMesh, agent.targetPosition, crowd2.agentPlacementHalfExtents, agent.queryFilter);
        if (!nearestPolyResult.success) {
          agent.targetState = AgentTargetState.NONE;
          agent.targetRef = null;
          reset(agent.corridor, INVALID_NODE_REF, agent.position);
        } else {
          agent.targetRef = nearestPolyResult.nodeRef;
          vec3_exports.copy(agent.targetPosition, nearestPolyResult.position);
          replan = true;
        }
      }
    }
    const corridorValid = corridorIsValid(agent.corridor, CHECK_LOOKAHEAD, navMesh, agent.queryFilter);
    if (!corridorValid) {
      replan = true;
    }
    if (agent.targetState === AgentTargetState.VALID) {
      if (agent.targetPathfindingTime > TARGET_REPLAN_DELAY_SECONDS && agent.corridor.path.length < CHECK_LOOKAHEAD && agent.corridor.path[agent.corridor.path.length - 1] !== agent.targetRef) {
        replan = true;
      }
    }
    if (replan && agent.targetState !== AgentTargetState.NONE) {
      requestMoveTargetReplan(crowd2, agentId, agent.targetRef, agent.targetPosition);
    }
  }
};
var updateMoveRequests = (crowd2, navMesh, deltaTime) => {
  for (const agentId in crowd2.agents) {
    const agent = crowd2.agents[agentId];
    if (agent.targetState === AgentTargetState.WAITING_FOR_PATH) {
      agent.targetPathfindingTime += deltaTime;
    }
  }
  const pathfindingAgents = [];
  for (const agentId in crowd2.agents) {
    const agent = crowd2.agents[agentId];
    if (agent.state === AgentState.INVALID || agent.targetState === AgentTargetState.NONE || agent.targetState === AgentTargetState.VELOCITY || agent.targetRef === null) {
      continue;
    }
    if (agent.targetState === AgentTargetState.REQUESTING) {
      initSlicedFindNodePath(navMesh, agent.slicedQuery, agent.corridor.path[0], agent.targetRef, agent.position, agent.targetPosition, agent.queryFilter);
      updateSlicedFindNodePath(navMesh, agent.slicedQuery, crowd2.quickSearchIterations);
      const partialResult = agent.targetReplan ? finalizeSlicedFindNodePathPartial(navMesh, agent.slicedQuery, agent.corridor.path) : finalizeSlicedFindNodePath(navMesh, agent.slicedQuery);
      const reqPath = partialResult.path;
      const reqPathCount = reqPath.length;
      let reqPos = vec3_exports.clone(agent.targetPosition);
      if (reqPathCount > 0) {
        if (reqPath[reqPathCount - 1] !== agent.targetRef) {
          const closestPointResult = createGetClosestPointOnPolyResult();
          const closestPoint = getClosestPointOnPoly(closestPointResult, navMesh, reqPath[reqPathCount - 1], agent.targetPosition);
          if (closestPoint.success) {
            reqPos = closestPoint.position;
          } else {
            reqPos = vec3_exports.clone(agent.position);
            reqPath[0] = agent.corridor.path[0];
            reqPath.length = 1;
          }
        }
      } else {
        reqPos = vec3_exports.clone(agent.position);
        reqPath[0] = agent.corridor.path[0];
        reqPath.length = 1;
      }
      setPath(agent.corridor, reqPos, reqPath);
      resetLocalBoundary(agent.boundary);
      agent.targetPathIsPartial = false;
      if (reqPathCount > 0 && reqPath[reqPathCount - 1] === agent.targetRef) {
        agent.targetState = AgentTargetState.VALID;
        agent.targetPathfindingTime = 0;
      } else {
        agent.targetState = AgentTargetState.WAITING_FOR_QUEUE;
      }
    }
  }
  for (const agentId in crowd2.agents) {
    const agent = crowd2.agents[agentId];
    if (agent.targetState === AgentTargetState.WAITING_FOR_QUEUE) {
      const corridorPath = agent.corridor.path;
      const startRef = corridorPath[corridorPath.length - 1];
      initSlicedFindNodePath(navMesh, agent.slicedQuery, startRef, agent.targetRef, agent.corridor.target, agent.targetPosition, agent.queryFilter);
      agent.targetState = AgentTargetState.WAITING_FOR_PATH;
      pathfindingAgents.push(agentId);
    } else if (agent.targetState === AgentTargetState.WAITING_FOR_PATH) {
      pathfindingAgents.push(agentId);
    }
  }
  pathfindingAgents.sort((a, b) => crowd2.agents[b].targetPathfindingTime - crowd2.agents[a].targetPathfindingTime);
  let remainingIterations = crowd2.maxIterationsPerUpdate;
  for (const agentId of pathfindingAgents) {
    const agent = crowd2.agents[agentId];
    if ((agent.slicedQuery.status & SlicedFindNodePathStatusFlags.IN_PROGRESS) !== 0 && remainingIterations > 0) {
      const iterationsForAgent = Math.min(crowd2.maxIterationsPerAgent, remainingIterations);
      const iterationsPerformed = updateSlicedFindNodePath(navMesh, agent.slicedQuery, iterationsForAgent);
      remainingIterations -= iterationsPerformed;
    }
    if ((agent.slicedQuery.status & SlicedFindNodePathStatusFlags.FAILURE) !== 0) {
      agent.targetState = AgentTargetState.FAILED;
      agent.targetPathfindingTime = 0;
      agent.targetPathIsPartial = false;
    } else if ((agent.slicedQuery.status & SlicedFindNodePathStatusFlags.SUCCESS) !== 0) {
      agent.targetPathIsPartial = (agent.slicedQuery.status & SlicedFindNodePathStatusFlags.PARTIAL_RESULT) !== 0;
      const result = finalizeSlicedFindNodePath(navMesh, agent.slicedQuery);
      const newPath = result.path;
      const currentPath = agent.corridor.path;
      const currentPathCount = currentPath.length;
      let valid = true;
      let targetPos = vec3_exports.clone(agent.targetPosition);
      if (currentPathCount > 0 && newPath.length > 0) {
        if (currentPath[currentPathCount - 1] !== newPath[0]) {
          valid = false;
        }
      }
      if (valid) {
        let mergedPath = [];
        if (currentPathCount > 1) {
          mergedPath = currentPath.slice(0, currentPathCount - 1);
          mergedPath.push(...newPath);
          for (let j = 0; j < mergedPath.length; j++) {
            if (j - 1 >= 0 && j + 1 < mergedPath.length) {
              if (mergedPath[j - 1] === mergedPath[j + 1]) {
                mergedPath.splice(j - 1, 2);
                j -= 2;
              }
            }
          }
        } else {
          mergedPath = [...newPath];
        }
        if (mergedPath.length > 0 && mergedPath[mergedPath.length - 1] !== agent.targetRef) {
          const lastPoly = mergedPath[mergedPath.length - 1];
          const closestPointResult = createGetClosestPointOnPolyResult();
          const closestPoint = getClosestPointOnPoly(closestPointResult, navMesh, lastPoly, agent.targetPosition);
          if (closestPoint.success) {
            targetPos = closestPoint.position;
          } else {
            valid = false;
          }
        }
        if (valid) {
          setPath(agent.corridor, targetPos, mergedPath);
          resetLocalBoundary(agent.boundary);
          agent.targetState = AgentTargetState.VALID;
          agent.targetPathfindingTime = 0;
        } else {
          if (agent.targetRef !== null) {
            agent.targetState = AgentTargetState.REQUESTING;
          } else {
            agent.targetState = AgentTargetState.FAILED;
            agent.targetPathfindingTime = 0;
          }
        }
      } else {
        if (agent.targetRef !== null) {
          agent.targetState = AgentTargetState.REQUESTING;
        } else {
          agent.targetState = AgentTargetState.FAILED;
          agent.targetPathfindingTime = 0;
        }
      }
    }
  }
};
var updateNeighbours = (crowd2) => {
  let minX = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxZ = -Infinity;
  let maxQueryRange = 0;
  const agentIds = [];
  for (const agentId in crowd2.agents) {
    const agent = crowd2.agents[agentId];
    agent.neis.length = 0;
    if (agent.state !== AgentState.WALKING)
      continue;
    agentIds.push(agentId);
    const x = agent.position[0];
    const z = agent.position[2];
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    minZ = Math.min(minZ, z);
    maxZ = Math.max(maxZ, z);
    maxQueryRange = Math.max(maxQueryRange, agent.collisionQueryRange);
  }
  if (agentIds.length === 0)
    return;
  const cellSize = maxQueryRange;
  if (cellSize < 0.01)
    return;
  const gridWidth = Math.ceil((maxX - minX) / cellSize) + 1;
  const gridHeight = Math.ceil((maxZ - minZ) / cellSize) + 1;
  const gridSize = gridWidth * gridHeight;
  const grid = new Array(gridSize);
  for (const agentId of agentIds) {
    const agent = crowd2.agents[agentId];
    const x = agent.position[0];
    const z = agent.position[2];
    const ix = Math.floor((x - minX) / cellSize);
    const iz = Math.floor((z - minZ) / cellSize);
    const key = iz * gridWidth + ix;
    let cell = grid[key];
    if (!cell) {
      cell = [];
      grid[key] = cell;
    }
    cell.push(agentId);
  }
  for (const agentId of agentIds) {
    const agent = crowd2.agents[agentId];
    const queryRangeSqr = agent.collisionQueryRange * agent.collisionQueryRange;
    const x = agent.position[0];
    const z = agent.position[2];
    const ix = Math.floor((x - minX) / cellSize);
    const iz = Math.floor((z - minZ) / cellSize);
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        const checkZ = iz + dz;
        const checkX = ix + dx;
        if (checkX < 0 || checkX >= gridWidth || checkZ < 0 || checkZ >= gridHeight)
          continue;
        const cellKey = checkZ * gridWidth + checkX;
        const cell = grid[cellKey];
        if (!cell)
          continue;
        for (const otherAgentId of cell) {
          if (otherAgentId === agentId)
            continue;
          const other = crowd2.agents[otherAgentId];
          const dx2 = agent.position[0] - other.position[0];
          const dy = agent.position[1] - other.position[1];
          const dz2 = agent.position[2] - other.position[2];
          const distSqr = dx2 * dx2 + dy * dy + dz2 * dz2;
          if (distSqr < queryRangeSqr) {
            agent.neis.push({ agentId: otherAgentId, dist: distSqr });
          }
        }
      }
    }
  }
};
var updateLocalBoundaries = (crowd2, navMesh) => {
  for (const agentId in crowd2.agents) {
    const agent = crowd2.agents[agentId];
    if (agent.state !== AgentState.WALKING || agent.corridor.path.length === 0) {
      continue;
    }
    const updateThreshold = agent.collisionQueryRange * 0.25;
    const movedDistance = vec3_exports.distance(agent.position, agent.boundary.center);
    if (movedDistance > updateThreshold || !isLocalBoundaryValid(agent.boundary, navMesh, agent.queryFilter)) {
      updateLocalBoundary(agent.boundary, agent.corridor.path[0], agent.position, agent.collisionQueryRange, navMesh, agent.queryFilter);
    }
  }
};
var updateCorners = (crowd2, navMesh) => {
  for (const agentId in crowd2.agents) {
    const agent = crowd2.agents[agentId];
    if (agent.state !== AgentState.WALKING || agent.targetState === AgentTargetState.NONE || agent.targetState === AgentTargetState.VELOCITY) {
      vec3_exports.set(agent.desiredVelocity, 0, 0, 0);
      continue;
    }
    if (agent.state !== AgentState.WALKING || agent.targetState !== AgentTargetState.VALID) {
      vec3_exports.set(agent.desiredVelocity, 0, 0, 0);
      continue;
    }
    const corners = findCorners(agent.corridor, navMesh, 3);
    if (!corners) {
      vec3_exports.set(agent.desiredVelocity, 0, 0, 0);
      continue;
    }
    agent.corners = corners;
    if ((agent.updateFlags & CrowdUpdateFlags.OPTIMIZE_VIS) !== 0 && agent.corners.length > 0) {
      const targetIndex = Math.min(1, agent.corners.length - 1);
      const target = agent.corners[targetIndex].position;
      optimizePathVisibility(agent.corridor, target, agent.pathOptimizationRange, navMesh, agent.queryFilter);
    }
  }
};
var dist2dSqr = (a, b) => {
  const dx = b[0] - a[0];
  const dz = b[2] - a[2];
  return dx * dx + dz * dz;
};
var agentIsOverOffMeshConnection = (agent, radius) => {
  if (agent.corners.length === 0)
    return false;
  const lastCorner = agent.corners[agent.corners.length - 1];
  if (lastCorner.type !== NodeType.OFFMESH)
    return false;
  const dist3 = dist2dSqr(agent.position, lastCorner.position);
  return dist3 < radius * radius;
};
var updateOffMeshConnectionTriggers = (crowd2, navMesh) => {
  for (const agentId in crowd2.agents) {
    const agent = crowd2.agents[agentId];
    if (agent.state !== AgentState.WALKING || agent.targetState === AgentTargetState.NONE || agent.targetState === AgentTargetState.VELOCITY) {
      continue;
    }
    const triggerRadius = agent.radius * 2.25;
    if (agentIsOverOffMeshConnection(agent, triggerRadius)) {
      const offMeshConnectionNode = agent.corners[agent.corners.length - 1].nodeRef;
      if (!offMeshConnectionNode)
        continue;
      const result = moveOverOffMeshConnection(agent.corridor, offMeshConnectionNode, navMesh);
      if (result === false)
        continue;
      agent.state = AgentState.OFFMESH;
      agent.offMeshAnimation = {
        t: 0,
        duration: agent.autoTraverseOffMeshConnections ? 0.5 : -1,
        startPosition: vec3_exports.clone(agent.position),
        endPosition: vec3_exports.clone(result.endPosition),
        nodeRef: result.offMeshNodeRef
      };
    }
  }
};
var completeOffMeshConnection = (crowd2, agentId) => {
  const agent = crowd2.agents[agentId];
  if (!agent)
    return false;
  if (agent.state !== AgentState.OFFMESH)
    return false;
  if (!agent.offMeshAnimation)
    return false;
  vec3_exports.copy(agent.position, agent.offMeshAnimation.endPosition);
  vec3_exports.set(agent.velocity, 0, 0, 0);
  vec3_exports.set(agent.desiredVelocity, 0, 0, 0);
  agent.offMeshAnimation = null;
  agent.state = AgentState.WALKING;
  return true;
};
var _calcStraightSteerDirection_direction = vec3_exports.create();
var calcStraightSteerDirection = (agent, corners) => {
  if (corners.length === 0) {
    vec3_exports.set(agent.desiredVelocity, 0, 0, 0);
    return;
  }
  const direction = vec3_exports.subtract(_calcStraightSteerDirection_direction, corners[0].position, agent.position);
  direction[1] = 0;
  vec3_exports.normalize(direction, direction);
  const speed = agent.maxSpeed;
  vec3_exports.scale(agent.desiredVelocity, direction, speed);
};
var _calcSmoothSteerDirection_dir0 = vec3_exports.create();
var _calcSmoothSteerDirection_dir1 = vec3_exports.create();
var _calcSmoothSteerDirection_direction = vec3_exports.create();
var calcSmoothSteerDirection = (agent, corners) => {
  if (corners.length === 0) {
    vec3_exports.set(agent.desiredVelocity, 0, 0, 0);
    return;
  }
  const ip0 = 0;
  const ip1 = Math.min(1, corners.length - 1);
  const p0 = corners[ip0].position;
  const p1 = corners[ip1].position;
  const dir0 = vec3_exports.subtract(_calcSmoothSteerDirection_dir0, p0, agent.position);
  const dir1 = vec3_exports.subtract(_calcSmoothSteerDirection_dir1, p1, agent.position);
  dir0[1] = 0;
  dir1[1] = 0;
  const len0 = vec3_exports.length(dir0);
  const len1 = vec3_exports.length(dir1);
  if (len1 > 1e-3) {
    vec3_exports.scale(dir1, dir1, 1 / len1);
  }
  const direction = _calcSmoothSteerDirection_direction;
  direction[0] = dir0[0] - dir1[0] * len0 * 0.5;
  direction[1] = 0;
  direction[2] = dir0[2] - dir1[2] * len0 * 0.5;
  vec3_exports.normalize(direction, direction);
  const speed = agent.maxSpeed;
  vec3_exports.scale(agent.desiredVelocity, direction, speed);
};
var _getDistanceToGoalStart = vec2_exports.create();
var _getDistanceToGoalEnd = vec2_exports.create();
var getDistanceToGoal = (agent, range) => {
  if (agent.corners.length === 0)
    return range;
  const endPosition = agent.corners[agent.corners.length - 1];
  const isEndOfPath = (endPosition.flags & StraightPathPointFlags.END) !== 0;
  if (!isEndOfPath)
    return range;
  vec2_exports.set(_getDistanceToGoalStart, endPosition.position[0], endPosition.position[2]);
  vec2_exports.set(_getDistanceToGoalEnd, agent.position[0], agent.position[2]);
  const dist3 = vec2_exports.distance(_getDistanceToGoalStart, _getDistanceToGoalEnd);
  return Math.min(range, dist3);
};
var _updateSteering_separationDisp = vec3_exports.create();
var _updateSteering_separationDiff = vec3_exports.create();
var updateSteering = (crowd2) => {
  for (const agentId in crowd2.agents) {
    const agent = crowd2.agents[agentId];
    if (agent.targetState === AgentTargetState.VELOCITY) {
      vec3_exports.copy(agent.desiredVelocity, agent.targetPosition);
      continue;
    }
    const anticipateTurns = (agent.updateFlags & CrowdUpdateFlags.ANTICIPATE_TURNS) !== 0;
    if (anticipateTurns) {
      calcSmoothSteerDirection(agent, agent.corners);
    } else {
      calcStraightSteerDirection(agent, agent.corners);
    }
    const slowDownRadius = agent.radius * 2;
    const speedScale = getDistanceToGoal(agent, slowDownRadius) / slowDownRadius;
    agent.desiredSpeed = agent.maxSpeed;
    vec3_exports.scale(agent.desiredVelocity, agent.desiredVelocity, speedScale);
    if ((agent.updateFlags & CrowdUpdateFlags.SEPARATION) !== 0) {
      const separationDist = agent.collisionQueryRange;
      const invSeparationDist = 1 / separationDist;
      const separationWeight = agent.separationWeight;
      let w = 0;
      const disp = _updateSteering_separationDisp;
      vec3_exports.set(disp, 0, 0, 0);
      for (let j = 0; j < agent.neis.length; j++) {
        const neiId = agent.neis[j].agentId;
        const nei = crowd2.agents[neiId];
        if (!nei)
          continue;
        const diff = vec3_exports.subtract(_updateSteering_separationDiff, agent.position, nei.position);
        diff[1] = 0;
        const distSqr = vec3_exports.squaredLength(diff);
        if (distSqr < 1e-5)
          continue;
        if (distSqr > separationDist * separationDist)
          continue;
        const dist3 = Math.sqrt(distSqr);
        const weight = separationWeight * (1 - dist3 * invSeparationDist * (dist3 * invSeparationDist));
        vec3_exports.scaleAndAdd(disp, disp, diff, weight / dist3);
        w += 1;
      }
      if (w > 1e-4) {
        vec3_exports.scaleAndAdd(agent.desiredVelocity, agent.desiredVelocity, disp, 1 / w);
        const speedSqr = vec3_exports.squaredLength(agent.desiredVelocity);
        const desiredSqr = agent.desiredSpeed * agent.desiredSpeed;
        if (speedSqr > desiredSqr && speedSqr > 0) {
          vec3_exports.scale(agent.desiredVelocity, agent.desiredVelocity, Math.sqrt(desiredSqr / speedSqr));
        }
      }
    }
  }
};
var updateVelocityPlanning = (crowd2) => {
  for (const agentId in crowd2.agents) {
    const agent = crowd2.agents[agentId];
    if (agent.state !== AgentState.WALKING)
      continue;
    if (agent.updateFlags & CrowdUpdateFlags.OBSTACLE_AVOIDANCE) {
      resetObstacleAvoidanceQuery(agent.obstacleAvoidanceQuery);
      for (const neighbor of agent.neis) {
        const neighborAgent = crowd2.agents[neighbor.agentId];
        addCircleObstacle(agent.obstacleAvoidanceQuery, neighborAgent.position, neighborAgent.radius, neighborAgent.velocity, neighborAgent.desiredVelocity);
      }
      for (const segment of agent.boundary.segments) {
        const s = segment.s;
        const p1 = [s[0], s[1], s[2]];
        const p2 = [s[3], s[4], s[5]];
        const triArea = (agent.position[0] - p1[0]) * (p2[2] - p1[2]) - (agent.position[2] - p1[2]) * (p2[0] - p1[0]);
        if (triArea < 0) {
          continue;
        }
        addSegmentObstacle(agent.obstacleAvoidanceQuery, p1, p2);
      }
      sampleVelocityAdaptive(agent.obstacleAvoidanceQuery, agent.position, agent.radius, agent.maxSpeed, agent.velocity, agent.desiredVelocity, agent.obstacleAvoidance, agent.newVelocity, agent.obstacleAvoidanceDebugData);
    } else {
      vec3_exports.copy(agent.newVelocity, agent.desiredVelocity);
    }
  }
};
var _integrateDv = vec3_exports.create();
var integrate = (crowd2, deltaTime) => {
  for (const agentId in crowd2.agents) {
    const agent = crowd2.agents[agentId];
    if (agent.state !== AgentState.WALKING)
      continue;
    const maxDelta = agent.maxAcceleration * deltaTime;
    const dv = vec3_exports.subtract(_integrateDv, agent.newVelocity, agent.velocity);
    const ds = vec3_exports.length(dv);
    if (ds > maxDelta) {
      vec3_exports.scale(dv, dv, maxDelta / ds);
    }
    vec3_exports.add(agent.velocity, agent.velocity, dv);
    if (vec3_exports.length(agent.velocity) > 1e-4) {
      vec3_exports.scaleAndAdd(agent.position, agent.position, agent.velocity, deltaTime);
    } else {
      vec3_exports.set(agent.velocity, 0, 0, 0);
    }
  }
};
var _handleCollisions_diff = vec3_exports.create();
var handleCollisions = (crowd2) => {
  const COLLISION_RESOLVE_FACTOR = 0.7;
  const agentIds = Object.keys(crowd2.agents);
  const agents = agentIds.map((id) => crowd2.agents[id]);
  for (let iter = 0; iter < 4; iter++) {
    for (let i = 0; i < agents.length; i++) {
      const agent = agents[i];
      if (agent.state !== AgentState.WALKING) {
        continue;
      }
      vec3_exports.set(agent.displacement, 0, 0, 0);
      let w = 0;
      for (let j = 0; j < agent.neis.length; j++) {
        const neiAgentId = agent.neis[j].agentId;
        const nei = crowd2.agents[neiAgentId];
        if (!nei)
          continue;
        const diff = vec3_exports.subtract(_handleCollisions_diff, agent.position, nei.position);
        diff[1] = 0;
        const distSqr = vec3_exports.squaredLength(diff);
        const combinedRadius = agent.radius + nei.radius;
        if (distSqr > combinedRadius * combinedRadius) {
          continue;
        }
        const dist3 = Math.sqrt(distSqr);
        let pen = combinedRadius - dist3;
        if (dist3 < 1e-4) {
          const idx0 = i;
          const idx1 = agentIds.indexOf(neiAgentId);
          if (idx0 > idx1) {
            vec3_exports.set(diff, -agent.desiredVelocity[2], 0, agent.desiredVelocity[0]);
          } else {
            vec3_exports.set(diff, agent.desiredVelocity[2], 0, -agent.desiredVelocity[0]);
          }
          pen = 0.01;
        } else {
          pen = 1 / dist3 * (pen * 0.5) * COLLISION_RESOLVE_FACTOR;
        }
        vec3_exports.scaleAndAdd(agent.displacement, agent.displacement, diff, pen);
        w += 1;
      }
      if (w > 1e-4) {
        const iw = 1 / w;
        vec3_exports.scale(agent.displacement, agent.displacement, iw);
      }
    }
    for (let i = 0; i < agents.length; i++) {
      const agent = agents[i];
      if (agent.state !== AgentState.WALKING) {
        continue;
      }
      vec3_exports.add(agent.position, agent.position, agent.displacement);
    }
  }
};
var updateCorridors = (crowd2, navMesh) => {
  for (const agentId in crowd2.agents) {
    const agent = crowd2.agents[agentId];
    if (agent.state !== AgentState.WALKING)
      continue;
    movePosition(agent.corridor, agent.position, navMesh, agent.queryFilter);
    vec3_exports.copy(agent.position, agent.corridor.position);
    if (agent.targetState === AgentTargetState.NONE || agent.targetState === AgentTargetState.VELOCITY) {
      reset(agent.corridor, agent.corridor.path[0], agent.position);
    }
  }
};
var offMeshConnectionUpdate = (crowd2, deltaTime) => {
  for (const agentId in crowd2.agents) {
    const agent = crowd2.agents[agentId];
    if (!agent.offMeshAnimation) {
      continue;
    }
    if (!agent.autoTraverseOffMeshConnections) {
      continue;
    }
    const anim = agent.offMeshAnimation;
    anim.t += deltaTime;
    if (anim.t >= anim.duration) {
      agent.offMeshAnimation = null;
      agent.state = AgentState.WALKING;
      continue;
    }
    const progress = anim.t / anim.duration;
    vec3_exports.lerp(agent.position, anim.startPosition, anim.endPosition, progress);
    vec3_exports.set(agent.velocity, 0, 0, 0);
    vec3_exports.set(agent.desiredVelocity, 0, 0, 0);
  }
};
var updateTopologyOptimization = (crowd2, navMesh, deltaTime) => {
  const OPT_TIME_THR = 0.5;
  const OPT_MAX_AGENTS = 1;
  const queue = [];
  for (const agentId in crowd2.agents) {
    const agent = crowd2.agents[agentId];
    if (agent.state !== AgentState.WALKING)
      continue;
    if (agent.targetState === AgentTargetState.NONE || agent.targetState === AgentTargetState.VELOCITY)
      continue;
    if ((agent.updateFlags & CrowdUpdateFlags.OPTIMIZE_TOPO) === 0)
      continue;
    agent.topologyOptTime += deltaTime;
    if (agent.topologyOptTime >= OPT_TIME_THR) {
      if (queue.length === 0) {
        queue.push({ agentId, time: agent.topologyOptTime });
      } else if (agent.topologyOptTime <= queue[queue.length - 1].time) {
        if (queue.length < OPT_MAX_AGENTS) {
          queue.push({ agentId, time: agent.topologyOptTime });
        }
      } else {
        let insertIdx = 0;
        for (let i = 0; i < queue.length; i++) {
          if (agent.topologyOptTime >= queue[i].time) {
            insertIdx = i;
            break;
          }
        }
        queue.splice(insertIdx, 0, { agentId, time: agent.topologyOptTime });
        if (queue.length > OPT_MAX_AGENTS) {
          queue.length = OPT_MAX_AGENTS;
        }
      }
    }
  }
  for (const item of queue) {
    const agent = crowd2.agents[item.agentId];
    optimizePathTopology(agent.corridor, navMesh, agent.queryFilter);
    agent.topologyOptTime = 0;
  }
};
var update = (crowd2, navMesh, deltaTime) => {
  checkPathValidity(crowd2, navMesh, deltaTime);
  updateTopologyOptimization(crowd2, navMesh, deltaTime);
  updateMoveRequests(crowd2, navMesh, deltaTime);
  updateNeighbours(crowd2);
  updateLocalBoundaries(crowd2, navMesh);
  updateCorners(crowd2, navMesh);
  updateOffMeshConnectionTriggers(crowd2, navMesh);
  updateSteering(crowd2);
  updateVelocityPlanning(crowd2);
  integrate(crowd2, deltaTime);
  handleCollisions(crowd2);
  updateCorridors(crowd2, navMesh);
  offMeshConnectionUpdate(crowd2, deltaTime);
};
var isAgentAtTarget = (crowd2, agentId, threshold) => {
  const agent = crowd2.agents[agentId];
  if (!agent)
    return false;
  if (agent.targetState !== AgentTargetState.VALID)
    return false;
  if (agent.corners.length === 0)
    return false;
  const endPosition = agent.corners[agent.corners.length - 1];
  const isEndOfPath = (endPosition.flags & StraightPathPointFlags.END) !== 0;
  if (!isEndOfPath)
    return false;
  const arrivalThreshold = threshold ?? agent.radius;
  const dist3 = vec3_exports.distance(agent.position, endPosition.position);
  return dist3 <= arrivalThreshold;
};
var crowd = /* @__PURE__ */ Object.freeze({
  __proto__: null,
  get AgentState() {
    return AgentState;
  },
  get AgentTargetState() {
    return AgentTargetState;
  },
  get CrowdUpdateFlags() {
    return CrowdUpdateFlags;
  },
  DEFAULT_OBSTACLE_AVOIDANCE_PARAMS,
  addAgent,
  completeOffMeshConnection,
  create: create$1,
  isAgentAtTarget,
  removeAgent,
  requestMoveTarget,
  requestMoveVelocity,
  resetMoveTarget,
  update
});
function generateSoloNavMesh(input, options) {
  const ctx = BuildContext.create();
  BuildContext.start(ctx, "navmesh generation");
  const { positions, indices } = input;
  const { cellSize, cellHeight, walkableRadiusVoxels, walkableRadiusWorld, walkableClimbVoxels, walkableClimbWorld, walkableHeightVoxels, walkableHeightWorld, walkableSlopeAngleDegrees, borderSize, minRegionArea, mergeRegionArea, maxSimplificationError, maxEdgeLength, maxVerticesPerPoly, detailSampleDistance, detailSampleMaxError } = options;
  BuildContext.start(ctx, "mark walkable triangles");
  const triAreaIds = new Uint8Array(indices.length / 3).fill(0);
  markWalkableTriangles(positions, indices, triAreaIds, walkableSlopeAngleDegrees);
  BuildContext.end(ctx, "mark walkable triangles");
  BuildContext.start(ctx, "rasterize triangles");
  const bounds = calculateMeshBounds(box3_exports.create(), positions, indices);
  const [heightfieldWidth, heightfieldHeight] = calculateGridSize(vec2_exports.create(), bounds, cellSize);
  const heightfield = createHeightfield(heightfieldWidth, heightfieldHeight, bounds, cellSize, cellHeight);
  rasterizeTriangles(ctx, heightfield, positions, indices, triAreaIds, walkableClimbVoxels);
  BuildContext.end(ctx, "rasterize triangles");
  BuildContext.start(ctx, "filter walkable surfaces");
  filterLowHangingWalkableObstacles(heightfield, walkableClimbVoxels);
  filterLedgeSpans(heightfield, walkableHeightVoxels, walkableClimbVoxels);
  filterWalkableLowHeightSpans(heightfield, walkableHeightVoxels);
  BuildContext.end(ctx, "filter walkable surfaces");
  BuildContext.start(ctx, "build compact heightfield");
  const compactHeightfield = buildCompactHeightfield(ctx, walkableHeightVoxels, walkableClimbVoxels, heightfield);
  BuildContext.end(ctx, "build compact heightfield");
  BuildContext.start(ctx, "erode walkable area");
  erodeWalkableArea(walkableRadiusVoxels, compactHeightfield);
  BuildContext.end(ctx, "erode walkable area");
  BuildContext.start(ctx, "build compact heightfield distance field");
  buildDistanceField(compactHeightfield);
  BuildContext.end(ctx, "build compact heightfield distance field");
  BuildContext.start(ctx, "build compact heightfield regions");
  buildRegions(ctx, compactHeightfield, borderSize, minRegionArea, mergeRegionArea);
  BuildContext.end(ctx, "build compact heightfield regions");
  BuildContext.start(ctx, "trace and simplify region contours");
  const contourSet = buildContours(ctx, compactHeightfield, maxSimplificationError, maxEdgeLength, ContourBuildFlags.CONTOUR_TESS_WALL_EDGES);
  BuildContext.end(ctx, "trace and simplify region contours");
  BuildContext.start(ctx, "build polygons mesh from contours");
  const polyMesh = buildPolyMesh(ctx, contourSet, maxVerticesPerPoly);
  for (let polyIndex = 0; polyIndex < polyMesh.nPolys; polyIndex++) {
    if (polyMesh.areas[polyIndex] === WALKABLE_AREA) {
      polyMesh.areas[polyIndex] = 0;
    }
    if (polyMesh.areas[polyIndex] === 0) {
      polyMesh.flags[polyIndex] = 1;
    }
  }
  BuildContext.end(ctx, "build polygons mesh from contours");
  BuildContext.start(ctx, "build detail mesh from contours");
  const polyMeshDetail = buildPolyMeshDetail(ctx, polyMesh, compactHeightfield, detailSampleDistance, detailSampleMaxError);
  BuildContext.end(ctx, "build detail mesh from contours");
  BuildContext.end(ctx, "navmesh generation");
  const intermediates = {
    buildContext: ctx,
    input: {
      positions,
      indices
    },
    triAreaIds,
    heightfield,
    compactHeightfield,
    contourSet,
    polyMesh,
    polyMeshDetail
  };
  const nav = createNavMesh();
  nav.tileWidth = polyMesh.bounds[3] - polyMesh.bounds[0];
  nav.tileHeight = polyMesh.bounds[5] - polyMesh.bounds[2];
  box3_exports.min(nav.origin, polyMesh.bounds);
  const tilePolys = polyMeshToTilePolys(polyMesh);
  const tileDetailMesh = polyMeshDetailToTileDetailMesh(tilePolys.polys, polyMeshDetail);
  const tileParams = {
    bounds: polyMesh.bounds,
    vertices: tilePolys.vertices,
    polys: tilePolys.polys,
    detailMeshes: tileDetailMesh.detailMeshes,
    detailVertices: tileDetailMesh.detailVertices,
    detailTriangles: tileDetailMesh.detailTriangles,
    tileX: 0,
    tileY: 0,
    tileLayer: 0,
    cellSize,
    cellHeight,
    walkableHeight: walkableHeightWorld,
    walkableRadius: walkableRadiusWorld,
    walkableClimb: walkableClimbWorld
  };
  const tile = buildTile(tileParams);
  addTile(nav, tile);
  return {
    navMesh: nav,
    intermediates
  };
}
var calculateTriangleBounds = (vertices, indices, triIndex) => {
  const i0 = indices[triIndex * 3 + 0] * 3;
  const i1 = indices[triIndex * 3 + 1] * 3;
  const i2 = indices[triIndex * 3 + 2] * 3;
  const v0x = vertices[i0 + 0];
  const v0z = vertices[i0 + 2];
  const v1x = vertices[i1 + 0];
  const v1z = vertices[i1 + 2];
  const v2x = vertices[i2 + 0];
  const v2z = vertices[i2 + 2];
  return [
    [Math.min(v0x, v1x, v2x), Math.min(v0z, v1z, v2z)],
    [Math.max(v0x, v1x, v2x), Math.max(v0z, v1z, v2z)]
  ];
};
var calculateExtents = (items, min4, max4) => {
  const bounds = [
    [items[min4].bounds[0][0], items[min4].bounds[0][1]],
    [items[min4].bounds[1][0], items[min4].bounds[1][1]]
  ];
  for (let i = min4 + 1; i < max4; i++) {
    const item = items[i];
    bounds[0][0] = Math.min(bounds[0][0], item.bounds[0][0]);
    bounds[0][1] = Math.min(bounds[0][1], item.bounds[0][1]);
    bounds[1][0] = Math.max(bounds[1][0], item.bounds[1][0]);
    bounds[1][1] = Math.max(bounds[1][1], item.bounds[1][1]);
  }
  return bounds;
};
var longestAxis2 = (x, y) => {
  return y > x ? 1 : 0;
};
var subdivide2 = (items, min4, max4, trisPerChunk, nodes, outTriangles, inTriangles) => {
  const nodeIndex = nodes.length;
  const count = max4 - min4;
  const node = {
    bounds: [
      [0, 0],
      [0, 0]
    ],
    index: 0,
    count: 0
  };
  nodes.push(node);
  if (count <= trisPerChunk) {
    node.bounds = calculateExtents(items, min4, max4);
    node.index = outTriangles.length / 3;
    node.count = count;
    for (let i = min4; i < max4; i++) {
      const triIndex = items[i].index;
      outTriangles.push(inTriangles[triIndex * 3 + 0], inTriangles[triIndex * 3 + 1], inTriangles[triIndex * 3 + 2]);
    }
  } else {
    node.bounds = calculateExtents(items, min4, max4);
    const axis = longestAxis2(node.bounds[1][0] - node.bounds[0][0], node.bounds[1][1] - node.bounds[0][1]);
    const sorted = items.slice(min4, max4).sort((a, b) => {
      return a.bounds[0][axis] - b.bounds[0][axis];
    });
    for (let i = 0; i < sorted.length; i++) {
      items[min4 + i] = sorted[i];
    }
    const split = min4 + Math.floor(count / 2);
    subdivide2(items, min4, split, trisPerChunk, nodes, outTriangles, inTriangles);
    subdivide2(items, split, max4, trisPerChunk, nodes, outTriangles, inTriangles);
    const escapeIndex = nodes.length - nodeIndex;
    node.index = -escapeIndex;
  }
};
var create6 = (vertices, indices, trisPerChunk = 256) => {
  const numTriangles = indices.length / 3;
  const items = [];
  for (let i = 0; i < numTriangles; i++) {
    items.push({
      bounds: calculateTriangleBounds(vertices, indices, i),
      index: i
    });
  }
  const nodes = [];
  const triangles = [];
  subdivide2(items, 0, numTriangles, trisPerChunk, nodes, triangles, indices);
  let maxTrisPerChunk = 0;
  for (const node of nodes) {
    if (node.index >= 0 && node.count > maxTrisPerChunk) {
      maxTrisPerChunk = node.count;
    }
  }
  return {
    nodes,
    triangles,
    maxTrisPerChunk
  };
};
var checkOverlapRect = (aMin, aMax, bMin, bMax) => {
  if (aMin[0] > bMax[0] || aMax[0] < bMin[0])
    return false;
  if (aMin[1] > bMax[1] || aMax[1] < bMin[1])
    return false;
  return true;
};
var getChunksOverlappingRect = (chunkyTriMesh2, boundsMin, boundsMax) => {
  const { nodes } = chunkyTriMesh2;
  const result = [];
  let i = 0;
  while (i < nodes.length) {
    const node = nodes[i];
    const overlap = checkOverlapRect(boundsMin, boundsMax, node.bounds[0], node.bounds[1]);
    const isLeaf = node.index >= 0;
    if (isLeaf && overlap) {
      result.push(i);
    }
    if (overlap || isLeaf) {
      i++;
    } else {
      i += -node.index;
    }
  }
  return result;
};
var getTrianglesInRect = (chunkyTriMesh2, boundsMin, boundsMax) => {
  const chunks = getChunksOverlappingRect(chunkyTriMesh2, boundsMin, boundsMax);
  const result = [];
  for (const chunkIndex of chunks) {
    const node = chunkyTriMesh2.nodes[chunkIndex];
    const startIndex = node.index * 3;
    const endIndex = startIndex + node.count * 3;
    for (let i = startIndex; i < endIndex; i++) {
      result.push(chunkyTriMesh2.triangles[i]);
    }
  }
  return result;
};
var checkOverlapSegment = (p, q, bMin, bMax) => {
  const EPSILON3 = 1e-6;
  let tMin = 0;
  let tMax = 1;
  const d = [q[0] - p[0], q[1] - p[1]];
  for (let i = 0; i < 2; i++) {
    if (Math.abs(d[i]) < EPSILON3) {
      if (p[i] < bMin[i] || p[i] > bMax[i]) {
        return false;
      }
    } else {
      const ood = 1 / d[i];
      let t1 = (bMin[i] - p[i]) * ood;
      let t2 = (bMax[i] - p[i]) * ood;
      if (t1 > t2) {
        [t1, t2] = [t2, t1];
      }
      tMin = Math.max(tMin, t1);
      tMax = Math.min(tMax, t2);
      if (tMin > tMax) {
        return false;
      }
    }
  }
  return true;
};
var getChunksOverlappingSegment = (chunkyTriMesh2, p, q) => {
  const { nodes } = chunkyTriMesh2;
  const result = [];
  let i = 0;
  while (i < nodes.length) {
    const node = nodes[i];
    const overlap = checkOverlapSegment(p, q, node.bounds[0], node.bounds[1]);
    const isLeaf = node.index >= 0;
    if (isLeaf && overlap) {
      result.push(i);
    }
    if (overlap || isLeaf) {
      i++;
    } else {
      i += -node.index;
    }
  }
  return result;
};
var chunkyTriMesh = /* @__PURE__ */ Object.freeze({
  __proto__: null,
  create: create6,
  getChunksOverlappingRect,
  getChunksOverlappingSegment,
  getTrianglesInRect
});
var buildNavMeshTile = (ctx, positions, inputChunkyTriMesh, tileBounds, cellSize, cellHeight, borderSize, walkableSlopeAngleDegrees, walkableClimbVoxels, walkableHeightVoxels, walkableRadiusVoxels, tileSizeVoxels, minRegionArea, mergeRegionArea, maxSimplificationError, maxEdgeLength, maxVerticesPerPoly, detailSampleDistance, detailSampleMaxError) => {
  const expandedTileBounds = box3_exports.clone(tileBounds);
  expandedTileBounds[0] -= borderSize * cellSize;
  expandedTileBounds[2] -= borderSize * cellSize;
  expandedTileBounds[3] += borderSize * cellSize;
  expandedTileBounds[5] += borderSize * cellSize;
  const tbmin = [expandedTileBounds[0], expandedTileBounds[2]];
  const tbmax = [expandedTileBounds[3], expandedTileBounds[5]];
  const chunks = getChunksOverlappingRect(inputChunkyTriMesh, tbmin, tbmax);
  const heightfieldWidth = Math.floor(tileSizeVoxels + borderSize * 2);
  const heightfieldHeight = Math.floor(tileSizeVoxels + borderSize * 2);
  const heightfield = createHeightfield(heightfieldWidth, heightfieldHeight, expandedTileBounds, cellSize, cellHeight);
  const triAreaIds = new Uint8Array(inputChunkyTriMesh.maxTrisPerChunk).fill(0);
  for (const chunkIndex of chunks) {
    const node = inputChunkyTriMesh.nodes[chunkIndex];
    const startIdx = node.index * 3;
    const triangleCount = node.count;
    const chunkTriangles = inputChunkyTriMesh.triangles.slice(startIdx, startIdx + triangleCount * 3);
    triAreaIds.fill(0);
    markWalkableTriangles(positions, chunkTriangles, triAreaIds.subarray(0, triangleCount), walkableSlopeAngleDegrees);
    rasterizeTriangles(ctx, heightfield, positions, chunkTriangles, triAreaIds.subarray(0, triangleCount), walkableClimbVoxels);
  }
  filterLowHangingWalkableObstacles(heightfield, walkableClimbVoxels);
  filterLedgeSpans(heightfield, walkableHeightVoxels, walkableClimbVoxels);
  filterWalkableLowHeightSpans(heightfield, walkableHeightVoxels);
  const compactHeightfield = buildCompactHeightfield(ctx, walkableHeightVoxels, walkableClimbVoxels, heightfield);
  erodeWalkableArea(walkableRadiusVoxels, compactHeightfield);
  buildDistanceField(compactHeightfield);
  buildRegions(ctx, compactHeightfield, borderSize, minRegionArea, mergeRegionArea);
  const contourSet = buildContours(ctx, compactHeightfield, maxSimplificationError, maxEdgeLength, ContourBuildFlags.CONTOUR_TESS_WALL_EDGES);
  const polyMesh = buildPolyMesh(ctx, contourSet, maxVerticesPerPoly);
  for (let polyIndex = 0; polyIndex < polyMesh.nPolys; polyIndex++) {
    if (polyMesh.areas[polyIndex] === WALKABLE_AREA) {
      polyMesh.areas[polyIndex] = 0;
    }
    if (polyMesh.areas[polyIndex] === 0) {
      polyMesh.flags[polyIndex] = 1;
    }
  }
  const polyMeshDetail = buildPolyMeshDetail(ctx, polyMesh, compactHeightfield, detailSampleDistance, detailSampleMaxError);
  return {
    triAreaIds,
    expandedTileBounds,
    heightfield,
    compactHeightfield,
    contourSet,
    polyMesh,
    polyMeshDetail
  };
};
function generateTiledNavMesh(input, options) {
  const { positions, indices } = input;
  const { cellSize, cellHeight, tileSizeVoxels, tileSizeWorld, walkableRadiusVoxels, walkableRadiusWorld, walkableClimbVoxels, walkableClimbWorld, walkableHeightVoxels, walkableHeightWorld, walkableSlopeAngleDegrees, borderSize, minRegionArea, mergeRegionArea, maxSimplificationError, maxEdgeLength, maxVerticesPerPoly, detailSampleDistance, detailSampleMaxError } = options;
  const ctx = BuildContext.create();
  const meshBounds = calculateMeshBounds(box3_exports.create(), positions, indices);
  const gridSize = calculateGridSize(vec2_exports.create(), meshBounds, cellSize);
  const nav = createNavMesh();
  nav.tileWidth = tileSizeWorld;
  nav.tileHeight = tileSizeWorld;
  box3_exports.min(nav.origin, meshBounds);
  const inputChunkyTriMesh = create6(positions, indices);
  const intermediates = {
    buildContext: ctx,
    input: {
      positions,
      indices
    },
    inputBounds: meshBounds,
    chunkyTriMesh: inputChunkyTriMesh,
    triAreaIds: [],
    heightfield: [],
    compactHeightfield: [],
    contourSet: [],
    polyMesh: [],
    polyMeshDetail: []
  };
  const nTilesX = Math.floor((gridSize[0] + tileSizeVoxels - 1) / tileSizeVoxels);
  const nTilesY = Math.floor((gridSize[1] + tileSizeVoxels - 1) / tileSizeVoxels);
  for (let tileX = 0; tileX < nTilesX; tileX++) {
    for (let tileY = 0; tileY < nTilesY; tileY++) {
      const tileBounds = [
        meshBounds[0] + tileX * tileSizeWorld,
        meshBounds[1],
        meshBounds[2] + tileY * tileSizeWorld,
        meshBounds[0] + (tileX + 1) * tileSizeWorld,
        meshBounds[4],
        meshBounds[2] + (tileY + 1) * tileSizeWorld
      ];
      const { triAreaIds, polyMesh, polyMeshDetail, heightfield, compactHeightfield, contourSet } = buildNavMeshTile(ctx, positions, inputChunkyTriMesh, tileBounds, cellSize, cellHeight, borderSize, walkableSlopeAngleDegrees, walkableClimbVoxels, walkableHeightVoxels, walkableRadiusVoxels, tileSizeVoxels, minRegionArea, mergeRegionArea, maxSimplificationError, maxEdgeLength, maxVerticesPerPoly, detailSampleDistance, detailSampleMaxError);
      if (polyMesh.vertices.length === 0)
        continue;
      intermediates.triAreaIds.push(triAreaIds);
      intermediates.heightfield.push(heightfield);
      intermediates.compactHeightfield.push(compactHeightfield);
      intermediates.contourSet.push(contourSet);
      intermediates.polyMesh.push(polyMesh);
      intermediates.polyMeshDetail.push(polyMeshDetail);
      const tilePolys = polyMeshToTilePolys(polyMesh);
      const tileDetailMesh = polyMeshDetailToTileDetailMesh(tilePolys.polys, polyMeshDetail);
      const tileParams = {
        bounds: polyMesh.bounds,
        vertices: tilePolys.vertices,
        polys: tilePolys.polys,
        detailMeshes: tileDetailMesh.detailMeshes,
        detailVertices: tileDetailMesh.detailVertices,
        detailTriangles: tileDetailMesh.detailTriangles,
        tileX,
        tileY,
        tileLayer: 0,
        cellSize,
        cellHeight,
        walkableHeight: walkableHeightWorld,
        walkableRadius: walkableRadiusWorld,
        walkableClimb: walkableClimbWorld
      };
      const tile = buildTile(tileParams);
      addTile(nav, tile);
    }
  }
  return {
    navMesh: nav,
    intermediates
  };
}
var mergePositionsAndIndices = (meshes) => {
  const mergedPositions = [];
  const mergedIndices = [];
  const positionToIndex = {};
  let indexCounter = 0;
  for (const { positions, indices } of meshes) {
    for (let i = 0; i < indices.length; i++) {
      const pt = indices[i] * 3;
      const x = positions[pt];
      const y = positions[pt + 1];
      const z = positions[pt + 2];
      const key = `${x}_${y}_${z}`;
      let idx = positionToIndex[key];
      if (!idx) {
        positionToIndex[key] = idx = indexCounter;
        mergedPositions.push(x, y, z);
        indexCounter++;
      }
      mergedIndices.push(idx);
    }
  }
  return [mergedPositions, mergedIndices];
};
var floodFillNavMesh = (navMesh, startNodeRefs) => {
  const visited = /* @__PURE__ */ new Set();
  const queue = [];
  for (const startRef of startNodeRefs) {
    queue.push(startRef);
  }
  while (queue.length > 0) {
    const currentNodeRef = queue.shift();
    if (visited.has(currentNodeRef))
      continue;
    visited.add(currentNodeRef);
    const nodeIndex = getNodeRefIndex(currentNodeRef);
    const node = navMesh.nodes[nodeIndex];
    for (const linkIndex of node.links) {
      const link = navMesh.links[linkIndex];
      if (visited.has(link.toNodeRef))
        continue;
      queue.push(link.toNodeRef);
    }
  }
  const reachable = Array.from(visited);
  const unreachable = [];
  for (const tileId in navMesh.tiles) {
    const tile = navMesh.tiles[tileId];
    for (let polyIndex = 0; polyIndex < tile.polys.length; polyIndex++) {
      const node = getNodeByTileAndPoly(navMesh, tile, polyIndex);
      if (!visited.has(node.ref)) {
        unreachable.push(node.ref);
      }
    }
  }
  return { reachable, unreachable };
};
export {
  ANY_QUERY_FILTER,
  AREA_BORDER,
  AXIS_X,
  AXIS_Y,
  AXIS_Z,
  BORDER_REG,
  BORDER_VERTEX,
  BuildContext,
  BuildContextLogType,
  CONTOUR_REG_MASK,
  ContourBuildFlags,
  DEFAULT_QUERY_FILTER,
  DETAIL_EDGE_BOUNDARY,
  DIR_OFFSETS,
  DebugPrimitiveType,
  FindNodePathResultFlags,
  FindPathResultFlags,
  FindSmoothPathResultFlags,
  FindStraightPathOptions,
  FindStraightPathResultFlags,
  INVALID_NODE_REF,
  MAX_HEIGHT,
  MAX_LAYERS,
  MAX_NODE_INDEX,
  MAX_SEQUENCE,
  MESH_NULL_IDX,
  MULTIPLE_REGS,
  NODE_FLAG_CLOSED,
  NODE_FLAG_OPEN,
  NODE_FLAG_PARENT_DETACHED,
  NOT_CONNECTED,
  NULL_AREA,
  NodeType,
  OffMeshConnectionDirection,
  POLY_NEIS_FLAG_EXT_LINK,
  POLY_NEIS_FLAG_EXT_LINK_DIR_MASK,
  SlicedFindNodePathInitFlags,
  SlicedFindNodePathStatusFlags,
  SmoothPathPointFlags,
  StraightPathPointFlags,
  WALKABLE_AREA,
  addHeightfieldSpan,
  addOffMeshConnection,
  addSearchNode,
  addTile,
  blocks_exports as blocks,
  bubbleUpQueue,
  buildCompactHeightfield,
  buildContours,
  buildDistanceField,
  buildLayerRegions,
  buildPolyMesh,
  buildPolyMeshDetail,
  buildRegions,
  buildRegionsMonotone,
  buildTile,
  calculateGridSize,
  calculateMeshBounds,
  chunkyTriMesh,
  clearUnwalkableTriangles,
  createCompactHeightfieldDistancesHelper,
  createCompactHeightfieldRegionsHelper,
  createCompactHeightfieldSolidHelper,
  createDefaultQueryFilter,
  createFindNearestPolyResult,
  createGetClosestPointOnPolyResult,
  createGetPolyHeightResult,
  createHeightfield,
  createHeightfieldHelper,
  createNavMesh,
  createNavMeshBvTreeHelper,
  createNavMeshHelper,
  createNavMeshLinksHelper,
  createNavMeshOffMeshConnectionsHelper,
  createNavMeshPolyHelper,
  createNavMeshPortalsHelper,
  createNavMeshTileBvTreeHelper,
  createNavMeshTileHelper,
  createNavMeshTilePortalsHelper,
  createPolyMeshDetailHelper,
  createPolyMeshHelper,
  createRawContoursHelper,
  createSearchNodesHelper,
  createSimplifiedContoursHelper,
  createSlicedNodePathQuery,
  createTriangleAreaIdsHelper,
  crowd,
  erodeAndMarkWalkableAreas,
  erodeWalkableArea,
  filterLedgeSpans,
  filterLowHangingWalkableObstacles,
  filterWalkableLowHeightSpans,
  finalizeSlicedFindNodePath,
  finalizeSlicedFindNodePathPartial,
  findLocalNeighbourhood,
  findNearestPoly,
  findNodePath,
  findPath,
  findRandomPoint,
  findRandomPointAroundCircle,
  findSmoothPath,
  findStraightPath,
  floodFillNavMesh,
  generateSoloNavMesh,
  generateTiledNavMesh,
  geometry,
  getClosestPointOnDetailEdges,
  getClosestPointOnPoly,
  getClosestPointOnPolyBoundary,
  getCon,
  getDirForOffset,
  getDirOffsetX,
  getDirOffsetY,
  getEdgeMidPoint,
  getNodeByRef,
  getNodeByTileAndPoly,
  getNodeRefIndex,
  getNodeRefSequence,
  getNodeRefType,
  getPolyHeight,
  getPolyWallSegments,
  getPortalPoints,
  getSearchNode,
  getTileAndPolyByRef,
  getTileAt,
  getTilesAt,
  initSlicedFindNodePath,
  isOffMeshConnectionConnected,
  isValidNodeRef,
  localBoundary,
  markBoxArea,
  markConvexPolyArea,
  markCylinderArea,
  markRotatedBoxArea,
  markWalkableTriangles,
  medianFilterWalkableArea,
  mergePositionsAndIndices,
  moveAlongSurface,
  obstacleAvoidance,
  pathCorridor,
  polyMeshDetailToTileDetailMesh,
  polyMeshToTilePolys,
  polygonsToNavMeshTilePolys,
  polysToTileDetailMesh,
  popNodeFromQueue,
  pushNodeToQueue,
  queryPolygons,
  queryPolygonsInTile,
  rasterizeBox,
  rasterizeCapsule,
  rasterizeConvex,
  rasterizeCylinder,
  rasterizeSphere,
  rasterizeTriangles,
  raycast,
  raycastWithCosts,
  reconnectOffMeshConnection,
  reindexNodeInQueue,
  removeOffMeshConnection,
  removeTile,
  serNodeRef,
  setCon,
  trickleDownQueue,
  updateSlicedFindNodePath,
  worldToTilePosition
};
