/**
 * Formula cards for /study formula.
 *
 * A card is hidden from members until someone who knows the subject approves it
 * in Settings → Study tools. Approval is tied to the card's exact content, so
 * any edit here hides the card again until it is reviewed. Never add approvals
 * in code.
 *
 * - `aliases` open the card directly and must be unique across all cards.
 * - `keywords` only suggest the card, so cards may share them.
 * - `page` is the page in every listed source. Check it in each edition.
 */
const { STUDY_COURSES, STUDY_SOURCES } = require("./studySources");

const CHEMISTRY = ["cambridge-9701-2025", "cambridge-9701-2028"];
const PHYSICS = ["cambridge-9702-2025", "cambridge-9702-2028"];
const AS_AND_A = "AS & A Level";
const A_ONLY = "A Level only";

const FORMULA_CARDS = [
  {
    id: "9702-kinetic-energy",
    course: "9702",
    level: AS_AND_A,
    name: "Kinetic energy",
    equation: "Eₖ = ½mv²",
    variables: [
      { symbol: "Eₖ", meaning: "kinetic energy", unit: "J" },
      { symbol: "m", meaning: "mass", unit: "kg" },
      { symbol: "v", meaning: "speed", unit: "m s⁻¹" },
    ],
    note: "Square only the speed, not the mass or the ½. Convert grams to kilograms first.",
    aliases: ["ke", "ek", "½mv²", "0.5mv²", "Eₖ = 0.5mv²"],
    keywords: ["energy", "motion"],
    sources: PHYSICS,
    page: 19,
    section: "outcome 5.2.4",
  },
  {
    id: "9702-wave-speed",
    course: "9702",
    level: AS_AND_A,
    name: "Wave speed",
    equation: "v = fλ",
    variables: [
      { symbol: "v", meaning: "wave speed", unit: "m s⁻¹" },
      { symbol: "f", meaning: "frequency", unit: "Hz" },
      { symbol: "λ", meaning: "wavelength", unit: "m" },
    ],
    note: "When a wave passes into a different medium its frequency stays the same, so if its speed changes its wavelength changes too.",
    aliases: ["wave equation", "v = λf"],
    keywords: ["frequency", "wavelength", "waves", "velocity"],
    sources: PHYSICS,
    page: 20,
    section: "outcome 7.1.5",
  },
  {
    id: "9702-electrical-power",
    course: "9702",
    level: AS_AND_A,
    name: "Electrical power",
    equation: "P = VI",
    variables: [
      { symbol: "P", meaning: "power", unit: "W" },
      { symbol: "V", meaning: "potential difference across the component", unit: "V" },
      { symbol: "I", meaning: "current through the component", unit: "A" },
    ],
    note: "Use the potential difference across that component, which isn't always the same as the supply voltage.",
    aliases: ["electric power", "P = IV"],
    keywords: ["voltage", "current", "circuit", "electricity"],
    sources: PHYSICS,
    page: 23,
    section: "outcome 9.2.3",
  },
  {
    id: "9702-newtons-second-law",
    course: "9702",
    level: AS_AND_A,
    name: "Newton's second law",
    equation: "F = ma",
    variables: [
      { symbol: "F", meaning: "resultant force", unit: "N" },
      { symbol: "m", meaning: "mass", unit: "kg" },
      { symbol: "a", meaning: "acceleration", unit: "m s⁻²" },
    ],
    note: "F is the resultant force, not just one of the forces acting. This form is for constant mass.",
    aliases: ["Newton's 2nd law", "resultant force", "second law"],
    keywords: ["newton", "force", "acceleration", "dynamics"],
    sources: PHYSICS,
    page: 17,
    section: "outcome 3.1.2",
  },
  {
    id: "9702-linear-momentum",
    course: "9702",
    level: AS_AND_A,
    name: "Linear momentum",
    equation: "p = mv",
    variables: [
      { symbol: "p", meaning: "momentum", unit: "kg m s⁻¹ (or N s)" },
      { symbol: "m", meaning: "mass", unit: "kg" },
      { symbol: "v", meaning: "velocity", unit: "m s⁻¹" },
    ],
    note: "Momentum is a vector. Choose a positive direction and give velocities the other way a minus sign.",
    aliases: ["momentum"],
    keywords: ["velocity", "collision", "dynamics"],
    sources: PHYSICS,
    page: 17,
    section: "outcome 3.1.3",
  },
  {
    id: "9702-resistance",
    course: "9702",
    level: AS_AND_A,
    name: "Resistance",
    equation: "V = IR",
    variables: [
      { symbol: "V", meaning: "potential difference across the component", unit: "V" },
      { symbol: "I", meaning: "current through the component", unit: "A" },
      { symbol: "R", meaning: "resistance", unit: "Ω" },
    ],
    note: "This works for any component at that p.d. and current. Ohm's law is the separate statement that I ∝ V for a metallic conductor at constant temperature.",
    aliases: ["Ohm's law", "R = V / I"],
    keywords: ["voltage", "current", "circuit", "electricity"],
    sources: PHYSICS,
    page: 23,
    section: "outcome 9.3.2",
  },
  {
    id: "9701-amount-of-substance",
    course: "9701",
    level: AS_AND_A,
    name: "Amount of substance",
    equation: "n = m / M",
    variables: [
      { symbol: "n", meaning: "amount of substance", unit: "mol" },
      { symbol: "m", meaning: "mass", unit: "g" },
      { symbol: "M", meaning: "molar mass", unit: "g mol⁻¹" },
    ],
    note: "Use the molar mass of the whole formula: 32.0 g mol⁻¹ for O₂, not 16.0.",
    aliases: ["amount", "n = m / Mᵣ"],
    keywords: ["moles", "number of moles", "molar mass", "stoichiometry"],
    sources: CHEMISTRY,
    page: 76,
    section: "Mathematical requirements",
  },
  {
    id: "9701-concentration",
    course: "9701",
    level: AS_AND_A,
    name: "Concentration",
    equation: "c = n / V",
    variables: [
      { symbol: "c", meaning: "concentration", unit: "mol dm⁻³" },
      { symbol: "n", meaning: "amount of solute", unit: "mol" },
      { symbol: "V", meaning: "volume of solution", unit: "dm³" },
    ],
    note: "Convert the volume first: divide cm³ by 1000 to get dm³.",
    aliases: ["molarity", "n = cV"],
    keywords: ["moles", "number of moles", "solution", "titration", "volume"],
    sources: CHEMISTRY,
    page: 76,
    section: "Mathematical requirements",
  },
  {
    id: "9701-molar-gas-volume",
    course: "9701",
    level: AS_AND_A,
    name: "Molar gas volume",
    equation: "n = V / Vₘ",
    variables: [
      { symbol: "n", meaning: "amount of gas", unit: "mol" },
      { symbol: "V", meaning: "volume of gas", unit: "dm³" },
      { symbol: "Vₘ", meaning: "molar volume of a gas", unit: "dm³ mol⁻¹" },
    ],
    note: "Vₘ depends on the conditions. The 9701 Data section gives 24.0 dm³ mol⁻¹ at room conditions and 22.4 dm³ mol⁻¹ at s.t.p.",
    aliases: ["molar volume", "V = nVₘ"],
    keywords: ["moles", "number of moles", "gas", "rtp", "stp", "volume"],
    sources: CHEMISTRY,
    page: 80,
    section: "Data section",
  },
  {
    id: "9701-ideal-gas",
    course: "9701",
    level: AS_AND_A,
    name: "Ideal gas equation",
    equation: "pV = nRT",
    variables: [
      { symbol: "p", meaning: "pressure", unit: "Pa" },
      { symbol: "V", meaning: "volume of gas", unit: "m³" },
      { symbol: "n", meaning: "amount of gas", unit: "mol" },
      { symbol: "R", meaning: "molar gas constant, 8.31", unit: "J K⁻¹ mol⁻¹" },
      { symbol: "T", meaning: "thermodynamic temperature", unit: "K" },
    ],
    note: "Convert to these units first: 1 dm³ = 10⁻³ m³, 1 kPa = 1000 Pa and 0 °C = 273 K.",
    aliases: ["ideal gas law"],
    keywords: ["gas laws", "pressure", "volume", "temperature", "moles"],
    sources: CHEMISTRY,
    page: 22,
    section: "outcome 4.1.3",
  },
  {
    id: "9701-heat-energy",
    course: "9701",
    level: AS_AND_A,
    name: "Heat energy change",
    equation: "q = mcΔT",
    variables: [
      { symbol: "q", meaning: "heat energy transferred", unit: "J" },
      { symbol: "m", meaning: "mass of water or solution", unit: "g" },
      { symbol: "c", meaning: "specific heat capacity", unit: "J g⁻¹ K⁻¹" },
      { symbol: "ΔT", meaning: "temperature change", unit: "K" },
    ],
    note: "m is the mass of the water or solution whose temperature changes, not the mass of the substance that reacted.",
    aliases: ["calorimetry", "q = mct", "mcat"],
    keywords: ["enthalpy", "specific heat capacity", "temperature", "energetics"],
    sources: CHEMISTRY,
    page: 23,
    section: "outcome 5.1.7",
  },
  {
    id: "9701-ph",
    course: "9701",
    level: A_ONLY,
    name: "pH",
    equation: "pH = −log₁₀[H⁺]",
    variables: [
      { symbol: "pH", meaning: "acidity on the pH scale", unit: "no unit" },
      { symbol: "[H⁺]", meaning: "concentration of H⁺(aq) ions", unit: "mol dm⁻³" },
    ],
    note: "Use the concentration of H⁺ ions. It equals the acid's concentration only for a strong acid that releases one H⁺ per molecule.",
    aliases: ["pH = −log[H⁺]", "pH scale"],
    keywords: ["acid", "hydrogen ion concentration", "log"],
    sources: CHEMISTRY,
    page: 42,
    section: "outcome 25.1.3",
  },
];

