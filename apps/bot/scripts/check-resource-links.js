/**
 * Opens every /resource and exam board link signed out and reports the ones that
 * no longer work. Run it by hand before updating `verifiedOn` in
 * packages/shared/src/resourceCatalogue.js or officialLinks.js, then read the
 * pages it can't judge: a page can load and still hold the wrong content.
 *
 * Read-only: plain GET requests to ralevel.com, the exam boards and the RSC, a few
 * at a time. Never connects to Mongo, Redis or Discord.
 */
const { OFFICIAL_LINKS, isAllowedOfficialUrl } = require("@ralevel/shared/officialLinks");
const { RESOURCES, isAllowedResourceUrl } = require("@ralevel/shared/resourceCatalogue");

const CONCURRENCY = 4;
// Cambridge refuses connections when more are open.
const CAMBRIDGE_CONCURRENCY = 2;
const TIMEOUT_MS = 30_000;

/** What is wrong with a link, or null. */
async function findProblem({ url, publisher, feature }) {
  // Only the board's own host counts for its links.
  const isAllowed = (value) =>
    feature ? isAllowedOfficialUrl(value, publisher) : isAllowedResourceUrl(value);
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    const isPdf = (res.headers.get("content-type") ?? "").includes("pdf");
    await res.body?.cancel();
    if (!res.ok) return `HTTP ${res.status}`;
    if (!isAllowed(res.url)) return `redirects to ${res.url}`;
    if (new URL(res.url).pathname !== new URL(url).pathname) return `moved to ${res.url}`;
    if (new URL(url).pathname.endsWith(".pdf") !== isPdf) return isPdf ? "is a PDF" : "isn't a PDF";
    return null;
  } catch (err) {
    return err.cause?.code ?? err.message;
  }
}

async function main() {
  let problems = 0;
  async function work(queue) {
    for (let entry = queue.shift(); entry; entry = queue.shift()) {
      const problem = await findProblem(entry);
      if (!problem) continue;
      problems += 1;
      console.log(`${entry.id}: ${problem}\n  ${entry.url}`);
    }
  }
  const isCambridge = (r) => new URL(r.url).hostname === "www.cambridgeinternational.org";
  const links = [...RESOURCES, ...OFFICIAL_LINKS];
  const cambridge = links.filter(isCambridge);
  const others = links.filter((r) => !isCambridge(r));
  await Promise.all([
    ...Array.from({ length: CAMBRIDGE_CONCURRENCY }, () => work(cambridge)),
    ...Array.from({ length: CONCURRENCY }, () => work(others)),
  ]);
  console.log(`check-resource-links: ${links.length - problems} of ${links.length} links work`);
  process.exit(problems ? 1 : 0);
}

main();
