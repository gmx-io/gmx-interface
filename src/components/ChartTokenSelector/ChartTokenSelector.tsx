import { Trans, t } from "@lingui/macro";
import cx from "classnames";
import partition from "lodash/partition";
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { Address } from "viem";

import type { NetworkId } from "config/chains";
import { USD_DECIMALS } from "config/factors";
import { PROMOTED_TOKENS_ORDER } from "config/promotedTokens";
import type { SortDirection } from "context/SorterContext/types";
import {
  selectAvailablePerpChartTokens,
  selectAvailableSwapChartTokens,
} from "context/SyntheticsStateContext/selectors/chartSelectors";
import {
  selectClosedIndexTokens,
  selectTradeboxIsMarketClosed,
} from "context/SyntheticsStateContext/selectors/closedMarketsSelectors";
import { selectChainId, selectTokensData } from "context/SyntheticsStateContext/selectors/globalSelectors";
import { selectIndexTokenStatsMap } from "context/SyntheticsStateContext/selectors/statsSelectors";
import {
  TokenOption,
  selectTradeboxChooseSuitableMarket,
  selectTradeboxGetMaxLongShortLiquidityPool,
  selectTradeboxMarketInfo,
  selectTradeboxTradeFlags,
  selectTradeboxTradeType,
} from "context/SyntheticsStateContext/selectors/tradeboxSelectors";
import { useSelector } from "context/SyntheticsStateContext/utils";
import {
  SubCategoryTab,
  TopLevelTab,
  cryptoSubCategoryOptions,
  subCategoryTabLabels,
  tradfiSubCategoryOptions,
  useTokensFavorites,
} from "context/TokensFavoritesContext/TokensFavoritesContextProvider";
import { PreferredTradeTypePickStrategy } from "domain/synthetics/markets/chooseSuitableMarket";
import { useMarketsListingDates } from "domain/synthetics/markets/useMarketsListingDates";
import { getMarketBaseName, getMarketPoolName } from "domain/synthetics/markets/utils";
import { IndexTokensStats } from "domain/synthetics/stats/marketsInfoDataToIndexTokensStats";
import { PriceDelta, PriceDeltaMap, TokenData, TokensData, use24hPriceDeltaMap } from "domain/synthetics/tokens";
import { use24hVolumes } from "domain/synthetics/tokens/use24Volumes";
import { TradeType } from "domain/synthetics/trade";
import { MissedCoinsPlace } from "domain/synthetics/userFeedback";
import { useMissedCoinsSearch } from "domain/synthetics/userFeedback/useMissedCoinsSearch";
import { stripBlacklistedWords, type Token } from "domain/tokens";
import { getMidPrice, getWrappedTokenAddress } from "domain/tokens/utils";
import { useChainId } from "lib/chains";
import { useLocalizedMap } from "lib/i18n";
import { EMPTY_ARRAY } from "lib/objects";
import { searchBy } from "lib/searchBy";
import { useBreakpoints } from "lib/useBreakpoints";
import { getTokenVisualMultiplier } from "sdk/configs/tokens";
import { getAddressKey } from "sdk/utils/address";

import Button from "components/Button/Button";
import { EmptyTableContent } from "components/EmptyTableContent/EmptyTableContent";
import FavoriteStar from "components/FavoriteStar/FavoriteStar";
import { FavoriteTabs } from "components/FavoriteTabs/FavoriteTabs";
import { RecentlyListedBadge } from "components/FavoriteTabs/RecentlyListedBadge";
import { RecentlyListedFavoriteSlot } from "components/FavoriteTabs/RecentlyListedFavoriteSlot";
import { MarketClosedBadge } from "components/MarketClosedBadge/MarketClosedBadge";
import { AmountHumanValue } from "components/NumericValue/AmountHumanValue";
import { UsdPriceValue } from "components/NumericValue/UsdPriceValue";
import SearchInput from "components/SearchInput/SearchInput";
import { MarketListMobileSkeleton } from "components/Skeleton/Skeleton";
import { Sorter, useSorterHandlers } from "components/Sorter/Sorter";
import { ButtonRowScrollFadeContainer } from "components/TableScrollFade/TableScrollFade";
import Tabs from "components/Tabs/Tabs";
import type { Option as TabOption } from "components/Tabs/types";
import TokenIcon from "components/TokenIcon/TokenIcon";

import ChevronDownIcon from "img/ic_chevron_down.svg?react";
import LongIcon from "img/long.svg?react";
import SearchIconComponent from "img/search.svg?react";
import ShortIcon from "img/short.svg?react";

import { ArbitrumRecommendation } from "./ArbitrumRecommendation";
import {
  applySubCategoryFilter,
  applyTopLevelFilter,
  getMarketSearchEmptyStateActions,
  getRecentlyListedTokenAddresses,
  isMarketRecentlyListed,
} from "./marketFilters";
import { ModeTabs } from "./ModeTabs";
import { SelectorBase, useSelectorClose } from "../SelectorBase/SelectorBase";

type Props = {
  selectedToken: Token | undefined;
  oneRowLabels?: boolean;
};

const SWAP_EXCLUDED_TOP_LEVEL_TABS: TopLevelTab[] = ["tradfi", "recently-listed"];
const MAX_MARKET_SEARCH_QUERY_LENGTH = 100;

function getSearchMatchedTokens(options: Token[] | undefined, searchKeyword: string, isSwap: boolean) {
  if (!options) return undefined;
  const query = searchKeyword.trim();
  if (!query) return options;

  return searchBy(
    options,
    [
      (item) => stripBlacklistedWords(item.name),
      (item) => (isSwap ? item.symbol : `${getTokenVisualMultiplier(item)}${item.symbol}`),
      (item) => (item.searchAliases ?? []).join(" "),
    ],
    query
  );
}

