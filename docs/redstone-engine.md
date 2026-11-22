# Redstone engine: plan and status

Goal: a JavaScript redstone simulator that behaves 1:1 like vanilla **Java Edition 26.3**
(scheduled tick priorities, neighbor/shape update order, block events, piston move lists,
block entity tick order, …), kept separate from the renderer, then plugged into the
renderer so you can *watch* a litematic run: hoppers moving items, pistons pushing blocks,
observers firing, dust powering, and so on.

Order of work: **correct engine first, optimization later.**

---

## 1. Ground rules

- **The 26.3 source is the spec.** We port vanilla classes method by method and keep vanilla
  names (`neighborChanged`, `updateShape`, `tick`, `triggerEvent`, `onPlace`,
  `affectNeighborsAfterRemoval`, `getSignal`, …) so each Minecraft update is a readable diff.
- **Block data comes from the real game**, not from hand-written tables (see §3).
- **The engine is DOM-free and deepslate-free.** It runs in the browser, in a Worker, or in
  Node for tests.
- **Mojang code never goes into this repo.** The decompiled source lives outside it, in
  `D:\programacion\mc-decomp\`. The repo only holds our port and the data we generated.
- Plain JS ES modules with JSDoc, no build step, same as the rest of the repo.

## 2. Environment (outside the repo)

| What | Where |
|---|---|
| 26.3 server jar (unobfuscated since 26.1) | `D:\programacion\mc-decomp\26.3\server.jar` |
| Decompiled source (Vineflower 1.11.1) | `D:\programacion\mc-decomp\26.3\src\net\minecraft\…` |
| Portable JDK 25 (needed to run 26.3) | `D:\programacion\mc-decomp\tools\jdk-25*` |
| Vanilla data reports (`blocks.json`, registries, …) | `D:\programacion\mc-decomp\26.3\generated\reports` |
| Block behaviour dump (our tool) | `D:\programacion\mc-decomp\tools\dumper\BlockDump.java` → `26.3\generated\blockdata.json` |

## 3. Block data pipeline

`BlockDump.java` boots the real 26.3 registries and writes, for every block and every state
(1286 blocks, 35723 states):

- block name, Java class chain (`RepeaterBlock > DiodeBlock > …`), default state, and
  properties with their values in vanilla order
- simple per-block fields read by reflection (`ButtonBlock.ticksToStayPressed`,
  `PistonBaseBlock.isSticky`, …)
- per-state flags: air, redstone conductor, signal source, analog output, has block entity,
  replaceable, solid, has collision, liquid, full collision cube, solid render, can occlude,
  random ticking, has fluid, suffocating, fluid source
- sturdy faces: 6 directions × {FULL, CENTER, RIGID}
- piston push reaction, hardness, light emission

State ids are vanilla's global ids. Within a block they form a mixed-radix number, with the
properties in vanilla order and the last property varying fastest; this was checked against
`reports/blocks.json`. `scripts/eng/gen-blocks.mjs` converts the dump into
`src/eng/data/blocks.json`.

Rerun it for a new Minecraft version: decompile → run the data generator
(`--reports`) and `BlockDump` → `gen-blocks`:

```
node scripts/eng/gen-blocks.mjs <generated>/blockdata.json <generated>/reports/blocks.json   <decompiled>/data/minecraft/tags/block <generated>/reports/minecraft/components/item
```

Items: `BlockDump` lists every item and the block it places; max stack sizes
come from the vanilla item component report (components are only bound once
registries load, so the dumper can't read them directly).

## 4. Architecture

```
src/eng/
  core/        Direction, BlockPos, JavaHash (Java HashSet/HashMap iteration order)
  registry/    Registry: state id <-> block + properties, flags, sturdy faces
  level/       Level (storage, setBlock, signals, block entities), LevelTicks, NeighborUpdater
  blocks/      one module per vanilla class (RedstoneWireBlock, DiodeBlock, RepeaterBlock …)
  blockentity/ ComparatorBlockEntity (M1), PistonMovingBlockEntity, Hopper… (later)
  io/          litematic import (blocks, TileEntities, PendingBlockTicks)
  Engine.js    public API: load, tick, stepping, interaction, change feed
