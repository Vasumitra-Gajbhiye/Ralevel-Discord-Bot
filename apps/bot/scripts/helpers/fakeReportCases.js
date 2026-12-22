/**
 * In-memory stand-in for the ReportCase collection, for offline tests. Each call
 * is one atomic step and the unique guild/message index is enforced, as in
 * MongoDB. Unknown operators throw, so a new query can't pass by accident.
 *
 * Reads return `reporters` unless the query drops them itself. That is stricter
 * than the real model, where the field is left out by default.
 */
const { ReportCase } = require("@ralevel/db");

const UNSUPPORTED = "Unsupported in fakeReportCases";
const get = (doc, path) =>
  path.split(".").reduce((value, key) => {
    if (Array.isArray(value)) return value.map((item) => item?.[key]);
    return value?.[key];
  }, doc);
const same = (a, b) => String(a?.getTime?.() ?? a) === String(b?.getTime?.() ?? b);

function matchesOperator(value, op, want) {
  const values = Array.isArray(value) ? value : [value];
  switch (op) {
    case "$in":
      return values.some((v) => want.some((w) => same(v, w)));
    case "$nin":
      return !values.some((v) => want.some((w) => same(v, w)));
    case "$ne":
      return !values.some((v) => same(v, want));
    case "$gt":
      return values.some((v) => v && v > want);
    case "$elemMatch":
      return values.some((v) => matches(v, want));
    default:
      throw new Error(`${UNSUPPORTED}: ${op}`);
  }
}

function matches(doc, filter) {
  return Object.entries(filter).every(([path, want]) => {
    const value = get(doc, path);
    const isQuery =
      want && typeof want === "object" && Object.keys(want).some((k) => k.startsWith("$"));
    if (isQuery) return Object.entries(want).every(([op, w]) => matchesOperator(value, op, w));
    return Array.isArray(value) ? value.some((v) => same(v, want)) : same(value, want);
  });
}

function setPath(doc, path, change) {
  const keys = path.split(".");
  const last = keys.pop();
  const parent = keys.reduce((node, key) => (node[key] ??= {}), doc);
  parent[last] = change(parent[last]);
}

function applyUpdate(doc, update, { inserting = false } = {}) {
  for (const [op, fields] of Object.entries(update)) {
    if (op === "$setOnInsert" && !inserting) continue;
    for (const [path, value] of Object.entries(fields)) {
      if (op === "$set" || op === "$setOnInsert") setPath(doc, path, () => value);
      else if (op === "$inc") setPath(doc, path, (n = 0) => n + value);
      else if (op === "$push") setPath(doc, path, (list = []) => [...list, value]);
      else if (op === "$pull") setPath(doc, path, (list = []) => list.filter((v) => !matches(v, value)));
      else throw new Error(`${UNSUPPORTED}: ${op}`);
    }
  }
}

function compare(sort) {
  return (a, b) => {
    for (const [path, direction] of Object.entries(sort)) {
      // null sorts before any value, as in MongoDB
      const [x, y] = [a, b].map((doc) => {
        const v = get(doc, path) ?? null;
        return v instanceof Date ? v.getTime() : v;
      });
      if (x === y) continue;
      const order = x === null ? -1 : y === null ? 1 : x < y ? -1 : 1;
      return order * direction;
    }
    return 0;
  };
}

/** Replace the model's queries. Returns the stored documents and failure controls. */
function fakeReportCases() {
  let nextId = 1;
  const store = {
    cases: [],
    writes: 0,
    // An Error to reject every call with, or a function called before each one
    fail: null,
    before: null,
  };

  const step = async (name, run) => {
    await new Promise(setImmediate);
    await store.before?.(name);
    if (store.fail) throw store.fail;
    return run();
  };
  const find = (filter) => store.cases.filter((doc) => matches(doc, filter));

  const query = (name, run) => {
    let sort = null;
    let skip = 0;
    let limit = Infinity;
    let hidden = [];
    const chain = {
      select: (fields) => {
        hidden = fields.split(" ").filter((f) => f.startsWith("-")).map((f) => f.slice(1));
        return chain;
      },
      sort: (fields) => ((sort = fields), chain),
      skip: (n) => ((skip = n), chain),
      limit: (n) => ((limit = n), chain),
      lean: () =>
        step(name, () => {
          const view = (doc) => {
            if (!doc) return null;
            const copy = structuredClone(doc);
            for (const field of hidden) delete copy[field];
            return copy;
          };
          const found = run();
          if (!Array.isArray(found)) return view(found);
          const sorted = sort ? [...found].sort(compare(sort)) : found;
          return sorted.slice(skip, skip + limit).map(view);
        }),
    };
    return chain;
  };

  Object.assign(ReportCase, {
    updateOne: (filter, update, options = {}) =>
      step("updateOne", () => {
        const [doc] = find(filter);
        if (doc) {
          applyUpdate(doc, update);
          store.writes += 1;
          return { matchedCount: 1, modifiedCount: 1, upsertedCount: 0 };
        }
        if (!options.upsert) return { matchedCount: 0, modifiedCount: 0, upsertedCount: 0 };

        const { guildId, messageId } = filter;
        if (find({ guildId, messageId }).length) {
          throw Object.assign(new Error("E11000 duplicate key error"), { code: 11000 });
        }
        const created = { _id: String(nextId++).padStart(24, "0"), guildId, messageId };
        applyUpdate(created, update, { inserting: true });
        store.cases.push(created);
        store.writes += 1;
        return { matchedCount: 0, modifiedCount: 0, upsertedCount: 1 };
      }),
    updateMany: (filter, update) =>
      step("updateMany", () => {
        const docs = find(filter);
        for (const doc of docs) applyUpdate(doc, update);
        store.writes += docs.length;
        return { modifiedCount: docs.length };
      }),
    exists: (filter) => step("exists", () => (find(filter)[0] ? { _id: find(filter)[0]._id } : null)),
    countDocuments: (filter) => step("countDocuments", () => find(filter).length),
    find: (filter) => query("find", () => find(filter)),
    findOne: (filter) => query("findOne", () => find(filter)[0] ?? null),
    findOneAndUpdate: (filter, update, options) =>
      query("findOneAndUpdate", () => {
        if (!options?.new) throw new Error(`${UNSUPPORTED}: old documents`);
        const [doc] = find(filter);
        if (!doc) return null;
        applyUpdate(doc, update);
        store.writes += 1;
        return doc;
      }),
  });
  return store;
}

module.exports = { fakeReportCases };
