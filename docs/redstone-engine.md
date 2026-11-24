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
| **M3.5** | Rails: `BaseRailBlock`/`RailState` (connections, slopes, T-junction switching), powered and activator rails (8-rail propagation), detector rail (block side; minecarts need M5). Composter: levels, compostable chances from the item component + `context_int_provider` data, ready tick, comparator output, hopper/dropper containers (input from the top, bone meal out of the bottom) | done (unit tests) |
| **M3.6** | Doors (wooden, copper incl. weathered/waxed, iron), trapdoors, fence gates: redstone open/close (either door half, same-door updates ignored), hand use per `BlockSetType.canOpenByHand`, placement (two-block doors, hinge rules, trapdoor half from the click point, fence gate `in_wall`, gates opening away from the player) | done (unit tests) |
| **M3.7** | Copper bulb; crafter (trigger, crafting state, disabled slots, hopper fill rule, comparator; no recipes: any filled grid takes one item per slot, nothing is produced); bell; redstone ore + **random ticks** (vanilla `getBlockRandomPos` LCG, shuffled chunks, `randomTickSpeed`); tripwire hook + string (attach/power across 41 blocks; a click stands in for an entity); daylight detector (overworld day timeline: sky light keyframes + eased sun angle, `Mth.cos` table; sky light approximated as 15 under open sky); comparator readouts: cauldrons (buckets/bottles), cake, candle cake, respawn anchor, end portal frame, beehive, jukebox (disc signal 15 while playing, song length from data), decorated pot; furnaces: full port with the vanilla smelting/blasting/smoking recipes and fuel burn times from the data (blast furnace/smoker 2x speed, lava bucket leaves a bucket, lit state, cook timer); brewing stand (hopper slot rules, reagent checks, blaze powder fuel, comparator; no brewing). Every block entity is created on load | done (unit tests) |
| **M3.8** | Leaves (`LeavesBlock`): distance to the nearest log / `#prevents_nearby_leaf_decay` block via 1 gt scheduled ticks (changes spread one block per game tick, observers see each step), persistent when player-placed, decay at distance 7 on random ticks | done (unit tests) |
| **M3.9** | Coral plants/fans (pop off via updateShape when their support turns into B36: the coral TNT duper mechanism; live coral dies out of water; a moving block counts as sturdy from its current collision shape, so a fan carried with its slime block survives: `Level.isFaceSturdy`), walls / fences / panes / iron bars keep their connections (collision boxes) up to date | done (unit tests + user schematic regression) |
| **M3.10** | Fix: `BaseContainerBlockEntity.removeItem` calls `setChanged` (hoppers do not). A hopper failing to pull still takes the item out and puts it back, so adjacent comparators re-check every attempt and compare-mode comparators update the block in front: the BUD used by e.g. Dich's floor anvil (regression test) | done |
| **M3.11** | Scaffolding: distance (0 on a sturdy block, the one below, or 1 + the nearest horizontal neighbour) recomputed 1 gt after every placement / shape update and written with `setBlockAndUpdate` (observers see it; changes travel one block per tick, a removed support makes distances leapfrog up to 7), breaks at 7 or falls when already at 7; item placement (extends up, or up to 7 out when clicking the top face; a block placed at 7 falls); collision depends on the entity (`CollisionContext`: on top = stable shape, inside a bottom block = bottom slab, else none), passed through `blockCollisions` / supporting block / explosion clip | done (unit tests) |
| **M4** | Comparison harness vs the real 26.3 server (Fabric/Carpet mod that loads a schematic, steps ticks, dumps states); a contraption test corpus | todo |
| **M5** | Entities that matter for redstone (plan in section 7). **5a/5b done for TNT:** collision shapes, explosion resistance, friction, speed/jump factors and bounce dumped per state/block; exact `VoxelShape.collideX` on a rebuilt cell grid, `BlockCollisions` order, supporting block, ray clip; entity tick list and section storage in vanilla order; `Entity.move` (collision response, onGround, bounce, speed factor, stepOn/entityInside); `PrimedTnt`; `TntBlock` (power, placement, flint and steel, short fuse when exploded, unstable); `ServerExplosion` (rays with float math, Java HashSet order + shuffle, exposure, knockback, chain priming); dispensers fire TNT; TNT saved in schematics loads; viewer draws TNT. **5d minecarts done:** plain, chest, hopper, TNT and furnace carts with the default (old) rail movement: rail snapping, slopes, powered rail boost/kick-start/brake, 0.4 speed cap, slowdown (container carts by fill level), cart-cart pushing (Mth.atan2 yaw), activator rails (prime TNT carts, disable hopper carts), detector rails pressed by carts and read by comparators, hoppers filling/emptying carts (entity containers in `getContainerAt`), hopper carts pulling from containers, TNT carts exploding on collision/fall/fuse and sparing rails when primed, explosions breaking carts, minecart items on rails, dispensers placing carts, schematic entities, viewer drawing. **5c pistons moving entities done:** moving blocks (B36) have their collision shape (moved block or head at its offset, extended base while retracting, NOCLIP for the pushing direction, vanilla's quirk that face-adjacent cells only count large shapes), `moveCollidedEntities` (push, slime launch, fix inside a retracting base), `moveStuckEntities` (honey), `limitPistonMovement` (0.51 per axis per tick). **Falling blocks done:** sand, red sand, gravel, 16 concrete powders (harden next to water, on placement and on landing), anvils (fall damage chance; a click wears one down: chipped, damaged, broken), dragon egg (teleports on click); `FallingBlockEntity` lands, breaks on non-replaceable spots (torches), despawns after 600 gt. **Items done:** `ItemEntity` (gravity, drag and ground friction, bounce, resting items move every 4th tick, pushed out of full blocks, merging, 6000 gt despawn, destroyed by explosions except nether stars, schematic loading); dispensers and droppers shoot items (`DefaultDispenseItemBehavior.spawnItem`); hoppers and hopper minecarts pick items up (suck area, blocked by a full block above, `entityInside`); broken containers spill their contents (shulker boxes keep them, jukeboxes pop the disc); destroyed minecarts drop themselves and their contents; pressure plates (wooden: any entity, stone: living only, weighted: count); viewer draws items (flat sprites, block items at 1/4 size). **Dispenser behaviours:** flint and steel (primes TNT, lights campfires / candles / candle cakes, uses durability; placing fire is not simulated), buckets (pick up and place water / lava sources and powder snow, waterlog and drain blocks, break non-solid blocks; fluids do not flow), shulker boxes (placed with contents, facing rule, blocked by TNT / carts / falling blocks), `consumeWithRemainder` + `insertItem`; item durability (`max_damage`, `hurtAndBreak`) and `damage_resistant` from the item component report. Cobwebs and powder snow make entities stuck (`makeStuckInBlock`: the next move is scaled, motion cleared); powder snow collision depends on the entity (falling blocks land on it, a 0.9 tall shape after a fall of more than 2.5 blocks); entities more than 64 blocks under the world are removed (items, minecarts). **Next:** block drops (loot tables), the remaining dispenser behaviours | in progress |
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
- [x] Rails (rail, powered, activator, detector block side) and composter (levels, random compost chance, ready after 20 gt, comparator, hopper in/out, right-click with compostables)
- [x] Doors, trapdoors, fence gates (all wood/copper/iron variants): power, hand use, vanilla placement (hinge, click-height half, in_wall)
- [x] Copper bulb, crafter, bell, redstone ore, tripwire, daylight detector (time-of-day control in the viewer when one exists), cauldrons, cake, respawn anchor, end portal frame, beehive, jukebox, decorated pot, furnaces, brewing stand (see M3.7); random ticks
- [x] Leaves: distance updates (leaf BUDs / observer chains) and decay
- [x] Coral fans (coral TNT dupers), wall/fence/pane connections
- [x] Lecterns: LecternBlock/LecternBlockEntity (book placement, page count from the book's content, comparator floor(page / (pages - 1) * 14) + 1, 2-tick pulse on a page turn, strong power down, book dropped when broken); viewer lectern dialog (turn pages, take the book, replace it with a book of N pages)
- [x] Item frames and glow item frames (entities): HangingEntityItem placement on any face, right-click puts the item in / rotates it, left-click (creative) takes it out / breaks the frame, comparators read rotation + 1 through a conductor (ComparatorBlock.getItemFrame, none when two frames face the same way there), survival check every 100 ticks, broken at once by pistons and explosions; litematic loading; drawn with the block/item_frame model and the item
- [x] Saplings and bone meal (`src/eng/levelgen/`): TreeGrower (variants, 2x2 mega trees, bee variants near flowers), TreeFeature (space check, flags-19 placement, updateLeaves, edge shape updates), all trunk placers, the foliage placers, decorators and the mangrove root placer that sapling trees use; saplings, mangrove propagules and azalea bushes with their survival rules; bone meal by hand and from dispensers. `Level.treeGrowth`: `'max'` (default: bone meal always grows the tallest tree the trunk placer allows, falling back to the next lower height that fits; no random-tick growth) or `'vanilla'` (45%, two stages, random height, random ticks). Not ported: underwater bone meal (growWaterPlant), bone meal on other blocks (grass, crops, ...), bees in generated nests, vine/shelf mushroom block behaviour.
- [x] Fluids (`src/eng/level/Fluids.js`, `blocks/LiquidBlock.js`): FlowingFluid for water (5 gt, drop-off 1, slope search 4, infinite sources) and lava (30 gt, drop-off 2, slope 2, rising lava 4x slower 3 in 4), fluid ticks after block ticks, wall/face checks from collision shapes (slabs, stairs, trapdoors), #washed_away_by_fluids blocks dropped by water, waterlogged blocks as sources (their water tick on every shape update; placement waterlogs in a source), lava + water -> obsidian / cobblestone / stone (and basalt on soul soil with blue ice). Buckets for players and dispensers (`item/BucketItem.js`). Entities in fluids (EntityFluidInteraction): currents push items (twice a tick, like vanilla) and primed TNT, items float (0.99 / 0.95 drag), lava sets things on fire and burns items (netherite survives), concrete powder stops falling in water; TNT exploding in water breaks no blocks (fluid resistance 100). Not ported: bubble columns, lava starting fires, nether fast lava / evaporation, minecarts and falling blocks pushed by currents, the fast-fall concrete clip.
- [x] M2 pistons: PistonBaseBlock (QC, events 0/1/2), PistonStructureResolver (12 limit, slime/honey, collision reorder), PistonHeadBlock, MovingPistonBlock, PistonMovingBlockEntity (B36, finalTick, 3-tick move), per-position ticker rebinding like LevelChunk, locational deleteAfterMove (JavaHashMap); interpolated moving-block rendering

### Missing (known gaps, roughly in priority order)
- [ ] **Comparison oracle** (M4). Until it exists, "1:1" means "ported line by line", not "verified".
- [ ] Recipes: crafter products and brewing (the data is in `data/minecraft/recipe`); furnace experience. Chiseled bookshelf.
- [ ] Sky light engine (daylight detectors use open-sky = 15, any opaque block above = 0), weather.
- [ ] Dispenser item behaviours still missing: projectiles (arrows, fire charges, wind charges), armor stands, boats. (TNT, minecarts, flint and steel, buckets, shulker boxes and bone meal are ported.)
- [ ] Trapped chest signal (needs players viewing it) and container minecarts.
- [ ] Entities (M5): pistons pushing/launching entities (slime bounce, honey drag), item entities, TNT, minecarts, falling blocks, pressure plates, tripwire,
      detector rails, arrows on buttons/targets. (Item entities, TNT, minecarts, falling blocks, pressure plates and item frames are done.)
- [ ] Detector rail pressing and comparator reading (needs minecarts), daylight detector, sculk sensors,
      calibrated sculk, lightning rod, bells,
      copper bulb, crafter, trial blocks, jukebox, cauldron analog output.
- [ ] Right-click with an item only runs `useItemOn` for blocks that port it (composter); vanilla
      also falls back to `useWithoutItem` (e.g. a lever toggles even with a block in hand).
- [ ] Copper weathering of doors/trapdoors (random ticks), wind charges and explosions toggling
      doors/trapdoors/fence gates (need M5).
- [ ] Bubble columns (soul sand / magma), minecarts in water, lava fire spread.
- [ ] Random-tick behaviours of other blocks (crops, copper weathering, budding amethyst, …):
      the random-tick loop exists; redstone ore, leaves and (in `'vanilla'` tree growth) saplings react. RNG matches vanilla in algorithm, not seed.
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

## 7. M5 plan: entities (items, primed TNT, then minecarts)

Planned from the decompiled 26.3 source; nothing is coded yet. Order: **5a** base
entity system + item entities + primed TNT, **5b** explosions, **5c** pistons
moving entities, **5d** minecarts and rails. Mobs are out of scope.

### 7.1 What vanilla does (the facts the port has to reproduce)

**Where entities tick.** `ServerLevel.tick`: after block events and `handlingTick = false`,
`entityTickList.forEach(...)` ticks every entity, then `tickBlockEntities()`. Our
`tickSteps()` already has an empty "entities" phase in the right place.

**Entity tick order** (`EntityTickList`): an `Int2ObjectLinkedOpenHashMap` keyed by entity id,
so entities tick in the order they were *added* (spawn order in a loaded area). An entity
spawned *during* the entity loop is not ticked that tick (`ensureActiveIsNotIterated` copies
the map and the loop keeps iterating the old one). Removed entities are skipped through `isRemoved()`.

**Entity ids** come from a global counter. They are observable: an item resting on the ground
only runs `move()` when `(tickCount + id) % 4 == 0`.

**Entity lookups** (`getEntitiesOfClass`, used by item merging, hopper pickup, explosions,
pressure plates). They go section by section (16³ sections, `EntitySectionStorage.forEachAccessibleNonEmptySection`):
- x from low to high;
- then the sorted section keys (`SectionPos.asLong` packing, so negative z/y sort *after*
  positive ones);
- inside a section, insertion order (`ClassInstanceMultiMap` lists).

The search box grows by 2 blocks horizontally and 4 blocks down. This order is locational,
and it decides which item a hopper takes first and which item stack merges into which.

**Movement** (`Entity.move`, about 120 lines):
- collision against block collision shapes plus "hard" entities (boats, shulkers, minecarts);
- axis order Y first, then the larger of X/Z;
- step-up, `onGround`, horizontal/vertical collision flags;
- bounce restitution (slime), block speed factor (soul sand, honey);
- `applyEffectsFromBlocks`: `stepOn`, `entityInside` along the movement path (pressure
  plates, tripwire, detector rails react here).

Float constants must stay floats (`0.98F` air drag, `0.6F` friction): use `Math.fround`
wherever Java mixes float into double.

**PrimedTnt.tick:**
1. Apply gravity (0.04).
2. `move`, then `applyEffectsFromBlocks`.
3. Multiply velocity by 0.98; on the ground, multiply by (0.7, -0.5, 0.7).
4. `fuse--`; at `fuse <= 0`, discard, then explode at (x, y + 0.0625, z), power 4.

Spawn: position at the block center, random angle velocity `(-sin·0.02, 0.2, -cos·0.02)`,
fuse 80. TNT destroyed by an explosion gets a short fuse: `nextInt(fuse/4) + fuse/8`.

**ItemEntity.tick:**
1. Gravity, or water/lava movement (needs fluids, see 7.4).
2. If stuck inside a block, `noPhysics` and move toward the closest free space.
3. Resting on the ground: skip `move` 3 ticks out of 4 (see ids above).
4. Friction: block friction × 0.98 on the ground.
5. Merge with nearby items every 2 ticks when it moved to another block, otherwise every
   40 ticks; the smaller stack merges into the larger one.
6. Pickup delay; despawn at age 6000.

Spawn velocity is random `(±0.1, 0.2, ±0.1)` from the entity's own random.

**Hopper pickup**: `getItemsAtAndAbove`, an AABB of 16×11 px from the hopper top up to y+2
(`Hopper.SUCK_AABB`). It only runs in `suckInItems` when there is no container above.

**ServerExplosion.explode:**
1. 16³ edge rays, each starting with `radius·(0.7 + rand·0.6)`, stepping 0.3 and losing
   0.225 per step plus `(resistance + 0.3)·0.3`.
2. Entities: exposure from `getSeenPercent`, which ray-casts against collision shapes;
   knockback `(1 - dist)·exposure`.
3. Blocks: `Util.shuffle` with the level random, `onExplosionHit` (TNT primes, the others
   are destroyed with drops), drops merged up to 16 per stack.
4. Fire: only when `fire` is set; TNT does not set it.

### 7.2 New data we need (BlockDump additions)

- **Collision shapes per state** (`getCollisionShape` with an empty context) as boxes. The
  shape of a B36 moving block comes from its block entity, not the data. Context-dependent
  shapes (scaffolding, powder snow) are special cases in code.
- **Explosion resistance**, **friction**, **speed factor**, **bounce restitution**
  (slime/bed) per block.
- **Block drops** for explosions: a simple table generated from the loot tables
  (`survives_explosion` / `explosion_decay`).

### 7.3 Code layout

| File | Contents |
|---|---|
| `src/eng/phys/AABB.js`, `VoxelShape.js`, `Shapes.js` | boxes, the per-axis `collide` with vanilla's 1e-7 epsilon, `clip` (ray vs shapes) for explosions |
| `src/eng/entity/Entity.js` | position, delta movement, bounding box, id, tickCount, `move`, gravity, `onGround`, `applyEffectsFromBlocks` |
| `src/eng/entity/ItemEntity.js`, `PrimedTnt.js` (5a), `FallingBlockEntity.js` (suggested, small and redstone-relevant) | the entities |
| `src/eng/level/EntityStorage.js` | tick list (linked map by id, copy-on-iterate rule); section storage with the vanilla iteration order; `getEntities(aabb, class)` |
| `src/eng/level/Explosion.js` | 5b |
| `src/eng/blocks/TntBlock.js` | primes when powered on placement or by a neighbour update; `wasExploded` |

Other code that changes:
- **Dispenser**: TNT behaviour; the default behaviour spawns a real item entity.
- **Hopper**: `suckInItems` picks up item entities.
- **I/O**: litematic `Entities` (TNT and items saved in schematics).

### 7.4 Out of 5a or depending on other milestones

- Items in water streams need fluids (a separate milestone). Until then, water acts like air for entities.
- Pressure plates, tripwire and target blocks hit by projectiles come right after 5a, since
  they only need `entityInside` and entity lookups.
- Mobs, players and damage are not modelled. Explosions destroy items and push TNT/items only.

### 7.5 Viewer

- TNT is drawn as a TNT block, flashing white every 5 ticks like the game.
- Items are drawn as small item icons or cubes.
- Positions are interpolated between ticks with `partialTick` (the same path as moving piston blocks).
- An entity count appears in the status line; clicking an item shows its stack.

### 7.6 Status after 5a/5b (TNT)

Done as described above. Left out for now:
- explosion drops (need item entities) and fire
- entity-entity collision (no hard-collision entities yet), step-up, fluids, cobwebs/honey sliding
- the step-by-step `checkInsideBlocks` walk: `entityInside` runs for the blocks the final box touches

Collision detail: blocks with a dynamic shape (moving pistons, scaffolding, bamboo, powder snow,
pointed dripstone, sulfur spikes, firefly bushes) have no shape cache, so `hasLargeCollisionShape()` is true
and they are tested even in the face-adjacent ring of `BlockCollisions` (a moving block entering an
entity's path must stop it).

Minecarts (5d) leave out: riders, water/lava, portals, item entities (hopper carts don't pick up
dropped items; broken carts drop nothing), the experimental new minecart movement.

### 7.7 Known approximations

- The world random (`LegacyRandomSource` seeded from the clock) cannot match a real world
  run, so random outcomes (TNT spawn angle, explosion rays, item spread) match vanilla in
  distribution only. We use seeded randoms so runs repeat.
- Java `Math.sin` vs JS `Math.sin` may differ in the last bit. `Mth.sin` (lookup table) is ported exactly where vanilla uses it.
