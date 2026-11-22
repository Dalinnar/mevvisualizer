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
