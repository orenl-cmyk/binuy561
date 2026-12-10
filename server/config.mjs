const integer = (value, fallback, min, max) => {
  const parsed = Number.parseInt(String(value ?? ""), 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
};

const boolean = (value, fallback = false) => {
  if (value == null || value === "") return fallback;
  return ["1", "true", "yes", "on"].includes(String(value).trim().toLowerCase());
};

const url = (value, fallback, { allowInsecureHttp = false } = {}) => {
  const parsed = new URL(String(value || fallback));
  const local = parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost";
  if (parsed.protocol !== "https:" && !local && !(allowInsecureHttp && parsed.protocol === "http:")) {
    throw new Error(`Only HTTPS Origami endpoints are allowed: ${parsed.origin}`);
  }
  return parsed.toString();
};

export function loadConfig(env = process.env) {
  const allowInsecureOrigamiHttp = boolean(env.ALLOW_INSECURE_ORIGAMI_HTTP, false);
  return Object.freeze({
    port: integer(env.PORT, 8080, 1, 65535),
    nodeEnv: String(env.NODE_ENV || "production"),
    origamiUsername: String(env.ORIGAMI_USERNAME || ""),
    origamiApiSecret: String(env.ORIGAMI_API_SECRET || ""),
    origamiEntityApiUrl: url(
      env.ORIGAMI_ENTITY_API_URL,
      "https://binuyp.origami.ms/entities/api/instance_data/format/json",
      { allowInsecureHttp: allowInsecureOrigamiHttp }
    ),
    origamiFileApiUrl: url(
      env.ORIGAMI_FILE_API_URL,
      "https://binuyp.origami.ms/entities/api/file",
      { allowInsecureHttp: allowInsecureOrigamiHttp }
    ),
    allowInsecureOrigamiHttp,
    sitesEntity: String(env.ORIGAMI_SITES_ENTITY || "e_81"),
    origamiTimeoutMs: integer(env.ORIGAMI_TIMEOUT_MS, 20000, 1000, 120000),
    sitesCacheTtlMs: integer(env.SITES_CACHE_TTL_MS, 60000, 0, 3600000),
    assetsCacheTtlMs: integer(env.ASSETS_CACHE_TTL_MS, 300000, 0, 86400000),
    maxRequestBodyBytes: integer(env.MAX_REQUEST_BODY_BYTES, 65536, 1024, 1048576),
    maxFileBytes: integer(env.MAX_FILE_BYTES, 20971520, 1024, 104857600),
    allowedOrigin: String(env.APP_ALLOWED_ORIGIN || ""),
    siteAccessToken: String(env.SITE_ACCESS_TOKEN || ""),
    allowAnonymousAccess: boolean(env.ALLOW_ANONYMOUS_ACCESS, false),
    localAssetsDir: String(env.LOCAL_ASSETS_DIR || ""),
    layoutDataDir: String(env.LAYOUT_DATA_DIR || "/app/data")
  });
}

export function configStatus(config) {
  return {
    configured: Boolean(config.origamiUsername && config.origamiApiSecret),
    accessConfigured: Boolean(config.allowAnonymousAccess || config.siteAccessToken),
    accessMode: config.allowAnonymousAccess ? "internal_anonymous" : "private_link",
    entityEndpoint: new URL(config.origamiEntityApiUrl).origin,
    sitesEntity: config.sitesEntity
  };
}

export function assertOrigamiCredentials(config) {
  if (!config.origamiUsername || !config.origamiApiSecret) {
    const error = new Error("Origami credentials are not configured");
    error.code = "server_not_configured";
    error.statusCode = 503;
    throw error;
  }
}