export default function ChartTokenSelector(props: Props) {
  const { selectedToken, oneRowLabels } = props;

  const marketInfo = useSelector(selectTradeboxMarketInfo);
  const { isSwap } = useSelector(selectTradeboxTradeFlags);
  const isMarketClosed = useSelector(selectTradeboxIsMarketClosed);
  const { mode } = useTokensFavorites("chart-token-selector");
  const poolName = marketInfo && !isSwap ? getMarketPoolName(marketInfo) : null;

  const { isMobile } = useBreakpoints();
  const shouldUsePerpPanelWidth = !isSwap || mode === "perp";

  return (
    <SelectorBase
      popoverPlacement="bottom-start"
      handleClassName={cx({
        "mr-24": oneRowLabels === false && !isMarketClosed,
        "py-0 md:h-40": isSwap,
      })}
      desktopPanelClassName={cx("max-w-[100vw] shadow-md", {
        "w-[520px]": !shouldUsePerpPanelWidth,
        "w-[880px]": shouldUsePerpPanelWidth,
      })}
      chevronClassName="hidden"
      label={
        <Button variant="secondary">
          {selectedToken ? (
            <span
              className={cx("inline-flex gap-12 whitespace-nowrap pl-0 text-[13px]", {
                "items-start": !oneRowLabels,
                "items-center": oneRowLabels,
              })}
            >
              {isSwap && oneRowLabels ? (
                <div className="rounded-4 bg-blue-300 bg-opacity-[20%] px-7 py-4 text-blue-text">
                  <Trans>Swap</Trans>
                </div>
              ) : null}

              <div className="flex items-center gap-8">
                <TokenIcon symbol={selectedToken.symbol} displaySize={isMobile ? 32 : 20} />
                <div className="flex gap-2 md:items-center md:gap-8">
                  <span
                    className={cx("flex justify-start leading-base", {
                      "flex-col items-baseline gap-2": !oneRowLabels,
                      "flex-row items-baseline": oneRowLabels,
                    })}
                  >
                    <span className="flex items-center gap-2">
                      <span className="text-start text-[13px] font-medium text-typography-primary">
                        {!isSwap && <>{getTokenVisualMultiplier(selectedToken)}</>}
                        {selectedToken.symbol}
                        {t`/USD`}
                      </span>
                      {!oneRowLabels && <ChevronDownIcon className="inline-block size-16 shrink-0" />}
                    </span>
                    {isMarketClosed && !oneRowLabels ? (
                      <MarketClosedBadge poolName={poolName ?? undefined} />
                    ) : (
                      poolName && (
                        <span
                          className={cx("font-normal text-typography-secondary", {
                            "ml-4": oneRowLabels,
                            "text-12": !oneRowLabels,
                          })}
                        >
                          <span>[{poolName}]</span>
                        </span>
                      )
                    )}

                    {isSwap && !oneRowLabels ? (
                      <div className="text-blue-text">
                        <Trans>Swap</Trans>
                      </div>
                    ) : null}
                  </span>

                  {isMarketClosed && oneRowLabels && <MarketClosedBadge poolName={poolName ?? undefined} />}

                  {oneRowLabels && <ChevronDownIcon className="inline-block size-16" />}
                </div>
              </div>
            </span>
          ) : (
            "..."
          )}
        </Button>
      }
      modalLabel={t`Market`}
      mobileModalContentPadding={false}
    >
      <MarketsList />
    </SelectorBase>
  );
}

type SortField =
  | "lastPrice"
  | "24hChange"
  | "24hVolume"
  | "longLiquidity"
  | "shortLiquidity"
  | "combinedAvailableLiquidity"
  | "combinedOpenInterest"
  | "unspecified";

