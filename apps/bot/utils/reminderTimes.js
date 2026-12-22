/**
 * Dates, clock times and time zones for exam reminders. Intl knows the zones' names,
 * but their clocks come from moment-timezone: Node's own data can be a year behind.
 * Nothing here guesses: a short name like "IST", a clock time that doesn't exist, one
 * that happens twice and a zone with outdated data are all handed back to the member.
 */
const moment = require("moment-timezone");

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

// The IANA release each zone's current rules came with. Data from before it is wrong.
const RULES_SINCE = {
  "Europe/Chisinau": "2026a",
  "Europe/Tiraspol": "2026a",
  "America/Vancouver": "2026b",
  "Africa/Casablanca": "2026c",
  "Africa/El_Aaiun": "2026c",
  "America/Edmonton": "2026c",
  "America/Yellowknife": "2026c",
  "America/Inuvik": "2026d",
  "America/Rainy_River": "2026e",
  "America/Winnipeg": "2026e",
  "America/Havana": "2026f",
};
// The list above only covers changes after this release.
const OLDEST_RELEASE = "2025b";

/** Whether the data is missing or too old for a zone. Releases sort as text. */
function isOutdated(zone) {
  const release = moment.tz.dataVersion ?? "";
  return release < (RULES_SINCE[zone] ?? OLDEST_RELEASE) || !moment.tz.zone(zone);
}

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
 * An exact IANA zone, or the zones that could be meant by a city name. `outdated` is
 * a real zone that can't be used, because its data is too old.
 * @returns {{ zone: string | null, suggestions: string[], outdated?: string }}
 */
function findTimeZone(text) {
  const key = String(text ?? "").trim().toLowerCase().replace(/\s*\/\s*/g, "/").replace(/\s+/g, "_");
  if (REGIONS.test(key)) {
    // Intl also knows older names for the same place.
    const zone = ZONE_BY_KEY.get(key) ?? currentName(readZone(key));
    if (zone && isOutdated(zone)) return { zone: null, suggestions: [], outdated: zone };
    if (zone) return { zone, suggestions: [] };
  }
  const city = key.split("/").pop();
  // Two or three letters are far more likely an abbreviation than a city.
  const suggestions =
    city.length > 3 ? ZONES.filter((zone) => zone.toLowerCase().split("/").pop().includes(city)) : [];
  return { zone: null, suggestions };
}

/* ================= CLOCK TIMES ================= */

const pad = (n, length = 2) => String(n).padStart(length, "0");

/** How far ahead of UTC a zone is at a moment. */
const getOffsetMs = (ms, timeZone) => -moment.tz.zone(timeZone).utcOffset(ms) * 60_000;

/** The local time in a zone, written as if it were UTC. */
const toClock = (ms, timeZone) => new Date(ms + getOffsetMs(ms, timeZone));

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
  const clock = toClock(date.getTime(), timeZone).toISOString();
  return { date: clock.slice(0, 10), time: clock.slice(11, 16) };
}

/** "Wednesday 12 May 2027, 09:00" */
function formatLocal(date, timeZone) {
  const day = new Intl.DateTimeFormat("en-GB", {
    timeZone: "UTC",
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  })
    .format(toClock(date.getTime(), timeZone))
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
