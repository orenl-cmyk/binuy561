import { createReadStream, existsSync, readFileSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join, normalize, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import { configStatus } from "./config.mjs";
import { SOURCE_CONFIG, extractInstances, transformSites, transformSourceResponse } from "./transforms.mjs";
import { queryEntityWithSchemaFallback, schemaAliasMetadata } from "./schema-compat.mjs";
import { UpstreamError } from "./origami.mjs";
import { createLayoutStore } from "./layout-store.mjs";

const DEFAULT_STATIC_DIR = resolve(fileURLToPath(new URL("..", import.meta.url)));
const SITE_ID_PATTERN = /^[a-f0-9]{24}$/i;
const FILE_ID_PATTERN = /^[a-f0-9]{24}$/i;
const ACCESS_COOKIE = "binuy_access";
const APP_VERSION = process.env.APP_VERSION || "2026.12.17-r1";
const STATIC_EXTENSIONS = new Set([".html", ".js", ".css", ".svg", ".jpeg", ".jpg", ".png", ".webp", ".ico"]);
const STATIC_JSON_FILES = new Set(["manifest.json"]);
const BLOCKED_PREFIXES = ["server/", ".git/", ".github/", ".do/", "node_modules/"];
const BLOCKED_FILES = new Set([
  "package.json", "package-lock.json", ".env", ".env.example", "docker-compose.yml",
  "Dockerfile", ".dockerignore", ".gitignore", "README.md", "NODE_RED_MIGRATION.md",
  "node-red-single-source-flow.json"
]);

const MIME = Object.freeze({
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".jpeg": "image/jpeg",
  ".jpg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".json": "application/manifest+json; charset=utf-8"
});

const clamp = (value, fallback, min, max) => {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, Math.floor(parsed)));
};

function createCache() {
  const values = new Map();
  return {
    async get(key, ttlMs, loader) {
      const current = values.get(key);
      if (current && current.expiresAt > Date.now()) return current.value;
      const value = await loader();
      values.set(key, { value, expiresAt: Date.now() + ttlMs });
      return value;
    },
    clear() { values.clear(); }
  };
}

function securityHeaders(response, request, config) {
  response.setHeader("X-Content-Type-Options", "nosniff");
  const frameAncestors = config.frameAncestors.join(" ");
  if (frameAncestors === "'self'") response.setHeader("X-Frame-Options", "SAMEORIGIN");
  if (frameAncestors === "'none'") response.setHeader("X-Frame-Options", "DENY");
  response.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  response.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  response.setHeader("Content-Security-Policy", `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; connect-src 'self'; font-src 'self' data:; object-src 'none'; base-uri 'self'; frame-ancestors ${frameAncestors}`);
  if (String(request.headers["x-forwarded-proto"] || "").toLowerCase() === "https") {
    response.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  }
  if (config.allowedOrigin) {
    const origin = String(request.headers.origin || "");
    if (origin === config.allowedOrigin) {
      response.setHeader("Access-Control-Allow-Origin", origin);
      response.setHeader("Vary", "Origin");
    }
  }
}

function json(response, statusCode, body, headers = {}) {
  const payload = Buffer.from(JSON.stringify(body));
  response.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": payload.length,
    "Cache-Control": "no-store",
    ...headers
  });
  response.end(payload);
}

const digest = (value) => createHash("sha256").update(String(value || ""), "utf8").digest();
const digestHex = (value) => digest(value).toString("hex");
const secureEqual = (left, right) => timingSafeEqual(digest(left), digest(right));

function cookieValue(request, name) {
  const header = String(request.headers.cookie || "");
  for (const pair of header.split(";")) {
    const index = pair.indexOf("=");
    if (index < 0) continue;
    if (pair.slice(0, index).trim() === name) return pair.slice(index + 1).trim();
  }
  return "";
}

