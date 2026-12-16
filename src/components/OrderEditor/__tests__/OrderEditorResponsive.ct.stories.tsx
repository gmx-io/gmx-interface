import { lazy, Suspense } from "react";

import { ResponsiveOrderList } from "./ResponsiveOrderList";

const GmsolOrderEditorFixture = lazy(() => import("domain/gmsol/orderActions/__tests__/GmsolOrderEditorFixture"));

export function OrderEditorResponsiveStory({ storedTriggerUsd }: { storedTriggerUsd: number }) {
  return (
    <Suspense fallback={null}>
      <GmsolOrderEditorFixture storedTriggerUsd={storedTriggerUsd}>
        <ResponsiveOrderList />
      </GmsolOrderEditorFixture>
    </Suspense>
  );
}
