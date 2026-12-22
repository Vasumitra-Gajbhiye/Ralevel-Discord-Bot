/**
 * In-memory stand-in for a Mongoose collection, for offline tests. Each call is
 * one atomic step and unique indexes are enforced, as in MongoDB. Unknown
 * operators throw, so a new query can't pass by accident.
 *
 * Reads return every field unless the query drops it itself. That is stricter
 * than a real model, where `select: false` fields are left out by default.
 */
const UNSUPPORTED = "Unsupported in fakeCollection";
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
    // Comparisons never match null, as in MongoDB
    case "$gt":
      return values.some((v) => v != null && v > want);
    case "$gte":
      return values.some((v) => v != null && v >= want);
    case "$lt":
      return values.some((v) => v != null && v < want);
    case "$lte":
      return values.some((v) => v != null && v <= want);
    case "$elemMatch":
      return values.some((v) => matches(v, want));
    default:
      throw new Error(`${UNSUPPORTED}: ${op}`);
  }
}

const isQuery = (want) =>
  Boolean(want) && typeof want === "object" && Object.keys(want).some((k) => k.startsWith("$"));

function matches(doc, filter) {
  return Object.entries(filter).every(([path, want]) => {
    if (path === "$or") return want.some((option) => matches(doc, option));
    const value = get(doc, path);
    if (isQuery(want)) return Object.entries(want).every(([op, w]) => matchesOperator(value, op, w));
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

/**
 * Replace the model's queries.
 * @param {string[][]} unique  fields of each unique index
 * @returns the stored documents and failure controls
 */
function fakeCollection(model, { unique = [] } = {}) {
  let nextId = 1;
  const store = {
    docs: [],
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
  const find = (filter) => store.docs.filter((doc) => matches(doc, filter));

  const insert = (fields) => {
    const doc = { _id: String(nextId++).padStart(24, "0"), ...fields };
    for (const keys of unique) {
      if (find(Object.fromEntries(keys.map((key) => [key, doc[key]]))).length) {
        throw Object.assign(new Error("E11000 duplicate key error"), { code: 11000 });
      }
    }
    store.docs.push(doc);
    store.writes += 1;
    return doc;
  };
  const upsert = (filter, update) => {
    const equal = Object.entries(filter).filter(([path, want]) => !path.includes(".") && !isQuery(want));
    const doc = Object.fromEntries(equal);
    applyUpdate(doc, update, { inserting: true });
    return insert(doc);
  };
  const remove = (docs) => {
    for (const doc of docs) store.docs.splice(store.docs.indexOf(doc), 1);
    store.writes += docs.length;
    return { deletedCount: docs.length };
  };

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

  Object.assign(model, {
    // Fills in the schema's defaults, like the real one
    create: (fields) => step("create", () => {
        const { _id, ...defaults } = new model(fields).toObject();
        return insert({ ...defaults, ...fields });
      }),
    updateOne: (filter, update, options = {}) =>
      step("updateOne", () => {
        const [doc] = find(filter);
        if (doc) {
          applyUpdate(doc, update);
          store.writes += 1;
          return { matchedCount: 1, modifiedCount: 1, upsertedCount: 0 };
        }
        if (options.upsert) upsert(filter, update);
        return { matchedCount: 0, modifiedCount: 0, upsertedCount: options.upsert ? 1 : 0 };
      }),
    updateMany: (filter, update) =>
      step("updateMany", () => {
        const docs = find(filter);
        for (const doc of docs) applyUpdate(doc, update);
        store.writes += docs.length;
        return { modifiedCount: docs.length };
      }),
    deleteOne: (filter) => step("deleteOne", () => remove(find(filter).slice(0, 1))),
    deleteMany: (filter) => step("deleteMany", () => remove(find(filter))),
    exists: (filter) => step("exists", () => (find(filter)[0] ? { _id: find(filter)[0]._id } : null)),
    distinct: (path, filter) =>
      step("distinct", () => [...new Set(find(filter).map((doc) => get(doc, path)))]),
    countDocuments: (filter) => step("countDocuments", () => find(filter).length),
    find: (filter) => query("find", () => find(filter)),
    findOne: (filter) => query("findOne", () => find(filter)[0] ?? null),
    findOneAndUpdate: (filter, update, options) =>
      query("findOneAndUpdate", () => {
        if (!options?.new) throw new Error(`${UNSUPPORTED}: old documents`);
        const [doc] = find(filter);
        if (!doc) return options.upsert ? upsert(filter, update) : null;
        applyUpdate(doc, update);
        store.writes += 1;
        return doc;
      }),
  });
  return store;
}

module.exports = { fakeCollection };
