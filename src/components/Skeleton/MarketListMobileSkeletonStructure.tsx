import Skeleton from "react-loading-skeleton";

function Line({ width, height = 12 }: { width: number; height?: number }) {
  return (
    <span className="flex h-16 items-center">
      <Skeleton width={width} height={height} inline containerClassName="flex" />
    </span>
  );
}

// Loading row for the phone and tablet market list (perpetuals and swap); keep its cells in step with the real rows
// in ChartTokenSelector.
export default function MarketListMobileSkeletonStructure({ isSwap = false }: { isSwap?: boolean }) {
  if (isSwap) {
    return (
      <tr>
        <td className="h-56 w-44 p-0" />
        <td className="py-8 pl-12 pr-8 align-top">
          <div className="flex items-start gap-6">
            <Skeleton circle width={16} height={16} inline containerClassName="flex" />
            <Line width={112} />
          </div>
        </td>
        <td className="py-8 pr-12 align-top">
          <div className="flex flex-col items-end gap-4">
            <Line width={64} />
            <Line width={44} />
          </div>
        </td>
      </tr>
    );
  }

  return (
    <tr>
      <td className="h-56 w-44 p-0" />
      <td className="py-8 pl-12 pr-8 align-top">
        <div className="flex flex-col items-start gap-4">
          <div className="flex items-start gap-6">
            <Skeleton circle width={16} height={16} inline containerClassName="flex" />
            <Line width={64} />
          </div>
          <Skeleton width={36} height={20} borderRadius={10} inline containerClassName="flex" />
        </div>
      </td>
      <td className="py-8 pr-8 align-top">
        <div className="flex flex-col items-end gap-4">
          <Line width={48} />
          <Line width={36} />
        </div>
      </td>
      <td className="hidden py-8 pr-8 align-top min-[600px]:table-cell">
        <div className="flex flex-col items-end gap-4">
          <Line width={56} />
          <Line width={48} />
        </div>
      </td>
      <td className="py-8 pr-12 align-top">
        <div className="flex flex-col items-end gap-4">
          <Line width={64} />
          <Line width={44} />
        </div>
      </td>
    </tr>
  );
}
