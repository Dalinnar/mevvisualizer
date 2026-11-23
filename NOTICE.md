# Notices

## Minecraft disclaimer

**NOT AN OFFICIAL MINECRAFT PRODUCT. NOT APPROVED BY OR ASSOCIATED WITH MOJANG OR MICROSOFT.**

MeVVisualizer is an unofficial tool for viewing Minecraft: Java Edition schematics
(Litematica `.litematic` files) and for simulating how the redstone circuits in them behave.
It is not affiliated with, endorsed by or sponsored by Mojang AB or Microsoft Corporation.

## What this project is and is not

MeVVisualizer is a schematic viewer and a redstone simulation and engineering tool. Its
simulation engine aims to reproduce the redstone-related mechanics of Minecraft: Java Edition
as closely as possible: signal propagation, block and neighbor update order, scheduled ticks
and sub-tick ordering, zero-tick behaviour, quasi-connectivity, pistons, comparators, repeaters,
observers, containers, and the block entities and entities that redstone contraptions
interact with.

It is not Minecraft. It does not replace, modify or launch the game, its client or its server,
and it is not a launcher or a way to obtain or play the game. It does not implement world
generation, multiplayer, survival gameplay, mobs or the rest of the game: only the mechanics
a redstone build depends on are simulated. You need a legitimate copy of Minecraft to play it.

## Relationship to the game

To match the game's behaviour, the simulation engine follows how Minecraft: Java Edition
implements these mechanics, and it uses block and item data generated from the game.
Minecraft's game files and original source code are not included in this repository.
Simulation results may differ from the game; check them in Minecraft before relying on them.

## Minecraft assets

- **Item icons** (`src/mcassets/atlas-64.png`) are images of Minecraft items and blocks,
  taken from [PrismarineJS/minecraft-assets](https://github.com/PrismarineJS/minecraft-assets).
  They are used only to show items in the material list and inventory.
- **Block textures and models** are not stored in this repository. They are loaded at runtime
  from [misode/mcmeta](https://github.com/misode/mcmeta) and
  [PrismarineJS/minecraft-assets](https://github.com/PrismarineJS/minecraft-assets).
- **Block and item data** (`src/eng/data/blocks.json`, `src/mcassets/items.json`) lists
  identifiers, names and properties generated from the game for compatibility.

These images and this data belong to Mojang AB and Microsoft. Their inclusion does not
grant any rights in them, and they will be removed or replaced on request.

## Trademarks and ownership

Minecraft is a trademark of Microsoft Corporation. Minecraft, its names, brand, assets and
code are owned by Mojang AB and Microsoft, and all rights in them are reserved by their owners.
Minecraft-related names are used here only to describe what this tool works with.
All other trademarks belong to their respective owners.

## Third-party software and formats

| Component | Use | Licence / owner |
|---|---|---|
| [deepslate](https://github.com/misode/deepslate) | Block model rendering | MIT, misode |
| [gl-matrix](https://github.com/toji/gl-matrix) | Matrix math | MIT |
| [pako](https://github.com/nodeca/pako) | Decompressing schematic files | MIT and Zlib |
| [misode/mcmeta](https://github.com/misode/mcmeta) | Block textures and models, loaded at runtime | Content owned by Mojang AB / Microsoft |
| [PrismarineJS/minecraft-assets](https://github.com/PrismarineJS/minecraft-assets) | Item icons and entity textures | Content owned by Mojang AB / Microsoft |
| [Litematica](https://github.com/maruohon/litematica) | `.litematic` schematic file format | masa (maruohon) |

Each component is subject to its own licence and terms.

## Responsibility and contact

MeVVisualizer is built and maintained by MineMeV, which is responsible for it.
Mojang and Microsoft are not responsible for this project.

For intellectual property concerns, including on behalf of Mojang AB, Microsoft or another
rights holder, email **[dalinnar@minemev.com](mailto:dalinnar@minemev.com)**. We will review every concern promptly and modify
or remove material where appropriate.
