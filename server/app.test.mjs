import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { loadConfig } from "./config.mjs";
import { createAppServer } from "./app.mjs";

const siteBody = {
  data: [{
    instance_data: {
      _id: "698de143d2ae1c7ab501a111",
      field_groups: [{
        field_group_name: "כללי",
        fields_data: {
          name: { field_data_name: "fld_name", field_name: "שם", value: "ציפורית" }
        }
      }]
    }
  }]
};

async function withServer(run, env = {}) {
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
  const server = createAppServer({ config, origamiClient, logger });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  const base = `http://127.0.0.1:${address.port}`;
  try {
    await run(base);
  } finally {
    server.close();
    await once(server, "close");
  }
}

test("serves health, UI and direct Origami-backed sites from one origin", async () => {
  await withServer(async (base) => {
    const health = await fetch(`${base}/health`).then((response) => response.json());
    assert.equal(health.status, "ok");
    assert.equal(health.origami.configured, true);

    const sitesResponse = await fetch(`${base}/api/sites`);
    const sites = await sitesResponse.json();
    assert.equal(sitesResponse.status, 200);
    assert.equal(sites.sites[0].name, "ציפורית");

    const page = await fetch(`${base}/siteP?siteId=698de143d2ae1c7ab501a111`);
    assert.equal(page.status, 200);
    assert.match(await page.text(), /<title>מרחב בינוי<\/title>/);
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
  });
});
