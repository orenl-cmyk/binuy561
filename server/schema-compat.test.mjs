import test from "node:test";
import assert from "node:assert/strict";
import {
  addSchemaFieldAliases,
  queryEntityWithSchemaFallback,
  schemaAliasMetadata,
  schemaCandidates,
  schemaEquivalent
} from "./schema-compat.mjs";

test("loads the complete current-to-proposed schema map", () => {
  assert.equal(schemaAliasMetadata.source, "schema_data_names.xlsx");
  assert.equal(schemaAliasMetadata.sourceRows, 941);
  assert.equal(schemaAliasMetadata.entityAliases, 31);
  assert.equal(schemaAliasMetadata.groupAliases, 88);
  assert.equal(schemaAliasMetadata.fieldAliases, 860);
  assert.deepEqual(schemaCandidates("entities", "e_104"), ["e_104", "projects"]);
  assert.deepEqual(schemaCandidates("fields", "fld_1659.instance_id"), [
    "fld_1659.instance_id",
    "projects_base.instance_id"
  ]);
  assert.equal(schemaEquivalent("groups", "assets_assets", "g_269"), true);
});

test("adds legacy field aliases without replacing the proposed data name", () => {
  const body = {
    data: { instance_data: [{
      field_groups: [{ fields_data: {
        status: { field_data_name: "pakas_details_status", value: "נדחה" }
      } }]
    }] }
  };
  addSchemaFieldAliases(body);
  const fields = Object.values(body.data.instance_data[0].field_groups[0].fields_data);
  assert.equal(fields.find((field) => field.field_data_name === "pakas_details_status")?.value, "נדחה");
  assert.equal(fields.find((field) => field.field_data_name === "fld_1445")?.value, "נדחה");
});

test("finds and caches the working entity and site-field aliases", async () => {
  const calls = [];
  const cache = new Map();
  const queryEntity = async (query) => {
    calls.push(query);
    const match = query.entity === "projects" && query.filter?.[0]?.[0] === "projects_base";
    return { data: { instance_data: match ? [{ _id: "1" }] : [] } };
  };
  const options = {
    queryEntity,
    entity: "e_104",
    filter: [["fld_1659", "=", "site-1"]],
    count: 500,
    cache,
    cacheKey: "source:projects",
    hasRows: (body) => body.data.instance_data.length > 0
  };
  const first = await queryEntityWithSchemaFallback(options);
  assert.equal(first.data.instance_data.length, 1);
  assert.equal(calls.at(-1).entity, "projects");
  assert.equal(calls.at(-1).filter[0][0], "projects_base");

  calls.length = 0;
  await queryEntityWithSchemaFallback({ ...options, skip: 500 });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].entity, "projects");
  assert.equal(calls[0].filter[0][0], "projects_base");
});

test("does not cache a schema guess from an empty site", async () => {
  const cache = new Map();
  const queryEntity = async () => ({ data: { instance_data: [] } });
  await queryEntityWithSchemaFallback({
    queryEntity,
    entity: "e_104",
    filter: [["fld_1659", "=", "empty-site"]],
    cache,
    cacheKey: "source:projects",
    hasRows: (body) => body.data.instance_data.length > 0
  });
  assert.equal(cache.has("source:projects"), false);
});
