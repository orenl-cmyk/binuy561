import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadConfig } from "./config.mjs";
import { createAppServer } from "./app.mjs";

const siteBody = {
  data: [{
    instance_data: {
      _id: "698de143d2ae1c7ab501a111",
      field_groups: [{
        field_group_name: "כללי",
        fields_data: {
          name: { field_data_name: "fld_name", field_name: "שם", value: "ציפורית" },
          image: {
            field_data_name: "fld_image",
            field_name: "תמונת האתר",
            value: { file_id: "bbbbbbbbbbbbbbbbbbbbbbbb", file_name: "site.png" }
          }
        }
      }]
    }
  }]
};

async function withServer(run, env = {}, prepareAssets = null) {
  const config = loadConfig({
    PORT: "8080",
    NODE_ENV: "test",
    ORIGAMI_USERNAME: "test-user",
    ORIGAMI_API_SECRET: "test-secret",
    ORIGAMI_ENTITY_API_URL: "http://127.0.0.1/entity",
    ORIGAMI_FILE_API_URL: "http://127.0.0.1/file",
    SITES_CACHE_TTL_MS: "1000",
    ...env
  });
  const origamiClient = {
    async queryEntity({ entity }) {
      if (entity === "e_81") return siteBody;
      if (entity === "e_124") return { data: { instance_data: [] } };
      return { data: { instance_data: [] } };
    },
    async fetchFile() {
      return { buffer: Buffer.from("image"), contentType: "image/png" };
    }
  };
  const logger = { error() {} };
  const assetsDir = mkdtempSync(join(tmpdir(), "binuy561-assets-"));
  const layoutsDir = mkdtempSync(join(tmpdir(), "binuy561-layouts-"));
  prepareAssets?.(assetsDir);
  const server = createAppServer({ config, origamiClient, assetsDir, layoutsDir, logger });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  const base = `http://127.0.0.1:${address.port}`;
  try {
    await run(base);
  } finally {
    server.close();
    await once(server, "close");
    rmSync(assetsDir, { recursive: true, force: true });
    rmSync(layoutsDir, { recursive: true, force: true });
  }
}

test("serves health, UI and direct Origami-backed sites from one origin", async () => {
  await withServer(async (base) => {
    const health = await fetch(`${base}/health`).then((response) => response.json());
    assert.equal(health.status, "ok");
    assert.equal(health.version, "2026.12.17-r2");
    assert.equal(health.schema.sourceRows, 941);
    assert.equal(health.origami.configured, true);

    const sitesResponse = await fetch(`${base}/api/sites`);
    const sites = await sitesResponse.json();
    assert.equal(sitesResponse.status, 200);
    assert.equal(sites.sites[0].name, "ציפורית");

    const buildingsResponse = await fetch(`${base}/api/sites/getMore`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ source: "buildings", siteId: "698de143d2ae1c7ab501a111" })
    });
    assert.equal(buildingsResponse.status, 200);
    assert.deepEqual(await buildingsResponse.json(), []);

    const image = await fetch(`${base}/api/sites/698de143d2ae1c7ab501a111/image/`);
    assert.equal(image.status, 200);
    assert.equal(image.headers.get("content-type"), "image/png");
    assert.equal(await image.text(), "image");

    const page = await fetch(`${base}/siteP?siteId=698de143d2ae1c7ab501a111`);
    assert.equal(page.status, 200);
    assert.match(await page.text(), /<title>מרחב בינוי<\/title>/);
  });
});

test("does not expose a generic Origami file proxy for site images", async () => {
  await withServer(async (base) => {
    const response = await fetch(`${base}/api/sites/${"a".repeat(24)}/image`);
    assert.equal(response.status, 404);
    assert.equal((await response.json()).error.code, "site_image_not_found");
  });
});

test("grants browser access through a private link without a password prompt", async () => {
  await withServer(async (base) => {
    const denied = await fetch(`${base}/`, { redirect: "manual", headers: { Accept: "text/html" } });
    assert.equal(denied.status, 401);

    const grant = await fetch(`${base}/?access=private-test-token`, { redirect: "manual" });
    assert.equal(grant.status, 303);
    assert.equal(grant.headers.get("location"), "/");
    const cookie = grant.headers.get("set-cookie");
    assert.match(cookie, /binuy_access=/);
    assert.doesNotMatch(cookie, /private-test-token/);

    const page = await fetch(`${base}/`, { headers: { Cookie: cookie.split(";", 1)[0] } });
    assert.equal(page.status, 200);
  }, { NODE_ENV: "production", SITE_ACCESS_TOKEN: "private-test-token" });
});

