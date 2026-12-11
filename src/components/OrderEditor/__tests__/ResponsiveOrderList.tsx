import { useState, type ComponentProps } from "react";

import { useBreakpoints } from "lib/useBreakpoints";

import { OrderList } from "components/OrderList/OrderList";

type ListProps = ComponentProps<typeof OrderList>;

/** SyntheticsPage renders two distinct OrderList subtrees, each owning an OrderEditorContainer. */
export function ResponsiveOrderList() {
  const { isTablet } = useBreakpoints();
  const [marketsDirectionsFilter, setMarketsDirectionsFilter] = useState<ListProps["marketsDirectionsFilter"]>([]);
  const [orderTypesFilter, setOrderTypesFilter] = useState<ListProps["orderTypesFilter"]>([]);
  const list = (
    <OrderList
      marketsDirectionsFilter={marketsDirectionsFilter}
      setMarketsDirectionsFilter={setMarketsDirectionsFilter}
      orderTypesFilter={orderTypesFilter}
      setOrderTypesFilter={setOrderTypesFilter}
      onSelectOrderClick={undefined}
    />
  );
  return (
    <>
      {!isTablet && <section data-qa="trade-table-large">{list}</section>}
      {isTablet && <section data-qa="trade-table-small">{list}</section>}
    </>
  );
}
