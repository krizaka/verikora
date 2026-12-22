// @vitest-environment jsdom
import { describe, expect, it } from "vitest";

import { anchorFindingCards } from "./finding-anchors";

const cards = (...titles: string[]) => {
  const root = document.createElement("div");
  root.innerHTML = `<ul>${titles.map((t) => `<li><h4>${t}</h4></li>`).join("")}</ul><ul><li>a next step, no title</li></ul>`;
  return root;
};

describe("anchorFindingCards", () => {
  it("gives each card the id of the finding that prints its title, and leaves the other lists alone", () => {
    const root = cards("Loyer", "Paiement");
    const n = anchorFindingCards(root, [
      { id: "finding-TS-P-001", title: "Paiement" },
      { id: "finding-TS-G-001", title: "Loyer" },
    ]);
    expect(n).toBe(2);
    expect(root.querySelector("#finding-TS-G-001 h4")?.textContent).toBe("Loyer");
    expect(root.querySelector("#finding-TS-P-001 h4")?.textContent).toBe("Paiement");
    expect(root.querySelectorAll("[id]")).toHaveLength(2);
  });

  it("keeps two findings of one title apart, in the order they are drawn", () => {
    const root = cards("Règle", "Règle");
    anchorFindingCards(root, [
      { id: "finding-R", title: "Règle" },
      { id: "finding-R-2", title: "Règle" },
    ]);
    expect([...root.querySelectorAll("li[id]")].map((li) => li.id)).toEqual(["finding-R", "finding-R-2"]);
  });

  it("anchors nothing for a title no card prints", () => {
    const root = cards("Autre");
    expect(anchorFindingCards(root, [{ id: "finding-X", title: "Absent" }])).toBe(0);
    expect(root.querySelector("[id]")).toBeNull();
  });
});
