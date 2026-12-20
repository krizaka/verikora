import type { TextSource } from "@verikora/core";

import { HttpError } from "./http";

/**
 * A reading that failed its check (lib/ocr/reading-check.ts): the upload answers `PHOTO_NOT_READ` and no report is ever made.
 * The source (with the decision, never the image) travels with it, so a deferred reading keeps it on the document and the
 * workspace lists the document for a human, with the failed check named.
 */
export class ReadingRefused extends HttpError {
  constructor(readonly source: TextSource) {
    super(422, "The document could not be read with certainty", { code: "PHOTO_NOT_READ", reading: source.reading });
    this.name = "ReadingRefused";
  }
}