/** Course codes that have cards. */
const FORMULA_COURSES = [...new Set(FORMULA_CARDS.map((card) => card.course))].sort();

/** Links to the cited page in each source, oldest syllabus first. */
function getCardSources(card) {
  return card.sources.map((id) => {
    const source = STUDY_SOURCES[id];
    return { ...source, url: `${source.url}#page=${card.page}` };
  });
}

/** Short fingerprint (FNV-1a) of everything a reviewer sees, links included. */
function getCardRevision(card) {
  const content = JSON.stringify([
    card,
    STUDY_COURSES[card.course],
    getCardSources(card).map(({ title, years, edition, url }) => [title, years, edition, url]),
  ]);
  let hash = 0x811c9dc5;
  for (let i = 0; i < content.length; i += 1) {
    hash = Math.imul(hash ^ content.charCodeAt(i), 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

/** Value stored in GuildConfig study.approvedCards for this version of a card. */
function getCardApprovalKey(card) {
  return `${card.id}:${getCardRevision(card)}`;
}

/** Cards approved in their current form. Old or unknown approvals are ignored. */
function getApprovedCards(study) {
  const approved = new Set(study?.approvedCards ?? []);
  return FORMULA_CARDS.filter((card) => approved.has(getCardApprovalKey(card)));
}

module.exports = {
  FORMULA_CARDS,
  FORMULA_COURSES,
  getCardSources,
  getCardApprovalKey,
  getApprovedCards,
};
