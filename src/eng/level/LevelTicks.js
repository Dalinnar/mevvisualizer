// Scheduled block ticks (net.minecraft.world.ticks.LevelTicks + LevelChunkTicks
// + ScheduledTick).
//
// Order: triggerTick, then priority (EXTREMELY_HIGH -3 … EXTREMELY_LOW 3),
// then subTickOrder (a level-wide counter at scheduling time).
// A (pos, block) pair can only be scheduled once until it is polled.
//
// Vanilla keeps one queue per chunk and merges the due ones by
// (priority, subTick). We keep a single global queue ordered by
// (triggerTick, priority, subTick). Both give the same order unless ticks are
// overdue by more than one game tick (more than 65536 due at once). Listed in
// docs/redstone-engine.md.

export const TickPriority = Object.freeze({
  EXTREMELY_HIGH: -3,
  VERY_HIGH: -2,
  HIGH: -1,
  NORMAL: 0,
  LOW: 1,
  VERY_LOW: 2,
  EXTREMELY_LOW: 3,
});

const tickKey = (pos, block) => pos.key + ':' + block.id; // unique (pos, type)

function drainOrder(a, b) {
  return a.triggerTick - b.triggerTick || a.priority - b.priority || a.subTickOrder - b.subTickOrder;
}

/** Binary min-heap on drainOrder. */
class TickQueue {
  constructor() { this.a = []; }
  get size() { return this.a.length; }
  peek() { return this.a[0]; }
  push(t) {
    const a = this.a;
    a.push(t);
    let i = a.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (drainOrder(a[i], a[p]) >= 0) break;
      [a[i], a[p]] = [a[p], a[i]];
      i = p;
    }
  }
  poll() {
    const a = this.a;
    if (!a.length) return undefined;
    const top = a[0], last = a.pop();
    if (a.length) {
      a[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1, r = l + 1;
        let m = i;
        if (l < a.length && drainOrder(a[l], a[m]) < 0) m = l;
        if (r < a.length && drainOrder(a[r], a[m]) < 0) m = r;
        if (m === i) break;
        [a[i], a[m]] = [a[m], a[i]];
        i = m;
      }
    }
    return top;
  }
  removeIf(pred) {
    const keep = this.a.filter(t => !pred(t));
    const removed = this.a.length - keep.length;
    this.a = [];
    for (const t of keep) this.push(t);
    return removed;
  }
  *[Symbol.iterator]() { yield* this.a; }
}

export class LevelTicks {
  constructor() {
    this.queue = new TickQueue();
    /** keys of ticks scheduled and not yet polled (LevelChunkTicks.ticksPerPosition) */
    this.ticksPerPosition = new Set();
    /** @type {any[]} */
    this.toRunThisTick = [];
    this.runIndex = 0;
    /** lazily built set used by willTickThisTick */
    this.toRunThisTickSet = new Set();
  }

  /** LevelTicks.schedule / LevelChunkTicks.schedule */
  schedule(tick) {
    const key = tickKey(tick.pos, tick.type);
    if (this.ticksPerPosition.has(key)) return;
    this.ticksPerPosition.add(key);
    tick.key = key;
    this.queue.push(tick);
  }

  hasScheduledTick(pos, block) {
    return this.ticksPerPosition.has(tickKey(pos, block));
  }

  /** True if the tick is collected for this game tick and has not run yet. */
  willTickThisTick(pos, block) {
    if (this.toRunThisTickSet.size === 0 && this.runIndex < this.toRunThisTick.length) {
      for (let i = this.runIndex; i < this.toRunThisTick.length; i++) this.toRunThisTickSet.add(this.toRunThisTick[i].key);
    }
    return this.toRunThisTickSet.has(tickKey(pos, block));
  }

  /** collectTicks: moves every due tick (max maxTicksToProcess) to the run list. */
  collect(currentTick, maxTicksToProcess = 65536) {
    this.toRunThisTick = [];
    this.runIndex = 0;
    while (this.toRunThisTick.length < maxTicksToProcess) {
      const t = this.queue.peek();
      if (!t || t.triggerTick > currentTick) break;
      this.queue.poll();
      this.ticksPerPosition.delete(t.key);
      this.toRunThisTick.push(t);
    }
  }

  /** Runs the next collected tick. @returns the tick, or undefined when done. */
  runNext(output) {
    if (this.runIndex >= this.toRunThisTick.length) return undefined;
    const entry = this.toRunThisTick[this.runIndex++];
    if (this.toRunThisTickSet.size) this.toRunThisTickSet.delete(entry.key);
    output(entry.pos, entry.type);
    return entry;
  }

  cleanup() {
    this.toRunThisTick = [];
    this.runIndex = 0;
    this.toRunThisTickSet.clear();
  }

  /** LevelTicks.tick: collect, run, clean up. */
  tick(currentTick, maxTicksToProcess, output) {
    this.collect(currentTick, maxTicksToProcess);
    while (this.runNext(output));
    this.cleanup();
  }

  count() { return this.queue.size; }

  /** All pending ticks, in drain order (for UIs and saving). */
  pending() { return [...this.queue].sort(drainOrder); }

  clearAt(pos) {
    this.queue.removeIf(t => {
      if (!t.pos.equals(pos)) return false;
      this.ticksPerPosition.delete(t.key);
      return true;
    });
  }
}
