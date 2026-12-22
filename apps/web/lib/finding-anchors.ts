/** What a finding card needs to be found again: the anchor its id carries and the title it prints. */
export interface FindingAnchor {
  id: string;
  title: string;
}

/**
 * Gives each finding card of a drawn report its anchor (`finding-TS-G-001`): the cards of `AnalysisReport` (@krizaka/ui 5.10) carry
 * no id, so the links, the journeys and the visual check that name a finding by it found nothing since the report moved to that component (#771).
 * A card is matched by the title it prints, each finding used once, in the order they are drawn (two findings of one title keep their order).
 * A card no finding claims is left as it is. Returns how many cards now carry an anchor.
 */
export function anchorFindingCards(root: ParentNode, findings: readonly FindingAnchor[]): number {
  const unclaimed = [...findings];
  let anchored = 0;
  for (const card of root.querySelectorAll<HTMLElement>("li:has(> h4)")) {
    const title = card.querySelector(":scope > h4")?.textContent;
    const at = unclaimed.findIndex((f) => f.title === title);
    if (at < 0) {
      continue;
    }
    card.id = unclaimed.splice(at, 1)[0]!.id;
    anchored += 1;
  }
  return anchored;
}