function privateLinkAccess(request, response, url, config) {
  if (config.allowAnonymousAccess) return true;
  const token = config.siteAccessToken;
  if (!token) {
    if (config.nodeEnv !== "production") return true;
    json(response, 503, { error: { code: "access_not_configured", message: "Private access is not configured" } });
    return false;
  }

  const supplied = url.searchParams.get("access") || "";
  if (supplied && secureEqual(supplied, token)) {
    url.searchParams.delete("access");
    const location = url.pathname + (url.searchParams.size ? `?${url.searchParams.toString()}` : "");
    response.writeHead(303, {
      "Location": location || "/",
      "Set-Cookie": `${ACCESS_COOKIE}=${digestHex(token)}; Path=/; Max-Age=2592000; HttpOnly; Secure; SameSite=Lax`,
      "Cache-Control": "no-store"
    });
    response.end();
    return false;
  }

  if (secureEqual(cookieValue(request, ACCESS_COOKIE), digestHex(token))) return true;

  if (url.pathname === "/health") return true;
  const acceptsHtml = String(request.headers.accept || "").includes("text/html");
  if (!acceptsHtml) {
    json(response, 401, { error: { code: "private_link_required", message: "A valid private link is required" } });
    return false;
  }
  const body = Buffer.from("<!doctype html><html lang=\"he\" dir=\"rtl\"><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width\"><title>קישור פרטי נדרש</title><style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#f4f7f5;font-family:Arial,sans-serif;color:#24352c}.card{max-width:520px;margin:24px;padding:32px;border-radius:20px;background:#fff;box-shadow:0 18px 50px #2342}.card h1{margin-top:0}</style><main class=\"card\"><h1>נדרש קישור פרטי</h1><p>הקישור שפתחת אינו כולל הרשאת כניסה תקפה.</p></main></html>");
  response.writeHead(401, {
    "Content-Type": "text/html; charset=utf-8",
    "Content-Length": body.length,
    "Cache-Control": "no-store"
  });
  response.end(body);
  return false;
}

async function readJson(request, maxBytes) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > maxBytes) {
      const error = new Error("Request body is too large");
      error.statusCode = 413;
      error.code = "request_too_large";
      throw error;
    }
    chunks.push(chunk);
  }
  if (!chunks.length) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    const error = new Error("Request body must be valid JSON");
    error.statusCode = 400;
    error.code = "invalid_json";
    throw error;
  }
}

function staticTarget(pathname, staticDir) {
  let requested = pathname === "/" || pathname === "/siteP" ? "index.html" : pathname.replace(/^\/+/, "");
  try { requested = decodeURIComponent(requested); } catch { return null; }
  requested = normalize(requested).replaceAll("\\", "/");
  if (!requested || requested.startsWith("../") || requested.includes("/../")) return null;
  if (BLOCKED_FILES.has(requested) || BLOCKED_PREFIXES.some((prefix) => requested.startsWith(prefix))) return null;
  const extension = extname(requested).toLowerCase();
  if (!STATIC_EXTENSIONS.has(extension) && !STATIC_JSON_FILES.has(requested)) return null;
  const target = resolve(join(staticDir, requested));
  if (target !== staticDir && !target.startsWith(staticDir + sep)) return null;
  if (!existsSync(target) || !statSync(target).isFile()) return null;
  return { target, extension, requested };
}

function serveStatic(request, response, pathname, staticDir) {
  const file = staticTarget(pathname, staticDir);
  if (!file) return false;
  const stat = statSync(file.target);
  const isDocument = file.extension === ".html";
  response.writeHead(200, {
    "Content-Type": MIME[file.extension] || "application/octet-stream",
    "Content-Length": stat.size,
    "Cache-Control": isDocument ? "no-cache" : "public, max-age=300"
  });
  if (request.method === "HEAD") response.end();
  else createReadStream(file.target).pipe(response);
  return true;
}

function readLocalAssetManifest(assetsDir) {
  const manifestPath = resolve(assetsDir, "manifest.json");
  if (!existsSync(manifestPath)) return { assets: {}, files: {} };
  try {
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
    return {
      assets: manifest?.assets && typeof manifest.assets === "object" ? manifest.assets : {},
      files: manifest?.files && typeof manifest.files === "object" ? manifest.files : {}
    };
  } catch {
    const error = new Error("Local asset manifest is invalid");
    error.statusCode = 503;
    error.code = "assets_unavailable";
    throw error;
  }
}

