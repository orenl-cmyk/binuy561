import { readFileSync } from "node:fs";
import jsonata from "jsonata";
import { addSchemaFieldAliases, schemaCandidates, schemaEquivalent } from "./schema-compat.mjs";

const transformSource = JSON.parse(
  readFileSync(new URL("./transforms.json", import.meta.url), "utf8")
);

const compiledTransforms = new Map(
  Object.entries(transformSource).map(([source, expression]) => [source, jsonata(expression)])
);

export const SOURCE_CONFIG = Object.freeze({
  buildings: { entity: "e_82", siteField: "fld_1934" },
  floors: { entity: "e_83", siteField: "fld_1827" },
  rooms: { entity: "e_88", siteField: "fld_1198" },
  inventory: { entity: "inventory", siteField: "fld_1118.instance_id" },
  issues: { entity: "issues", siteField: "fld_1766" },
  reviews: { entity: "e_123", siteField: "fld_1941" },
  treatments: { entity: "e_117", siteField: "fld_1814" },
  projects: { entity: "e_104", siteField: "fld_1659" },
  paka: { entity: "pakas", siteField: "fld_1346.instance_id" },
  milestones: { entity: "milestones", siteField: "fld_1942.instance_id" },
  budgetDetails: { entity: "e_98", siteField: "fld_1278.instance_id" },
  withdrawals: { entity: "e_97", siteField: "fld_1503.instance_id" },
  contracts: { entity: "e_84", siteField: "fld_1178" }
});

const CONTRACT_DEFS = Object.freeze([
  ["electricity", "חשמל", "חשמל", "חוזה חשמל", "תיק עבודה חשמל"],
  ["plumbing", "אינסטלציה", "אינסטלציה", "חוזה אינסטלציה", "תיק עבודה אינסטלציה"],
  ["ac", "מזגנים", "מזגנים", "חוזה מזגנים", "תיק עבודה מזגנים"],
  ["hvac", "מערכות מיזוג", "מערכות מיזוג", "חוזה מיזוג", "תיק עבודה מערכות מיזוג"],
  ["doors", "דלתות", "דלתות", "חוזה דלתות", "תיק עבודה דלתות"],
  ["renovation", "שיפוצים כללי", "שיפוצים כללי", "חוזה שיפוצים כללי", "תיק עבודה שיפוצים כללי"],
  ["roofs", "גגות", "גגות", "חוזה גגות", "תיק עבודה גגות"],
  ["sewage", "תשתיות ביוב", "תשתיות ביוב", "חוזה תשתיות ביוב", "תיק עבודה ביוב"],
  ["water", "פיצוצי מים", "פיצוצי מים", "חוזה פיצוצי מים", "תיק עבודה פיצוצי מים"],
  ["waste", "פינוי פסולת", "פינוי פסולת", "חוזה פינוי פסולת", "תיק עבודה פינוי פסולת"],
  ["fire", "גו\"כ", "גו\"כ", "חוזה גו\"כ", "תיק עבודה גו\"כ"],
  ["hotWater", "מים חמים", "מים חמים", "חוזה מים חמים", "תיק עבודה מים חמים"],
  ["gardening", "גינון", "גינון", "חוזה גינון", "תיק עבודה גינון"],
  ["trees", "גיזום עצים", "גיזום עצים", "חוזה גיזום עצים", "תיק עבודה גיזום עצים"],
  ["generators", "גנרטורים", "גנרטורים", "חוזה גנרטורים", "תיק עבודה גנרטורים"],
  ["gates", "שערים", "שערים", "חוזה שערים", "תיק עבודה שערים"],
  ["general", "כללי", "כללי", "חוזה כללי", "תיק עבודה כללי"],
  ["solar", "PV (סולארי)", "PV (סולארי)", "חוזה PV (סולארי)", "תיק עבודה PV (סולארי)"],
  ["pools", "בריכות חמצון", "בריכות חמצון", "חוזה בריכות חמצון", "תיק עבודה בריכות חמצון"],
  ["masts", "תרנים", "תרנים", "חוזה תרנים", "תיק עבודה תרנים"],
  ["signage", "שילוט ותמרור", "שילוט ותמרור", "חוזה שילוט ותמרור", "תיק עבודה שילוט ותמרור"],
  ["asbestos", "אסבסט", "אסבסט", "חוזה אסבסט", "תיק עבודה אסבסט"],
  ["basket", "סל מנוף", "סל מנוף", "חוזה סל מנוף", "תיק עבודה סל מנוף"]
]);

