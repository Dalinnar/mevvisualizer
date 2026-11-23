// java.util.Random / LegacyRandomSource (48-bit LCG). Used where vanilla asks
// level.getRandom(), e.g. which dropper/dispenser slot fires. Vanilla seeds the
// level random from the clock, so exact values can't match a given world; the
// algorithm (and so the distribution and call pattern) is the same.

const MULT = 0x5DEECE66Dn;
const ADD = 0xBn;
const MASK = (1n << 48n) - 1n;

export class JavaRandom {
  constructor(seed = BigInt(Date.now())) {
    this.setSeed(seed);
  }

  setSeed(seed) {
    this.seed = (BigInt(seed) ^ MULT) & MASK;
  }

  next(bits) {
    this.seed = (this.seed * MULT + ADD) & MASK;
    return Number(BigInt.asIntN(32, this.seed >> BigInt(48 - bits)));
  }

  nextInt(bound) {
    if (bound === undefined) return this.next(32);
    if (bound <= 0) throw new Error('bound must be positive');
    if ((bound & -bound) === bound) return Number((BigInt(bound) * BigInt(this.next(31))) >> 31n);
    let r = this.next(31);
    const m = bound - 1;
    for (let u = r; ((u - (r = u % bound) + m) | 0) < 0; u = this.next(31));
    return r;
  }

  nextFloat() {
    return this.next(24) / (1 << 24);
  }

  /** BitRandomSource.nextDouble (LegacyRandomSource): 53 bits times the float constant 1.110223E-16F. */
  nextDouble() {
    const upper = this.next(26), lower = this.next(27);
    return (upper * 134217728 + lower) * Math.fround(1.110223e-16);
  }

  nextBoolean() {
    return this.next(1) !== 0;
  }
}
