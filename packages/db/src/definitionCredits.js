/** Who wrote or suggested glossary definitions. */
const Definition = require("./models/definition");
const DefinitionRequest = require("./models/definitionRequest");

// Taking a name off isn't a change to the definition.
const SAME_DATE = { timestamps: false };

/**
 * /privacy delete-my-data: the member's ID and name go, the definitions and
 * suggestions stay. Reviewers' names on requests stay too: that is staff work.
 */
async function deleteDefinitionCredits(userId) {
  // First, or approving a suggestion meanwhile could credit them again.
  await DefinitionRequest.updateMany(
    { requesterId: userId },
    { $set: { requesterId: "", requesterTag: "" } },
    SAME_DATE,
  );
  await Definition.updateMany(
    { authorId: userId },
    { $set: { authorId: "", authorTag: "" } },
    SAME_DATE,
  );
  await Definition.updateMany(
    { "contributors.userId": userId },
    { $pull: { contributors: { userId } } },
    SAME_DATE,
  );
  await Definition.updateMany(
    { lastEditedById: userId },
    { $set: { lastEditedById: null } },
    SAME_DATE,
  );
}

module.exports = { deleteDefinitionCredits };