function MarketsList() {
  const { networkId } = useChainId();
  const chainId = useSelector(selectChainId);
  const perpTokens = useSelector(selectAvailablePerpChartTokens);
  const swapTokens = useSelector(selectAvailableSwapChartTokens);
  const tradeType = useSelector(selectTradeboxTradeType);
  const chooseSuitableMarket = useSelector(selectTradeboxChooseSuitableMarket);
  const tokensData = useSelector(selectTokensData);

  const {
    topLevelTab: storedTopLevelTab,
    subCategoryTab: storedSubCategoryTab,
    mode: storedMode,
    setMode,
    setModeAndResetFilters,
    setSubCategoryTab,
    favoriteTokens,
    toggleFavoriteToken,
  } = useTokensFavorites("chart-token-selector");
  const mode = storedMode;

  const localizedSubCategoryLabels = useLocalizedMap(subCategoryTabLabels);

  const { listingDateByIndexToken } = useMarketsListingDates(chainId);

  const recentlyListedAddressesSet = useMemo(
    () => new Set(getRecentlyListedTokenAddresses(listingDateByIndexToken, Date.now())),
    [listingDateByIndexToken]
  );

  const tradeFlags = useSelector(selectTradeboxTradeFlags);

  const initialModeSyncRef = useRef(false);
  useEffect(() => {
    if (initialModeSyncRef.current) return;
    initialModeSyncRef.current = true;
    setMode(tradeFlags.isSwap ? "swap" : "perp");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const isSwap = mode === "swap";
  const options = isSwap ? swapTokens : perpTokens;
  const otherModeOptions = isSwap ? perpTokens : swapTokens;
  const availableChartTokenAddresses = useMemo(() => options.map((token) => token.address as Address), [options]);

  const recentlyListedCount = useMemo(() => {
    if (!options || recentlyListedAddressesSet.size === 0) return 0;
    return options.filter((t) => recentlyListedAddressesSet.has(getAddressKey(t.address))).length;
  }, [options, recentlyListedAddressesSet]);

  const hasAvailableFavorites = useMemo(() => {
    if (!options || favoriteTokens.length === 0) return false;
    return options.some((t) => favoriteTokens.includes(t.address));
  }, [options, favoriteTokens]);

  const hasTradfiMarkets = options?.some((token) => token.categories?.includes("tradfi")) ?? false;
  const excludedTabs = useMemo<TopLevelTab[]>(
    () => (isSwap ? SWAP_EXCLUDED_TOP_LEVEL_TABS : hasTradfiMarkets ? [] : ["tradfi"]),
    [isSwap, hasTradfiMarkets]
  );

  const shouldFallbackToAll =
    excludedTabs.includes(storedTopLevelTab) ||
    (storedTopLevelTab === "favorites" && !hasAvailableFavorites) ||
    (storedTopLevelTab === "recently-listed" && recentlyListedCount === 0);
  const topLevelTab = shouldFallbackToAll ? "all" : storedTopLevelTab;
  const subCategoryTab = shouldFallbackToAll ? "all" : storedSubCategoryTab;

  const populatedCryptoSubCats = useMemo(() => {
    const set = new Set<SubCategoryTab>();
    if (!options) return set;
    for (const cat of ["ai", "layer1", "layer2", "defi", "meme"] as const) {
      if (options.some((o) => o.categories?.includes(cat))) set.add(cat);
    }
    return set;
  }, [options]);

  const populatedTradfiSubCats = useMemo(() => {
    const set = new Set<SubCategoryTab>();
    if (!options) return set;
    for (const cat of ["stocks", "pre-ipo", "commodities", "indices", "fx"] as const) {
      if (options.some((o) => o.categories?.includes(cat))) set.add(cat);
    }
    return set;
  }, [options]);

  const cryptoSubCatTabs = useMemo<TabOption<SubCategoryTab>[]>(
    () =>
      cryptoSubCategoryOptions
        .filter((opt) => opt === "all" || populatedCryptoSubCats.has(opt))
        .map((opt) => ({
          value: opt,
          label: opt === "all" ? <Trans>All</Trans> : localizedSubCategoryLabels[opt],
        })),
    [populatedCryptoSubCats, localizedSubCategoryLabels]
  );

  const tradfiSubCatTabs = useMemo<TabOption<SubCategoryTab>[]>(
    () =>
      tradfiSubCategoryOptions
        .filter((opt) => opt === "all" || populatedTradfiSubCats.has(opt))
        .map((opt) => ({
          value: opt,
          label: opt === "all" ? <Trans>All</Trans> : localizedSubCategoryLabels[opt],
        })),
    [populatedTradfiSubCats, localizedSubCategoryLabels]
  );

  const dayPriceDeltaMap = use24hPriceDeltaMap(chainId, availableChartTokenAddresses);
  const dayVolumesData = use24hVolumes();
  const dayVolumes: Partial<Record<string, bigint>> | undefined = dayVolumesData?.byIndexToken;
  const indexTokenStatsMap = useSelector(selectIndexTokenStatsMap).indexMap;
  const closedIndexTokens = useSelector(selectClosedIndexTokens);

  const { isMobile } = useBreakpoints();

  const close = useSelectorClose();

  const { orderBy, direction, getSorterProps } = useSorterHandlers<SortField>(
    `chart-token-selector-${isSwap ? "spot" : "perp"}`
  );

  const [searchKeyword, setSearchKeyword] = useState("");
  const query = searchKeyword.trim();

  const currentModeSearchResults = useMemo(
    () => getSearchMatchedTokens(options, searchKeyword, isSwap),
    [isSwap, options, searchKeyword]
  );

  const otherModeSearchResults = useMemo(() => {
    if (!query || currentModeSearchResults === undefined || currentModeSearchResults.length > 0) return undefined;
    return getSearchMatchedTokens(otherModeOptions, query, !isSwap);
  }, [currentModeSearchResults, isSwap, otherModeOptions, query]);

  // Phone lists sort only by what their headers offer: 24h volume (perpetuals) and 24h change (both tabs, "top movers").
  // A sort picked in the desktop table must not apply here, because its column isn't shown.
  const isMobilePerpList = isMobile && !isSwap;
  const mobileSortFields: SortField[] | undefined = isMobile
    ? isSwap
      ? ["24hChange"]
      : ["24hVolume", "24hChange"]
    : undefined;
  const effectiveOrderBy =
    mobileSortFields && orderBy !== "unspecified" && !mobileSortFields.includes(orderBy) ? "unspecified" : orderBy;

  const sortedTokens = useFilterSortTokens({
    networkId,
    textMatchedTokens: currentModeSearchResults,
    topLevelTab,
    subCategoryTab,
    recentlyListedAddressesSet,
    favoriteTokens,
    direction,
    orderBy: effectiveOrderBy,
    tokensData,
    dayPriceDeltaMap,
    dayVolumes,
    indexTokenStatsMap,
  });

  const sortedDetails = useMemo(() => {
    if (!sortedTokens) {
      return EMPTY_ARRAY;
    }

    return sortedTokens.map((token) => {
      const wrappedAddress = getWrappedTokenAddress(token);
      return {
        token,
        tokenData: tokensData?.[wrappedAddress],
        dayPriceDelta: dayPriceDeltaMap?.[token.address],
        dayVolume: dayVolumes?.[wrappedAddress],
        openInterestLong: indexTokenStatsMap?.[wrappedAddress]?.totalOpenInterestLong,
        openInterestShort: indexTokenStatsMap?.[wrappedAddress]?.totalOpenInterestShort,
        maxLeverage: indexTokenStatsMap?.[wrappedAddress]?.maxUiAllowedLeverage,
        isClosed: closedIndexTokens[wrappedAddress] === true,
      };
    });
  }, [sortedTokens, tokensData, dayPriceDeltaMap, dayVolumes, indexTokenStatsMap, closedIndexTokens]);

  useMissedCoinsSearch({
    searchText: searchKeyword,
    isEmpty: !currentModeSearchResults?.length,
    isLoaded: Boolean(options?.length),
    place: MissedCoinsPlace.marketDropdown,
    mode,
  });

  const handleMarketSelect = useCallback(
    (tokenAddress: string, preferredTradeType?: PreferredTradeTypePickStrategy | undefined) => {
      setSearchKeyword("");
      close();

      const effectiveTradeType: TradeType = isSwap
        ? TradeType.Swap
        : tradeType === TradeType.Swap
          ? TradeType.Long
          : tradeType;

      chooseSuitableMarket(tokenAddress, preferredTradeType, effectiveTradeType);
    },
    [chooseSuitableMarket, close, isSwap, tradeType]
  );

  const rowVerticalPadding = "px-12 py-4 group-last-of-type/row:pb-8";
  const rowHorizontalPadding = cx("pr-8");
  const thClassName = cx(
    "sticky top-0 z-10 whitespace-nowrap bg-slate-900 text-left text-[11px] font-medium uppercase text-typography-secondary",
    "first-of-type:text-left",
    rowVerticalPadding,
    rowHorizontalPadding,
    "!py-10"
  );
  const favoriteThClassName = cx(thClassName, "w-0 !pr-0 text-center");
  const marketThClassName = cx(thClassName, "pl-12");

  const tdClassName = cx("text-body-small align-middle", rowVerticalPadding, rowHorizontalPadding);

  const handleKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLInputElement>) => {
      if (event.key === "Enter" && sortedTokens && sortedTokens.length > 0) {
        const token = sortedTokens[0];
        handleMarketSelect(token.address);
      }
    },
    [sortedTokens, handleMarketSelect]
  );

  const placeholder = useMemo(() => {
    if (isSwap) {
      return t`Search token`;
    }

    return t`Search market`;
  }, [isSwap]);

  // Phone list header. Each label shows the full words when they fit its column and the short ones when they don't
  // (FitHeaderLabel): small phones and long languages get "VOL. / OI" and "PRICE / 24H%".
  // The sort icon sits on the line it sorts by (volume, 24h change), so the other line can use the whole column.
  // The phone table is table-fixed: the header widths below set the columns and no row can change them, so they don't
  // jump between searches and tabs. At every width they leave room for the longest market name ("PALLADIUM/USD") on
  // one line, so each row keeps two lines. The number columns are:
  // - below 360px only as wide as their numbers and short labels;
  // - from 360px a bit wider, which fits the full change label in Japanese, Korean and Chinese;
  // - from 390px (most iPhones) wide enough for the English full labels;
  // - from 600px (tablets) joined by the liquidity column. That switch (min-[600px]:) is also written in the row cells
  //   and MarketListMobileSkeletonStructure: change them together, or the header and rows get different columns.
  const mobileThClassName =
    "sticky top-0 z-10 h-44 whitespace-nowrap bg-slate-900 p-0 align-middle text-[11px] font-medium uppercase text-typography-secondary";
  const mobileVolumeThWidthClassName = "w-[68px] min-[360px]:w-[84px] min-[390px]:w-[112px] min-[600px]:w-[144px]";
  const mobilePriceThWidthClassName = "w-[84px] min-[360px]:w-[96px] min-[390px]:w-[110px] min-[600px]:w-[112px]";
  const mobileSortedLineClassName = "flex items-center gap-4";
  const renderMobilePriceHeaderLabel = (sortIcon: React.ReactNode) => (
    <FitHeaderLabel
      full={
        <>
          <span className="text-typography-secondary">
            <Trans>PRICE</Trans>
          </span>
          <span className={mobileSortedLineClassName}>
            {t({
              message: "24H CHANGE",
              comment: "Phone and tablet market list header, under Price. Shown only when it fits the column.",
            })}
            {sortIcon}
          </span>
        </>
      }
      short={
        <>
          <span className="text-typography-secondary">
            <Trans>PRICE</Trans>
          </span>
          <span className={mobileSortedLineClassName}>
            <Trans>24H%</Trans>
            {sortIcon}
          </span>
        </>
      }
    />
  );
  const marketTypeLabel = isSwap ? t`Swap tokens` : t`perpetual markets`;
  const { shouldOfferSearchAll, shouldOfferOtherMode } = getMarketSearchEmptyStateActions({
    hasActiveFilter: topLevelTab !== "all",
    hasCurrentModeMatches: Boolean(currentModeSearchResults?.length),
    hasOtherModeMatches: Boolean(otherModeSearchResults?.length),
  });

  return (
    <>
      <div className="flex flex-col">
        <ArbitrumRecommendation />
        <div className="mb-4 flex items-center gap-12 px-12 pt-12 max-md:flex-col max-md:gap-8">
          <ModeTabs mode={mode} setMode={setMode} />
          <SearchInput
            className="w-full *:!text-body-medium"
            value={searchKeyword}
            setValue={setSearchKeyword}
            onKeyDown={handleKeyDown}
            placeholder={placeholder}
            maxLength={MAX_MARKET_SEARCH_QUERY_LENGTH}
          />
        </div>

        <ButtonRowScrollFadeContainer>
          <FavoriteTabs
            favoritesKey="chart-token-selector"
            recentlyListedCount={recentlyListedCount}
            hasAvailableFavorites={hasAvailableFavorites}
            className="px-16"
            excludedTabs={excludedTabs}
            selectedValue={topLevelTab}
          />
        </ButtonRowScrollFadeContainer>
        {topLevelTab === "crypto" && populatedCryptoSubCats.size > 0 && (
          <ButtonRowScrollFadeContainer>
            <Tabs
              options={cryptoSubCatTabs}
              selectedValue={subCategoryTab}
              onChange={setSubCategoryTab}
              type="block"
              className="bg-slate-800/50 px-16"
              tabsWrapperClassName="!w-fit"
              regularOptionClassname="!px-8 !pb-9 !pt-11 text-13"
            />
          </ButtonRowScrollFadeContainer>
        )}
        {topLevelTab === "tradfi" && populatedTradfiSubCats.size > 0 && (
          <ButtonRowScrollFadeContainer>
            <Tabs
              options={tradfiSubCatTabs}
              selectedValue={subCategoryTab}
              onChange={setSubCategoryTab}
              type="block"
              className="bg-slate-800/50 px-16"
              tabsWrapperClassName="!w-fit"
              regularOptionClassname="!px-8 !pb-9 !pt-11 text-13"
            />
          </ButtonRowScrollFadeContainer>
        )}
      </div>
      <div
        className={cx({
          "max-h-[444px] overflow-x-auto": !isMobile,
        })}
      >
        <table className={cx("text-body-small w-full border-separate border-spacing-0", { "table-fixed": isMobile })}>
          <thead>
            {/* Keyed rows: a tab switch mounts a fresh header, so each label is measured before it shows. */}
            {isMobile && isSwap ? (
              <tr key="phone-swap">
                <th className={cx(mobileThClassName, "w-44")}></th>
                <th className={cx(mobileThClassName, "pl-4 text-left")}>
                  <Trans>MARKET</Trans>
                </th>
                <th className={cx(mobileThClassName, mobilePriceThWidthClassName)}>
                  <Sorter {...getSorterProps("24hChange")} className="h-44 w-full pr-12">
                    {renderMobilePriceHeaderLabel}
                  </Sorter>
                </th>
              </tr>
            ) : isMobilePerpList ? (
              <tr key="phone-perpetuals">
                <th className={cx(mobileThClassName, "w-44")}></th>
                <th className={cx(mobileThClassName, "pl-4 text-left")}>
                  <Trans>MARKET</Trans>
                </th>
                <th className={cx(mobileThClassName, mobileVolumeThWidthClassName)}>
                  <Sorter {...getSorterProps("24hVolume")} className="h-44 w-full pr-8">
                    {(sortIcon) => (
                      <FitHeaderLabel
                        full={
                          <>
                            <span className={mobileSortedLineClassName}>
                              {t({
                                message: "24H VOLUME",
                                comment:
                                  "Phone and tablet market list header, over Open interest. Shown only when it fits the column.",
                              })}
                              {sortIcon}
                            </span>
                            <span className="text-typography-secondary">
                              <Trans>OPEN INTEREST</Trans>
                            </span>
                          </>
                        }
                        short={
                          <>
                            <span className={mobileSortedLineClassName}>
                              <Trans>VOL.</Trans>
                              {sortIcon}
                            </span>
                            <span className="text-typography-secondary">
                              {t({
                                message: "OI",
                                comment: "Phone and tablet market list header: short for open interest",
                              })}
                            </span>
                          </>
                        }
                      />
                    )}
                  </Sorter>
                </th>
                <th className={cx(mobileThClassName, "hidden w-[120px] pr-8 min-[600px]:table-cell")}>
                  <span className="flex flex-col items-end">
                    <span>
                      <Trans>AVAIL. LIQ.</Trans>
                    </span>
                    <span>
                      {t({
                        message: "LONG / SHORT",
                        comment: "Tablet market list header, under Avail. liq.: liquidity for long and short positions",
                      })}
                    </span>
                  </span>
                </th>
                <th className={cx(mobileThClassName, mobilePriceThWidthClassName)}>
                  <Sorter {...getSorterProps("24hChange")} className="h-44 w-full pr-12">
                    {renderMobilePriceHeaderLabel}
                  </Sorter>
                </th>
              </tr>
            ) : (
              <tr key="desktop">
                <th className={favoriteThClassName} colSpan={1}></th>
                <th className={cx(marketThClassName, "min-w-[28ch]")} colSpan={1}>
                  <Trans>MARKET</Trans>
                </th>
                {isSwap ? (
                  <>
                    <th className={thClassName}>
                      <Sorter {...getSorterProps("lastPrice")}>
                        <Trans>LAST PRICE</Trans>
                      </Sorter>
                    </th>
                    <th className={thClassName}>
                      <Sorter {...getSorterProps("24hChange")}>
                        <Trans>24H%</Trans>
                      </Sorter>
                    </th>
                  </>
                ) : (
                  <>
                    <th className={thClassName}>
                      <Sorter {...getSorterProps("lastPrice")}>
                        <Trans>LAST PRICE</Trans>
                      </Sorter>
                    </th>
                    <th className={thClassName}>
                      <Sorter {...getSorterProps("24hChange")}>
                        <Trans>24H%</Trans>
                      </Sorter>
                    </th>
                    <th className={thClassName}>
                      <Sorter {...getSorterProps("24hVolume")}>
                        <Trans>24H VOL.</Trans>
                      </Sorter>
                    </th>
                    <th className={thClassName} colSpan={2}>
                      <Sorter {...getSorterProps("combinedOpenInterest")}>
                        <Trans>OPEN INTEREST</Trans>
                      </Sorter>
                    </th>
                    <th className={thClassName} colSpan={2}>
                      <Sorter {...getSorterProps("combinedAvailableLiquidity")}>
                        <Trans>AVAILABLE LIQUIDITY</Trans>
                      </Sorter>
                    </th>
                  </>
                )}
              </tr>
            )}
          </thead>

          <tbody>
            {sortedDetails?.map(
              ({
                token,
                tokenData,
                dayPriceDelta,
                dayVolume,
                openInterestLong,
                openInterestShort,
                maxLeverage,
                isClosed,
              }) => (
                <MarketListItem
                  key={token.address}
                  token={token}
                  tokenData={tokenData}
                  dayPriceDelta={dayPriceDelta}
                  dayVolume={dayVolume}
                  openInterestLong={openInterestLong}
                  openInterestShort={openInterestShort}
                  maxLeverage={maxLeverage}
                  isClosed={isClosed}
                  isSwap={isSwap}
                  isMobile={isMobile}
                  isFavorite={favoriteTokens?.includes(token.address)}
                  onFavorite={toggleFavoriteToken}
                  rowVerticalPadding={rowVerticalPadding}
                  rowHorizontalPadding={rowHorizontalPadding}
                  tdClassName={tdClassName}
                  onMarketSelect={handleMarketSelect}
                  listingDate={listingDateByIndexToken[token.address]}
                />
              )
            )}
            {isMobile && !options.length && <MarketListMobileSkeleton count={10} isSwap={isSwap} />}
          </tbody>
        </table>
        {options && options.length > 0 && !sortedTokens?.length && (
          <EmptyTableContent
            isLoading={false}
            isEmpty={true}
            emptyText={
              query ? (
                <div className="flex w-full flex-col items-center gap-12 px-16">
                  <span className="w-full min-w-0 text-center text-12 text-typography-secondary [overflow-wrap:anywhere]">
                    {shouldOfferSearchAll ? (
                      <Trans>No results with the selected filters</Trans>
                    ) : (
                      <Trans>
                        No {marketTypeLabel} match "{query}"
                      </Trans>
                    )}
                  </span>
                  {shouldOfferSearchAll && (
                    <Button type="button" variant="secondary" onClick={() => setModeAndResetFilters(mode)}>
                      <Trans>Search in all {marketTypeLabel}</Trans>
                      <SearchIconComponent className="size-16" />
                    </Button>
                  )}
                  {shouldOfferOtherMode && (
                    <>
                      <span className="text-12 text-typography-secondary">
                        {isSwap ? (
                          <Trans>Results are available in Perpetuals</Trans>
                        ) : (
                          <Trans>Results are available in Swap</Trans>
                        )}
                      </span>
                      <Button
                        type="button"
                        variant="secondary"
                        onClick={() => setModeAndResetFilters(isSwap ? "perp" : "swap")}
                      >
                        {isSwap ? <Trans>View results in Perpetuals</Trans> : <Trans>View results in Swap</Trans>}
                        <SearchIconComponent className="size-16" />
                      </Button>
                    </>
                  )}
                </div>
              ) : (
                <Trans>No markets matched</Trans>
              )
            }
          />
        )}
      </div>
    </>
  );
}

