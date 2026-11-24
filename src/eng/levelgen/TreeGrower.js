// Port of world.level.block.grower.TreeGrower (26.3): which tree a sapling
// grows (2x2 "mega" trees first, flower variants with bees), and the
// remove/restore of the saplings around Feature.place.

import { UPDATE_CLIENTS, UPDATE_INVISIBLE, UPDATE_KNOWN_SHAPE, UPDATE_SUPPRESS_DROPS, UPDATE_SKIP_BLOCK_ENTITY_SIDEEFFECTS, UPDATE_SKIP_ON_PLACE } from '../blocks/Block.js';
import { WeightedList, weightedOf } from './util.js';
import { treeFeatures } from './TreeFeatures.js';

// 818 and 260 in TreeGrower
const REMOVE_SAPLING_FLAGS = UPDATE_SKIP_ON_PLACE | UPDATE_SKIP_BLOCK_ENTITY_SIDEEFFECTS | UPDATE_SUPPRESS_DROPS | UPDATE_KNOWN_SHAPE | UPDATE_CLIENTS;
const RESET_SAPLING_FLAGS = UPDATE_SKIP_BLOCK_ENTITY_SIDEEFFECTS | UPDATE_INVISIBLE;

export class TreeGrower {
  constructor(name, trees, megaTrees, flowerTrees, shortestTreeType) {
    this.name = name;
    this.trees = trees;
    this.megaTrees = megaTrees;
    this.flowerTrees = flowerTrees;
    this.shortestTreeType = shortestTreeType;
  }

  getConfiguredFeature(random, hasFlowers) {
    return hasFlowers && !this.flowerTrees.isEmpty() ? this.flowerTrees.getRandom(random) : this.trees.getRandom(random);
  }

  getConfiguredMegaFeature(random) { return this.megaTrees.getRandom(random); }

  growTree(level, pos, state, random) {
    const features = treeFeatures(level.registry);
    const megaKey = this.getConfiguredMegaFeature(random);
    if (megaKey != null) {
      const twoByTwo = TreeGrower.findTwoByTwoSaplingPos(level, state, pos);
      if (twoByTwo) {
        const { offsetX, offsetZ, blocks } = twoByTwo;
        TreeGrower.removeSaplings(level, blocks);
        if (features[megaKey].place(level, random, pos.offset(offsetX, 0, offsetZ))) return true;
        TreeGrower.resetSaplings(level, blocks);
        return false;
      }
    }
    const key = this.getConfiguredFeature(random, this.hasFlowers(level, pos));
    if (key == null) return false;
    TreeGrower.removeSapling(level, pos);
    if (features[key].place(level, random, pos)) return true;
    TreeGrower.resetSaplings(level, [[state, pos]]);
    return false;
  }

  static getSurroundingBlockStates(level, pos, dx, dz) {
    return [[0, 0], [1, 0], [0, 1], [1, 1]].map(([x, z]) => {
      const p = pos.offset(dx + x, 0, dz + z);
      return [level.getBlockState(p), p];
    });
  }

  static removeSaplings(level, blocks) {
    for (const [, p] of blocks) TreeGrower.removeSapling(level, p);
  }

  /** The sapling becomes its fluid (water for a waterlogged propagule) or air. */
  static removeSapling(level, pos) {
    level.setBlock(pos, level.fluidLegacyBlock(level.getBlockState(pos)), REMOVE_SAPLING_FLAGS);
  }

  static resetSaplings(level, blocks) {
    for (const [s, p] of blocks) level.setBlock(p, s, RESET_SAPLING_FLAGS);
  }

  hasFlowers(level, pos) {
    for (let x = -2; x <= 2; x++) for (let y = -1; y <= 1; y++) for (let z = -2; z <= 2; z++) {
      if (level.isInTag(level.getStateAt(pos.x + x, pos.y + y, pos.z + z), 'flowers')) return true;
    }
    return false;
  }

  /** The base height of the shortest tree (bone meal needs that much room). @returns {number|null} */
  getMinimumHeight(level) {
    return this.shortestTreeType ? treeFeatures(level.registry)[this.shortestTreeType].trunkPlacer.getBaseHeight() : null;
  }

  canGrow(level, pos, state) {
    const key = this.getConfiguredFeature(level.random, this.hasFlowers(level, pos));
    const megaKey = this.getConfiguredMegaFeature(level.random);
    return key == null && megaKey != null ? TreeGrower.findTwoByTwoSaplingPos(level, state, pos) != null : true;
  }

  static findTwoByTwoSaplingPos(level, state, pos) {
    const block = level.blockOf(state);
    for (let dx = 0; dx >= -1; dx--) {
      for (let dz = 0; dz >= -1; dz--) {
        const blocks = TreeGrower.getSurroundingBlockStates(level, pos, dx, dz);
        if (blocks.every(([s]) => block.is(s))) return { offsetX: dx, offsetZ: dz, blocks };
      }
    }
    return null;
  }
}

const W = (...pairs) => new WeightedList(pairs);
const EMPTY = new WeightedList();

export const TREE_GROWERS = {
  oak: new TreeGrower('oak', W(['oak', 9], ['fancy_oak', 1]), EMPTY, W(['oak_bees_005', 9], ['fancy_oak_bees_005', 1]), 'oak'),
  spruce: new TreeGrower('spruce', weightedOf('spruce'), W(['mega_spruce', 1], ['mega_pine', 1]), EMPTY, 'spruce'),
  mangrove: new TreeGrower('mangrove', W(['mangrove', 15], ['tall_mangrove', 85]), EMPTY, EMPTY, 'mangrove'),
  azalea: new TreeGrower('azalea', weightedOf('azalea_tree'), EMPTY, EMPTY, 'azalea_tree'),
  birch: new TreeGrower('birch', weightedOf('birch'), EMPTY, weightedOf('birch_bees_005'), 'birch'),
  jungle: new TreeGrower('jungle', weightedOf('jungle_tree_no_vine'), weightedOf('mega_jungle_tree'), EMPTY, 'jungle_tree_no_vine'),
  acacia: new TreeGrower('acacia', weightedOf('acacia'), EMPTY, EMPTY, 'acacia'),
  cherry: new TreeGrower('cherry', weightedOf('cherry'), EMPTY, weightedOf('cherry_bees_005'), 'cherry'),
  dark_oak: new TreeGrower('dark_oak', EMPTY, weightedOf('dark_oak'), EMPTY, null),
  pale_oak: new TreeGrower('pale_oak', EMPTY, weightedOf('pale_oak_bonemeal'), EMPTY, null),
  poplar: new TreeGrower('poplar', W(['red_poplar', 1], ['orange_poplar', 1], ['yellow_poplar', 1]), EMPTY, EMPTY, 'red_poplar'),
};

/** The grower of a sapling block (Blocks.java: X_SAPLING -> TreeGrower.X, the propagule -> MANGROVE). */
export function growerForBlock(name) {
  if (name === 'minecraft:mangrove_propagule') return TREE_GROWERS.mangrove;
  const m = /^minecraft:(\w+)_sapling$/.exec(name);
  return (m && TREE_GROWERS[m[1]]) || null;
}