const array = (value) => Array.isArray(value)
  ? value
  : value && typeof value === "object"
    ? Object.values(value)
    : [];

const normalizeName = (value) => String(value || "")
  .trim()
  .replace(/[״”]/g, '"')
  .replace(/[׳’]/g, "'")
  .replace(/\s+/g, " ")
  .toLowerCase();

const unwrap = (value) => Array.isArray(value) && value.length === 1 ? value[0] : value;

const text = (value) => {
  const current = unwrap(value);
  if (current == null) return "";
  if (typeof current === "object") {
    if (current.text != null) return String(current.text).trim();
    return JSON.stringify(current);
  }
  return String(current).trim();
};

const refId = (value) => {
  const current = unwrap(value);
  return current && typeof current === "object" && current.instance_id
    ? String(current.instance_id)
    : "";
};

const refText = (value) => {
  const current = unwrap(value);
  return current && typeof current === "object" && current.text
    ? String(current.text).trim()
    : "";
};

function collectFields(value, output = []) {
  if (Array.isArray(value)) {
    for (const item of value) collectFields(item, output);
    return output;
  }
  if (!value || typeof value !== "object") return output;
  const isField = Object.prototype.hasOwnProperty.call(value, "value") && (
    value.field_data_name || value.field_name || value.field_label || value.label || value.title || value.name
  );
  if (isField) {
    output.push(value);
    return output;
  }
  for (const nested of Object.values(value)) collectFields(nested, output);
  return output;
}

function fieldIndex(row) {
  const index = new Map();
  const hasValue = (value) => value !== undefined && value !== null && value !== "" && (!Array.isArray(value) || value.length > 0);
  for (const field of collectFields(row?.field_groups ?? row?.fields_data ?? row)) {
    const names = [
      field.field_data_name,
      field.field_name,
      field.field_label,
      field.display_name,
      field.label,
      field.title,
      field.name
    ];
    for (const name of names) {
      for (const candidate of schemaCandidates("fields", name)) {
        const key = normalizeName(candidate);
        if (key && (!index.has(key) || (!hasValue(index.get(key)) && hasValue(field.value)))) {
          index.set(key, field.value);
        }
      }
    }
  }
  return index;
}

const lookup = (index, ...names) => {
  for (const name of names) {
    const key = normalizeName(name);
    if (index.has(key)) return index.get(key);
  }
  return undefined;
};

export function extractInstances(body) {
  const wrappedRows = (records) => {
    if (!Array.isArray(records)) return [];
    return records.flatMap((record) => {
      const instance = record?.instance_data ?? record;
      if (Array.isArray(instance)) return instance;
      return instance && typeof instance === "object" ? [instance] : [];
    }).filter((instance) => instance && typeof instance === "object");
  };

  for (const records of [body?.data, body?.payload?.data]) {
    const instances = wrappedRows(records);
    if (instances.length) return instances;
  }

  const candidates = [
    body?.data?.instance_data,
    body?.instance_data,
    body?.payload?.data?.instance_data,
    body?.payload?.instance_data
  ];
  for (const candidate of candidates) {
    const result = Array.isArray(candidate)
      ? candidate
      : candidate && typeof candidate === "object" && (candidate._id || candidate.field_groups)
        ? [candidate]
        : array(candidate);
    if (result.length) return result;
  }
  return [];
}

function namedGroupIndex(row) {
  const result = new Map();
  for (const group of array(row?.field_groups)) {
    const names = [
      group?.field_group_name,
      group?.group_name,
      group?.name,
      group?.title,
      group?.field_group_data?.group_data_name,
      group?.group_data_name
    ];
    const index = fieldIndex(group);
    for (const name of names) {
      for (const candidate of schemaCandidates("groups", name)) {
        const key = normalizeName(candidate);
        if (key) result.set(key, index);
      }
    }
  }
  return result;
}

