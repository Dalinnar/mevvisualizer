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