src/sim/       bridge to the renderer (applies engine changes to StructureBuilder + mesher)
scripts/eng/   data generator
test/eng/      node --test unit tests
```

### Game tick (ServerLevel.tick, 26.3)

```
gameTime++                       (tickTime)
block ticks   (LevelTicks, ≤65536, order: triggerTick → priority → subTickOrder)
fluid ticks
raids         (not simulated)
chunk source  (random ticks, spawning)
block events  (ObjectLinkedOpenHashSet: FIFO, exact duplicates dropped, re-checked on run)
entities
block entities (ticker list; tickers added during the tick are appended next tick)
-- between ticks: player actions (lever flip, button press, block place/break)
```

The engine exposes each phase, and each single scheduled tick or block event, as a step,
so the viewer can show a 0-tick or an update order one microtick at a time.

### Update systems

- **Neighbor updates**: `CollectingNeighborUpdater`, ported exactly: a depth-first stack of
  update groups, `UPDATE_ORDER = W, E, D, U, N, S`, and a 1,000,000 chain limit
  (update skipping).
- **Shape updates (PP/PC)**: `UPDATE_SHAPE_ORDER = W, E, N, S, D, U`, an update limit of 512,
  `updateOrDestroy`, plus wire `updateIndirectNeighbourShapes`.
- **setBlock flags** handled as in vanilla: 1 neighbors, 2 clients, 16 known shape,
  32 no drops, 64 moved by piston, 128 skip wire shape, 256 skip BE side effects,
  512 skip onPlace.
- **Redstone wire**: `DefaultRedstoneWireEvaluator`. Its `HashSet<BlockPos>` order
  (locationality) is reproduced with `JavaHash`, using `Vec3i.hashCode = (y + z*31)*31 + x`
  and HashMap bucket order.

### Locationality (why "where" matters)

`DefaultRedstoneWireEvaluator.updatePowerStrength` collects the wire and its 6
neighbors in a `java.util.HashSet<BlockPos>` and calls `updateNeighborsAt` on
each in **hash order**: bucket = spread(`(y + z*31)*31 + x`) & (capacity-1),
insertion order inside a bucket. The same circuit built at different absolute
coordinates can therefore update its neighbors in a different order, which
changes which piston's block event is queued first. Zero-tick contraptions are
very sensitive to that.

Example: the "0 tick 6gt clock" (two horizontal pistons and two up-pistons
around a redstone block). When the redstone block arrives, the target block
powers the horizontal piston and an up-piston. Which one queues its block event
first decides everything:

- up-piston first: it extends, loses power when the redstone block is pushed
  away, retracts in the same block-event phase, and the update from its head
  makes the horizontal piston retract with event 2 (TRIGGER_DROP, because the
  B36 is still under half way and `isHandlingTick`): a real zero-tick. 6 gt cycle.
- horizontal piston first: the up-piston's event finds no power and does
  nothing, so nothing updates the extended horizontal piston until the next
  tick: no zero-tick on that side. 9 gt cycle.

In the engine about a quarter of positions near the origin give 6 gt. The
viewer's simulation panel has a **World position** field (the Litematica
placement origin) so a build is simulated at its real coordinates.

## 5. Milestones

| | Scope | Status |
|---|---|---|
| **M0** | JDK 25, decompile, block dump, generator, registry, Level storage, litematic import, node tests | done |
| **M1** | Tick loop, LevelTicks, NeighborUpdater, block events, BE tickers. Blocks: redstone wire, torch (+ wall, burnout), repeater (lock), comparator (+BE, compare/subtract), observer, lever, button, redstone block, lamp, target, note block. Renderer bridge: play/pause/step/TPS, live mesh updates, click to use levers/buttons | done (unit tests + manual checks 1–9 matched vanilla) |
| **M2** | Pistons: `PistonBaseBlock`, `PistonStructureResolver` (12 limit, slime/honey), `MovingPistonBlock` + `PistonMovingBlockEntity` (B36), QC, 0-tick behaviour; animated moving blocks in the viewer | done except entity pushing (needs M5); awaiting manual checks |
| **M3** | Items + containers: ItemStack (id/count/max stack from the vanilla component report), hopper (cooldowns, push before pull, skip-a-tick rule), dropper, dispenser (default behaviour), chest/trapped/copper/double chest, barrel, shulker box, comparator reading containers (blocked chests read 0); inventory dialog in the viewer | done for these blocks; awaiting manual checks |
| **M4** | Comparison harness vs the real 26.3 server (Fabric/Carpet mod that loads a schematic, steps ticks, dumps states); a contraption test corpus | todo |
| **M5** | Entities that matter for redstone: items, TNT, falling blocks, minecarts, pressure plates/tripwire detection | todo |
| **M6** | Optimization: numeric positions without per-call allocation, typed-array storage, Worker, dirty-region meshing | todo |

## 6. What we have / what we are missing

### Have
- [x] Decompiled 26.3 source, JDK 25, vanilla reports
- [x] Block behaviour dump from the real game (flags, sturdy faces, push reactions, fields)
- [x] Plan and architecture (this file)
- [x] M1 engine: tick loop, LevelTicks, CollectingNeighborUpdater, block events, BE tickers, wire/torch/repeater/comparator/observer/lever/button/lamp/target/note block
- [x] Viewer integration: Redstone simulation panel, play/pause/+1 tick/+1 step, click to use, live re-meshing
- [x] M3 containers: ItemStack, HopperBlockEntity (exact cooldown rules), chest/double chest/trapped/copper, barrel, shulker box, dropper, dispenser (default behaviour), comparator container signal; inventory dialog (64/16/unstackable quick picks, search, set/add/fill/clear)
- [x] Player interaction: inventory (36 slots) + hotbar, right-click placement with vanilla getStateForPlacement rules (clicked face, look direction; torches → wall torches, levers/buttons attach to the clicked face, diodes/observers/pistons/hoppers/dispensers oriented like the game, canSurvive check), shift+left-click break, middle-click pick block (creative: stacks are not used up)
- [x] M2 pistons: PistonBaseBlock (QC, events 0/1/2), PistonStructureResolver (12 limit, slime/honey, collision reorder), PistonHeadBlock, MovingPistonBlock, PistonMovingBlockEntity (B36, finalTick, 3-tick move), per-position ticker rebinding like LevelChunk, locational deleteAfterMove (JavaHashMap); interpolated moving-block rendering

### Missing (known gaps, roughly in priority order)
- [ ] **Comparison oracle** (M4). Until it exists, "1:1" means "ported line by line", not "verified".
- [ ] Remaining containers / analog blocks: furnaces (smelting, fuel, slot rules), brewing stand, crafter, composter, jukebox, chiseled bookshelf, lectern, decorated pot, beehive, cake, cauldrons, respawn anchor, end portal frame.
- [ ] Dispenser item behaviours (placing blocks/shulkers, buckets, bone meal, projectiles, …): every item currently uses the default "drop" behaviour, and dropped items vanish until item entities exist.
- [ ] Trapped chest signal (needs players viewing it) and container minecarts.
- [ ] Item rendering in the 3D view (items in hoppers are visible in the inventory dialog only).
- [ ] Entities (M5): pistons pushing/launching entities (slime bounce, honey drag), item entities, TNT, minecarts, falling blocks, pressure plates, tripwire,
      detector rails, item frames (comparator reads them), arrows on buttons/targets.
- [ ] Rails (powered/activator propagation), daylight detector, sculk sensors,
      calibrated sculk, lightning rod, bells, doors/trapdoors/fence gates (redstone-powered),
      copper bulb, crafter, trial blocks, lectern, jukebox, cauldron/composter analog output.
- [ ] Fluids and fluid ticks (water/lava flow, waterlogging updates).
- [ ] Random ticks (crop/sapling growth, budding, …) and the vanilla RNG (`LegacyRandomSource`
      seeding) where order or outcomes depend on it.
- [ ] Block tags: generated from `data/minecraft/tags/block` (needed e.g. by
      `canSupportCenter` with `UNSTABLE_BOTTOM_CENTER`, rails, pistons).
- [ ] Block shapes (collision and support boxes) for entities; we currently only have sturdy-face bits.
- [ ] Redstone experiments (`ExperimentalRedstoneWireEvaluator`, `Orientation`). Off in vanilla by default.
- [ ] Chunk effects: unloaded chunks, world height limits (-64..319) on pistons, chunk tick order.
- [ ] `LevelTicks` overdue-tick merge across chunks: vanilla drains per-chunk queues merged by
      (priority, subTick). We use one global queue, which only differs for ticks overdue by
      more than one game tick (more than 65536 ticks due at once).
- [ ] Java `HashMap` treeification (more than 8 entries in one bucket) in `JavaHash`. Never
      reached by wire's 7-element set, but needed for the piston `deleteAfterMove` map with large moves.
- [ ] Litematic edge cases: blocks unknown to 26.3 (old names) currently become air and are reported.
- [ ] Placement rules for less common blocks (stairs shape, slabs merging into doubles, doors, beds, rails' shape, double chests forming on placement, signs/banners/heads).
- [ ] Performance work (M6).