function siteFromRow(row) {
  const groups = namedGroupIndex(row);
  const all = fieldIndex(row);
  const general = groups.get(normalizeName("כללי")) || all;
  const contractsIndex = groups.get(normalizeName("ניהול חוזים")) || all;
  const field = (...names) => lookup(general, ...names) ?? lookup(all, ...names);
  const contractField = (...names) => lookup(contractsIndex, ...names) ?? lookup(all, ...names);

  const contracts = CONTRACT_DEFS.map(([key, label, typeName, contractName, portfolioName]) => {
    const serviceType = text(contractField(typeName));
    const isPortfolio = serviceType === "רגינטי";
    const source = serviceType ? contractField(isPortfolio ? portfolioName : contractName) : null;
    return {
      key,
      label,
      serviceType,
      sourceType: serviceType ? (isPortfolio ? "portfolio" : "contract") : "",
      sourceId: serviceType ? refId(source) : "",
      sourceName: serviceType ? refText(source) : ""
    };
  });

  const pikud = field("פיקוד");
  const ugda = field("אוגדה");
  const area = field("איזור", "אזור");
  const image = unwrap(field("תמונת האתר", "תמונה"));
  const id = String(row?._id || row?.id || "");

  return {
    id,
    name: text(field("שם", "שם האתר")) || id,
    mk: text(field("MK", "מקט")),
    serial: text(field("מס' סידורי", "מספר סידורי")),
    pikudId: refId(pikud),
    pikudName: refText(pikud),
    ugdaId: refId(ugda),
    ugdaName: refText(ugda),
    areaId: refId(area),
    areaName: refText(area),
    type: text(field("סוג אתר")),
    shotef: text(field("סוג מענה שוטף")),
    maintenance: text(field("מענה לאחזקה מקיפה")),
    relation: text(field("שיוך")),
    character: text(field("אופי")),
    address: text(field("כתובת")),
    image: image && typeof image === "object" && image.file_id ? image : null,
    contractsTotal: contracts.length,
    contractsConfigured: contracts.filter((item) => item.serviceType).length,
    contractsMissing: contracts.filter((item) => !item.serviceType).length,
    contracts
  };
}

export function transformSites(body) {
  return extractInstances(body).map(siteFromRow).filter((site) => site.id);
}

