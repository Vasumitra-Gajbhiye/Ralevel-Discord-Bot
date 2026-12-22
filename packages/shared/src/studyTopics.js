/**
 * The approved topics of each course, for community answers and the totals of
 * what students couldn't find. IDs are "<syllabus code>-<topic number>".
 *
 * Numbers and titles are Cambridge's own, read on 2026-12-22 from the syllabuses
 * in studySources.js. They are the same in both editions of each course. The
 * words after a title are what students search for, not official names.
 */
const { STUDY_COURSES, STUDY_SOURCES } = require("./studySources");

/** Counts everything that matches no approved topic. */
const OTHER_TOPIC = "other";

const TOPICS = {
  9701: {
    AS: [
      ["Atomic structure"],
      ["Atoms, molecules and stoichiometry", "moles"],
      ["Chemical bonding"],
      ["States of matter"],
      ["Chemical energetics", "enthalpy"],
      ["Electrochemistry", "redox"],
      ["Equilibria", "equilibrium"],
      ["Reaction kinetics", "rates of reaction"],
      ["The Periodic Table: chemical periodicity", "periodicity"],
      ["Group 2"],
      ["Group 17", "halogens"],
      ["Nitrogen and sulfur"],
      ["An introduction to AS Level organic chemistry", "organic chemistry", "isomerism"],
      ["Hydrocarbons", "alkanes", "alkenes"],
      ["Halogen compounds", "halogenoalkanes"],
      ["Hydroxy compounds", "alcohols"],
      ["Carbonyl compounds", "aldehydes", "ketones"],
      ["Carboxylic acids and derivatives", "esters"],
      ["Nitrogen compounds", "amines"],
      ["Polymerisation", "polymers"],
      ["Organic synthesis"],
      ["Analytical techniques", "infrared spectroscopy", "mass spectrometry"],
    ],
    A2: [
      ["Chemical energetics", "lattice energy", "entropy", "gibbs free energy"],
      ["Electrochemistry", "electrolysis", "electrode potentials"],
      ["Equilibria", "buffer solutions", "solubility product", "partition coefficient"],
      ["Reaction kinetics", "rate equations", "homogeneous catalysts"],
      ["Group 2"],
      ["Chemistry of transition elements", "transition metals", "ligands"],
      ["An introduction to A Level organic chemistry"],
      ["Hydrocarbons", "arenes", "benzene"],
      ["Halogen compounds"],
      ["Hydroxy compounds", "phenol"],
      ["Carboxylic acids and derivatives", "acyl chlorides"],
      ["Nitrogen compounds", "amides", "amino acids"],
      ["Polymerisation"],
      ["Organic synthesis"],
      ["Analytical techniques", "nmr", "chromatography"],
    ],
  },
  9702: {
    AS: [
      ["Physical quantities and units"],
      ["Kinematics"],
      ["Dynamics"],
      ["Forces, density and pressure"],
      ["Work, energy and power"],
      ["Deformation of solids"],
      ["Waves"],
      ["Superposition"],
      ["Electricity"],
      ["D.C. circuits"],
      ["Particle physics"],
    ],
    A2: [
      ["Motion in a circle", "circular motion"],
      ["Gravitational fields"],
      ["Temperature"],
      ["Ideal gases"],
      ["Thermodynamics"],
      ["Oscillations", "simple harmonic motion", "shm"],
      ["Electric fields"],
      ["Capacitance", "capacitors"],
      ["Magnetic fields"],
      ["Alternating currents"],
      ["Quantum physics"],
      ["Nuclear physics", "radioactive decay", "half-life"],
      ["Medical physics"],
      ["Astronomy and cosmology"],
    ],
  },
  9708: {
    AS: [
      [
        "Basic economic ideas and resource allocation",
        "scarcity",
        "opportunity cost",
        "factors of production",
        "production possibility curves",
      ],
      [
        "The price system and the microeconomy",
        "demand and supply",
        "elasticity",
        "price elasticity",
        "consumer surplus",
        "producer surplus",
      ],
      ["Government microeconomic intervention", "income and wealth inequality"],
      ["The macroeconomy", "national income", "aggregate demand", "aggregate supply", "unemployment", "inflation"],
      ["Government macroeconomic intervention", "fiscal policy", "monetary policy", "supply-side policy"],
      ["International economic issues", "international trade", "protectionism", "balance of payments", "exchange rates"],
    ],
    A2: [
      [
        "The price system and the microeconomy",
        "utility",
        "indifference curves",
        "market failure",
        "externalities",
        "market structures",
      ],
      ["Government microeconomic intervention", "labour market", "redistribution of income"],
      ["The macroeconomy", "money and banking", "economic growth and sustainability"],
      ["Government macroeconomic intervention"],
      ["International economic issues", "economic development", "globalisation"],
    ],
  },
};

/** Numbering carries on from AS to A Level. */
const STUDY_TOPICS = Object.entries(TOPICS).flatMap(([course, levels]) =>
  ["AS", "A2"]
    .flatMap((level) => levels[level].map(([title, ...aliases]) => ({ level, title, aliases })))
    .map((topic, i) => ({ id: `${course}-${i + 1}`, course, ref: String(i + 1), ...topic })),
);

const byId = new Map(STUDY_TOPICS.map((topic) => [topic.id, topic]));

/** An approved topic, or null. */
const getTopic = (id) => byId.get(id) ?? null;

/** Exam years of a course's syllabuses: ["2025–2027", "2028–2030"] */
const getSyllabusYears = (course) =>
  Object.values(STUDY_SOURCES)
    .filter((s) => s.course === course && s.kind === "syllabus")
    .map((s) => s.years);

/** Whether a topic is approved and its course has a syllabus for these years. */
function isKnownScope({ topicId, years }) {
  const topic = getTopic(topicId);
  return Boolean(topic) && getSyllabusYears(topic.course).includes(years);
}

/** "Physics 9702 · AS Level · Topic 2 Kinematics" */
function describeTopic({ course, level, ref, title }) {
  const half = level === "AS" ? "AS Level" : "A Level only (A2)";
  return `${STUDY_COURSES[course].name} ${course} · ${half} · Topic ${ref} ${title}`;
}

module.exports = {
  OTHER_TOPIC,
  STUDY_TOPICS,
  getTopic,
  getSyllabusYears,
  isKnownScope,
  describeTopic,
};
