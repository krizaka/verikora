import { DocumentLoading } from "@/components/console/DocumentLoading";
import { SegmentLoading } from "@/components/console/SegmentStates";

/** While this page loads: the name the person opened, then its shape in skeletons (P11). */
export default function Loading() {
  return (
    <DocumentLoading>
      <SegmentLoading shape="detail" />
    </DocumentLoading>
  );
}