function enrichSourceRow(source, row, transformed = {}) {
  const index = fieldIndex(row);
  const field = (...names) => lookup(index, ...names);
  const withValue = (target, key, value) => {
    if (value !== undefined && value !== null && value !== "") target[key] = value;
  };
  const dateFields = (target, prefix, value) => {
    const current = unwrap(value);
    if (!current || typeof current !== "object") return;
    withValue(target, `${prefix}Date`, text(current));
    if (Number.isFinite(Number(current.timestamp))) target[`${prefix}Ts`] = Number(current.timestamp);
  };
  const result = { ...transformed };

  if (source === "buildings") {
    const category = field("fld_2089", "קטגורית המבנה", "קטגוריה");
    const subCategory = field("fld_2090", "תת קטגורית המבנה", "תת קטגוריה");
    withValue(result, "categoryId", refId(category));
    withValue(result, "category", text(category));
    withValue(result, "subCategoryId", refId(subCategory));
    withValue(result, "subCategory", text(subCategory));
  }

  if (source === "inventory") {
    const catalog = field("fld_1122", "קטלוג אינוונטר", "אינוונטר");
    const subject = field("fld_1989", "נושא אינוונטר", "נושא האינוונטר", "נושא");
    const category = field("fld_1207", "קטגורית כשירות", "קטגוריה ללא");
    const subCategory = field("fld_1208", "תת קטגורית כשירות", "תת קטגוריה ללא");
    withValue(result, "inventoryId", refId(catalog));
    withValue(result, "inventoryName", text(catalog));
    withValue(result, "subjectId", refId(subject));
    withValue(result, "subjectName", text(subject));
    /* fld_1989 is the linked inventory subject (for example plumbing or
       climate).  Keep the canonical short property as well so every UI
       consumer uses the link value and never falls back to inventoryType. */
    withValue(result, "subject", text(subject));
    withValue(result, "inventoryType", text(field("fld_1630", "סוג אינוונטר")));
    withValue(result, "management", text(field("fld_2029", "אופן ניהול אינוונטר")));
    withValue(result, "readiness", text(field("fld_1619", "כשירות")));
    withValue(result, "readinessCategoryId", refId(category));
    withValue(result, "readinessCategory", text(category));
    withValue(result, "readinessSubCategoryId", refId(subCategory));
    withValue(result, "readinessSubCategory", text(subCategory));
    withValue(result, "inspectionStatus", text(field("fld_1522", "סטטוס ביקורת")));
    dateFields(result, "inspection", field("inspection_date", "תאריך דיווח"));
    dateFields(result, "lastReview", field("fld_1600", "תאריך ביקורת אחרונה"));
    dateFields(result, "nextReview", field("fld_1602", "תאריך ביקורת הבאה"));
    const annualMaintenanceCost = Number(field("fld_1904", "עלות אחזקה שנתית"));
    if (Number.isFinite(annualMaintenanceCost)) result.annualMaintenanceCost = annualMaintenanceCost;
  }

  if (source === "issues") {
    const subType = field("fld_1066", "תת סוג");
    const issueType = field("fld_1067", "סוג תקלה");
    withValue(result, "status", text(field("fld_1071", "סטטוס נוכחי", "סטטוס")));
    withValue(result, "description", text(field("fld_1082", "תיאור", "תיאור התקלה")));
    withValue(result, "issueKind", text(field("fld_1204", "האם נכנס כתקלה או משימה")));
    withValue(result, "subTypeId", refId(subType));
    withValue(result, "subType", text(subType));
    withValue(result, "issueTypeId", refId(issueType));
    withValue(result, "issueType", text(issueType));
    withValue(result, "equipmentType", text(field("fld_1822", "סוג ציוד")));
    withValue(result, "equipmentNumber", text(field("fld_1823", "מס' ציוד")));
    const totalCost = Number(field("fld_1080", "עלות כוללת"));
    const unitRepairCost = Number(field("fld_1078", "הערכת שווי תיקון ליחידה"));
    const outageLevel = Number(field("fld_1215", "חשיבות / רמת השבתה"));
    if (Number.isFinite(totalCost)) result.totalCost = totalCost;
    if (Number.isFinite(unitRepairCost)) result.unitRepairCost = unitRepairCost;
    if (Number.isFinite(outageLevel)) result.outageLevel = outageLevel;
    dateFields(result, "created", field("fld_1286", "מועד העברה למרחב", "תאריך יצירה"));
  }

  if (source === "reviews") {
    dateFields(result, "nextReview", field("תאריך ביקורת הבאה", "מועד ביקורת הבאה", "ביקורת הבאה"));
  }

  if (source === "paka") {
    withValue(result, "executionStage", text(field("שלב ביצוע", "שלב נוכחי")));
    const cumulativeAmount = Number(field("סכום מצטבר", "סכום ביצוע מצטבר"));
    const utilization = Number(field("אחוז ניצול", "ניצול תקציבי"));
    const remainingBalance = Number(field("יתרה", "יתרת חוזה"));
    if (Number.isFinite(cumulativeAmount)) result.cumulativeAmount = cumulativeAmount;
    if (Number.isFinite(utilization)) result.utilization = utilization;
    if (Number.isFinite(remainingBalance)) result.remainingBalance = remainingBalance;
  }

  if (source === "projects") {
    withValue(result, "status", text(field("project_status", "סטטוס")));
  }

  return result;
}

