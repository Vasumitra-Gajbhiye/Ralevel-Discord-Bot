/** In-memory ReportCase collection for offline tests, see fakeCollection.js. */
const { ReportCase } = require("@ralevel/db");
const { fakeCollection } = require("./fakeCollection");

/** Replace the model's queries. `cases` are the stored documents. */
function fakeReportCases() {
  const store = fakeCollection(ReportCase, { unique: [["guildId", "messageId"]] });
  return Object.defineProperty(store, "cases", { get: () => store.docs });
}

module.exports = { fakeReportCases };
