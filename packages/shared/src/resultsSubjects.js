/**
 * The qualifications and subjects /study grade-thresholds knows, kept apart so one board's
 * papers never get another board's rules. Subject lists come from the boards' own
 * June 2026 documents (see officialLinks.js); Cambridge's from cambridgeSyllabuses.js.
 *
 * WJEC, Eduqas and CCEA are left out: their results pages couldn't be opened and
 * checked on 22 December 2026.
 */
const { CAMBRIDGE_SYLLABUSES } = require("./cambridgeSyllabuses");

const slug = (name) =>
  name.toLowerCase().replace(/&/g, "and").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

/** "9PH0 Physics | 9MA0 Mathematics" -> [{ id: "physics", code: "9PH0", name: "Physics" }, …] */
const readSubjects = (text) =>
  text.split("|").map((entry) => {
    const [code, ...words] = entry.trim().split(/\s+/);
    const name = words.join(" ");
    // "-" for a subject with a code per option
    return { id: slug(name), code: code === "-" ? null : code, name };
  });

const PEARSON_IAL =
  "YAC11 Accounting | YAA01 Arabic | YBI11 Biology | YBS11 Business | YCH11 Chemistry | " +
  "YEC11 Economics | YEN01 English Language | YET01 English Literature | YFR01 French | " +
  "YFM01 Further Mathematics | YGE01 Geography | YGN01 German | YGK01 Greek | YHI01 History | " +
  "YIT11 Information Technology | YMA01 Mathematics | YPH11 Physics | YPS01 Psychology | " +
  "YPM01 Pure Mathematics | YSP01 Spanish";

const PEARSON_UK =
  "9AA0 Arabic | - Art and Design | 9BN0 Biology A (Salters Nuffield) | 9BI0 Biology B | " +
  "9BS0 Business | 9CH0 Chemistry | 9CN0 Chinese | 9DT0 Design and Technology | " +
  "9DR0 Drama and Theatre | 9EC0 Economics A | 9EB0 Economics B | 9EN0 English Language | " +
  "9EL0 English Language and Literature | 9ET0 English Literature | 9FR0 French | " +
  "9FM0 Further Mathematics | 9GE0 Geography | 9GN0 German | 9GK0 Greek | 9GU0 Gujarati | " +
  "9HI0 History | 9HT0 History of Art | 9IN0 Italian | 9JA0 Japanese | 9MA0 Mathematics | " +
  "9MU0 Music | 9MT0 Music Technology | 9PN0 Persian | 9PE0 Physical Education | 9PH0 Physics | " +
  "9PL0 Politics | 9PG0 Portuguese | 9PS0 Psychology | 9RS0 Religious Studies | 9RU0 Russian | " +
  "9SP0 Spanish | 9ST0 Statistics | 9TU0 Turkish | 9UR0 Urdu";

const AQA =
  "7127 Accounting | - Art and Design | 7637 Bengali | 7677 Biblical Hebrew | 7402 Biology | " +
  "7132 Business | 7405 Chemistry | 7517 Computer Science | 7237 Dance | " +
  "7562 Design and Technology: Fashion and Textiles | 7552 Design and Technology: Product Design | " +
  "7262 Drama and Theatre | 7136 Economics | 7702 English Language | " +
  "7707 English Language and Literature | 7712 English Literature A | 7717 English Literature B | " +
  "7447 Environmental Science | 7652 French | 7367 Further Mathematics | 7037 Geography | " +
  "7662 German | 7042 History | 7162 Law | 7357 Mathematics | 7572 Media Studies | " +
  "7672 Modern Hebrew | 7272 Music | 7682 Panjabi | 7172 Philosophy | 7582 Physical Education | " +
  "7408 Physics | 7687 Polish | 7152 Politics | 7182 Psychology | 7062 Religious Studies | " +
  "7192 Sociology | 7692 Spanish";

const OCR =
  "H407 Ancient History | - Art and Design | H420 Biology A | H422 Biology B (Advancing Biology) | " +
  "H431 Business | H432 Chemistry A | H433 Chemistry B (Salters) | H408 Classical Civilisation | " +
  "H444 Classical Greek | H446 Computer Science | - Design and Technology | " +
  "H459 Drama and Theatre | H460 Economics | H470 English Language | " +
  "H474 English Language and Literature | H472 English Literature | H410 Film Studies | " +
  "H245 Further Mathematics A | H645 Further Mathematics B (MEI) | H481 Geography | H414 Geology | " +
  "H505 History A | H443 Latin | H418 Law | H240 Mathematics A | H640 Mathematics B (MEI) | " +
  "H409 Media Studies | H543 Music | H555 Physical Education | H556 Physics A | " +
  "H557 Physics B (Advancing Physics) | H567 Psychology | H573 Religious Studies | H580 Sociology";

/**
 * - `series` are the ones the board's own page listed when it was checked, newest first.
 * - `notListed` are later series that had finished but weren't on the page that day.
 */
const QUALIFICATIONS = [
  {
    id: "cambridge",
    name: "Cambridge International AS & A Level",
    publisher: "cambridge",
    series: [
      "s26", "m26", "w25", "s25", "m25", "w24", "s24", "m24", "w23", "s23", "m23", "w22", "s22", "m22",
    ],
    notListed: { w26: "2026-12-22" },
    subjects: CAMBRIDGE_SYLLABUSES.map(({ code, name }) => ({ id: code, code, name })),
  },
  {
    id: "pearson-ial",
    name: "Pearson Edexcel International A Level",
    publisher: "pearson",
    series: [
      "s26", "j26", "w25", "s25", "j25", "w24", "s24", "j24", "w23", "s23", "j23", "w22", "s22", "j22", "w21", "j21",
    ],
    notListed: { w26: "2026-12-22" },
    subjects: readSubjects(PEARSON_IAL),
  },
  {
    id: "aqa",
    name: "AQA A Level (UK)",
    publisher: "aqa",
    series: ["s26"],
    notListed: {},
    subjects: readSubjects(AQA),
  },
  {
    id: "ocr",
    name: "OCR A Level (UK)",
    publisher: "ocr",
    series: ["s26"],
    notListed: {},
    subjects: readSubjects(OCR),
  },
  {
    id: "pearson-uk",
    name: "Pearson Edexcel A Level (UK)",
    publisher: "pearson",
    series: ["s26"],
    notListed: {},
    subjects: readSubjects(PEARSON_UK),
  },
];

const getQualification = (id) => QUALIFICATIONS.find((q) => q.id === id) ?? null;

module.exports = { QUALIFICATIONS, getQualification };
