import { normalizeRegulationPath, readRegulationSourceValue, type RegulationDashboardValueContext } from "./regulation-dashboard-values";
import type {
  RegulationDashboard,
  RegulationDashboardCondition,
  RegulationDashboardSection,
  RegulationDashboardSource
} from "../types/regulation-dashboard";

const CONDITION_SOURCES: readonly RegulationDashboardSource[] = ["climate", "diagnostic", "power", "humidity", "temperature", "config"];

/** Whether a `visible_if` expression holds; an absent condition always holds. */
export function regulationConditionMatches(
  context: RegulationDashboardValueContext,
  condition: RegulationDashboardCondition | undefined
): boolean {
  if (!condition) {
    return true;
  }

  return isTruthy(evaluateCondition(context, condition));
}

/**
 * Sections to offer in navigation, in dashboard order. A section whose `visible_if` fails (for example a block the
 * producer does not publish) is left out so that no empty tab is drawn.
 */
export function visibleRegulationSections(
  dashboard: RegulationDashboard | undefined,
  context: RegulationDashboardValueContext
): RegulationDashboardSection[] {
  return (dashboard?.sections ?? []).filter((section) => regulationConditionMatches(context, section.visible_if));
}

/** The requested section when it is visible, otherwise the first visible one. */
export function resolveActiveRegulationSection(
  sections: readonly RegulationDashboardSection[],
  sectionId: string | undefined
): RegulationDashboardSection | undefined {
  return sections.find((section) => section.id === sectionId) ?? sections[0];
}

function evaluateCondition(context: RegulationDashboardValueContext, expression: unknown): unknown {
  if (Array.isArray(expression)) {
    return expression.map((entry) => evaluateCondition(context, entry));
  }

  if (!expression || typeof expression !== "object") {
    return expression;
  }

  const record = expression as Record<string, unknown>;
  if ("var" in record) {
    return readConditionVariable(context, record.var);
  }

  if ("!" in record) {
    return !isTruthy(evaluateCondition(context, record["!"]));
  }

  if ("lower" in record) {
    const value = evaluateCondition(context, record.lower);
    return typeof value === "string" ? value.toLowerCase() : value;
  }

  if ("and" in record) {
    const values = Array.isArray(record.and) ? record.and : [record.and];
    return values.every((value) => isTruthy(evaluateCondition(context, value)));
  }

  if ("or" in record) {
    const values = Array.isArray(record.or) ? record.or : [record.or];
    return values.some((value) => isTruthy(evaluateCondition(context, value)));
  }

  for (const operator of ["==", "!=", ">", ">=", "<", "<="] as const) {
    if (operator in record) {
      const operands = Array.isArray(record[operator]) ? record[operator] : [];
      const left = evaluateCondition(context, operands[0]);
      const right = evaluateCondition(context, operands[1]);
      return compareCondition(operator, left, right);
    }
  }

  return true;
}

function readConditionVariable(context: RegulationDashboardValueContext, value: unknown): unknown {
  if (typeof value !== "string") {
    return undefined;
  }

  const path = normalizeRegulationPath(value);
  const source = path[0] as RegulationDashboardSource | undefined;
  if (!source || !CONDITION_SOURCES.includes(source)) {
    return undefined;
  }

  return readRegulationSourceValue(context, source, path.slice(1));
}

function compareCondition(operator: string, left: unknown, right: unknown): boolean {
  switch (operator) {
    case "==":
      return left === right;
    case "!=":
      return left !== right;
    case ">":
      return Number(left) > Number(right);
    case ">=":
      return Number(left) >= Number(right);
    case "<":
      return Number(left) < Number(right);
    case "<=":
      return Number(left) <= Number(right);
    default:
      return false;
  }
}

function isTruthy(value: unknown): boolean {
  return value !== false && value !== undefined && value !== null && value !== "" && value !== 0;
}
