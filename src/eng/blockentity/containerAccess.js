// HopperBlockEntity.getBlockContainer: the container a block offers to
// hoppers/droppers, including double chests (ChestBlock.getContainer with
// ignoreBeingBlocked = true).

import { CompoundContainer } from './Containers.js';

export function getBlockContainer(level, pos, state) {
  const block = level.blockOf(state);
  if (block.getWorldlyContainer) return block.getWorldlyContainer(state, level, pos); // WorldlyContainerHolder
  if (level.registry.hasBlockEntity(state)) {
    const be = level.getBlockEntity(pos);
    if (be?.isContainer?.()) {
      if (block.isA('ChestBlock') && block.getContainer) return block.getContainer(state, level, pos, true);
      return be;
    }
  }
  return null;
}

export { CompoundContainer };
