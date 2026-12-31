import invoice from "./pack-proofs/qc-invoice--krizaka-bilingual-aligned.json";
import lease from "./pack-proofs/qc-residential-lease--fr-defective.json";
import contract from "./pack-proofs/qc-service-contract--en-defective.json";

/** The three documents the home shows, in the order of its tabs. */
export type HomeExampleId = "contract" | "invoice" | "lease";

export interface HomeExampleSource {
  id: HomeExampleId;
  /** The recorded run, as `scripts/record-packs.mjs` wrote it: never edited. */
  proof: unknown;
  /** `running`: the document's lines up to the last passage shown. `quoted`: only the lines a finding quotes (a long, tabular document). */
  excerpt: "running" | "quoted";
  /** The rule that says the text holds no signature: when it fails, the excerpt ends on an empty signature line. */
  signatureRule?: string;
}

/** Which recorded runs the home shows, chosen as data (krizaka-internal#8652). */
export const HOME_EXAMPLES: readonly HomeExampleSource[] = [
  { id: "contract", proof: contract, excerpt: "running", signatureRule: "QC-SVC-004" },
  { id: "invoice", proof: invoice, excerpt: "quoted" },
  { id: "lease", proof: lease, excerpt: "running" },
];
