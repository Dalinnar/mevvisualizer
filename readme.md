# 🧱 MeVVisualizer

**MeVVisualizer** is an unofficial, lightweight, high-performance web tool for rendering Minecraft: Java Edition schematics (Litematica `.litematic` files) and simulating redstone contraptions.

Built by **MineMeV**, a vault for Minecraft engineers, it focuses on accurate visualization, smooth interaction, and practical engineering tools for technical players.

> **NOT AN OFFICIAL MINECRAFT PRODUCT. NOT APPROVED BY OR ASSOCIATED WITH MOJANG OR MICROSOFT.**
> See [NOTICE.md](NOTICE.md) for the full notice, including the Minecraft assets this project uses.

---

## 🚀 Features

- 📦 **Litematic Support**
  - Load and visualize `.litematic` files directly in the browser.
- 🧩 **Multi-Region Support**
  - Correctly handles structures composed of multiple regions.
- 📊 **Material List**
  - Automatically calculates and displays required materials.
- 🔍 **Slice Viewer**
  - Inspect structures layer by layer along the X, Y, and Z axes.
- ⚡ **High Performance**
  - Optimized WebGL rendering pipeline.
  - Efficient handling of large structures.
- 🧠 **Accurate Block Rendering**
  - Handles complex blocks, including chests, redstone components, and orientation-sensitive blocks.
- ⚙️ **Redstone Simulation**
  - Simulates the Minecraft: Java Edition mechanics that redstone builds depend on, aiming to match the game's behavior as closely as possible.
  - Covers block and neighbor updates, signal propagation, scheduled ticks and sub-tick order, zero-ticks, quasi-connectivity, pistons, comparators, repeaters, observers, and containers.
  - Play, pause, and step through a contraption one game tick or one update at a time.

---

## 🛠️ Tech Stack

- JavaScript (ES Modules)
- WebGL
- [deepslate 0.25.1](https://github.com/misode/deepslate)

Third-party components and the sources of the Minecraft textures and data are listed in [NOTICE.md](NOTICE.md).

---

## 📂 Project Structure

```text
.
├── src/          # Renderer and simulation logic
├── index.html    # Entry point
├── NOTICE.md     # Intellectual property and third-party notices
└── .gitignore
```

---

## 🌐 Live Demo

[Open MeVVisualizer](https://dalinnar.github.io/mevvisualizer/)

---

## ⚙️ Usage

1. Open the application in your browser.
2. Load a `.litematic` file.
3. Navigate the structure using the mouse controls.
4. Use the slice controls to inspect individual layers.
5. Check the material list for build requirements.
6. Use the redstone simulation tools to inspect contraptions.

---

## 🎮 Controls

- **Left Click + Drag** → Rotate
- **Scroll** → Zoom
- **Slice Controls** → Change visible layers

---

## 📌 Notes

- Uses `deepslate` via CDN.
- Designed for engineers and technical Minecraft players.
- Runs entirely client-side; no backend is required.
- Not a playable version of Minecraft: it does not replace, modify, or launch the game, and only simulates the mechanics redstone builds depend on.
- Simulation results may differ from the game; check them in Minecraft before relying on them.

---

## ⚖️ Minecraft and Mojang

MeVVisualizer is an unofficial community tool, not affiliated with, endorsed by, or sponsored by Mojang AB or Microsoft. Minecraft is a trademark of Microsoft Corporation. Minecraft names, textures, and data used by this project belong to Mojang AB and Microsoft.

Built and maintained by **MineMeV**, which is responsible for this project. For intellectual property concerns, email **[dalinnar@minemev.com](mailto:dalinnar@minemev.com)**.

See [NOTICE.md](NOTICE.md) for the full notice.