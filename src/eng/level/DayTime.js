// Time of day for daylight detectors: the overworld "day" timeline
// (data/minecraft/timeline/day.json, period 24000 ticks), sampled like
// KeyframeTrackSampler with the timeline's easing.
//
//   gameplay/sky_light_level  multiplies the dimension's sky light (15), linear
//   visual/sun_angle          0 -> 360 degrees from tick 6000, cubic bezier ease

const PERIOD = 24000;
const f = Math.fround;

// [ticks, value]
const SKY_LIGHT_KEYFRAMES = [[133, 1.0], [11867, 1.0], [13670, 0.26666668], [22330, 0.26666668]];
const SUN_ANGLE_BEZIER = [0.362, 0.241, 0.638, 0.759]; // x1, y1, x2, y2

/** KeyframeTrackSampler.sample for a looping track with linear (or given) easing. */
function sample(keyframes, ticks, ease = a => a) {
  const t = ((ticks % PERIOD) + PERIOD) % PERIOD;
  const n = keyframes.length;
  // Segments: each keyframe to the next, plus the wrap-around segment.
  let from = keyframes[n - 1], fromT = from[0] - PERIOD, to = keyframes[0], toT = to[0];
  for (let i = 0; i < n; i++) {
    const a = keyframes[i], b = keyframes[(i + 1) % n];
    const aT = a[0], bT = i + 1 < n ? b[0] : b[0] + PERIOD;
    if (t >= aT && t < bT) { from = a; fromT = aT; to = b; toT = bT; break; }
  }
  if (t <= fromT) return from[1];
  if (t >= toT) return to[1];
  const alpha = f((t - fromT) / (toT - fromT));
  const eased = ease(alpha);
  return f(from[1] + f(eased * f(to[1] - from[1])));
}

/** Level.skyDarken = (int)(15 - sky light level) */
export function skyDarken(dayTime) {
  const level = f(15 * sample(SKY_LIGHT_KEYFRAMES, dayTime));
  return Math.trunc(f(15 - level));
}

// EasingType.CubicBezier
function curve(v1, v2) { return [f(f(f(3 * v1) - f(3 * v2)) + 1), f(f(-6 * v1) + f(3 * v2)), f(3 * v1)]; }
const X = curve(SUN_ANGLE_BEZIER[0], SUN_ANGLE_BEZIER[2]);
const Y = curve(SUN_ANGLE_BEZIER[1], SUN_ANGLE_BEZIER[3]);
const sampleCurve = ([a, b, c], t) => f(f(f(f(f(a * t) + b) * t) + c) * t);
const sampleGradient = ([a, b, c], t) => f(f(f(f(f(3 * a) * t) + f(2 * b)) * t) + c);
function bezier(x) {
  let t = x;
  for (let i = 0; i < 4; i++) {
    const error = f(sampleCurve(X, t) - x);
    if (Math.abs(error) < 1e-5) return sampleCurve(Y, t);
    const gradient = sampleGradient(X, t);
    if (gradient < 1e-5) break;
    t = f(t - Math.min(0.25, Math.max(-0.25, f(error / gradient))));
  }
  let t0 = 0, t1 = 1;
  for (; t0 < t1; t = f(f(t1 + t0) / 2)) {
    const error = f(sampleCurve(X, t) - x);
    if (Math.abs(error) < 1e-5) break;
    if (error < 0) t0 = t; else t1 = t;
  }
  return sampleCurve(Y, t);
}

/** Sun angle in degrees: 0 at noon (6000), 180 at midnight (18000). */
export function sunAngle(dayTime) {
  // Keyframes [6000: 360] and [6000: 0]: one segment 0 -> 360 over the whole period.
  const t = ((dayTime - 6000) % PERIOD + PERIOD) % PERIOD;
  const alpha = f(t / PERIOD);
  return f(360 * bezier(alpha));
}
