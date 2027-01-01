import { DocumentLoading } from "@/components/console/DocumentLoading";
import { SegmentLoading } from "@/components/console/SegmentStates";

/** While this page loads: its shape in skeletons (P11). It is also the first wait on the way to one document, whose name it keeps. */
export default function Loading() {
  return (
    <DocumentLoading>
      <SegmentLoading shape="list" />
    </DocumentLoading>
  );
}
