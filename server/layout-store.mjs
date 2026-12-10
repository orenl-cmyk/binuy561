import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

const SITE_ID_PATTERN = /^[a-f0-9]{24}$/i;
const BUILDING_ID_PATTERN = /^[a-f0-9]{24}$/i;
const MAX_BUILDINGS = 500;

function clientError(message, code = "invalid_layout") {
  const error = new Error(message);
  error.statusCode = 400;
  error.code = code;
  return error;
}

function validateSiteId(siteId) {
  const value = String(siteId || "");
  if (!SITE_ID_PATTERN.test(value)) throw clientError("Invalid site identifier", "invalid_site");
  return value;
}

function normalizedPositions(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw clientError("positions must be an object");
  }
  const entries = Object.entries(input);
  if (entries.length > MAX_BUILDINGS) throw clientError("Too many building positions");

  const result = {};
  for (const [buildingId, raw] of entries) {
    if (!BUILDING_ID_PATTERN.test(buildingId)) throw clientError("Invalid building identifier");
    const x = Number(raw?.x);
    const y = Number(raw?.y);
    if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || x > 100 || y < 0 || y > 100) {
      throw clientError("Building coordinates must be between 0 and 100");
    }
    result[buildingId] = {
      x: Math.round(x * 100) / 100,
      y: Math.round(y * 100) / 100
    };
  }
  return result;
}

export function createLayoutStore({ directory }) {
  const dataDir = resolve(directory);
  const target = join(dataDir, "site-layouts.json");
  let writeQueue = Promise.resolve();

  const readDatabase = async () => {
    try {
      const parsed = JSON.parse(await readFile(target, "utf8"));
      return parsed && typeof parsed === "object" && parsed.sites && typeof parsed.sites === "object"
        ? parsed
        : { version: 1, sites: {} };
    } catch (error) {
      if (error?.code === "ENOENT") return { version: 1, sites: {} };
      const storeError = new Error("Site layout storage is unavailable");
      storeError.statusCode = 503;
      storeError.code = "layout_store_unavailable";
      throw storeError;
    }
  };

  const get = async (siteId) => {
    const id = validateSiteId(siteId);
    const database = await readDatabase();
    const saved = database.sites[id];
    return {
      siteId: id,
      positions: saved?.positions && typeof saved.positions === "object" ? saved.positions : {},
      updatedAt: saved?.updatedAt || null
    };
  };

  const save = async (siteId, input) => {
    const id = validateSiteId(siteId);
    const positions = normalizedPositions(input);
    const operation = writeQueue.then(async () => {
      await mkdir(dataDir, { recursive: true });
      const database = await readDatabase();
      const updatedAt = new Date().toISOString();
      database.version = 1;
      database.sites[id] = { positions, updatedAt };
      const temporary = `${target}.tmp-${process.pid}-${Date.now()}`;
      await writeFile(temporary, JSON.stringify(database, null, 2), { mode: 0o600 });
      await rename(temporary, target);
      return { siteId: id, positions, updatedAt };
    });
    writeQueue = operation.catch(() => {});
    return operation;
  };

  return Object.freeze({ get, save });
}
