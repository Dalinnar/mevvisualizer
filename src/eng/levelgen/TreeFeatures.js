// The tree configurations saplings can grow (data.worldgen.features.TreeFeatures,
// 26.3), built once per registry. Keys are the vanilla feature names.

import { DOWN } from '../core/Direction.js';
import { TreeFeature, twoLayersFeatureSize, threeLayersFeatureSize } from './TreeFeature.js';
import {
  StraightTrunkPlacer, GiantTrunkPlacer, MegaJungleTrunkPlacer, ForkingTrunkPlacer, DarkOakTrunkPlacer,
  FancyTrunkPlacer, CherryTrunkPlacer, BendingTrunkPlacer, UpwardsBranchingTrunkPlacer, PoplarTrunkPlacer,
} from './TrunkPlacers.js';
import {
  BlobFoliagePlacer, FancyFoliagePlacer, SpruceFoliagePlacer, MegaPineFoliagePlacer, MegaJungleFoliagePlacer,
  DarkOakFoliagePlacer, AcaciaFoliagePlacer, CherryFoliagePlacer, RandomSpreadFoliagePlacer, PoplarFoliagePlacer,
} from './FoliagePlacers.js';
import {
  AlterGroundDecorator, AttachedToLeavesDecorator, BeehiveDecorator, LeaveVineDecorator, TrunkVineDecorator,
  ShelfMushroomDecorator, MangroveRootPlacer,
} from './TreeDecorators.js';
import {
  constantInt, uniformInt, weightedListInt, simpleProvider, weightedProvider, ruleBasedProvider, randomizedIntProvider,
} from './util.js';

const cache = new WeakMap();

/** @returns {Record<string, TreeFeature>} */
export function treeFeatures(registry) {
  let features = cache.get(registry);
  if (!features) cache.set(registry, (features = build(registry)));
  return features;
}

