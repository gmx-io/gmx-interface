import { Trans, t } from "@lingui/macro";
import cx from "classnames";
import partition from "lodash/partition";
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useLatest } from "react-use";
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
import { getMarketSearchKeys } from "lib/keyboardShortcuts";
import { EMPTY_ARRAY } from "lib/objects";
import { searchBy } from "lib/searchBy";
import { useBreakpoints } from "lib/useBreakpoints";
import { sendKeyboardShortcutEvent } from "lib/userAnalytics";
import { getTokenVisualMultiplier } from "sdk/configs/tokens";
import { getAddressKey } from "sdk/utils/address";

import Button from "components/Button/Button";
import { EmptyTableContent } from "components/EmptyTableContent/EmptyTableContent";
import { FavoriteTabs } from "components/FavoriteTabs/FavoriteTabs";
import { RecentlyListedFavoriteSlot } from "components/FavoriteTabs/RecentlyListedFavoriteSlot";
import { KeyCap } from "components/KeyCap/KeyCap";
import { MarketClosedBadge } from "components/MarketClosedBadge/MarketClosedBadge";
import { isComposingKey } from "components/Modal/useModalKeyboard";
import { AmountHumanValue } from "components/NumericValue/AmountHumanValue";
import { UsdPriceValue } from "components/NumericValue/UsdPriceValue";
import SearchInput from "components/SearchInput/SearchInput";
import { Sorter, useSorterHandlers } from "components/Sorter/Sorter";
import { ButtonRowScrollFadeContainer } from "components/TableScrollFade/TableScrollFade";
import Tabs from "components/Tabs/Tabs";
import type { Option as TabOption } from "components/Tabs/types";
import TokenIcon from "components/TokenIcon/TokenIcon";
import { useHasFinePointer } from "components/TradeShortcuts/useHasFinePointer";
import { useTradeShortcuts } from "components/TradeShortcuts/useTradeShortcuts";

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

  const { isMobile, isTablet } = useBreakpoints();
  const shouldUsePerpPanelWidth = !isSwap || mode === "perp";

  const handleRef = useRef<HTMLElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const keyboardPickRef = useRef<KeyboardPickControl>({ openWithPick: false });

  const openMarketSearch = useCallback(() => {
    if (searchInputRef.current) {
      keyboardPickRef.current.showPick?.();
      searchInputRef.current.focus();
      return;
    }

    if (!handleRef.current) return;

    keyboardPickRef.current.openWithPick = true;
    handleRef.current.scrollIntoView({ block: "center" });
    handleRef.current.click();
  }, []);

  useTradeShortcuts({ OpenMarketSearch: isTablet ? undefined : openMarketSearch });

  return (
    <SelectorBase
      handleRef={handleRef}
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
                <div className="rounded-4 bg-blue-300 bg-opacity-[20%] px-7 py-4 text-blue-300">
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
                      <div className="text-blue-300">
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
      <MarketsList searchInputRef={searchInputRef} keyboardPickRef={keyboardPickRef} />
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

// 1 px blue-300 line around the row, radius 8, no fill, so it never looks like the grey mouse hover.
const KEYBOARD_PICK_ROW_CLASSNAME = cx(
  "[&>td]:shadow-[inset_0_1px_0_var(--color-blue-300),inset_0_-1px_0_var(--color-blue-300)]",
  "[&>td:first-child]:rounded-l-8 [&>td:first-child]:shadow-[inset_1px_0_0_var(--color-blue-300),inset_0_1px_0_var(--color-blue-300),inset_0_-1px_0_var(--color-blue-300)]",
  "[&>td:last-child]:rounded-r-8 [&>td:last-child]:shadow-[inset_-1px_0_0_var(--color-blue-300),inset_0_1px_0_var(--color-blue-300),inset_0_-1px_0_var(--color-blue-300)]"
);

// The keyboard pick shows only once keys are used: right away after ⌘+K / Ctrl+K, after a click open only when the
// trader types or presses ↑ ↓. The list mounts on every open, so the pick starts hidden again after a close.
type KeyboardPickControl = { openWithPick: boolean; showPick?: () => void };

function MarketsList({
  searchInputRef,
  keyboardPickRef,
}: {
  searchInputRef: React.RefObject<HTMLInputElement>;
  keyboardPickRef: React.MutableRefObject<KeyboardPickControl>;
}) {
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

  const { isMobile, isSmallMobile, isTablet } = useBreakpoints();
  const hasFinePointer = useHasFinePointer();
  const canShowKeyboardPick = !isTablet && hasFinePointer;

  const [isKeyboardPickShown, setIsKeyboardPickShown] = useState(() => keyboardPickRef.current.openWithPick);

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

  const sortedTokens = useFilterSortTokens({
    networkId,
    textMatchedTokens: currentModeSearchResults,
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

  const rowVerticalPadding = cx("px-12 py-4", {
    "group-last-of-type/row:pb-8": !isMobile,
  });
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

  const tdClassName = cx(
    "text-body-small",
    isMobile ? "align-top" : "align-middle",
    rowVerticalPadding,
    rowHorizontalPadding
  );

  const listRef = useRef<HTMLDivElement>(null);
  const tableBodyRef = useRef<HTMLTableSectionElement>(null);
  const listKey = [query, mode, topLevelTab, subCategoryTab, orderBy, direction].join();
  const [highlighted, setHighlighted] = useState<{ listKey: string; address?: string }>({ listKey });
  if (highlighted.listKey !== listKey) {
    setHighlighted({ listKey });
  }

  const highlightedIndex = Math.max(
    0,
    sortedTokens.findIndex((token) => token.address === highlighted.address)
  );
  const highlightedAddress =
    canShowKeyboardPick && isKeyboardPickShown ? sortedTokens[highlightedIndex]?.address : undefined;
  const latestHighlightedIndex = useLatest(highlightedIndex);

  useEffect(() => {
    const keyboardPick = keyboardPickRef.current;
    keyboardPick.openWithPick = false;
    // ⌘+K / Ctrl+K while the list is open: show the pick and bring its row into view.
    keyboardPick.showPick = () => {
      setIsKeyboardPickShown(true);
      tableBodyRef.current?.rows[latestHighlightedIndex.current]?.scrollIntoView({ block: "nearest" });
    };

    return () => {
      keyboardPick.showPick = undefined;
    };
  }, [keyboardPickRef, latestHighlightedIndex]);

  useLayoutEffect(
    function scrollNewListToTop() {
      if (!isTablet && listRef.current) listRef.current.scrollTop = 0;
    },
    [isTablet, listKey]
  );

  const handleKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLInputElement>) => {
      if (event.key !== "Enter" || event.repeat || isComposingKey(event.nativeEvent)) return;

      // With no pick shown yet, the first Enter only shows it, like ↓ does, so Enter never opens a row that was never shown.
      if (canShowKeyboardPick && !isKeyboardPickShown) {
        if (sortedTokens.length > 0) {
          setIsKeyboardPickShown(true);
          tableBodyRef.current?.rows[highlightedIndex]?.scrollIntoView({ block: "nearest" });
        }
        return;
      }

      if (highlightedAddress) {
        handleMarketSelect(highlightedAddress, "largestPosition");
        sendKeyboardShortcutEvent("OpenHighlightedMarket");
      } else if (sortedTokens.length > 0) {
        handleMarketSelect(sortedTokens[0].address);
      }
    },
    [canShowKeyboardPick, isKeyboardPickShown, sortedTokens, highlightedIndex, handleMarketSelect, highlightedAddress]
  );

  const handleArrowKeyDown = useCallback(
    (event: React.KeyboardEvent) => {
      const isDown = event.key === "ArrowDown";
      if (!canShowKeyboardPick || (!isDown && event.key !== "ArrowUp") || isComposingKey(event.nativeEvent)) return;

      event.preventDefault();

      if (!isKeyboardPickShown) {
        setIsKeyboardPickShown(true);
        tableBodyRef.current?.rows[highlightedIndex]?.scrollIntoView({ block: "nearest" });
        return;
      }

      const nextIndex = highlightedIndex + (isDown ? 1 : -1);
      const nextToken = sortedTokens[nextIndex];
      if (!nextToken) return;

      setHighlighted({ listKey, address: nextToken.address });
      tableBodyRef.current?.rows[nextIndex]?.scrollIntoView({ block: "nearest" });

      if (!event.repeat) sendKeyboardShortcutEvent(isDown ? "NextMarket" : "PreviousMarket");
    },
    [canShowKeyboardPick, highlightedIndex, isKeyboardPickShown, listKey, sortedTokens]
  );

  const handleSearchKeywordChange = useCallback((value: string) => {
    setSearchKeyword(value);
    if (value) setIsKeyboardPickShown(true);
  }, []);

  const keepSearchFocused = useCallback(
    (event: React.MouseEvent) => {
      if (!isTablet && event.target !== searchInputRef.current) event.preventDefault();
    },
    [isTablet, searchInputRef]
  );

  const placeholder = useMemo(() => {
    if (isSwap) {
      return t`Search token`;
    }

    return t`Search market`;
  }, [isSwap]);

  const availableLiquidityLabel = isMobile ? (isSmallMobile ? t`LIQ.` : t`AVAIL. LIQ.`) : t`AVAILABLE LIQUIDITY`;
  const marketTypeLabel = isSwap ? t`Swap tokens` : t`perpetual markets`;
  const { shouldOfferSearchAll, shouldOfferOtherMode } = getMarketSearchEmptyStateActions({
    hasActiveFilter: topLevelTab !== "all",
    hasCurrentModeMatches: Boolean(currentModeSearchResults?.length),
    hasOtherModeMatches: Boolean(otherModeSearchResults?.length),
  });

  return (
    <div className="contents" onKeyDown={handleArrowKeyDown} onMouseDown={keepSearchFocused}>
      <div className="flex flex-col">
        <ArbitrumRecommendation />
        <div className="mb-4 flex items-center gap-12 px-12 pt-12 max-md:flex-col max-md:gap-8">
          <ModeTabs mode={mode} setMode={setMode} />
          <SearchInput
            className="w-full *:!text-body-medium"
            value={searchKeyword}
            setValue={handleSearchKeywordChange}
            onKeyDown={handleKeyDown}
            placeholder={placeholder}
            maxLength={MAX_MARKET_SEARCH_QUERY_LENGTH}
            inputRef={searchInputRef}
            hint={canShowKeyboardPick ? <KeyCap>{getMarketSearchKeys()}</KeyCap> : undefined}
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
        ref={listRef}
        className={cx({
          "max-h-[444px] scroll-pt-36 overflow-x-auto": !isMobile,
        })}
      >
        <table className="text-body-small w-full border-separate border-spacing-0">
          <thead>
            <tr>
              <th className={favoriteThClassName} colSpan={1}></th>
              <th className={cx(marketThClassName, isMobile ? "min-w-[18ch]" : "min-w-[28ch]")} colSpan={1}>
                <Trans>MARKET</Trans>
              </th>
              {isSwap ? (
                <>
                  <th className={thClassName}>
                    <Sorter {...getSorterProps("lastPrice")}>
                      {isSmallMobile ? <Trans>PRICE</Trans> : <Trans>LAST PRICE</Trans>}
                    </Sorter>
                  </th>
                  {!isMobile && (
                    <th className={thClassName}>
                      <Sorter {...getSorterProps("24hChange")}>
                        <Trans>24H%</Trans>
                      </Sorter>
                    </th>
                  )}
                </>
              ) : (
                <>
                  <th className={thClassName}>
                    <Sorter {...getSorterProps("lastPrice")}>
                      {isSmallMobile ? <Trans>PRICE</Trans> : <Trans>LAST PRICE</Trans>}
                    </Sorter>
                  </th>
                  {!isMobile && (
                    <th className={thClassName}>
                      <Sorter {...getSorterProps("24hChange")}>
                        <Trans>24H%</Trans>
                      </Sorter>
                    </th>
                  )}
                  <th className={thClassName}>
                    <Sorter {...getSorterProps("24hVolume")}>
                      {isSmallMobile ? <Trans>VOL.</Trans> : <Trans>24H VOL.</Trans>}
                    </Sorter>
                  </th>
                  {!isMobile && (
                    <>
                      <th className={thClassName} colSpan={2}>
                        <Sorter {...getSorterProps("combinedOpenInterest")}>
                          <Trans>OPEN INTEREST</Trans>
                        </Sorter>
                      </th>
                      <th className={thClassName} colSpan={2}>
                        <Sorter {...getSorterProps("combinedAvailableLiquidity")}>{availableLiquidityLabel}</Sorter>
                      </th>
                    </>
                  )}
                </>
              )}
            </tr>
          </thead>

          <tbody ref={tableBodyRef}>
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
                  isHighlighted={token.address === highlightedAddress}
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
    </div>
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

const MarketLabel = ({ token }: { token: Token }) => {
  return (
    <span className="text-typography-secondary">
      <span className="text-typography-primary">{getMarketBaseName({ indexToken: token, isSpotOnly: false })}</span>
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
  isHighlighted,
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
  isHighlighted: boolean;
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
    (e: React.MouseEvent<HTMLTableCellElement | HTMLTableRowElement>) => {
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

  const rowClassName = cx(
    "group/row cursor-pointer",
    isHighlighted ? KEYBOARD_PICK_ROW_CLASSNAME : "hover:bg-fill-surfaceHover"
  );

  if (isSwap) {
    return (
      <tr key={token.symbol} className={rowClassName}>
        <td className={cx("pl-12 pr-0 text-center text-typography-secondary", rowVerticalPadding)}>
          <Button variant="ghost" className="!h-20 !min-h-32 !w-32 !p-0" onClick={handleFavoriteClick}>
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
            {isMobile && <span>{dayPriceDeltaComponent}</span>}
          </div>
        </td>
        {!isMobile && <td className={tdClassName}>{dayPriceDeltaComponent}</td>}
      </tr>
    );
  }

  return (
    <tr key={token.symbol} className={rowClassName} onClick={handleSelectLargePosition}>
      <td className={cx("w-0 px-12 pr-0 text-center text-typography-secondary", rowVerticalPadding)}>
        <Button variant="ghost" className="!h-32 !min-h-32 !w-32 !p-0" onClick={handleFavoriteClick}>
          <RecentlyListedFavoriteSlot isRecentlyListed={isRecentlyListed} isFavorite={isFavorite} />
        </Button>
      </td>
      <td className={cx("pl-12 text-[13px]", rowVerticalPadding, isMobile ? "pr-2" : rowHorizontalPadding)}>
        <div className="flex flex-wrap items-center gap-x-6 gap-y-4">
          <span className="flex items-center">
            <TokenIcon className="ChartToken-list-icon mr-6" symbol={token.symbol} displaySize={16} />
            <span className="font-medium leading-1">
              <MarketLabel token={token} />
            </span>
          </span>
          {!(isMobile && isClosed) && (
            <span className="rounded-full bg-slate-700 px-6 py-[1.5px] text-12 font-medium leading-[1.25] text-typography-secondary numbers">
              {maxLeverage ? `${maxLeverage}x` : "-"}
            </span>
          )}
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
          {isMobile && <span>{dayPriceDeltaComponent}</span>}
        </div>
      </td>
      {!isMobile && <td className={tdClassName}>{dayPriceDeltaComponent}</td>}
      <td className={cx(tdClassName, "numbers")}>
        {dayVolume ? <AmountHumanValue amount={dayVolume} decimals={USD_DECIMALS} showDollar /> : "-"}
      </td>
      {!isMobile && (
        <>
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
        </>
      )}

      {!isMobile ? (
        <>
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
        </>
      ) : null}
    </tr>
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
