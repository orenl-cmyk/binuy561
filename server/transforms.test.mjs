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

test("enriches live building, inventory and issue fields used by site KPIs", async () => {
  const category = { instance_id: "1".repeat(24), text: "תקשוב" };
  const subCategory = { instance_id: "2".repeat(24), text: "רצ\"ת" };
  const buildingBody = {
    data: { instance_data: [{
      _id: "3".repeat(24),
      field_groups: [{ fields_data: {
        name: field("fld_993_dup_e_79_dup_e_80_dup_e_81_dup_e_82", "שם", "מבנה 12"),
        site: field("fld_1934", "מזהה אתר", "4".repeat(24)),
        category: field("fld_2089", "קטגורית המבנה", category),
        subCategory: field("fld_2090", "תת קטגורית המבנה", subCategory)
      } }]
    }] }
  };
  const buildings = await transformSourceResponse("buildings", buildingBody);
  assert.equal(buildings[0].category, "תקשוב");
  assert.equal(buildings[0].subCategory, "רצ\"ת");

  const inventoryBody = {
    data: [{ instance_data: {
      _id: "5".repeat(24),
      field_groups: [{ fields_data: {
        site: field("fld_1118", "אתר", { instance_id: "4".repeat(24), text: "ציפורית" }),
        catalog: field("fld_1122", "קטלוג אינוונטר", { instance_id: "6".repeat(24), text: "מערכת גילוי אש" }),
        subject: field("fld_1989", "נושא אינוונטר", { instance_id: "9".repeat(24), text: "כיבוי אש" }),
        inventoryType: field("fld_1630", "סוג אינוונטר", "מערכת קבועה"),
        management: field("fld_2029", "אופן ניהול אינוונטר", "אלקטרומכאני"),
        category: field("fld_1207", "קטגורית כשירות", category),
        readiness: field("fld_1619", "כשירות", "מצב טוב מאוד")
      } }]
    } }]
  };
  const inventory = await transformSourceResponse("inventory", inventoryBody);
  assert.equal(inventory[0].inventoryName, "מערכת גילוי אש");
  assert.equal(inventory[0].subjectName, "כיבוי אש");
  assert.equal(inventory[0].subject, "כיבוי אש");
  assert.equal(inventory[0].inventoryType, "מערכת קבועה");
  assert.equal(inventory[0].management, "אלקטרומכאני");
  assert.equal(inventory[0].readinessCategory, "תקשוב");
  assert.equal(inventory[0].readiness, "מצב טוב מאוד");

  const issuesBody = {
    data: [{ instance_data: {
      _id: "7".repeat(24),
      field_groups: [{ fields_data: {
        site: field("fld_1766", "מזהה אתר", "4".repeat(24)),
        status: field("fld_1071", "סטטוס נוכחי", "בטיפול"),
        kind: field("fld_1204", "האם נכנס כתקלה או משימה", "תקלה"),
        issueType: field("fld_1067", "סוג תקלה", { instance_id: "8".repeat(24), text: "מנורה שרופה" }),
        cost: field("fld_1080", "עלות כוללת", 250)
      } }]
    } }]
  };
  const issues = await transformSourceResponse("issues", issuesBody);
  assert.equal(issues[0].status, "בטיפול");
  assert.equal(issues[0].issueKind, "תקלה");
  assert.equal(issues[0].issueType, "מנורה שרופה");
  assert.equal(issues[0].totalCost, 250);
});

test("transforms linked maintenance contract dates, balance and contractor", async () => {
  const body = {
    data: { instance_data: [{
      _id: "9".repeat(24),
      field_groups: [{ fields_data: {
        site: field("fld_1178", "מזהה אתר", "4".repeat(24)),
        subject: field("fld_1061", "נושא", { instance_id: "a".repeat(24), text: "חשמל" }),
        contractor: field("fld_1046", "שם הקבלן", { instance_id: "b".repeat(24), text: "קבלן בדיקה" }),
        response: field("fld_1038", "סוג מענה", "קבלני"),
        status: field("fld_1183", "סטטוס", "בתוקף"),
        end: field("fld_1174", "תאריך סיום", { text: "31/12/2027", timestamp: 1830211200 }),
        balance: field("fld_1197", "מאזן החוזה", 125000)
      } }]
    }] }
  };
  const contracts = await transformSourceResponse("contracts", body);
  assert.equal(contracts[0].subjectName, "חשמל");
  assert.equal(contracts[0].contractorName, "קבלן בדיקה");
  assert.equal(contracts[0].status, "בתוקף");
  assert.equal(contracts[0].endDate, "31/12/2027");
  assert.equal(contracts[0].balance, 125000);
});

test("keeps project and work-order statuses when Origami sends the proposed data names", async () => {
  const projectBody = {
    data: { instance_data: [{
      _id: "c".repeat(24),
      field_groups: [{ fields_data: {
        name: field("project_name", "שם פרויקט", "שדרוג תשתיות"),
        status: field("project_status", "סטטוס", "נדחה"),
        site: field("projects_base", "מחנה", { instance_id: "4".repeat(24), text: "ציפורית" }),
        start: field("project_SD", "תאריך התחלה", { text: "01/01/2027", timestamp: 1798761600 }),
        end: field("project_ED", "תאריך סיום משוער", { text: "31/12/2027", timestamp: 1830211200 })
      } }]
    }] }
  };
  const projects = await transformSourceResponse("projects", projectBody);
  assert.equal(projects[0].name, "שדרוג תשתיות");
  assert.equal(projects[0].status, "נדחה");
  assert.equal(projects[0].siteName, "ציפורית");
  assert.equal(projects[0].startDate, "01/01/2027");

  const pakaBody = {
    data: { instance_data: [{
      _id: "d".repeat(24),
      field_groups: [{ fields_data: {
        number: field("pakas_details_pakaNumber2", "מס' פק\"ע", "פקע-17"),
        status: field("pakas_details_status", "סטטוס", "ממתין לבדיקות"),
        site: field("pakas_details_base", "מחנה", { instance_id: "4".repeat(24), text: "ציפורית" }),
        project: field("pakas_project", "פרויקט", { instance_id: "c".repeat(24), text: "שדרוג תשתיות" }),
        progress: field("pakas_completionPct", "אחוז ביצוע", "75")
      } }]
    }] }
  };
  const orders = await transformSourceResponse("paka", pakaBody);
  assert.equal(orders[0].pakaNumber, "פקע-17");
  assert.equal(orders[0].status, "ממתין לבדיקות");
  assert.equal(orders[0].projectName, "שדרוג תשתיות");
  assert.equal(orders[0].progress, "75");
});

test("all extracted JSONata transforms compile and empty responses stay empty", async () => {
  for (const source of Object.keys(SOURCE_CONFIG)) {
    const result = await transformSourceResponse(source, { data: { instance_data: [] } });
    assert.deepEqual(result, [], source);
  }
});