function useFilterSortTokens({
  networkId,
  textMatchedTokens,
  topLevelTab,
  subCategoryTab,
  recentlyListedAddressesSet,
  favoriteTokens,
  direction,
  orderBy,
  tokensData,
  dayPriceDeltaMap,
  dayVolumes,
  indexTokenStatsMap,
}: {
  networkId: NetworkId;
  textMatchedTokens: Token[] | undefined;
  topLevelTab: TopLevelTab;
  subCategoryTab: SubCategoryTab;
  recentlyListedAddressesSet: Set<string>;
  favoriteTokens: string[];
  direction: SortDirection;
  orderBy: SortField;
  tokensData: TokensData | undefined;
  dayPriceDeltaMap: PriceDeltaMap | undefined;
  dayVolumes: Partial<Record<string, bigint>> | undefined;
  indexTokenStatsMap: Partial<IndexTokensStats> | undefined;
}) {
  const filteredTokens: Token[] | undefined = useMemo(() => {
    if (!textMatchedTokens) return undefined;

    const afterTopLevel = applyTopLevelFilter(textMatchedTokens, {
      topLevelTab,
      favoriteAddresses: favoriteTokens,
      recentlyListedAddresses: recentlyListedAddressesSet,
    });

    return applySubCategoryFilter(afterTopLevel, { topLevelTab, subCategoryTab });
  }, [textMatchedTokens, topLevelTab, subCategoryTab, favoriteTokens, recentlyListedAddressesSet]);

  const getMaxLongShortLiquidityPool = useSelector(selectTradeboxGetMaxLongShortLiquidityPool);

  const sortedTokens = useMemo(() => {
    const [favorites, nonFavorites] = partition(filteredTokens, (token) => favoriteTokens.includes(token.address));

    const sorter = tokenSortingComparatorBuilder({
      networkId,
      orderBy,
      direction,
      tokensData,
      dayPriceDeltaMap,
      dayVolumes,
      indexTokenStatsMap,
      getMaxLongShortLiquidityPool,
    });

    const sortedFavorites = favorites.slice().sort(sorter);

    const sortedNonFavorites = nonFavorites.slice().sort(sorter);

    return [...sortedFavorites, ...sortedNonFavorites];
  }, [
    filteredTokens,
    networkId,
    orderBy,
    direction,
    tokensData,
    dayPriceDeltaMap,
    dayVolumes,
    indexTokenStatsMap,
    getMaxLongShortLiquidityPool,
    favoriteTokens,
  ]);

  return sortedTokens;
}

