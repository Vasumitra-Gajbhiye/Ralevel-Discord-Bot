/**
 * Runs the dashboard's real API routes in offline tests, with a pretend Clerk and
 * an in-memory access list. Made-up people only.
 */
const fs = require("node:fs");
const Module = require("node:module");
const path = require("node:path");
const { inspect } = require("node:util");
const ts = require("typescript");
const { DashboardAccess } = require("@ralevel/db");

const SRC = path.join(__dirname, "../../src");

/** `signedIn` is who sends the next request, or null. */
const session = { signedIn: null };

const stubs = {
  "server-only": {},
  "@clerk/nextjs/server": {
    auth: async () => ({ userId: session.signedIn?.id ?? null }),
    currentUser: async () =>
      session.signedIn && {
        primaryEmailAddressId: "main",
        emailAddresses: [{ id: "main", emailAddress: session.signedIn.email }],
      },
    clerkClient: async () => {
      throw Object.assign(new Error("no allowlist"), { status: 402 });
    },
  },
};

/**
 * Run the TypeScript sources as they are, with only `stubs` replaced.
 * @param {Record<string, string>} files  name -> path in src/
 * @param {object} [models]  what ensureDb() returns; leave out to run the real lib/db.ts
 */
function loadRoutes(files, models) {
  if (models) stubs["@/lib/db"] = { ensureDb: async () => ({ DashboardAccess, ...models }) };
  const load = Module._load;
  Module._load = function patched(request, parent, isMain) {
    if (Object.hasOwn(stubs, request)) return stubs[request];
    const file = request.startsWith("@/") ? path.join(SRC, request.slice(2)) : request;
    return load.call(this, file, parent, isMain);
  };
  Module._extensions[".ts"] = (module, filename) => {
    const { outputText } = ts.transpileModule(fs.readFileSync(filename, "utf8"), {
      fileName: filename,
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        esModuleInterop: true,
      },
    });
    module._compile(outputText, filename);
  };
  return Object.fromEntries(
    Object.entries(files).map(([name, file]) => [name, require(path.join(SRC, file))]),
  );
}

let nextPerson = 1;

/** The dashboardaccess collection, one document per email and per Discord ID. */
function fakeAccess() {
  const store = {
    docs: [],
    add(fields) {
      const doc = { _id: `access-${nextPerson++}`, name: "", createdAt: new Date(), ...fields };
      store.docs.push(doc);
      return doc;
    },
    find: (email) => store.docs.find((d) => d.email === email),
  };
  const query = (doc) => ({ lean: async () => (doc ? { ...doc } : null) });
  const byId = (id) => store.docs.find((d) => d._id === id);
  Object.assign(DashboardAccess, {
    find: () => ({ sort: () => ({ lean: async () => store.docs.map((d) => ({ ...d })) }) }),
    findOne: ({ email }) => query(store.find(email)),
    findById: (id) => query(byId(id)),
    findByIdAndDelete: (id) => {
      const doc = byId(id);
      store.docs = store.docs.filter((d) => d !== doc);
      return query(doc);
    },
    updateOne: async ({ _id }, { $set }) => {
      const { discordUserId } = $set;
      if (discordUserId && store.docs.some((d) => d._id !== _id && d.discordUserId === discordUserId)) {
        throw Object.assign(new Error("E11000 duplicate key error"), { code: 11000 });
      }
      return Object.assign(byId(_id), $set);
    },
    findOneAndUpdate: async ({ email }, fields) => {
      if (store.find(email)) Object.assign(store.find(email), fields);
      else store.add(fields);
    },
    create: async (fields) => store.add(fields),
  });
  require(path.join(SRC, "lib/access.ts")).invalidateAllowlistCache();
  return store;
}

/** Collects everything logged until the returned function is called. */
function captureLogs() {
  const logs = [];
  const restore = ["log", "warn", "error"].map((level) => {
    const original = console[level];
    console[level] = (...args) => logs.push(args.map((a) => inspect(a, { depth: 9 })).join(" "));
    return () => (console[level] = original);
  });
  return { logs, stop: () => restore.forEach((fn) => fn()) };
}

module.exports = { SRC, session, loadRoutes, fakeAccess, captureLogs };
