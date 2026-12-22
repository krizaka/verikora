export type FindingFit = "missing" | "overflows" | "fits";
export function fitOfFinding(ruleId: string): FindingFit;
export function fitMessage(ruleId: string, fit: FindingFit): string;