const MarketLabel = ({ token, wrapAtSlash }: { token: Token; wrapAtSlash?: boolean }) => {
  const baseName = getMarketBaseName({ indexToken: token, isSpotOnly: false });

  if (wrapAtSlash) {
    // Phone rows: a long name may go to a second line only before the "/", never inside "WTIOIL" or "/USD".
    return (
      <span className="text-typography-secondary">
        <span className="whitespace-nowrap text-typography-primary">{baseName}</span>
        <wbr />
        <span className="whitespace-nowrap">{t`/USD`}</span>
      </span>
    );
  }

  return (
    <span className="text-typography-secondary">
      <span className="text-typography-primary">{baseName}</span>
      {t`/USD`}
    </span>
  );
};

function MarketListItem({
  token,
  tokenData,
  dayPriceDelta,
  dayVolume,
  openInterestLong,
  openInterestShort,
  maxLeverage,
  isClosed,
  isSwap,
  isMobile,
  isFavorite,
  onFavorite,
  rowVerticalPadding,
  rowHorizontalPadding,
  tdClassName,
  onMarketSelect,
  listingDate,
}: {
  token: Token;
  tokenData: TokenData | undefined;
  dayPriceDelta: PriceDelta | undefined;
  dayVolume: bigint | undefined;
  openInterestLong: bigint | undefined;
  openInterestShort: bigint | undefined;
  maxLeverage: number | undefined;
  isClosed: boolean;
  isSwap: boolean;
  isMobile: boolean;
  isFavorite?: boolean;
  onFavorite: (address: string) => void;
  rowVerticalPadding: string;
  rowHorizontalPadding: string;
  tdClassName: string;
  onMarketSelect: (address: string, preferredTradeType?: PreferredTradeTypePickStrategy | undefined) => void;
  listingDate?: number;
}) {
  const getMaxLongShortLiquidityPool = useSelector(selectTradeboxGetMaxLongShortLiquidityPool);

  const { maxLongLiquidityPool, maxShortLiquidityPool } = getMaxLongShortLiquidityPool(token);

  const handleFavoriteClick = useCallback(
    (e: React.MouseEvent) => {
      e.stopPropagation();
      onFavorite(token.address);
    },
    [onFavorite, token.address]
  );

  const handleSelectLargePosition = useCallback(
    (e: React.MouseEvent) => {
      e.stopPropagation();
      onMarketSelect(token.address, "largestPosition");
    },
    [onMarketSelect, token.address]
  );

  const handleSelectLong = useCallback(
    (e: React.MouseEvent<HTMLTableCellElement>) => {
      e.stopPropagation();
      onMarketSelect(token.address, TradeType.Long);
    },
    [onMarketSelect, token.address]
  );

  const handleSelectShort = useCallback(
    (e: React.MouseEvent<HTMLTableCellElement>) => {
      e.stopPropagation();
      onMarketSelect(token.address, TradeType.Short);
    },
    [onMarketSelect, token.address]
  );

  const dayPriceDeltaComponent = useMemo(() => {
    return (
      <div
        className={cx("numbers", {
          positive: dayPriceDelta?.deltaPercentage && dayPriceDelta?.deltaPercentage > 0,
          negative: dayPriceDelta?.deltaPercentage && dayPriceDelta?.deltaPercentage < 0,
        })}
      >
        {dayPriceDelta?.deltaPercentageStr || "-"}
      </div>
    );
  }, [dayPriceDelta]);
  const isRecentlyListed = isMarketRecentlyListed(listingDate, Date.now());

  // Phone swap row: the same sizes as the phone perpetuals row (56px row, 44px star area, price over 24h%),
  // so the list doesn't jump when switching tabs. The whole row picks the token; the star only toggles the favourite.
  // In both phone rows each cell has the handler, not the row: Android gives a tap to the innermost clickable element
  // under the finger, so with a handler on the row the star would also catch taps on the icon next to it.
  if (isSwap && isMobile) {
    return (
      <tr className="group/row cursor-pointer gmx-hover:bg-fill-surfaceHover">
        <td className="w-44 p-0 align-top">
          <button
            type="button"
            className="flex h-56 w-44 items-center pl-12 text-typography-secondary"
            aria-label={t`Favourite`}
            aria-pressed={Boolean(isFavorite)}
            onClick={handleFavoriteClick}
          >
            <span className="flex size-32 items-center justify-center">
              <FavoriteStar isFavorite={isFavorite} />
            </span>
          </button>
        </td>
        <td className="py-8 pl-4 pr-8 align-top" onClick={handleSelectLargePosition}>
          <div className="flex items-start gap-6">
            <TokenIcon className="ChartToken-list-icon shrink-0" symbol={token.symbol} displaySize={16} />
            <span className="min-w-0 font-medium">
              {token.name} <span className="text-typography-secondary">{token.symbol}</span>
            </span>
            {isRecentlyListed && <RecentlyListedBadge />}
          </div>
        </td>
        <td className="py-8 pr-12 text-right align-top" onClick={handleSelectLargePosition}>
          <div className="flex flex-col items-end gap-4">
            <span className="numbers">
              {tokenData ? (
                <UsdPriceValue price={getMidPrice(tokenData.prices)} visualMultiplier={tokenData.visualMultiplier} />
              ) : (
                "-"
              )}
            </span>
            {dayPriceDeltaComponent}
          </div>
        </td>
      </tr>
    );
  }

  if (isSwap) {
    return (
      <tr key={token.symbol} className="group/row cursor-pointer hover:bg-fill-surfaceHover">
        <td className={cx("pl-12 pr-0 text-center text-typography-secondary", rowVerticalPadding)}>
          <Button
            variant="ghost"
            className="!h-20 !min-h-32 !w-32 !p-0"
            aria-label={t`Favourite`}
            aria-pressed={Boolean(isFavorite)}
            onClick={handleFavoriteClick}
          >
            <RecentlyListedFavoriteSlot isRecentlyListed={isRecentlyListed} isFavorite={isFavorite} />
          </Button>
        </td>
        <td
          className={cx("text-body-medium w-full", rowVerticalPadding, rowHorizontalPadding)}
          onClick={handleSelectLargePosition}
        >
          <span className="flex items-center gap-4">
            <TokenIcon className="ChartToken-list-icon -my-5 mr-6" symbol={token.symbol} displaySize={16} />
            <span>{token.name}</span>
            <span className="font-medium text-typography-secondary">{token.symbol}</span>
          </span>
        </td>
        <td className={tdClassName}>
          <div className="flex flex-col gap-4">
            <span className="numbers">
              {tokenData ? (
                <UsdPriceValue price={getMidPrice(tokenData.prices)} visualMultiplier={tokenData.visualMultiplier} />
              ) : (
                "-"
              )}
            </span>
          </div>
        </td>
        <td className={tdClassName}>{dayPriceDeltaComponent}</td>
      </tr>
    );
  }

  if (isMobile) {
    const openInterest =
      openInterestLong === undefined && openInterestShort === undefined
        ? undefined
        : (openInterestLong ?? 0n) + (openInterestShort ?? 0n);

    return (
      <tr className="group/row cursor-pointer gmx-hover:bg-fill-surfaceHover">
        <td className="w-44 p-0 align-top">
          <button
            type="button"
            className="flex h-56 w-44 items-center pl-12 text-typography-secondary"
            aria-label={t`Favourite`}
            aria-pressed={Boolean(isFavorite)}
            onClick={handleFavoriteClick}
          >
            <span className="flex size-32 items-center justify-center">
              <FavoriteStar isFavorite={isFavorite} />
            </span>
          </button>
        </td>
        <td className="p-0 align-top">
          {/* The leverage pill or closed sign starts under the icon, like on the position and order cards.
              Touch has no hover, so "New" sits next to the pill instead of in the star spot.
              Each line has its own handler, so the closed sign doesn't catch taps on the name. Together they fill the
              cell: a gap would give taps near the edge of the row to the next market.
              The second line never wraps, so every row keeps two lines: the longest pair ("Geschlossen" and "Neu") runs
              a few pixels into the empty left side of the volume column. */}
          <div className="flex items-start gap-6 pb-2 pl-4 pt-8" onClick={handleSelectLargePosition}>
            <TokenIcon className="ChartToken-list-icon shrink-0" symbol={token.symbol} displaySize={16} />
            <span className="min-w-0 font-medium">
              <MarketLabel token={token} wrapAtSlash />
            </span>
          </div>
          <div className="flex items-center gap-6 whitespace-nowrap pb-8 pl-4 pt-2" onClick={handleSelectLargePosition}>
            {isClosed ? (
              <MarketClosedBadge />
            ) : (
              <span className="rounded-full bg-slate-700 px-6 py-[1.5px] text-12 font-medium leading-[1.25] text-typography-secondary numbers">
                {maxLeverage ? `${maxLeverage}x` : "-"}
              </span>
            )}
            {isRecentlyListed && <RecentlyListedBadge />}
          </div>
        </td>
        <td className="py-8 pr-8 text-right align-top numbers" onClick={handleSelectLargePosition}>
          <div className="flex flex-col items-end gap-4">
            <span>{dayVolume ? <AmountHumanValue amount={dayVolume} decimals={USD_DECIMALS} showDollar /> : "-"}</span>
            <span className="text-typography-secondary">
              {openInterest !== undefined ? (
                <AmountHumanValue amount={openInterest} decimals={USD_DECIMALS} showDollar />
              ) : (
                "-"
              )}
            </span>
          </div>
        </td>
        <td
          className="hidden py-8 pr-8 text-right align-top numbers min-[600px]:table-cell"
          onClick={handleSelectLargePosition}
        >
          <div className="flex flex-col items-end gap-4">
            <span className="inline-flex items-center gap-4">
              <LongIcon width={12} className="opacity-70" />
              {maxLongLiquidityPool ? (
                <AmountHumanValue amount={maxLongLiquidityPool.maxLongLiquidity} decimals={USD_DECIMALS} showDollar />
              ) : (
                "-"
              )}
            </span>
            <span className="inline-flex items-center gap-4 text-typography-secondary">
              <ShortIcon width={12} className="opacity-70" />
              {maxShortLiquidityPool ? (
                <AmountHumanValue amount={maxShortLiquidityPool.maxShortLiquidity} decimals={USD_DECIMALS} showDollar />
              ) : (
                "-"
              )}
            </span>
          </div>
        </td>
        <td className="py-8 pr-12 text-right align-top" onClick={handleSelectLargePosition}>
          <div className="flex flex-col items-end gap-4">
            <span className="numbers">
              {tokenData ? (
                <UsdPriceValue price={getMidPrice(tokenData.prices)} visualMultiplier={tokenData.visualMultiplier} />
              ) : (
                "-"
              )}
            </span>
            {dayPriceDeltaComponent}
          </div>
        </td>
      </tr>
    );
  }

  return (
    <tr
      key={token.symbol}
      className="group/row cursor-pointer hover:bg-fill-surfaceHover"
      onClick={handleSelectLargePosition}
    >
      <td className={cx("w-0 px-12 pr-0 text-center text-typography-secondary", rowVerticalPadding)}>
        <Button
          variant="ghost"
          className="!h-32 !min-h-32 !w-32 !p-0"
          aria-label={t`Favourite`}
          aria-pressed={Boolean(isFavorite)}
          onClick={handleFavoriteClick}
        >
          <RecentlyListedFavoriteSlot isRecentlyListed={isRecentlyListed} isFavorite={isFavorite} />
        </Button>
      </td>
      <td className={cx("pl-12 text-[13px]", rowVerticalPadding, rowHorizontalPadding)}>
        <div className="flex flex-wrap items-center gap-x-6 gap-y-4">
          <span className="flex items-center">
            <TokenIcon className="ChartToken-list-icon mr-6" symbol={token.symbol} displaySize={16} />
            <span className="font-medium leading-1">
              <MarketLabel token={token} />
            </span>
          </span>
          <span className="rounded-full bg-slate-700 px-6 py-[1.5px] text-12 font-medium leading-[1.25] text-typography-secondary numbers">
            {maxLeverage ? `${maxLeverage}x` : "-"}
          </span>
          {isClosed && <MarketClosedBadge />}
        </div>
      </td>

      <td className={tdClassName}>
        <div className="flex flex-col gap-4">
          <span className="numbers">
            {tokenData ? (
              <UsdPriceValue price={getMidPrice(tokenData.prices)} visualMultiplier={tokenData.visualMultiplier} />
            ) : (
              "-"
            )}
          </span>
        </div>
      </td>
      <td className={tdClassName}>{dayPriceDeltaComponent}</td>
      <td className={cx(tdClassName, "numbers")}>
        {dayVolume ? <AmountHumanValue amount={dayVolume} decimals={USD_DECIMALS} showDollar /> : "-"}
      </td>
      <td className={cx(tdClassName, "pr-4 numbers")}>
        <span className="inline-flex items-center gap-6">
          <LongIcon width={12} className="relative top-1 mb-2 opacity-70" />
          <AmountHumanValue amount={openInterestLong ?? 0n} decimals={USD_DECIMALS} showDollar />
        </span>
      </td>
      <td className={cx(tdClassName, "pl-4 numbers")}>
        <span className="inline-flex items-center gap-6">
          <ShortIcon width={12} className="relative top-1 mb-2 opacity-70" />
          <AmountHumanValue amount={openInterestShort ?? 0n} decimals={USD_DECIMALS} showDollar />
        </span>
      </td>
      <td className={cx(tdClassName, "group pr-4 numbers hover:bg-slate-800")} onClick={handleSelectLong}>
        <div className="inline-flex items-center justify-end gap-6">
          <LongIcon width={12} className="relative top-1 mb-2 opacity-70" />
          <AmountHumanValue amount={maxLongLiquidityPool?.maxLongLiquidity} decimals={USD_DECIMALS} showDollar />
        </div>
      </td>
      <td className={cx(tdClassName, "group pl-4 numbers hover:bg-slate-800")} onClick={handleSelectShort}>
        <div className="inline-flex items-center justify-end gap-6">
          <ShortIcon width={12} className="relative top-1 mb-2 opacity-70" />
          <AmountHumanValue amount={maxShortLiquidityPool?.maxShortLiquidity} decimals={USD_DECIMALS} showDollar />
        </div>
      </td>
    </tr>
  );
}

