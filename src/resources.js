const {
  BlockDefinition,
  BlockModel,
  Identifier,
  TextureAtlas,
  upperPowerOfTwo
} = deepslate;

const MCMETA = 'https://raw.githubusercontent.com/misode/mcmeta/';
// Entity textures are not in the block atlas: they come from PrismarineJS
// minecraft-assets and are pasted into a free corner of the atlas.
const ENTITY_ASSETS = 'https://raw.githubusercontent.com/PrismarineJS/minecraft-assets/master/data/26.1/entity/';
const ENTITY_TEXTURES = { minecart: 'minecart/minecart.png' };

/** Loads an image, resolving null on failure (entity textures are optional). */
function loadImageOrNull(src) {
  return new Promise(res => {
    const img = new Image();
    img.crossOrigin = 'Anonymous';
    img.onload = () => res(img);
    img.onerror = () => res(null);
    img.src = src;
  });
}
// Resolved against *this module's* own URL, not the host page's URL — so
// this keeps working when resources.js is loaded from a CDN (e.g. embedded
// on someone else's site) rather than served alongside its own index.html,
// where a page-relative './src/blocklist.json' would 404.
//
// `import.meta.url` only exists in real ES modules — a bundle built with
// format=iife/umd (for classic <script src="..."> use, see
// docs/embedding.md) empties it out, which would make this throw at
// load time. In that case blocklistUrl is resolved instead by
// src/embed.js's own document.currentScript-based fallback (or via an
// explicit call to setBlocklistUrl()) before loadBlockData() ever runs.
let blocklistUrl;
try {
  blocklistUrl = new URL('./blocklist.json', import.meta.url).toString();
} catch {
  blocklistUrl = null;
}

export function setBlocklistUrl(url) {
  blocklistUrl = url;
}

export function normalizeName(name) {
  if (typeof name === 'object' && name !== null) {
    if ('path' in name) name = name.path;
    else name = '';
  }
  if (typeof name !== 'string') return '';
  if (name.startsWith('minecraft:')) name = name.slice('minecraft:'.length);
  return name.toLowerCase().replace(/\s+/g, '_');
}

export async function loadBlockData() {
  if (!blocklistUrl) {
    throw new Error(
      "resources.js couldn't resolve blocklist.json's URL automatically " +
      '(this happens when this module has been bundled into a non-ESM ' +
      'script format). Call setBlocklistUrl(absoluteUrl) before ' +
      'loadBlockData()/renderLitematicImage() runs.'
    );
  }
  const res = await fetch(blocklistUrl);
  return await res.json();
}


function isAnimatedTexture(u, v, du, dv) {
  return dv > du * 2;
}

function getFirstFrameUV(u, v, du, dv, size) {
  if (isAnimatedTexture(u, v, du, dv)) {
    return [u / size, v / size, (u + du) / size, (v + du) / size];
  }
  return [u / size, v / size, (u + du) / size, (v + dv) / size];
}

export class ResourceLoader {
  constructor() {
    this.blockDefinitions = null;
    this.blockModels = null;
    this.textureAtlas = null;
    this.blockMap = null;
    this.loading = false;
    this.animatedTextures = new Set();
  }

