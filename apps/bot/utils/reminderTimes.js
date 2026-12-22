/**
 * Dates, clock times and time zones for exam reminders, with Node's built-in Intl.
 * Nothing here guesses: a short name like "IST", a clock time that doesn't exist and
 * one that happens twice are all handed back to the member.
 */
const DAY_MS = 24 * 60 * 60 * 1000;
const REGIONS =
  /^(?:africa|america|antarctica|arctic|asia|atlantic|australia|europe|indian|pacific)\//;

/* ================= ZONES ================= */

// Intl still lists some places by a former name, depending on the Node version.
const CURRENT_NAMES = {
  "Asia/Calcutta": "Asia/Kolkata",
  "Asia/Katmandu": "Asia/Kathmandu",
  "Asia/Rangoon": "Asia/Yangon",
  "Asia/Saigon": "Asia/Ho_Chi_Minh",
  "Europe/Kiev": "Europe/Kyiv",
};

/** The zone as Intl knows it, or null. */
function readZone(name) {
  try {
    return new Intl.DateTimeFormat("en-GB", { timeZone: name }).resolvedOptions().timeZone;
  } catch {
    return null;
  }
}

const currentName = (zone) => {
  const renamed = CURRENT_NAMES[zone];
  return renamed && readZone(renamed) ? renamed : zone;
};

const ZONES = [
  ...new Set(
    Intl.supportedValuesOf("timeZone")
      .filter((zone) => REGIONS.test(zone.toLowerCase()))
      .map(currentName),
  ),
].sort();
const ZONE_BY_KEY = new Map(ZONES.map((zone) => [zone.toLowerCase(), zone]));

/**
 * An exact IANA zone, or the zones that could be meant by a city name.
 * @returns {{ zone: string | null, suggestions: string[] }}
 */
function findTimeZone(text) {
  const key = String(text ?? "").trim().toLowerCase().replace(/\s*\/\s*/g, "/").replace(/\s+/g, "_");
  if (REGIONS.test(key)) {
    const known = ZONE_BY_KEY.get(key);
    if (known) return { zone: known, suggestions: [] };
    // An older name for the same place
    const resolved = readZone(key);
    if (resolved) return { zone: currentName(resolved), suggestions: [] };
  }
  const city = key.split("/").pop();
  // Two or three letters are far more likely an abbreviation than a city.
  const suggestions =
    city.length > 3 ? ZONES.filter((zone) => zone.toLowerCase().split("/").pop().includes(city)) : [];
  return { zone: null, suggestions };
}

/* ================= CLOCK TIMES ================= */

const pad = (n, length = 2) => String(n).padStart(length, "0");

/** What the clock says in a zone, as numbers. */
function readClock(ms, timeZone) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    calendar: "gregory",
    numberingSystem: "latn",
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(ms);
  return Object.fromEntries(parts.map(({ type, value }) => [type, Number(value)]));
}

/** How far ahead of UTC a zone is at a moment. */
function getOffsetMs(ms, timeZone) {
  const c = readClock(ms, timeZone);
  const whole = Math.floor(ms / 1000) * 1000;
  return Date.UTC(c.year, c.month - 1, c.day, c.hour, c.minute, c.second) - whole;
}

/**
 * The moments when a zone's clock shows this local time: one normally, none when
 * the clocks jump over it, two when they go back.
 * @param {number} local  the local time written as if it were UTC, in ms
 */
function findMoments(local, timeZone) {
  const offsets = new Set(
    [local - DAY_MS, local, local + DAY_MS].map((ms) => getOffsetMs(ms, timeZone)),
  );
  return [...offsets]
    .map((offset) => local - offset)
    .filter((ms) => local - ms === getOffsetMs(ms, timeZone))
    .sort((a, b) => a - b)
    .map((ms) => new Date(ms));
}

/** "2027-05-12" and "9:00" as local ms, or which of the two can't be read. */
function readLocalTime(dateText, timeText) {
  const date = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(String(dateText ?? "").trim());
  const time = /^(\d{1,2}):(\d{2})$/.exec(String(timeText ?? "").trim());
  const [, year, month, day] = (date ?? []).map(Number);
  const start = date ? Date.UTC(year, month - 1, day) : NaN;
  // Date.UTC rolls 30 February over to March.
  if (!date || new Date(start).toISOString().slice(0, 10) !== `${year}-${pad(month)}-${pad(day)}`) {
    return { problem: "date" };
  }
  const [, hour, minute] = (time ?? []).map(Number);
  if (!time || hour > 23 || minute > 59) return { problem: "time" };
  return { local: start + (hour * 60 + minute) * 60_000 };
}

/* ================= SHOWING THEM ================= */

/** "UTC+5:30" */
function formatOffset(date, timeZone) {
  const minutes = Math.round(getOffsetMs(date.getTime(), timeZone) / 60_000);
  const size = Math.abs(minutes);
  const rest = size % 60 ? `:${pad(size % 60)}` : "";
  return `UTC${minutes < 0 ? "-" : "+"}${Math.floor(size / 60)}${rest}`;
}

/** { date: "2027-05-12", time: "09:00" }, as the form takes them */
function toFormValues(date, timeZone) {
  const c = readClock(date.getTime(), timeZone);
  return {
    date: `${c.year}-${pad(c.month)}-${pad(c.day)}`,
    time: `${pad(c.hour)}:${pad(c.minute)}`,
  };
}

/** "Wednesday 12 May 2027, 09:00" */
function formatLocal(date, timeZone) {
  const day = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  })
    .format(date)
    .replace(",", "");
  return `${day}, ${toFormValues(date, timeZone).time}`;
}

module.exports = {
  findTimeZone,
  findMoments,
  readLocalTime,
  formatOffset,
  formatLocal,
  toFormValues,
};
