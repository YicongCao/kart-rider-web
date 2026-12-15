// GF3044 itemTable grades follow the catalog names. engineGrade is a separate field.
const labels = {
  grade: ["未分级", "C1", "E2", "G3", "R4", "PRO", "SR", "Z7", "HT", "HT+", "9代", "X", "V1", "迅"],
  type: ["未分类", "道具车", "竞速车"],
};

type Field = keyof typeof labels;
type Code = number | null | undefined;

function labelIndex(field: Field, code: Code) {
  return code && Number.isInteger(code) && labels[field][code] ? code : 0;
}

export function kartFilterValue(field: Field, code: Code) {
  return String(labelIndex(field, code) || "none");
}

function label(field: Field, code: Code) {
  return labels[field][labelIndex(field, code)];
}

export function kartFilterOptions(field: Field, codes: Code[]) {
  const values = new Set(codes.map(code => kartFilterValue(field, code)));
  const options = labels[field].flatMap((label, index) =>
    values.has(String(index)) ? [{ value: String(index), label }] : []);
  if (values.has("none")) options.push({ value: "none", label: labels[field][0] });
  return options;
}

export function kartBadge(grade: Code, type: Code) {
  return label("grade", grade) + " · " + label("type", type);
}

interface SearchableKart {
  id: string;
  name: string;
  displayName?: string;
  grade?: Code;
  engineGrade?: Code;
  kartType?: Code;
  type?: Code;
}

function normalize(value: string) {
  return value.normalize("NFKC").trim().toLowerCase();
}

const grades = labels.grade.map(normalize);
const aliases = new Map([["9", "9代"], ["九代", "9代"], ["9th", "9代"], ["xun", "迅"],
  ["竞速", "竞速车"], ["道具", "道具车"]]);

function searchTerm(raw: string) {
  const term = aliases.get(raw) ?? raw;
  const grade = grades.indexOf(term);
  if (grade >= 0) return (kart: SearchableKart) => label("grade", kart.grade) === labels.grade[grade];
  if (labels.type.includes(term)) {
    return (kart: SearchableKart) => label("type", kart.kartType ?? kart.type) === term;
  }
  const numeric = /^(g|分级|等级|t|类型|引擎)?(\d+)$/.exec(term);
  if (numeric) {
    const [, prefix, digits] = numeric;
    const value = Number(digits);
    return (kart: SearchableKart) => {
      if (prefix === "引擎") return kart.engineGrade === value;
      const type = kart.kartType ?? kart.type;
      if (prefix === "t" || prefix === "类型") return type === value;
      return kart.grade === value || (!prefix && type === value);
    };
  }
  return (kart: SearchableKart) => [kart.id, kart.name, kart.displayName].some(
    field => field && normalize(field).replace(/\s/g, "").includes(term));
}

export function searchKarts<T extends SearchableKart>(karts: T[], query: string): T[] {
  const text = normalize(query);
  if (!text) return karts;
  const tests = text.split(/\s+/).map(searchTerm);
  const matches = karts.filter(kart => tests.every(test => test(kart)));
  const exact = matches.findIndex(kart => normalize(kart.id) === text);
  if (exact > 0) matches.unshift(...matches.splice(exact, 1));
  return matches;
}