test("allows direct URL access only when internal anonymous mode is explicitly enabled", async () => {
  await withServer(async (base) => {
    const page = await fetch(`${base}/`, { headers: { Accept: "text/html" } });
    assert.equal(page.status, 200);
    const sites = await fetch(`${base}/api/sites`);
    assert.equal(sites.status, 200);
  }, { NODE_ENV: "production", ALLOW_ANONYMOUS_ACCESS: "true" });
});

test("allows public iframe embedding only when explicitly enabled", async () => {
  await withServer(async (base) => {
    const page = await fetch(`${base}/`, { headers: { Accept: "text/html" } });
    assert.equal(page.status, 200);
    assert.equal(page.headers.get("x-frame-options"), null);
    assert.match(page.headers.get("content-security-policy"), /frame-ancestors \*/);
  }, {
    NODE_ENV: "production",
    ALLOW_ANONYMOUS_ACCESS: "true",
    FRAME_ANCESTORS: "*"
  });
});

test("keeps iframe embedding same-origin by default", async () => {
  await withServer(async (base) => {
    const health = await fetch(`${base}/health`);
    assert.equal(health.headers.get("x-frame-options"), "SAMEORIGIN");
    assert.match(health.headers.get("content-security-policy"), /frame-ancestors 'self'/);
  });
});

test("serves asset metadata and files only from local storage", async () => {
  const id = "e".repeat(24);
  await withServer(async (base) => {
    const assets = await fetch(`${base}/assets`).then((response) => response.json());
    assert.deepEqual(assets, { building_generic: `/assets/file/${id}` });

    const assetsWithTrailingSlash = await fetch(`${base}/assets/`).then((response) => response.json());
    assert.deepEqual(assetsWithTrailingSlash, assets);

    const response = await fetch(`${base}/assets/file/${id}`);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("content-type"), "image/svg+xml");
    assert.equal(response.headers.get("cache-control"), "public, max-age=31536000, immutable");
    assert.equal(await response.text(), "<svg/>");

    const head = await fetch(`${base}/assets/file/${id}`, { method: "HEAD" });
    assert.equal(head.status, 200);
    assert.equal(head.headers.get("content-length"), "6");
    assert.equal(await head.text(), "");
  }, {}, (assetsDir) => {
    writeFileSync(join(assetsDir, `${id}.bin`), "<svg/>");
    writeFileSync(join(assetsDir, "manifest.json"), JSON.stringify({
      assets: { building_generic: `/assets/file/${id}` },
      files: { [id]: { fileName: `${id}.bin`, contentType: "image/svg+xml", bytes: 6 } }
    }));
  });
});

test("persists normalized building and electromechanical-system positions per site", async () => {
  const siteId = "a".repeat(24);
  const buildingId = "b".repeat(24);
  const systemId = "c".repeat(24);
  await withServer(async (base) => {
    const savedResponse = await fetch(`${base}/api/sites/${siteId}/layout/`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        positions: { [buildingId]: { x: 42.345, y: 67.891 } },
        systemPositions: { [systemId]: { x: 51.236, y: 61.774 } }
      })
    });
    assert.equal(savedResponse.status, 200);
    const saved = await savedResponse.json();
    assert.deepEqual(saved.positions[buildingId], { x: 42.35, y: 67.89 });
    assert.deepEqual(saved.systemPositions[systemId], { x: 51.24, y: 61.77 });

    const loaded = await fetch(`${base}/api/sites/${siteId}/layout/`).then((response) => response.json());
    assert.deepEqual(loaded.positions, saved.positions);
    assert.deepEqual(loaded.systemPositions, saved.systemPositions);
    assert.ok(loaded.updatedAt);

    const legacySave = await fetch(`${base}/api/sites/${siteId}/layout`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ positions: { [buildingId]: { x: 25, y: 30 } } })
    }).then((response) => response.json());
    assert.deepEqual(legacySave.systemPositions, saved.systemPositions);

    const invalid = await fetch(`${base}/api/sites/${siteId}/layout`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        positions: { [buildingId]: { x: 40, y: 20 } },
        systemPositions: { [systemId]: { x: 140, y: 20 } }
      })
    });
    assert.equal(invalid.status, 400);
  });
});

test("rejects unsafe routes and invalid data requests", async () => {
  await withServer(async (base) => {
    const packageResponse = await fetch(`${base}/package.json`);
    assert.equal(packageResponse.status, 404);

    const invalid = await fetch(`${base}/sites/getMore`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ source: "not-allowed", siteId: "a".repeat(24) })
    });
    assert.equal(invalid.status, 400);
    assert.equal((await invalid.json()).error.code, "invalid_source");

    const invalidApi = await fetch(`${base}/api/sites/getMore`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ source: "not-allowed", siteId: "a".repeat(24) })
    });
    assert.equal(invalidApi.status, 400);
    assert.equal((await invalidApi.json()).error.code, "invalid_source");
  });
});

