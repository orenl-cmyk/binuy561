import { assertOrigamiCredentials } from "./config.mjs";

export class UpstreamError extends Error {
  constructor(message, { statusCode = 502, upstreamStatus = 0, code = "upstream_error" } = {}) {
    super(message);
    this.name = "UpstreamError";
    this.statusCode = statusCode;
    this.upstreamStatus = upstreamStatus;
    this.code = code;
  }
}

const bodyHasError = (body) => Boolean(
  body && typeof body === "object" && (
    body.error || body.errors || body.success === false || body.ok === false ||
    String(body.status || "").toLowerCase() === "error"
  )
);

const upstreamMessage = (body, fallback) => {
  const value = body?.error ?? body?.errors ?? body?.message;
  if (typeof value === "string" && value.trim()) return value;
  if (value && typeof value.message === "string") return value.message;
  return fallback;
};

export function createOrigamiClient(config, fetchImpl = globalThis.fetch) {
  if (typeof fetchImpl !== "function") throw new Error("A Fetch API implementation is required");

  async function request(url, options, responseType = "json") {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), config.origamiTimeoutMs);
    try {
      const response = await fetchImpl(url, { ...options, signal: controller.signal });
      if (responseType === "buffer") {
        if (!response.ok) {
          throw new UpstreamError("Origami file request failed", { upstreamStatus: response.status });
        }
        const declaredLength = Number(response.headers.get("content-length") || 0);
        if (declaredLength > config.maxFileBytes) {
          throw new UpstreamError("Origami file exceeds the configured size limit", { statusCode: 413, code: "file_too_large" });
        }
        const buffer = Buffer.from(await response.arrayBuffer());
        if (buffer.length > config.maxFileBytes) {
          throw new UpstreamError("Origami file exceeds the configured size limit", { statusCode: 413, code: "file_too_large" });
        }
        return {
          buffer,
          contentType: response.headers.get("content-type") || "application/octet-stream"
        };
      }

      const text = await response.text();
      let body;
      try {
        body = text ? JSON.parse(text) : {};
      } catch {
        throw new UpstreamError("Origami returned a non-JSON response", { upstreamStatus: response.status });
      }
      if (!response.ok || bodyHasError(body)) {
        throw new UpstreamError(upstreamMessage(body, "Origami request failed"), { upstreamStatus: response.status });
      }
      return body;
    } catch (error) {
      if (error instanceof UpstreamError) throw error;
      if (error?.name === "AbortError") {
        throw new UpstreamError("Origami request timed out", { statusCode: 504, code: "upstream_timeout" });
      }
      throw new UpstreamError("Origami request could not be completed");
    } finally {
      clearTimeout(timeout);
    }
  }

  async function queryEntity({ entity, skip = 0, count = 500, filter, returnGroups }) {
    assertOrigamiCredentials(config);
    const payload = {
      username: config.origamiUsername,
      api_secret: config.origamiApiSecret,
      entity_data_name: entity,
      limit: [skip, count]
    };
    if (filter) payload.filter = filter;
    if (returnGroups) payload.return_groups = returnGroups;
    return request(config.origamiEntityApiUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json", "Accept": "application/json" },
      body: JSON.stringify(payload)
    });
  }

  async function fetchFile(id) {
    assertOrigamiCredentials(config);
    const target = new URL(config.origamiFileApiUrl);
    target.searchParams.set("f", id);
    return request(target, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        username: config.origamiUsername,
        api_secret: config.origamiApiSecret
      })
    }, "buffer");
  }

  return Object.freeze({ queryEntity, fetchFile });
}
