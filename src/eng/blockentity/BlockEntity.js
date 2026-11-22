// Base block entity (net.minecraft.world.level.block.entity.BlockEntity).
// A subclass that defines tick(level) is registered as a ticker when added.

export class BlockEntity {
  /** @param {string} typeBlockClass Java class name of the owning block, used for validity */
  constructor(pos, blockState, typeBlockClass) {
    this.pos = pos;
    this.blockState = blockState;
    this.typeBlockClass = typeBlockClass;
    this.removed = false;
    /** @type {any} */ this.level = null;
  }

  isValidBlockState(state) {
    return this.level.blockOf(state).isA(this.typeBlockClass);
  }

  setRemoved() { this.removed = true; }

  /** Read the litematic/NBT data (plain JS object). */
  load(nbt) {}

  /** Plain JS object to save. */
  save() { return {}; }
}

export class ComparatorBlockEntity extends BlockEntity {
  constructor(pos, blockState) {
    super(pos, blockState, 'ComparatorBlock');
    this.output = 0;
  }
  getOutputSignal() { return this.output; }
  setOutputSignal(v) { this.output = v; }
  load(nbt) { this.output = Number(nbt.OutputSignal ?? 0); }
  save() { return { OutputSignal: this.output }; }
}