function contractFromRow(row) {
  const index = fieldIndex(row);
  const field = (...names) => lookup(index, ...names);
  const date = (value) => {
    const current = unwrap(value);
    return {
      text: text(current),
      timestamp: current && typeof current === "object" && Number.isFinite(Number(current.timestamp))
        ? Number(current.timestamp)
        : null
    };
  };
  const number = (value) => {
    const current = unwrap(value);
    const parsed = Number(typeof current === "object" ? current?.text ?? current?.value : current);
    return Number.isFinite(parsed) ? parsed : null;
  };
  const subject = field("fld_1061", "נושא");
  const contractor = field("fld_1046", "שם הקבלן", "קבלן");
  const start = date(field("fld_1299", "תאריך התחלה"));
  const end = date(field("fld_1174", "תאריך סיום", "תוקף"));
  return {
    id: String(row?._id || row?.id || ""),
    siteId: text(field("fld_1178", "מזהה אתר")),
    subjectId: refId(subject),
    subjectName: refText(subject) || text(subject),
    responseType: text(field("fld_1038", "סוג מענה")),
    maintenanceResponse: text(field("fld_1039", "מענה לאחזקה מקיפה")),
    status: text(field("fld_1183", "סטטוס")),
    contractorId: refId(contractor),
    contractorName: refText(contractor) || text(contractor),
    startDate: start.text,
    startTs: start.timestamp,
    endDate: end.text,
    endTs: end.timestamp,
    utilization: number(field("fld_1196", "אחוז ניצול")),
    inRealization: number(field("fld_1509", "במימוש")),
    balance: number(field("fld_1197", "מאזן החוזה", "יתרה")),
    targetValue: number(field("fld_1175", "ערך יעד"))
  };
}

export async function transformSourceResponse(source, body) {
  const compatibleBody = addSchemaFieldAliases(body);
  if (source === "contracts") {
    return extractInstances(compatibleBody).map(contractFromRow).filter((row) => row.id);
  }
  const expression = compiledTransforms.get(source);
  if (!expression) throw new Error(`Unknown transform source: ${source}`);
  const result = await expression.evaluate({ payload: compatibleBody });
  if (result == null) return [];
  const values = Array.isArray(result) ? result : [result];
  const instances = extractInstances(compatibleBody);
  const meaningful = (value) => {
    if (value == null) return false;
    if (typeof value === "string") return value.trim() !== "";
    if (typeof value === "number") return value !== 0;
    if (typeof value === "boolean") return value;
    if (Array.isArray(value)) return value.some(meaningful);
    if (typeof value === "object") return Object.values(value).some(meaningful);
    return false;
  };
  return values
    .map((value, index) => enrichSourceRow(source, instances[index], value))
    .filter(meaningful);
}

function assetRows(body) {
  const rows = [];
  for (const instance of extractInstances(body)) {
    const groups = array(instance?.field_groups);
    const namedAssetGroups = groups.filter((group) => {
      const name = String(
        group?.field_group_data?.group_data_name ||
        group?.group_data_name ||
        ""
      );
      return schemaEquivalent("groups", name, "g_269");
    });

    for (const group of (namedAssetGroups.length ? namedAssetGroups : groups)) {
      const fieldsData = group?.fields_data;
      if (Array.isArray(fieldsData)) {
        rows.push(...fieldsData);
        continue;
      }
      if (!fieldsData || typeof fieldsData !== "object") continue;

      const values = Object.values(fieldsData);
      const isSingleRow = values.some((value) =>
        value && typeof value === "object" &&
        Object.prototype.hasOwnProperty.call(value, "value") &&
        (value.field_data_name || value.field_name)
      );
      if (isSingleRow) rows.push(fieldsData);
      else rows.push(...values.filter((value) => value && typeof value === "object"));
    }
  }
  return rows;
}

export function transformAssets(body) {
  return Object.fromEntries(
    Object.entries(transformAssetEntries(body)).map(([type, entry]) => [type, `/assets/file/${entry.fileId}`])
  );
}

export function transformAssetEntries(body) {
  const assets = {};
  for (const row of assetRows(body)) {
    const index = fieldIndex(row);
    const type = text(lookup(index, "fld_1948", "סוג", "type")).toLowerCase();
    const file = unwrap(lookup(index, "fld_1947", "קובץ", "file"));
    const fileId = file && typeof file === "object" ? String(file.file_id || "") : "";
    if (type && /^[a-f0-9]{24}$/i.test(fileId)) assets[type] = { type, fileId };
  }
  return assets;
}
