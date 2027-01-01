import { refuse } from "../http";
import type { DocumentFileStore, DocumentStoreDescriptor } from "./port";

/** What a page says of a person's cloud: theirs, and which one. */
export const cloudDescriptor = (connector: string): DocumentStoreDescriptor => ({
  kind: "cloud",
  endpoint: connector,
  region: null,
  residency: "unknown",
  encrypted: false,
  owner: "workspace",
  devOnly: false,
});

const disconnected = new WeakSet<DocumentFileStore>();

/** True for the stand-in of a cloud the person disconnected: its delete leaves the file where it is, in their cloud. */
export const isDisconnected = (store: DocumentFileStore): boolean => disconnected.has(store);

/**
 * What stands in for a cloud the person disconnected: a read says `STORAGE_DISCONNECTED` (409, the page offers to connect again), nothing
 * is written, and a delete is a no-op because the file is in their cloud: an erasure or a purge never waits for a cloud we cannot reach,
 * and its receipt says the file was left there (`isDisconnected`).
 */
export function disconnectedStore(connector: string): DocumentFileStore {
  const gone = () =>
    refuse(
      409,
      "STORAGE_DISCONNECTED",
      "The cloud that holds this document is disconnected: connect it again to read it",
    );
  const store: DocumentFileStore = {
    async put() {
      throw gone();
    },
    async get() {
      throw gone();
    },
    async signedUrl() {
      throw gone();
    },
    async delete() {},
    describe: () => cloudDescriptor(connector),
  };
  disconnected.add(store);
  return store;
}
