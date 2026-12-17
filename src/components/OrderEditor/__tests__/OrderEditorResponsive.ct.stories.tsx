import { lazy, Suspense } from "react";

import { ResponsiveOrderList } from "./ResponsiveOrderList";

const GmsolOrderEditorFixture = lazy(() => import("domain/gmsol/orderActions/__tests__/GmsolOrderEditorFixture"));

export function OrderEditorResponsiveStory(props: {
  storedTriggerUsd: number;
  storedSizeUsd?: number;
  positionLoaded?: boolean;
}) {
  return (
    <Suspense fallback={null}>
      <GmsolOrderEditorFixture {...props}>
        <ResponsiveOrderList />
      </GmsolOrderEditorFixture>
    </Suspense>
  );
}