  async load(blockData, onProgress) {
    if (this.loading) return;
    this.loading = true;

    try {
      onProgress?.({ stage: 'Fetching block states...', percent: 10 });
      const blockstates = await fetch(`${MCMETA}summary/assets/block_definition/data.min.json`).then(r => r.json());

      onProgress?.({ stage: 'Fetching models...', percent: 25 });
      const models = await fetch(`${MCMETA}summary/assets/model/data.min.json`).then(r => r.json());

      onProgress?.({ stage: 'Fetching UV map...', percent: 40 });
      const uvMap = await fetch(`${MCMETA}atlas/all/data.min.json`).then(r => r.json());

      onProgress?.({ stage: 'Loading texture atlas...', percent: 55 });
      const entityImages = Promise.all(Object.entries(ENTITY_TEXTURES).map(async ([name, path]) => [name, await loadImageOrNull(ENTITY_ASSETS + path)]));
      const atlas = await new Promise(res => {
        const img = new Image();
        img.onload = () => res(img);
        img.crossOrigin = 'Anonymous';
        img.src = `${MCMETA}atlas/all/atlas.png`;
      });

      onProgress?.({ stage: 'Processing block definitions...', percent: 65 });
      this.blockDefinitions = {};
      Object.keys(blockstates).forEach(id => {
        this.blockDefinitions['minecraft:' + id] = BlockDefinition.fromJson(blockstates[id]);
      });

      onProgress?.({ stage: 'Processing block models...', percent: 75 });
      this.blockModels = {};
      Object.keys(models).forEach(id => {
        const model = models[id];
        if (model.textures) {
          for (const key in model.textures) {
            const tex = model.textures[key];
            if (typeof tex === "object" && tex.sprite) model.textures[key] = tex.sprite;
            else if (typeof tex !== "string") model.textures[key] = "#missing";
          }
        }
        this.blockModels['minecraft:' + id] = BlockModel.fromJson(model);
      });

      Object.values(this.blockModels).forEach(m => m.flatten({ getBlockModel: id => this.blockModels[id] }));

      onProgress?.({ stage: 'Building texture atlas...', percent: 85 });
      const atlasCanvas = document.createElement('canvas');
      const entities = (await entityImages).filter(([, img]) => img);
      const entityHeight = entities.reduce((h, [, img]) => Math.max(h, img.height), 0);
      const entityWidth = entities.reduce((w, [, img]) => w + img.width, 0);
      let size = upperPowerOfTwo(Math.max(atlas.width, atlas.height));
      // Entity textures go in one row under the block atlas (grow it if there is no room).
      if (entities.length && (atlas.height + entityHeight > size || entityWidth > size)) size *= 2;
      atlasCanvas.width = size;
      atlasCanvas.height = size;
      const ctx = atlasCanvas.getContext('2d');
      ctx.drawImage(atlas, 0, 0);
      this.entityTextures = {};
      let ex = 0;
      for (const [name, img] of entities) {
        ctx.drawImage(img, ex, atlas.height);
        // pixel rect in the atlas + the atlas size, for building entity UVs
        this.entityTextures[name] = { x: ex, y: atlas.height, width: img.width, height: img.height, atlasSize: size };
        ex += img.width;
      }
      const atlasData = ctx.getImageData(0, 0, size, size);

      const idMap = {};
      Object.keys(uvMap).forEach(id => {
        const [u, v, du, dv] = uvMap[id];
        
        // Detect and track animated textures
        if (isAnimatedTexture(u, v, du, dv)) {
          this.animatedTextures.add(id);
        }
        
        const [u1, v1, u2, v2] = getFirstFrameUV(u, v, du, dv, size);
        idMap[Identifier.create(id).toString()] = [u1, v1, u2, v2];
      });

      this.textureAtlas = new TextureAtlas(atlasData, idMap);

      this.blockMap = {};
      blockData.forEach(block => {
        const mainName = normalizeName(block.block);
        this.blockMap[mainName] = block;
        if (block.variants) {
          if (Array.isArray(block.variants)) {
            block.variants.forEach(v => this.blockMap[normalizeName(v)] = block);
          } else {
            this.blockMap[normalizeName(block.variants)] = block;
          }
        }
      });

      onProgress?.({ stage: 'Resources ready!', percent: 100 });
    } catch (err) {
      console.error('Resource loading failed:', err);
      throw err;
    }
  }

  getResources() {
    return {
      getBlockDefinition: id => this.blockDefinitions[id.toString()],
      getBlockModel: id => this.blockModels[id.toString()],
      getTextureUV: id => this.textureAtlas.getTextureUV(id),
      getTextureAtlas: () => this.textureAtlas.getTextureAtlas(),
      getPixelSize: () => this.textureAtlas.getPixelSize(),
      /** { x, y, width, height, atlasSize } of an entity texture in the atlas, or undefined */
      getEntityTexture: name => this.entityTextures?.[name],
      getBlockFlags: name => this.getBlockFlags(name),
      getBlockProperties: () => null,
      getDefaultBlockProperties: () => null
    };
  }

  getBlockFlags(name) {
    if (!name) return { opaque: false, semi_transparent: false, self_culling: false };
    const norm = normalizeName(name);
    const block = this.blockMap[norm];
    if (!block) return { opaque: false, semi_transparent: false, self_culling: false };

    const isGlass = norm.includes('glass');

    const opaque = !isGlass && block.full_cube === "Yes" && !block.transparent;
    const semi_transparent = isGlass || (!opaque && block.transparent);
    const self_culling = opaque || isGlass; 

    return { opaque, semi_transparent, self_culling };
  }

  isTextureAnimated(textureId) {
    return this.animatedTextures.has(textureId);
  }
}