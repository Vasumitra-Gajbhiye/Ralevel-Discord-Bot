"use client";

import {
  LINK_FEATURES,
  OFFICIAL_LINKS,
  PUBLISHERS,
  TIMETABLE_STALE_DAYS,
  isOfficialLinkStale,
} from "@ralevel/shared/officialLinks";
import {
  RESOURCES,
  RESOURCE_KINDS,
  STALE_AFTER_DAYS,
  getResourceTitle,
  isResourceStale,
} from "@ralevel/shared/resourceCatalogue";
import { STUDY_COURSES } from "@ralevel/shared/studySources";

type Props = {
  /** Link IDs members must not be shown */
  withdrawn: string[];
  onChange: (withdrawn: string[]) => void;
};

type Row = {
  id: string;
  title: string;
  url: string;
  publisher: string;
  verifiedOn: string;
  stale: boolean;
};

const GROUPS: { name: string; links: Row[] }[] = [
  ...Object.values(STUDY_COURSES).map((course) => ({
    name: `${course.name} ${course.code}`,
    links: RESOURCES.filter((r) => r.course === course.code).map((r) => ({
      ...r,
      title: `${getResourceTitle(r)} (${RESOURCE_KINDS[r.kind]})`,
      stale: isResourceStale(r),
    })),
  })),
  ...Object.entries(LINK_FEATURES).map(([feature, label]) => ({
    name: `${label} (exam boards)`,
    links: OFFICIAL_LINKS.filter((l) => l.feature === feature).map((l) => ({
      ...l,
      publisher: PUBLISHERS[l.publisher].name,
      stale: isOfficialLinkStale(l),
    })),
  })),
];
const ALL_LINKS = GROUPS.flatMap((group) => group.links);

/** Lets an admin hide a broken or wrong study link without a deploy. */
export function ResourceLinkReview({ withdrawn, onChange }: Props) {
  const hidden = ALL_LINKS.filter((l) => withdrawn.includes(l.id)).length;
  const stale = ALL_LINKS.filter((l) => l.stale).length;

  return (
    <div className="card stack">
      <div>
        <h3 style={{ margin: 0, fontSize: "1rem" }}>
          Study links ({ALL_LINKS.length - hidden} of {ALL_LINKS.length} shown)
        </h3>
        <p className="muted" style={{ margin: "0.35rem 0 0", fontSize: "0.85rem" }}>
          The links /resource and /study can give out. Untick one that is broken or wrong to
          hide it everywhere, including in menus that are already open.
        </p>
      </div>
      {stale > 0 ? (
        <p style={{ margin: 0, fontSize: "0.85rem", color: "var(--warn-text)" }}>
          ⚠ {stale} link{stale === 1 ? " is" : "s are"} due a check: timetables after{" "}
          {TIMETABLE_STALE_DAYS} days, everything else after {STALE_AFTER_DAYS}. Members see a
          warning on them.
        </p>
      ) : null}
      {GROUPS.map(({ name, links }) => {
        const off = links.filter((l) => withdrawn.includes(l.id)).length;
        return (
          <details key={name}>
            <summary>
              {name} ({links.length} links
              {off > 0 ? `, ${off} hidden` : ""})
            </summary>
            <div className="stack" style={{ gap: "0.5rem", marginTop: "0.75rem" }}>
              {links.map((link) => (
                <div
                  key={link.id}
                  style={{ display: "flex", gap: "0.5rem", alignItems: "flex-start" }}
                >
                  <input
                    id={`show-${link.id}`}
                    type="checkbox"
                    style={{ marginTop: "0.2rem" }}
                    checked={!withdrawn.includes(link.id)}
                    onChange={(e) =>
                      onChange(
                        e.target.checked
                          ? withdrawn.filter((id) => id !== link.id)
                          : [...withdrawn, link.id],
                      )
                    }
                  />
                  <div style={{ minWidth: 0 }}>
                    <label htmlFor={`show-${link.id}`}>{link.title}</label>
                    <div className="muted" style={{ fontSize: "0.85rem" }}>
                      <a href={link.url} target="_blank" rel="noreferrer">
                        Open link
                      </a>{" "}
                      · {link.publisher} · checked {link.verifiedOn}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </details>
        );
      })}
    </div>
  );
}