// Two-line header label for the phone and tablet list: the full words when every line fits the column, else the short
// ones. Only the short label sizes the cell; the full one sits on top of it, out of the flow, so it never widens the
// column. Both stay laid out (one invisible), so a resize or a language switch re-measures the full one.
function FitHeaderLabel({ full, short }: { full: React.ReactNode; short: React.ReactNode }) {
  const fullRef = useRef<HTMLSpanElement>(null);
  const [fits, setFits] = useState(true);

  useLayoutEffect(() => {
    const element = fullRef.current;

    if (!element) {
      return;
    }

    const lines = Array.from(element.children) as HTMLElement[];
    // Fractional widths: rounded ones can pass a line that is a fraction of a pixel too wide (it would show clipped)
    // or fail one that fits.
    const update = () => {
      const available = element.getBoundingClientRect().width;
      setFits(lines.every((line) => line.getBoundingClientRect().width <= available + 0.01));
    };

    update();

    if (typeof ResizeObserver === "undefined") {
      return;
    }

    const resizeObserver = new ResizeObserver(update);

    resizeObserver.observe(element);
    lines.forEach((line) => resizeObserver.observe(line));

    return () => resizeObserver.disconnect();
  }, []);

  return (
    <span className="relative min-w-0 flex-1">
      <span className={cx("flex flex-col items-end", { invisible: fits })}>{short}</span>
      <span
        ref={fullRef}
        className={cx("absolute inset-0 flex flex-col items-end overflow-hidden", { invisible: !fits })}
      >
        {full}
      </span>
    </span>
  );
}

