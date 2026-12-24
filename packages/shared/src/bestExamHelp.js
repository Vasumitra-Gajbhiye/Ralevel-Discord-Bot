/**
 * Where Best Exam Help (bestexamhelp.com) keeps Cambridge papers. Every subject
 * has a folder, every sitting has a page listing its files, and the PDFs are
 * named after the paper:
 *
 *   <folder>/2024/summer.php
 *   <folder>/2024/9702_s24_qp_21.pdf
 *
 * The site isn't Cambridge's and we don't check its files, so replies name it.
 */
const { getCambridgeSyllabusName } = require("./cambridgeSyllabuses");

const PAPER_SITE = { name: "Best Exam Help", url: "https://bestexamhelp.com/exam" };
const FIRST_PAPER_YEAR = 2010;
const SITTING_PAGES = { m: "march", s: "summer", w: "winter" };

const LEVELS = {
  "a-level": { label: "A Level", folder: "cambridge-international-a-level" },
  igcse: { label: "IGCSE", folder: "cambridge-igcse" },
  "igcse-9-1": { label: "IGCSE (9-1)", folder: "cambridge-igcse-9-1" },
};

// [folder, name], in the order they are suggested. Current syllabuses go before
// the ones they replaced, because a plain name picks the first match.
const FOLDERS = {
  "a-level": [
    ["accounting-9706"],
    ["biology-9700"],
    ["business-9609"],
    ["chemistry-9701"],
    ["computer-science-9618"],
    ["economics-9708"],
    ["history-9489"],
    ["islamic-studies-9488"],
    ["law-9084"],
    ["mathematics-9709"],
    ["mathematics-further-9231"],
    ["media-studies-9607"],
    ["physics-9702"],
    ["psychology-9990"],
    ["sociology-9699"],
    ["applied-information-and-communication-technology-9713", "Applied ICT"],
    ["business-studies-9707", "Business Studies"],
    ["computer-science-9608", "Computer Science"],
    ["computing-9691", "Computing"],
    ["psychology-9698", "Psychology"],
  ],
  igcse: [
    ["accounting-0452", "Accounting"],
    ["agriculture-0600", "Agriculture"],
    ["arabic-first-language-0508", "Arabic First Language"],
    ["art-and-design-0400", "Art and Design"],
    ["biology-0610", "Biology"],
    ["business-studies-0450", "Business Studies"],
    ["chemistry-0620", "Chemistry"],
    ["chinese-first-language-0509", "Chinese First Language"],
    ["computer-science-0478", "Computer Science"],
    ["drama-0411", "Drama"],
    ["economics-0455", "Economics"],
    ["english-first-language-0500", "English First Language"],
    ["english-first-language-us-0524", "English First Language (US)"],
    ["english-literature-0475", "Literature in English"],
    ["enterprise-0454", "Enterprise"],
    ["environmental-management-0680", "Environmental Management"],
    ["food-and-nutrition-0648", "Food and Nutrition"],
    ["french-first-language-0501", "French First Language"],
    ["geography-0460", "Geography"],
    ["global-perspectives-0457", "Global Perspectives"],
    ["history-0470", "History"],
    ["islamiyat-0493", "Islamiyat"],
    ["malay-first-language-0696", "Malay First Language"],
    ["mathematics-0580", "Mathematics"],
    ["mathematics-additional-0606", "Additional Mathematics"],
    ["mathematics-international-0607", "International Mathematics"],
    ["music-0410", "Music"],
    ["physical-education-0413", "Physical Education"],
    ["physics-0625", "Physics"],
    ["religious-studies-0490", "Religious Studies"],
    ["science-combined-0653", "Combined Science"],
    ["sciences-co-ordinated-0654", "Co-ordinated Sciences"],
    ["sociology-0495", "Sociology"],
    ["spanish-first-language-0502", "Spanish First Language"],
    ["travel-and-tourism-0471", "Travel and Tourism"],
  ],
  "igcse-9-1": [
    ["accounting-0985", "Accounting"],
    ["arabic-first-language-7184", "Arabic First Language"],
    ["art-and-design-0989", "Art and Design"],
    ["biology-0970", "Biology"],
    ["business-studies-0986", "Business Studies"],
    ["chemistry-0971", "Chemistry"],
    ["computer-science-0984", "Computer Science"],
    ["drama-0994", "Drama"],
    ["economics-0987", "Economics"],
    ["english-first-language-0990", "English First Language"],
    ["english-literature-0992", "Literature in English"],
    ["geography-0976", "Geography"],
    ["history-0977", "History"],
    ["mathematics-0980", "Mathematics"],
    ["music-0978", "Music"],
    ["physical-education-0995", "Physical Education"],
    ["physics-0972", "Physics"],
    ["sciences-co-ordinated-0973", "Co-ordinated Sciences"],
  ],
};

/** { code, name, level, levelLabel, folder } for every subject on the site we use. */
const PAPER_SUBJECTS = Object.entries(FOLDERS).flatMap(([level, folders]) =>
  folders.map(([folder, name]) => {
    const code = folder.slice(-4);
    return {
      code,
      name: name ?? getCambridgeSyllabusName(code),
      level,
      levelLabel: LEVELS[level].label,
      folder: `${PAPER_SITE.url}/${LEVELS[level].folder}/${folder}`,
    };
  }),
);
const SUBJECT_BY_CODE = new Map(PAPER_SUBJECTS.map((s) => [s.code, s]));

const getPaperSubject = (code) => SUBJECT_BY_CODE.get(String(code)) ?? null;

/** The page that lists every file of one sitting. */
const sittingUrl = ({ folder }, series, year) => `${folder}/${year}/${SITTING_PAGES[series]}.php`;

const sittingCode = (series, year) => `${series}${String(year).slice(-2)}`;

/** @param {"qp" | "ms" | "in"} type  question paper, mark scheme or insert */
const paperUrl = ({ code, folder }, { series, year, type, component }) =>
  `${folder}/${year}/${code}_${sittingCode(series, year)}_${type}_${component}.pdf`;

/**
 * The papers a sitting's page links to, sorted.
 * @returns {{ component: string, types: string[] }[]}
 */
function parseSittingPage(html, { code }, series, year) {
  const pattern = new RegExp(
    `\\b${code}-${sittingCode(series, year)}-(qp|ms|in)-(\\d{1,2})\\.php`,
    "g",
  );
  const papers = new Map();
  for (const [, type, component] of String(html).matchAll(pattern)) {
    if (!papers.has(component)) papers.set(component, new Set());
    papers.get(component).add(type);
  }
  return [...papers]
    .map(([component, types]) => ({ component, types: [...types] }))
    .filter(({ types }) => types.includes("qp") || types.includes("ms"))
    .sort((a, b) => a.component.localeCompare(b.component));
}

module.exports = {
  PAPER_SITE,
  FIRST_PAPER_YEAR,
  PAPER_SUBJECTS,
  getPaperSubject,
  sittingUrl,
  paperUrl,
  parseSittingPage,
};
