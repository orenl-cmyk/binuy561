import test from "node:test";
import assert from "node:assert/strict";
import { SOURCE_CONFIG, extractInstances, transformAssets, transformSites, transformSourceResponse } from "./transforms.mjs";

const field = (fieldDataName, fieldName, value) => ({ field_data_name: fieldDataName, field_name: fieldName, value });

test("transforms a raw Origami site without Node-RED", () => {
  const body = {
    data: {
      instance_data: [{
        _id: "698de143d2ae1c7ab501a111",
        field_groups: [
          {
            field_group_name: "כללי",
            fields_data: {
              name: field("fld_name", "שם", "ציפורית"),
              serial: field("fld_serial", "מס' סידורי", "2"),
              command: field("fld_command", "פיקוד", { instance_id: "a".repeat(24), text: "פצ\"ן" }),
              image: field("fld_image", "תמונת האתר", { file_id: "b".repeat(24), file_name: "site.png" })
            }
          },
          {
            field_group_name: "ניהול חוזים",
            fields_data: {
              acType: field("fld_ac_type", "מזגנים", "קבלני"),
              acContract: field("fld_ac_contract", "חוזה מזגנים", { instance_id: "c".repeat(24), text: "חוזה מיזוג" })
            }
          }
        ]
      }]
    }
  };

  const sites = transformSites(body);
  assert.equal(sites.length, 1);
  assert.equal(sites[0].name, "ציפורית");
  assert.equal(sites[0].pikudName, "פצ\"ן");
  assert.equal(sites[0].image.file_id, "b".repeat(24));
  assert.equal(sites[0].contracts.find((item) => item.key === "ac").sourceId, "c".repeat(24));
});

test("extracts every Origami instance when data is an array of wrappers", () => {
  const wrapped = {
    data: [
      { instance_data: { _id: "698de143d2ae1c7ab501a111", field_groups: [] } },
      { instance_data: { _id: "698de143d2ae1c7ab501a112", field_groups: [] } }
    ]
  };

  const sites = transformSites(wrapped);
  assert.equal(sites.length, 2);
  assert.deepEqual(sites.map((site) => site.id), [
    "698de143d2ae1c7ab501a111",
    "698de143d2ae1c7ab501a112"
  ]);
});

test("extracts every asset row from Origami's single repeated-group instance", () => {
  const body = {
    data: [{
      instance_data: {
        _id: "d".repeat(24),
        field_groups: [{
          field_group_data: { group_data_name: "g_269" },
          fields_data: [
            {
              type: field("fld_1948", "סוג", "command_north"),
              file: field("fld_1947", "קובץ", { file_id: "e".repeat(24) })
            },
            {
              type: field("fld_1948", "סוג", "building_generic"),
              file: field("fld_1947", "קובץ", { file_id: "f".repeat(24) })
            }
          ]
        }]
      }
    }]
  };
  assert.equal(extractInstances(body).length, 1);
  assert.deepEqual(transformAssets(body), {
    command_north: `/assets/file/${"e".repeat(24)}`,
    building_generic: `/assets/file/${"f".repeat(24)}`
  });
});

test("all extracted JSONata transforms compile and empty responses stay empty", async () => {
  for (const source of Object.keys(SOURCE_CONFIG)) {
    const result = await transformSourceResponse(source, { data: { instance_data: [] } });
    assert.deepEqual(result, [], source);
  }
});
