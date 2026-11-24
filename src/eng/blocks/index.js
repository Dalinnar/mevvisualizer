// Maps vanilla Java block classes to their JS ports. A block uses the port of
// the most specific class in its class chain (from the dump); blocks with no
// ported class get the Block defaults (static flags from the game, no logic).

import { Block } from './Block.js';
import { RedstoneWireBlock } from './RedstoneWireBlock.js';
import { DiodeBlock, RepeaterBlock, ComparatorBlock } from './DiodeBlocks.js';
import { ObserverBlock } from './ObserverBlock.js';
import { BaseTorchBlock, WallTorchBlock, RedstoneTorchBlock, RedstoneWallTorchBlock } from './TorchBlocks.js';
import { FaceAttachedHorizontalDirectionalBlock, LeverBlock, ButtonBlock } from './AttachedBlocks.js';
import { RedstoneLampBlock, PoweredBlock, TargetBlock, NoteBlock } from './SimpleRedstoneBlocks.js';
import { PistonBaseBlock, PistonHeadBlock, MovingPistonBlock } from './PistonBlocks.js';
import { HopperBlock, ChestBlock, TrappedChestBlock, BarrelBlock, ShulkerBoxBlock, DispenserBlock, DropperBlock } from './ContainerBlocks.js';
import { BaseRailBlock, RailBlock, PoweredRailBlock, DetectorRailBlock } from './RailBlocks.js';
import { ComposterBlock } from './ComposterBlock.js';
import { DoorBlock, TrapDoorBlock, FenceGateBlock } from './DoorBlocks.js';
import { CopperBulbBlock, BellBlock, RedStoneOreBlock, TripWireHookBlock, TripWireBlock, DaylightDetectorBlock } from './MiscRedstoneBlocks.js';
import {
  AbstractCauldronBlock, CauldronBlock, LayeredCauldronBlock, LavaCauldronBlock, CakeBlock, CandleCakeBlock,
  RespawnAnchorBlock, EndPortalFrameBlock, BeehiveBlock, JukeboxBlock, DecoratedPotBlock,
} from './AnalogBlocks.js';
import { CrafterBlock, AbstractFurnaceBlock, BrewingStandBlock } from './WorkstationBlocks.js';
import { LeavesBlock } from './LeavesBlock.js';
import { TntBlock, SlimeBlock } from './TntBlock.js';
import { WallBlock, FenceBlock, IronBarsBlock } from './ConnectingBlocks.js';
import { FallingBlock, ConcretePowderBlock, AnvilBlock, DragonEggBlock } from './FallingBlocks.js';
import { ScaffoldingBlock } from './ScaffoldingBlock.js';
import { BasePressurePlateBlock, PressurePlateBlock, WeightedPressurePlateBlock } from './PressurePlateBlocks.js';
import { WebBlock, PowderSnowBlock } from './StuckBlocks.js';
import { LecternBlock } from './LecternBlock.js';
import { SaplingBlock, MangrovePropaguleBlock, AzaleaBlock } from './SaplingBlocks.js';
import { LiquidBlock } from './LiquidBlock.js';
import { BaseCoralPlantTypeBlock, BaseCoralWallFanBlock, CoralPlantBlock, CoralFanBlock, CoralWallFanBlock } from './CoralBlocks.js';

export const BLOCK_CLASSES = {
  RedstoneWireBlock,
  DiodeBlock,
  RepeaterBlock,
  ComparatorBlock,
  ObserverBlock,
  BaseTorchBlock,
  WallTorchBlock,
  RedstoneTorchBlock,
  RedstoneWallTorchBlock,
  FaceAttachedHorizontalDirectionalBlock,
  LeverBlock,
  ButtonBlock,
  RedstoneLampBlock,
  PoweredBlock,
  TargetBlock,
  NoteBlock,
  PistonBaseBlock,
  PistonHeadBlock,
  MovingPistonBlock,
  HopperBlock,
  ChestBlock,
  TrappedChestBlock,
  BarrelBlock,
  ShulkerBoxBlock,
  DispenserBlock,
  DropperBlock,
  BaseRailBlock,
  RailBlock,
  PoweredRailBlock,
  DetectorRailBlock,
  ComposterBlock,
  DoorBlock,
  TrapDoorBlock,
  FenceGateBlock,
  CopperBulbBlock,
  BellBlock,
  RedStoneOreBlock,
  TripWireHookBlock,
  TripWireBlock,
  DaylightDetectorBlock,
  AbstractCauldronBlock,
  CauldronBlock,
  LayeredCauldronBlock,
  LavaCauldronBlock,
  CakeBlock,
  CandleCakeBlock,
  RespawnAnchorBlock,
  EndPortalFrameBlock,
  BeehiveBlock,
  JukeboxBlock,
  DecoratedPotBlock,
  CrafterBlock,
  AbstractFurnaceBlock,
  BrewingStandBlock,
  LeavesBlock,
  TntBlock,
  SlimeBlock,
  BaseCoralPlantTypeBlock,
  BaseCoralWallFanBlock,
  CoralPlantBlock,
  CoralFanBlock,
  CoralWallFanBlock,
  WallBlock,
  FenceBlock,
  IronBarsBlock,
  FallingBlock,
  ConcretePowderBlock,
  AnvilBlock,
  DragonEggBlock,
  ScaffoldingBlock,
  BasePressurePlateBlock,
  PressurePlateBlock,
  WeightedPressurePlateBlock,
  WebBlock,
  PowderSnowBlock,
  LecternBlock,
  SaplingBlock,
  MangrovePropaguleBlock,
  AzaleaBlock,
  LiquidBlock,
};

/** Registry factory: builds the block object for one definition. */
export function makeBlock(info, registry) {
  for (const cls of info.classes) {
    const Impl = BLOCK_CLASSES[cls];
    if (Impl) return new Impl(info, registry);
  }
  return new Block(info, registry);
}

/** Java class names that have a port (for coverage reports). */
export function portedClassOf(block) {
  return block.classes.find(c => BLOCK_CLASSES[c]) ?? null;
}
