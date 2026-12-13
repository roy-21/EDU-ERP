import { fail, oneOf, text } from "../academics/academics.common";

// Conditions in a flow or a rule: "only when Days is more than 5". A fact is one value of an
// application that a condition may look at; each kind of application says which facts it has.

export type Fact = { key: string; label: string; type: "number" | "choice" | "text"; options?: string[] };
export type Operator = "gt" | "gte" | "lt" | "lte" | "equals" | "notEquals" | "contains";
export type Condition = { field: string; operator: Operator; value: string | number; label: string };
export type Facts = Record<string, string | number | string[] | null | undefined>;

export const OPERATORS: Record<Fact["type"], Partial<Record<Operator, string>>> = {
  number: { gt: "is more than", gte: "is at least", lt: "is less than", lte: "is at most", equals: "is" },
  choice: { equals: "is", notEquals: "is not" },
  text: { contains: "contains", equals: "is", notEquals: "is not" },
};

// Checks a condition against the facts of the kind of application it is for. The label is how
// the condition reads, kept with it so a person can always see why a step was asked or left out.
export const conditionOf = (raw: any, facts: Fact[], where: string): Condition | null => {
  if (!raw || !raw.field) return null;
  const fact = facts.find((item) => item.key === raw.field);
  if (!fact) fail(400, `${where}: the condition looks at something this kind of request does not have.`);
  const found = fact as Fact;
  const operator = oneOf(raw.operator, `${where}: condition`, Object.keys(OPERATORS[found.type]) as Operator[]);
  let value: string | number;
  if (found.type === "number") {
    value = Number(raw.value);
    if (raw.value === "" || raw.value === null || raw.value === undefined || !Number.isFinite(value)) fail(400, `${where}: give a number to compare ${found.label} with.`);
  } else {
    value = text(raw.value === undefined || raw.value === null ? "" : String(raw.value), `${where}: value to compare ${found.label} with`, 200, true);
    if (found.options?.length && !found.options.includes(value)) fail(400, `${where}: choose one of the listed values of ${found.label}.`);
  }
  return { field: found.key, operator, value, label: `${found.label} ${OPERATORS[found.type][operator]} ${value}` };
};

// A value that was not given never meets a condition, except "is not".
export const conditionHolds = (condition: Condition | null | undefined, facts: Facts): boolean => {
  if (!condition) return true;
  const actual = facts[condition.field];
  const list = (Array.isArray(actual) ? actual : actual === undefined || actual === null || actual === "" ? [] : [actual]).map((item) => String(item).toLowerCase());
  const wanted = String(condition.value).toLowerCase();
  switch (condition.operator) {
    case "gt": return list.length > 0 && Number(actual) > Number(condition.value);
    case "gte": return list.length > 0 && Number(actual) >= Number(condition.value);
    case "lt": return list.length > 0 && Number(actual) < Number(condition.value);
    case "lte": return list.length > 0 && Number(actual) <= Number(condition.value);
    case "equals": return typeof condition.value === "number" ? list.length > 0 && Number(actual) === condition.value : list.includes(wanted);
    case "notEquals": return !list.includes(wanted);
    case "contains": return list.some((item) => item.includes(wanted));
    default: return false;
  }
};