function build(R) {
  const def = name => R.block(name).defaultBlockState();
  const of = name => simpleProvider(def(name));
  const tagPredicate = tag => (level, pos) => level.isInTag(level.getBlockState(pos), tag);

  // BlockStateProviders.SOIL_BENEATH_TREE / PODZOL_BENEATH_TREE
  const soil = ruleBasedProvider((level, pos) => !tagPredicate('cannot_replace_below_tree_trunk')(level, pos), of('dirt'));
  const podzol = ruleBasedProvider(tagPredicate('beneath_tree_podzol_replaceable'), of('podzol'));
  // BlockStateProviders.MANGROVE_PROPAGULE
  const propagule = R.block('mangrove_propagule');
  const hangingPropagule = randomizedIntProvider(simpleProvider(propagule.with(propagule.defaultBlockState(), 'hanging', true)), 'age', uniformInt(0, 4));

  const beehive001 = new BeehiveDecorator(0.01);
  const beehive005 = new BeehiveDecorator(0.05);

  const tree = (o) => new TreeFeature({ belowTrunkProvider: soil, ...o });
  const straightBlob = (log, leaves, base, a, b, decorators = []) => tree({
    trunkProvider: of(log), trunkPlacer: new StraightTrunkPlacer(base, a, b),
    foliageProvider: of(leaves), foliagePlacer: new BlobFoliagePlacer(constantInt(2), constantInt(0), 3),
    minimumSize: twoLayersFeatureSize(1, 0, 1), ignoreVines: true, decorators,
  });
  const oak = (decorators) => straightBlob('oak_log', 'oak_leaves', 4, 2, 0, decorators);
  const birch = (decorators) => straightBlob('birch_log', 'birch_leaves', 5, 2, 0, decorators);
  const fancyOak = (decorators = []) => tree({
    trunkProvider: of('oak_log'), trunkPlacer: new FancyTrunkPlacer(3, 11, 0),
    foliageProvider: of('oak_leaves'), foliagePlacer: new FancyFoliagePlacer(constantInt(2), constantInt(4), 4),
    minimumSize: twoLayersFeatureSize(0, 0, 0, 4), ignoreVines: true, decorators,
  });
  const cherry = (decorators = []) => tree({
    trunkProvider: of('cherry_log'),
    trunkPlacer: new CherryTrunkPlacer(7, 1, 0,
      weightedListInt([[constantInt(1), 1], [constantInt(2), 1], [constantInt(3), 1]]),
      uniformInt(2, 4), uniformInt(-4, -3), uniformInt(-1, 0)),
    foliageProvider: of('cherry_leaves'),
    foliagePlacer: new CherryFoliagePlacer(constantInt(4), constantInt(0), constantInt(5), 0.25, 0.5, 0.16666667, 0.33333334),
    minimumSize: twoLayersFeatureSize(1, 0, 2), ignoreVines: true, decorators,
  });
  const darkOakLike = (log, leaves) => tree({
    trunkProvider: of(log), trunkPlacer: new DarkOakTrunkPlacer(6, 2, 1),
    foliageProvider: of(leaves), foliagePlacer: new DarkOakFoliagePlacer(constantInt(0), constantInt(0)),
    minimumSize: threeLayersFeatureSize(1, 1, 0, 1, 2), ignoreVines: true,
  });
  const megaSpruce = (crownMin, crownMax) => tree({
    trunkProvider: of('spruce_log'), trunkPlacer: new GiantTrunkPlacer(13, 2, 14),
    foliageProvider: of('spruce_leaves'), foliagePlacer: new MegaPineFoliagePlacer(constantInt(0), constantInt(0), uniformInt(crownMin, crownMax)),
    minimumSize: twoLayersFeatureSize(1, 1, 2), decorators: [new AlterGroundDecorator(podzol)],
  });
  const mangrove = ({ base, a, b, steps, rootOffset, sizeLimit }) => tree({
    trunkProvider: of('mangrove_log'),
    trunkPlacer: new UpwardsBranchingTrunkPlacer(base, a, b, steps, 0.5, uniformInt(0, 1), 'mangrove_logs_can_grow_through'),
    foliageProvider: of('mangrove_leaves'),
    foliagePlacer: new RandomSpreadFoliagePlacer(constantInt(3), constantInt(0), constantInt(2), 70),
    rootPlacer: new MangroveRootPlacer(rootOffset, of('mangrove_roots'), { provider: of('moss_carpet'), chance: 0.5 }, {
      canGrowThroughTag: 'mangrove_roots_can_grow_through',
      muddyRootsIn: new Set(['minecraft:mud', 'minecraft:muddy_mangrove_roots']),
      muddyRootsProvider: of('muddy_mangrove_roots'),
      maxRootWidth: 8, maxRootLength: 15, randomSkewChance: 0.2,
    }),
    minimumSize: twoLayersFeatureSize(sizeLimit, 0, 2), ignoreVines: true,
    decorators: [new LeaveVineDecorator(0.125), new AttachedToLeavesDecorator(0.14, 1, 0, hangingPropagule, 2, [DOWN]), beehive001],
  });
  const poplar = (leaves) => tree({
    trunkProvider: of('poplar_log'), trunkPlacer: new PoplarTrunkPlacer(7, 4, 0, constantInt(4), uniformInt(1, 4)),
    foliageProvider: of(leaves),
    foliagePlacer: new PoplarFoliagePlacer(
      weightedListInt([[constantInt(5), 5], [constantInt(6), 5], [constantInt(7), 1], [constantInt(8), 1]]),
      constantInt(0), uniformInt(5, 6), 0.15),
    minimumSize: twoLayersFeatureSize(1, 0, 2), ignoreVines: true, decorators: [new ShelfMushroomDecorator(0.4)],
  });

  return {
    oak: oak(),
    oak_bees_005: oak([beehive005]),
    fancy_oak: fancyOak(),
    fancy_oak_bees_005: fancyOak([beehive005]),
    birch: birch(),
    birch_bees_005: birch([beehive005]),
    spruce: tree({
      trunkProvider: of('spruce_log'), trunkPlacer: new StraightTrunkPlacer(5, 2, 1),
      foliageProvider: of('spruce_leaves'), foliagePlacer: new SpruceFoliagePlacer(uniformInt(2, 3), uniformInt(0, 2), uniformInt(1, 2)),
      minimumSize: twoLayersFeatureSize(2, 0, 2), ignoreVines: true,
    }),
    mega_spruce: megaSpruce(13, 17),
    mega_pine: megaSpruce(3, 7),
    jungle_tree_no_vine: straightBlob('jungle_log', 'jungle_leaves', 4, 8, 0),
    mega_jungle_tree: tree({
      trunkProvider: of('jungle_log'), trunkPlacer: new MegaJungleTrunkPlacer(10, 2, 19),
      foliageProvider: of('jungle_leaves'), foliagePlacer: new MegaJungleFoliagePlacer(constantInt(2), constantInt(0), 2),
      minimumSize: twoLayersFeatureSize(1, 1, 2), decorators: [TrunkVineDecorator, new LeaveVineDecorator(0.25)],
    }),
    acacia: tree({
      trunkProvider: of('acacia_log'), trunkPlacer: new ForkingTrunkPlacer(5, 2, 2),
      foliageProvider: of('acacia_leaves'), foliagePlacer: new AcaciaFoliagePlacer(constantInt(2), constantInt(0)),
      minimumSize: twoLayersFeatureSize(1, 0, 2), ignoreVines: true,
    }),
    cherry: cherry(),
    cherry_bees_005: cherry([beehive005]),
    dark_oak: darkOakLike('dark_oak_log', 'dark_oak_leaves'),
    pale_oak_bonemeal: darkOakLike('pale_oak_log', 'pale_oak_leaves'),
    mangrove: mangrove({ base: 2, a: 1, b: 4, steps: uniformInt(1, 4), rootOffset: uniformInt(1, 3), sizeLimit: 2 }),
    tall_mangrove: mangrove({ base: 4, a: 1, b: 9, steps: uniformInt(1, 6), rootOffset: uniformInt(3, 7), sizeLimit: 3 }),
    azalea_tree: tree({
      trunkProvider: of('oak_log'), trunkPlacer: new BendingTrunkPlacer(4, 2, 0, 3, uniformInt(1, 2)),
      foliageProvider: weightedProvider([[def('azalea_leaves'), 3], [def('flowering_azalea_leaves'), 1]]),
      foliagePlacer: new RandomSpreadFoliagePlacer(constantInt(3), constantInt(0), constantInt(2), 50),
      minimumSize: twoLayersFeatureSize(1, 0, 1), belowTrunkProvider: of('rooted_dirt'),
    }),
    red_poplar: poplar('red_poplar_leaves'),
    orange_poplar: poplar('orange_poplar_leaves'),
    yellow_poplar: poplar('yellow_poplar_leaves'),
  };
}