function errorDetails(error) {
  if (error instanceof UpstreamError) {
    return { statusCode: error.statusCode || 502, code: error.code || "upstream_error", message: "Origami request failed" };
  }
  return {
    statusCode: Number(error?.statusCode) || 500,
    code: String(error?.code || "internal_error"),
    message: Number(error?.statusCode) && Number(error.statusCode) < 500
      ? String(error.message || "Invalid request")
      : "The request could not be completed"
  };
}

export function createAppServer({
  config,
  origamiClient,
  staticDir = DEFAULT_STATIC_DIR,
  assetsDir = config?.localAssetsDir ? resolve(config.localAssetsDir) : resolve(staticDir, "local-assets"),
  layoutsDir = config?.layoutDataDir ? resolve(config.layoutDataDir) : resolve(staticDir, "data"),
  logger = console
} = {}) {
  if (!config || !origamiClient) throw new Error("config and origamiClient are required");
  const cache = createCache();
  const schemaResolutionCache = new Map();
  const layoutStore = createLayoutStore({ directory: layoutsDir });
  const queryCompatibleEntity = (options) => queryEntityWithSchemaFallback({
    queryEntity: (query) => origamiClient.queryEntity(query),
    cache: schemaResolutionCache,
    hasRows: (body) => extractInstances(body).length > 0,
    ...options
  });
  const loadSites = () => cache.get("sites", config.sitesCacheTtlMs, async () => {
    const upstream = await queryCompatibleEntity({
      cacheKey: "sites",
      entity: config.sitesEntity,
      count: 500
    });
    const instances = extractInstances(upstream);
    const result = transformSites(upstream);
    if (instances.length && result.length !== instances.length) {
      throw new UpstreamError("Origami site transformation was incomplete");
    }
    return result;
  });

  const server = createServer(async (request, response) => {
    const requestId = randomUUID();
    securityHeaders(response, request, config);
    response.setHeader("X-Request-Id", requestId);

    let url;
    try {
      url = new URL(request.url || "/", `http://${request.headers.host || "localhost"}`);

      if (!privateLinkAccess(request, response, url, config)) return;

      if (request.method === "OPTIONS") {
        response.writeHead(204, {
          "Access-Control-Allow-Methods": "GET,POST,PUT,OPTIONS",
          "Access-Control-Allow-Headers": "Content-Type",
          "Cache-Control": "no-store"
        });
        response.end();
        return;
      }

      if (request.method === "GET" && url.pathname === "/health") {
        json(response, 200, {
          status: "ok",
          service: "binuy561",
          version: APP_VERSION,
          schema: schemaAliasMetadata,
          origami: configStatus(config)
        });
        return;
      }

      if (request.method === "GET" && url.pathname === "/ready") {
        const status = configStatus(config);
        json(response, status.configured ? 200 : 503, { status: status.configured ? "ready" : "not_configured", origami: status });
        return;
      }

      if (request.method === "GET" && url.pathname === "/api/sites") {
        json(response, 200, { sites: await loadSites() });
        return;
      }

      const siteImageMatch = url.pathname.match(/^\/api\/sites\/([a-f0-9]{24})\/image\/?$/i);
      if (siteImageMatch && (request.method === "GET" || request.method === "HEAD")) {
        const siteId = siteImageMatch[1];
        const site = (await loadSites()).find((item) => String(item.id) === siteId);
        const fileId = String(site?.image?.file_id || "");
        if (!FILE_ID_PATTERN.test(fileId)) {
          const error = new Error("The site has no available image");
          error.statusCode = 404;
          error.code = "site_image_not_found";
          throw error;
        }
        const image = await cache.get(
          `site-image:${fileId}`,
          Math.min(Number(config.assetsCacheTtlMs) || 60000, 60000),
          () => origamiClient.fetchFile(fileId)
        );
        const contentType = String(image.contentType || "").toLowerCase();
        if (!contentType.startsWith("image/")) {
          const error = new Error("The site file is not an image");
          error.statusCode = 415;
          error.code = "invalid_site_image";
          throw error;
        }
        response.writeHead(200, {
          "Content-Type": contentType,
          "Content-Length": image.buffer.length,
          "Cache-Control": "private, max-age=60"
        });
        response.end(request.method === "HEAD" ? undefined : image.buffer);
        return;
      }

      const layoutMatch = url.pathname.match(/^\/api\/sites\/([a-f0-9]{24})\/layout\/?$/i);
      if (layoutMatch && request.method === "GET") {
        json(response, 200, await layoutStore.get(layoutMatch[1]));
        return;
      }
      if (layoutMatch && request.method === "PUT") {
        const input = await readJson(request, config.maxRequestBodyBytes);
        json(response, 200, await layoutStore.save(layoutMatch[1], input));
        return;
      }

      if (request.method === "POST" && (url.pathname === "/api/sites/getMore" || url.pathname === "/sites/getMore")) {
        const input = await readJson(request, config.maxRequestBodyBytes);
        const source = String(input.source || "");
        const siteId = String(input.siteId || "");
        const sourceConfig = SOURCE_CONFIG[source];
        if (!sourceConfig) {
          const error = new Error("Unknown data source");
          error.statusCode = 400;
          error.code = "invalid_source";
          throw error;
        }
        if (!SITE_ID_PATTERN.test(siteId)) {
          const error = new Error("siteId must be a 24-character identifier");
          error.statusCode = 400;
          error.code = "invalid_site";
          throw error;
        }
        const skip = clamp(input.skip, 0, 0, 1000000);
        const count = clamp(input.count, 500, 1, 500);
        const upstream = await queryCompatibleEntity({
          cacheKey: `source:${source}`,
          entity: sourceConfig.entity,
          skip,
          count,
          filter: [[sourceConfig.siteField, "=", siteId]]
        });
        const result = await transformSourceResponse(source, upstream);
        json(response, 200, result);
        return;
      }

      if (request.method === "GET" && (url.pathname === "/assets" || url.pathname === "/assets/")) {
        const manifest = readLocalAssetManifest(assetsDir);
        json(response, 200, manifest.assets, { "Cache-Control": "public, max-age=300" });
        return;
      }

      const fileMatch = url.pathname.match(/^\/assets\/file\/([a-f0-9]{24})$/i);
      if ((request.method === "GET" || request.method === "HEAD") && fileMatch) {
        const id = fileMatch[1];
        if (!FILE_ID_PATTERN.test(id)) {
          const error = new Error("Invalid asset identifier");
          error.statusCode = 400;
          error.code = "invalid_asset";
          throw error;
        }
        const manifest = readLocalAssetManifest(assetsDir);
        const entry = manifest.files[id];
        if (!entry || !/^[a-f0-9]{24}\.bin$/i.test(String(entry.fileName || ""))) {
          const error = new Error("Local asset was not found");
          error.statusCode = 404;
          error.code = "asset_not_found";
          throw error;
        }
        const target = resolve(assetsDir, entry.fileName);
        if (!target.startsWith(resolve(assetsDir) + sep) || !existsSync(target) || !statSync(target).isFile()) {
          const error = new Error("Local asset was not found");
          error.statusCode = 404;
          error.code = "asset_not_found";
          throw error;
        }
        const stat = statSync(target);
        response.writeHead(200, {
          "Content-Type": String(entry.contentType || "application/octet-stream"),
          "Content-Length": stat.size,
          "Cache-Control": "public, max-age=31536000, immutable"
        });
        if (request.method === "HEAD") response.end();
        else createReadStream(target).pipe(response);
        return;
      }

      if ((request.method === "GET" || request.method === "HEAD") && serveStatic(request, response, url.pathname, staticDir)) {
        return;
      }

      json(response, 404, { error: { code: "not_found", message: "Route not found" } });
    } catch (error) {
      const details = errorDetails(error);
      logger.error?.("[binuy561] request failed", {
        requestId,
        method: request.method,
        path: url?.pathname || request.url,
        code: details.code,
        upstreamStatus: error?.upstreamStatus || undefined
      });
      if (!response.headersSent) json(response, details.statusCode, { error: { code: details.code, message: details.message } });
      else response.destroy();
    }
  });

  server.on("clientError", (_error, socket) => socket.end("HTTP/1.1 400 Bad Request\r\n\r\n"));
  return server;
}

