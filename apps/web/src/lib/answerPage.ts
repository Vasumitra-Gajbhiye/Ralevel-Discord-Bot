import "server-only";

const TIMEOUT_MS = 8_000;

/**
 * Open a page once to check that it is there. `url` must come from
 * normalizeAnswerUrl. Redirects are never followed, so this can't be sent to
 * another host. Nothing on the page is read.
 * @returns why it can't be used, or null
 */
export async function getAnswerPageProblem(url: string): Promise<string | null> {
  let response: Response;
  try {
    response = await fetch(url, {
      redirect: "manual",
      cache: "no-store",
      headers: { accept: "text/html" },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    return "ralevel.com didn't answer, so the page couldn't be checked. Please try again.";
  }
  await response.body?.cancel().catch(() => {});

  if (response.type === "opaqueredirect" || (response.status >= 300 && response.status < 400)) {
    return "That address redirects somewhere else. Use the final address of the page.";
  }
  if (response.status === 404 || response.status === 410) {
    return "There is no page at that address yet.";
  }
  if (response.status !== 200) {
    return `The page couldn't be opened (error ${response.status}). Please try again.`;
  }
  return response.headers.get("content-type")?.startsWith("text/html")
    ? null
    : "That address isn't a web page.";
}
