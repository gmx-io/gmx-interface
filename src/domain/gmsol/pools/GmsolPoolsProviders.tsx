import type { ReactNode } from "react";

import GmsolSyntheticsStateProvider from "../GmsolSyntheticsStateProvider";
import { GmsolPoolsDataProvider } from "./GmsolPoolsDataProvider";
import { isGmsolPoolAddress } from "./useGmsolPoolsDetailsState";

export default function GmsolPoolsProviders({
  children,
}: {
  children: (isPoolAddress: (address: string) => boolean) => ReactNode;
}) {
  return (
    <GmsolSyntheticsStateProvider pageType="pools">
      <GmsolPoolsDataProvider>{children(isGmsolPoolAddress)}</GmsolPoolsDataProvider>
    </GmsolSyntheticsStateProvider>
  );
}
