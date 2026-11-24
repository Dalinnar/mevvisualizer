// Small vanilla helpers the tree features use: int providers
// (net.minecraft.util.valueproviders), WeightedList, Util.shuffle/getRandom,
// Direction.Plane.getRandomDirection and the block state providers
// (levelgen.feature.stateproviders). Random call order matches vanilla, so a
// seeded level random gives the same tree as vanilla would with that seed.

import { DIRECTIONS, HORIZONTAL } from '../core/Direction.js';

// ---- IntProvider --------------------------------------------------------------

/** ConstantInt.of: no random draw. */
export const constantInt = value => ({ min: value, max: value, sample: () => value });

/** UniformInt.of: Mth.randomBetweenInclusive (one nextInt even when min == max). */
export const uniformInt = (min, max) => ({ min, max, sample: random => random.nextInt(max - min + 1) + min });

/** WeightedListInt: picks a provider by weight, then samples it. entries: [[provider, weight], ...] */
export function weightedListInt(entries) {
  const list = new WeightedList(entries);
  return {
    min: Math.min(...entries.map(([p]) => p.min)),
    max: Math.max(...entries.map(([p]) => p.max)),
    sample: random => list.getRandomOrThrow(random).sample(random),
  };
}

// ---- WeightedList -------------------------------------------------------------

/** net.minecraft.util.random.WeightedList: one nextInt(totalWeight) per pick (none when empty). */
export class WeightedList {
  /** @param {Array<[any, number]>} entries value and weight, in order */
  constructor(entries = []) {
    this.entries = entries;
    this.totalWeight = entries.reduce((s, [, w]) => s + w, 0);
  }
  isEmpty() { return this.entries.length === 0; }
  /** @returns the picked value, or null for an empty list (Optional.empty) */
  getRandom(random) {
    return this.entries.length === 0 ? null : this.getRandomOrThrow(random);
  }
  getRandomOrThrow(random) {
    if (this.entries.length === 0) throw new Error('Weighted list has no elements');
    let selection = random.nextInt(this.totalWeight);
    for (const [value, weight] of this.entries) {
      selection -= weight;
      if (selection < 0) return value;
    }
    throw new Error('unreachable');
  }
}

/** WeightedList.of(a, b, ...) with weight 1 each. */
export const weightedOf = (...values) => new WeightedList(values.map(v => [v, 1]));

// ---- Util / Direction randoms -------------------------------------------------

/** Util.shuffle (in place). */
export function shuffle(list, random) {
  for (let i = list.length; i > 1; i--) {
    const swapTo = random.nextInt(i);
    const t = list[i - 1]; list[i - 1] = list[swapTo]; list[swapTo] = t;
  }
  return list;
}

/** Util.getRandom(list) */
export const getRandom = (list, random) => list[random.nextInt(list.length)];

/** Direction.Plane.HORIZONTAL.getRandomDirection */
export const randomHorizontal = random => HORIZONTAL[random.nextInt(HORIZONTAL.length)];

/** Direction.allShuffled */
export const allDirectionsShuffled = random => shuffle([...DIRECTIONS], random);

// ---- BlockStateProvider -------------------------------------------------------
// getState(level, random, pos) and getOptionalState (null = nothing to place).

/** SimpleStateProvider (BlockStateProvider.of) */
export function simpleProvider(state) {
  return { getState: () => state, getOptionalState: () => state };
}

/** WeightedStateProvider: entries [[state, weight], ...] */
export function weightedProvider(entries) {
  const list = new WeightedList(entries);
  const pick = (level, random) => list.getRandomOrThrow(random);
  return { getState: pick, getOptionalState: pick };
}

/** RuleBasedStateProvider.ifTrueThenProvide(predicate, provider), no fallback. */
export function ruleBasedProvider(predicate, then) {
  const p = {
    getOptionalState(level, random, pos) {
      return predicate(level, pos) ? then.getOptionalState(level, random, pos) : null;
    },
    getState(level, random, pos) {
      return p.getOptionalState(level, random, pos) ?? level.getBlockState(pos);
    },
  };
  return p;
}

/** RandomizedIntStateProvider: the source state with an int property drawn from `values`. */
export function randomizedIntProvider(source, propName, values) {
  const p = {
    getState(level, random, pos) {
      const state = source.getState(level, random, pos);
      const R = level.registry;
      if (!R.hasProperty(state, propName)) return state;
      return R.setValue(state, propName, values.sample(random));
    },
  };
  p.getOptionalState = p.getState;
  return p;
}

/** BlockState.trySetValue */
export function trySetValue(registry, state, prop, value) {
  return registry.hasProperty(state, prop) ? registry.setValue(state, prop, value) : state;
}
