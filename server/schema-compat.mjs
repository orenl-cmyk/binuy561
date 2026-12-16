import { readFileSync } from "node:fs";

const aliasSource = JSON.parse(
  readFileSync(new URL("./schema-aliases.json", import.meta.url), "utf8")
);

const normalize = (value) => String(value || "").trim().toLowerCase();

function buildGraph(pairs) {
  const graph = new Map();
  const connect = (from, to) => {
    const key = normalize(from);
    if (!key) return;
    if (!graph.has(key)) graph.set(key, new Set());
    graph.get(key).add(String(to));
  };
  for (const [current, proposed] of Object.entries(pairs || {})) {
    connect(current, current);
    connect(current, proposed);
    connect(proposed, proposed);
    connect(proposed, current);
  }
  return graph;
}

const graphs = Object.freeze({
  entities: buildGraph(aliasSource.entities),
  groups: buildGraph(aliasSource.groups),
  fields: buildGraph(aliasSource.fields)
});

function directCandidates(kind, value) {
  const original = String(value || "").trim();
  if (!original) return [];
  const graph = graphs[kind];
  if (!graph) return [original];

  const result = [];
  const queue = [original];
  const visited = new Set();
  while (queue.length) {
    const candidate = queue.shift();
    const key = normalize(candidate);
    if (!key || visited.has(key)) continue;
    visited.add(key);
    result.push(candidate);
    for (const alias of graph.get(key) || []) queue.push(alias);
  }
  return result;
}

export function schemaCandidates(kind, value) {
  const original = String(value || "").trim();
  if (!original) return [];
  if (kind !== "fields" || !original.includes(".")) {
    return directCandidates(kind, original);
  }
  const dot = original.indexOf(".");
  const base = original.slice(0, dot);
  const suffix = original.slice(dot);
  return directCandidates(kind, base).map((candidate) => candidate + suffix);
}

export function schemaEquivalent(kind, actual, expected) {
  const actualKey = normalize(actual);
  return schemaCandidates(kind, expected).some((candidate) => normalize(candidate) === actualKey);
}

function fieldRecords(fieldsData) {
  if (Array.isArray(fieldsData)) return fieldsData;
  if (fieldsData && typeof fieldsData === "object") return Object.values(fieldsData);
  return [];
}

function augmentFieldsData(fieldsData) {
  const records = fieldRecords(fieldsData);
  const existing = new Set(
    records.map((field) => normalize(field?.field_data_name)).filter(Boolean)
  );
  const additions = [];

  for (const field of records) {
    if (!field || typeof field !== "object" || !field.field_data_name) continue;
    for (const alias of schemaCandidates("fields", field.field_data_name).slice(1)) {
      const key = normalize(alias);
      if (!key || existing.has(key)) continue;
      existing.add(key);
      additions.push({ ...field, field_data_name: alias });
    }
  }

  if (Array.isArray(fieldsData)) {
    fieldsData.push(...additions);
    return;
  }
  additions.forEach((field, index) => {
    fieldsData[`__schema_alias_${index}_${field.field_data_name}`] = field;
  });
}

export function addSchemaFieldAliases(body) {
  const visited = new WeakSet();
  const visit = (value) => {
    if (!value || typeof value !== "object" || visited.has(value)) return;
    visited.add(value);
    if (Array.isArray(value)) {
      value.forEach(visit);
      return;
    }
    if (value.fields_data) augmentFieldsData(value.fields_data);
    Object.values(value).forEach(visit);
  };
  visit(body);
  return body;
}

function filterVariants(filter) {
  if (!Array.isArray(filter) || !filter.length) return [filter];
  let variants = [[]];
  for (const clause of filter) {
    if (!Array.isArray(clause) || !clause.length) {
      variants = variants.map((current) => [...current, clause]);
      continue;
    }
    const names = schemaCandidates("fields", clause[0]);
    variants = variants.flatMap((current) =>
      names.map((name) => [...current, [name, ...clause.slice(1)]])
    );
  }
  return variants;
}

function returnGroupVariants(returnGroups) {
  if (!Array.isArray(returnGroups) || !returnGroups.length) return [returnGroups];
  let variants = [[]];
  for (const group of returnGroups) {
    variants = variants.flatMap((current) =>
      schemaCandidates("groups", group).map((candidate) => [...current, candidate])
    );
  }
  return variants;
}

export async function queryEntityWithSchemaFallback({
  queryEntity,
  entity,
  filter,
  returnGroups,
  cache,
  cacheKey,
  hasRows,
  ...options
}) {
  if (typeof queryEntity !== "function") throw new TypeError("queryEntity is required");
  const cached = cache?.get(cacheKey);
  if (cached) {
    try {
      return await queryEntity({
        ...options,
        entity: cached.entity,
        filter: cached.filter,
        returnGroups: cached.returnGroups
      });
    } catch {
      cache.delete(cacheKey);
    }
  }

  const entities = schemaCandidates("entities", entity);
  const filters = filterVariants(filter);
  const groupSets = returnGroupVariants(returnGroups);
  let firstSuccess = null;
  let firstError = null;

  for (const entityCandidate of entities) {
    for (const filterCandidate of filters) {
      for (const returnGroupsCandidate of groupSets) {
        try {
          const body = await queryEntity({
            ...options,
            entity: entityCandidate,
            filter: filterCandidate,
            returnGroups: returnGroupsCandidate
          });
          const attempt = {
            body,
            entity: entityCandidate,
            filter: filterCandidate,
            returnGroups: returnGroupsCandidate
          };
          firstSuccess ||= attempt;
          if (!hasRows || hasRows(body)) {
            cache?.set(cacheKey, {
              entity: entityCandidate,
              filter: filterCandidate,
              returnGroups: returnGroupsCandidate
            });
            return body;
          }
        } catch (error) {
          firstError ||= error;
        }
      }
    }
  }

  if (firstSuccess) {
    return firstSuccess.body;
  }
  throw firstError || new Error(`No schema candidate succeeded for ${entity}`);
}

export const schemaAliasMetadata = Object.freeze({
  version: aliasSource.version,
  source: aliasSource.source,
  sourceRows: aliasSource.sourceRows,
  entityAliases: Object.keys(aliasSource.entities || {}).length,
  groupAliases: Object.keys(aliasSource.groups || {}).length,
  fieldAliases: Object.keys(aliasSource.fields || {}).length
});
