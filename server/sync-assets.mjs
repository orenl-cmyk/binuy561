import { mkdir, rename, writeFile } from "node:fs/promises";
import { resolve, join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfig } from "./config.mjs";
import { createOrigamiClient } from "./origami.mjs";
import { transformAssetEntries, transformSites } from "./transforms.mjs";

const config = loadConfig();
const assetsDir = config.localAssetsDir
  ? resolve(config.localAssetsDir)
  : fileURLToPath(new URL("../local-assets/", import.meta.url));
const client = createOrigamiClient(config);

await mkdir(assetsDir, { recursive: true });
const upstream = await client.queryEntity({
  entity: "e_124",
  count: 500,
  returnGroups: ["g_269", "g_268"]
});
const entries = transformAssetEntries(upstream);
const sitesUpstream = await client.queryEntity({
  entity: config.sitesEntity,
  count: 500
});
const siteImages = Object.fromEntries(
  transformSites(sitesUpstream)
    .map((site) => [site.id, String(site.image?.file_id || "")])
    .filter(([, fileId]) => /^[a-f0-9]{24}$/i.test(fileId))
);
const uniqueIds = [...new Set([
  ...Object.values(entries).map((entry) => entry.fileId),
  ...Object.values(siteImages)
])];
if (!uniqueIds.length) throw new Error("Origami returned no asset files to synchronize");

const files = {};
let totalBytes = 0;
for (const fileId of uniqueIds) {
  const file = await client.fetchFile(fileId);
  const fileName = `${fileId}.bin`;
  const target = join(assetsDir, fileName);
  const temporary = `${target}.tmp-${process.pid}`;
  await writeFile(temporary, file.buffer, { mode: 0o644 });
  await rename(temporary, target);
  files[fileId] = {
    fileName,
    contentType: file.contentType,
    bytes: file.buffer.length
  };
  totalBytes += file.buffer.length;
}

const assets = Object.fromEntries(
  Object.entries(entries).map(([type, entry]) => [type, `/assets/file/${entry.fileId}`])
);
const manifest = {
  version: 2,
  generatedAt: new Date().toISOString(),
  assets,
  siteImages: Object.fromEntries(
    Object.entries(siteImages).map(([siteId, fileId]) => [siteId, `/assets/file/${fileId}`])
  ),
  files
};
const manifestTarget = join(assetsDir, "manifest.json");
const manifestTemporary = `${manifestTarget}.tmp-${process.pid}`;
await writeFile(manifestTemporary, JSON.stringify(manifest, null, 2), { mode: 0o644 });
await rename(manifestTemporary, manifestTarget);

console.log(`Synchronized ${Object.keys(assets).length} asset keys, ${Object.keys(siteImages).length} site images, ${uniqueIds.length} files, ${totalBytes} bytes`);
