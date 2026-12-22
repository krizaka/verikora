/**
 * Where a finding's card stands in the page, run in the browser (`page.evaluate(fitOfFinding, ruleId)`, so it holds no import):
 * "missing" when the card is not drawn at all, "overflows" when the card or the page is wider than its box, else "fits".
 */
export function fitOfFinding(ruleId) {
  const card = document.getElementById(`finding-${ruleId}`);
  if (!card) {
    return "missing";
  }
  const wide = card.scrollWidth > card.clientWidth + 1 || document.documentElement.scrollWidth > window.innerWidth;
  return wide ? "overflows" : "fits";
}

/** The message of the check for a state: a missing card is not an overflow (the report lost the finding, or the page is not the right one). */
export function fitMessage(ruleId, fit) {
  if (fit === "missing") {
    return `finding ${ruleId} is missing: its card is not in the page`;
  }
  return `finding ${ruleId} overflows its card`;
}
