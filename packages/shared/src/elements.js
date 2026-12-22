/**
 * The 118 elements, for /study element.
 *
 * Provenance (checked 2026-12-22):
 * - Names, symbols, atomic numbers and atomic weights: "Abridged Standard Atomic
 *   Weights 2024", https://www.ciaaw.org/abridged-atomic-weights.htm (the 2021
 *   table with the 2024 revisions of Gd, Lu and Zr), without uncertainties.
 *   © CIAAW/IUPAC 2024. CIAAW allows free educational use if the source, © and
 *   year are shown, so keep the credit on the card
 *   (https://www.ciaaw.org/impressum.htm).
 * - Periods and groups: the Periodic Table in the Cambridge 9701 syllabus (page
 *   91), cross-checked with https://periodic-table.rsc.org/. No descriptions or
 *   other RSC content are copied.
 *
 * `null` means deliberately left out:
 * - `weight`: CIAAW gives no standard atomic weight. Never fill this with the
 *   mass number of an isotope.
 * - `group`: tables disagree. Cambridge draws hydrogen outside the groups and
 *   the lanthanoids and actinoids in separate rows, while others put H in group
 *   1 and either La/Ac or Lu/Lr in group 3.
 */

// [atomic number, symbol, name, period, group, abridged standard atomic weight]
// Weights are strings so that trailing zeros (1.0080) aren't lost.
const ROWS = [
  [1, "H", "Hydrogen", 1, null, "1.0080"],
  [2, "He", "Helium", 1, 18, "4.0026"],
  [3, "Li", "Lithium", 2, 1, "6.94"],
  [4, "Be", "Beryllium", 2, 2, "9.0122"],
  [5, "B", "Boron", 2, 13, "10.81"],
  [6, "C", "Carbon", 2, 14, "12.011"],
  [7, "N", "Nitrogen", 2, 15, "14.007"],
  [8, "O", "Oxygen", 2, 16, "15.999"],
  [9, "F", "Fluorine", 2, 17, "18.998"],
  [10, "Ne", "Neon", 2, 18, "20.180"],
  [11, "Na", "Sodium", 3, 1, "22.990"],
  [12, "Mg", "Magnesium", 3, 2, "24.305"],
  [13, "Al", "Aluminium", 3, 13, "26.982"],
  [14, "Si", "Silicon", 3, 14, "28.085"],
  [15, "P", "Phosphorus", 3, 15, "30.974"],
  [16, "S", "Sulfur", 3, 16, "32.06"],
  [17, "Cl", "Chlorine", 3, 17, "35.45"],
  [18, "Ar", "Argon", 3, 18, "39.95"],
  [19, "K", "Potassium", 4, 1, "39.098"],
  [20, "Ca", "Calcium", 4, 2, "40.078"],
  [21, "Sc", "Scandium", 4, 3, "44.956"],
  [22, "Ti", "Titanium", 4, 4, "47.867"],
  [23, "V", "Vanadium", 4, 5, "50.942"],
  [24, "Cr", "Chromium", 4, 6, "51.996"],
  [25, "Mn", "Manganese", 4, 7, "54.938"],
  [26, "Fe", "Iron", 4, 8, "55.845"],
  [27, "Co", "Cobalt", 4, 9, "58.933"],
  [28, "Ni", "Nickel", 4, 10, "58.693"],
  [29, "Cu", "Copper", 4, 11, "63.546"],
  [30, "Zn", "Zinc", 4, 12, "65.38"],
  [31, "Ga", "Gallium", 4, 13, "69.723"],
  [32, "Ge", "Germanium", 4, 14, "72.630"],
  [33, "As", "Arsenic", 4, 15, "74.922"],
  [34, "Se", "Selenium", 4, 16, "78.971"],
  [35, "Br", "Bromine", 4, 17, "79.904"],
  [36, "Kr", "Krypton", 4, 18, "83.798"],
  [37, "Rb", "Rubidium", 5, 1, "85.468"],
  [38, "Sr", "Strontium", 5, 2, "87.62"],
  [39, "Y", "Yttrium", 5, 3, "88.906"],
  [40, "Zr", "Zirconium", 5, 4, "91.222"],
  [41, "Nb", "Niobium", 5, 5, "92.906"],
  [42, "Mo", "Molybdenum", 5, 6, "95.95"],
  [43, "Tc", "Technetium", 5, 7, null],
  [44, "Ru", "Ruthenium", 5, 8, "101.07"],
  [45, "Rh", "Rhodium", 5, 9, "102.91"],
  [46, "Pd", "Palladium", 5, 10, "106.42"],
  [47, "Ag", "Silver", 5, 11, "107.87"],
  [48, "Cd", "Cadmium", 5, 12, "112.41"],
  [49, "In", "Indium", 5, 13, "114.82"],
  [50, "Sn", "Tin", 5, 14, "118.71"],
  [51, "Sb", "Antimony", 5, 15, "121.76"],
  [52, "Te", "Tellurium", 5, 16, "127.60"],
  [53, "I", "Iodine", 5, 17, "126.90"],
  [54, "Xe", "Xenon", 5, 18, "131.29"],
  [55, "Cs", "Caesium", 6, 1, "132.91"],
  [56, "Ba", "Barium", 6, 2, "137.33"],
  [57, "La", "Lanthanum", 6, null, "138.91"],
  [58, "Ce", "Cerium", 6, null, "140.12"],
  [59, "Pr", "Praseodymium", 6, null, "140.91"],
  [60, "Nd", "Neodymium", 6, null, "144.24"],
  [61, "Pm", "Promethium", 6, null, null],
  [62, "Sm", "Samarium", 6, null, "150.36"],
  [63, "Eu", "Europium", 6, null, "151.96"],
  [64, "Gd", "Gadolinium", 6, null, "157.25"],
  [65, "Tb", "Terbium", 6, null, "158.93"],
  [66, "Dy", "Dysprosium", 6, null, "162.50"],
  [67, "Ho", "Holmium", 6, null, "164.93"],
  [68, "Er", "Erbium", 6, null, "167.26"],
  [69, "Tm", "Thulium", 6, null, "168.93"],
  [70, "Yb", "Ytterbium", 6, null, "173.05"],
  [71, "Lu", "Lutetium", 6, null, "174.97"],
  [72, "Hf", "Hafnium", 6, 4, "178.49"],
  [73, "Ta", "Tantalum", 6, 5, "180.95"],
  [74, "W", "Tungsten", 6, 6, "183.84"],
  [75, "Re", "Rhenium", 6, 7, "186.21"],
  [76, "Os", "Osmium", 6, 8, "190.23"],
  [77, "Ir", "Iridium", 6, 9, "192.22"],
  [78, "Pt", "Platinum", 6, 10, "195.08"],
  [79, "Au", "Gold", 6, 11, "196.97"],
  [80, "Hg", "Mercury", 6, 12, "200.59"],
  [81, "Tl", "Thallium", 6, 13, "204.38"],
  [82, "Pb", "Lead", 6, 14, "207.2"],
  [83, "Bi", "Bismuth", 6, 15, "208.98"],
  [84, "Po", "Polonium", 6, 16, null],
  [85, "At", "Astatine", 6, 17, null],
  [86, "Rn", "Radon", 6, 18, null],
  [87, "Fr", "Francium", 7, 1, null],
  [88, "Ra", "Radium", 7, 2, null],
  [89, "Ac", "Actinium", 7, null, null],
  [90, "Th", "Thorium", 7, null, "232.04"],
  [91, "Pa", "Protactinium", 7, null, "231.04"],
  [92, "U", "Uranium", 7, null, "238.03"],
  [93, "Np", "Neptunium", 7, null, null],
  [94, "Pu", "Plutonium", 7, null, null],
  [95, "Am", "Americium", 7, null, null],
  [96, "Cm", "Curium", 7, null, null],
  [97, "Bk", "Berkelium", 7, null, null],
  [98, "Cf", "Californium", 7, null, null],
  [99, "Es", "Einsteinium", 7, null, null],
  [100, "Fm", "Fermium", 7, null, null],
  [101, "Md", "Mendelevium", 7, null, null],
  [102, "No", "Nobelium", 7, null, null],
  [103, "Lr", "Lawrencium", 7, null, null],
  [104, "Rf", "Rutherfordium", 7, 4, null],
  [105, "Db", "Dubnium", 7, 5, null],
  [106, "Sg", "Seaborgium", 7, 6, null],
  [107, "Bh", "Bohrium", 7, 7, null],
  [108, "Hs", "Hassium", 7, 8, null],
  [109, "Mt", "Meitnerium", 7, 9, null],
  [110, "Ds", "Darmstadtium", 7, 10, null],
  [111, "Rg", "Roentgenium", 7, 11, null],
  [112, "Cn", "Copernicium", 7, 12, null],
  [113, "Nh", "Nihonium", 7, 13, null],
  [114, "Fl", "Flerovium", 7, 14, null],
  [115, "Mc", "Moscovium", 7, 15, null],
  [116, "Lv", "Livermorium", 7, 16, null],
  [117, "Ts", "Tennessine", 7, 17, null],
  [118, "Og", "Oganesson", 7, 18, null],
];

const ELEMENTS = ROWS.map(([number, symbol, name, period, group, weight]) => ({
  number,
  symbol,
  name,
  period,
  group,
  weight,
}));

/** Other spellings (US, older British, common slips) -> symbol. */
const ELEMENT_SPELLINGS = {
  aluminum: "Al",
  cesium: "Cs",
  sulphur: "S",
  flourine: "F",
  phosphorous: "P",
};

module.exports = { ELEMENTS, ELEMENT_SPELLINGS };