function tokenSortingComparatorBuilder({
  networkId,
  orderBy,
  direction,
  tokensData,
  dayPriceDeltaMap,
  dayVolumes,
  indexTokenStatsMap,
  getMaxLongShortLiquidityPool,
}: {
  networkId: NetworkId;
  orderBy: SortField;
  direction: SortDirection;
  tokensData: TokensData | undefined;
  dayPriceDeltaMap: PriceDeltaMap | undefined;
  dayVolumes: Partial<Record<string, bigint>> | undefined;
  indexTokenStatsMap: Partial<IndexTokensStats> | undefined;
  getMaxLongShortLiquidityPool: (token: Token) => {
    maxLongLiquidityPool: TokenOption;
    maxShortLiquidityPool: TokenOption;
  };
}) {
  const directionMultiplier = direction === "asc" ? 1 : -1;

  return (a: Token, b: Token) => {
    const aAddress = getWrappedTokenAddress(a);
    const bAddress = getWrappedTokenAddress(b);

    if (orderBy === "unspecified" || direction === "unspecified") {
      const promoted = PROMOTED_TOKENS_ORDER[networkId];
      if (promoted) {
        const aIdx = promoted.indexOf(a.address);
        const bIdx = promoted.indexOf(b.address);
        if (aIdx !== -1 && bIdx !== -1) return aIdx - bIdx;
        if (aIdx !== -1) return -1;
        if (bIdx !== -1) return 1;
      }
      return 0;
    }

    if (orderBy === "24hVolume") {
      const aVolume = dayVolumes?.[aAddress] || 0n;
      const bVolume = dayVolumes?.[bAddress] || 0n;
      return aVolume > bVolume ? directionMultiplier : -directionMultiplier;
    }

    if (orderBy === "lastPrice") {
      const aVisualMultiplier = BigInt(a.visualMultiplier ?? 1);
      const bVisualMultiplier = BigInt(b.visualMultiplier ?? 1);

      let aMidPrice = tokensData?.[aAddress]?.prices ? getMidPrice(tokensData[aAddress].prices) : 0n;
      aMidPrice *= aVisualMultiplier;
      let bMidPrice = tokensData?.[bAddress]?.prices ? getMidPrice(tokensData[bAddress].prices) : 0n;
      bMidPrice *= bVisualMultiplier;

      return aMidPrice > bMidPrice ? directionMultiplier : -directionMultiplier;
    }

    if (orderBy === "24hChange") {
      // Price delta map uses native addresses
      const aChange = dayPriceDeltaMap?.[a.address]?.deltaPercentage || 0;
      const bChange = dayPriceDeltaMap?.[b.address]?.deltaPercentage || 0;
      return aChange > bChange ? directionMultiplier : -directionMultiplier;
    }

    if (orderBy === "combinedAvailableLiquidity") {
      const { maxLongLiquidityPool: aLongLiq, maxShortLiquidityPool: aShortLiq } = getMaxLongShortLiquidityPool(a);
      const { maxLongLiquidityPool: bLongLiq, maxShortLiquidityPool: bShortLiq } = getMaxLongShortLiquidityPool(b);

      const aTotalLiq = aLongLiq.maxLongLiquidity + aShortLiq.maxShortLiquidity;
      const bTotalLiq = bLongLiq.maxLongLiquidity + bShortLiq.maxShortLiquidity;
      return aTotalLiq > bTotalLiq ? directionMultiplier : -directionMultiplier;
    }

    if (orderBy === "combinedOpenInterest") {
      const aOI =
        (indexTokenStatsMap?.[aAddress]?.totalOpenInterestLong || 0n) +
        (indexTokenStatsMap?.[aAddress]?.totalOpenInterestShort || 0n);
      const bOI =
        (indexTokenStatsMap?.[bAddress]?.totalOpenInterestLong || 0n) +
        (indexTokenStatsMap?.[bAddress]?.totalOpenInterestShort || 0n);
      return aOI > bOI ? directionMultiplier : -directionMultiplier;
    }

    return 0;
  };
}
