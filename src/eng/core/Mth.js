// net.minecraft.util.Mth: the parts the engine needs, with Java float rounding.

let SIN = null;
function table() {
  if (!SIN) {
    SIN = new Float32Array(65536);
    for (let i = 0; i < 65536; i++) SIN[i] = Math.sin((i * Math.PI * 2) / 65536);
  }
  return SIN;
}

/** Mth.sin (lookup table) */
export function sin(x) { return table()[Math.trunc(Math.fround(Math.fround(x) * 10430.378)) & 65535]; }
/** Mth.cos (lookup table) */
export function cos(x) { return table()[Math.trunc(Math.fround(Math.fround(Math.fround(x) * 10430.378) + 16384)) & 65535]; }

export function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }

// ---- Mth.atan2 (lookup-table version, bit for bit) ----
const buf = new DataView(new ArrayBuffer(8));
const doubleToLongBits = d => { buf.setFloat64(0, d); return buf.getBigInt64(0); };
const longBitsToDouble = l => { buf.setBigInt64(0, BigInt.asIntN(64, l)); return buf.getFloat64(0); };
const FRAC_BIAS = longBitsToDouble(4805340802404319232n);
const ASIN_TAB = new Float64Array(257), COS_TAB = new Float64Array(257);
for (let ind = 0; ind < 257; ind++) {
  const asinv = Math.asin(ind / 256);
  COS_TAB[ind] = Math.cos(asinv);
  ASIN_TAB[ind] = asinv;
}

/** Mth.fastInvSqrt */
export function fastInvSqrt(x) {
  const xhalf = 0.5 * x;
  const i = 6910469410427058090n - (doubleToLongBits(x) >> 1n);
  x = longBitsToDouble(i);
  return x * (1.5 - xhalf * x * x);
}

/** Mth.atan2 */
export function atan2(y, x) {
  const d2 = x * x + y * y;
  if (Number.isNaN(d2)) return NaN;
  const negY = y < 0; if (negY) y = -y;
  const negX = x < 0; if (negX) x = -x;
  const steep = y > x;
  if (steep) { const t = x; x = y; y = t; }
  const rinv = fastInvSqrt(d2);
  x *= rinv; y *= rinv;
  const yp = FRAC_BIAS + y;
  const index = Number(BigInt.asIntN(32, doubleToLongBits(yp)));
  const phi = ASIN_TAB[index], cPhi = COS_TAB[index];
  const sPhi = yp - FRAC_BIAS;
  const sd = y * cPhi - x * sPhi;
  const d = (6 + sd * sd) * sd * 0.16666666666666666;
  let theta = phi + d;
  if (steep) theta = Math.PI / 2 - theta;
  if (negX) theta = Math.PI - theta;
  if (negY) theta = -theta;
  return theta;
}

/** Mth.wrapDegrees(float) */
export function wrapDegreesF(angle) {
  let a = Math.fround(angle % 360);
  if (a >= 180) a = Math.fround(a - 360);
  if (a < -180) a = Math.fround(a + 360);
  return a;
}
