import { t, Trans } from "@lingui/macro";
import cx from "classnames";
import React, { useCallback, useEffect } from "react";
import { toast } from "react-toastify";
import { useMedia } from "react-use";

import { GMX_ACCOUNT_PSEUDO_CHAIN_ID, getChainName, type NetworkId } from "config/chains";
import { getChainIcon } from "config/icons";
import type { TokenData } from "domain/synthetics/tokens/types";
import { convertToUsd, getMidPrice } from "sdk/utils/tokens";
import { TokenBalanceType } from "sdk/utils/tokens/types";

import { TableTd } from "components/Table/Table";
import { TokenBalanceRow } from "components/TokenBalanceRow/TokenBalanceRow";
import TokenIcon from "components/TokenIcon/TokenIcon";

import ArrowRightIcon from "img/ic_arrow_right.svg?react";

import {
  SELECTOR_BASE_MOBILE_THRESHOLD,
  SelectorBase,
  SelectorBaseDesktopRow,
  SelectorBaseMobileButton,
  SelectorBaseMobileList,
  useSelectorClose,
} from "../SelectorBase/SelectorBase";

import "./CollateralSelector.scss";

type Props = {
  networkId: NetworkId;
  // eslint-disable-next-line react/no-unused-prop-types
  selectedTokenSymbol?: string;
  // eslint-disable-next-line react/no-unused-prop-types
  isCollateralTokenFromGmxAccount: boolean;
  options: TokenData[] | undefined;
  conversionOptions?: TokenData[];
  onSelect: (tokenAddress: string, isGmxAccount: boolean) => void;
  variant: "balance" | "destination";
};

export function PositionEditorCollateralSelector(props: Props) {
  const isMobile = useMedia(`(max-width: ${SELECTOR_BASE_MOBILE_THRESHOLD}px)`);

  return (
    <SelectorBase
      label={
        props.selectedTokenSymbol ? (
          <div className="flex items-center gap-8">
            <TokenIcon
              symbol={props.selectedTokenSymbol}
              displaySize={20}
              chainIdBadge={props.isCollateralTokenFromGmxAccount ? GMX_ACCOUNT_PSEUDO_CHAIN_ID : props.networkId}
            />
            {props.selectedTokenSymbol}
          </div>
        ) : (
          "..."
        )
      }
      modalLabel={t`Collateral in`}
      qa="collateral-in-selector"
    >
      {isMobile ? <CollateralSelectorMobile {...props} /> : <CollateralSelectorDesktop {...props} />}
    </SelectorBase>
  );
}

function CollateralSelectorDesktop(props: Props) {
  const close = useSelectorClose();

  const marginTokenSymbol = props.options?.[0]?.symbol;
  const renderOptions = (options: TokenData[] | undefined) =>
    options?.map((option) => (
      <CollateralListItemDesktop
        key={`${option.address}-${option.balanceType}`}
        onSelect={() => {
          props.onSelect(option.address, option.balanceType === TokenBalanceType.GmxAccount);
          close();
        }}
        networkId={props.networkId}
        tokenData={option}
        variant={props.variant}
      />
    ));

  return (
    <div className={cx(props.variant === "balance" && "min-w-[300px] py-8")}>
      <table className="CollateralSelector-table w-full" data-qa="collateral-in-selector-table">
        <tbody>
          {props.conversionOptions?.length ? (
            <ConversionGroupHeaderRow>
              <Trans>Margin token: {marginTokenSymbol}</Trans>
            </ConversionGroupHeaderRow>
          ) : null}
          {renderOptions(props.options)}
          {props.conversionOptions?.length ? (
            <ConversionGroupHeaderRow>
              <Trans>Converted to {marginTokenSymbol} in the same order</Trans>
            </ConversionGroupHeaderRow>
          ) : null}
          {renderOptions(props.conversionOptions)}
        </tbody>
      </table>
    </div>
  );
}

function ConversionGroupHeaderRow({ children }: { children: React.ReactNode }) {
  return (
    <tr>
      <td className="px-16 pb-4 pt-12 text-12 text-typography-secondary">{children}</td>
    </tr>
  );
}

function CollateralListItemDesktop({
  variant,
  networkId,
  tokenData,
  onSelect,
}: {
  variant: "balance" | "destination";
  networkId: NetworkId;
  tokenData: TokenData;
  onSelect: () => void;
}) {
  const handleClick = useCallback(
    (e: React.MouseEvent) => {
      e.stopPropagation();
      e.preventDefault();

      onSelect();
    },
    [onSelect]
  );

  if (variant === "balance") {
    return (
      <tr className="cursor-pointer gmx-hover:bg-fill-surfaceHover" onClick={handleClick}>
        <td className="px-16 py-8">
          <CollateralBalanceRow networkId={networkId} tokenData={tokenData} />
        </td>
      </tr>
    );
  }

  return (
    <SelectorBaseDesktopRow onClick={handleClick}>
      <TableTd padding="compact-one-column" data-qa={`collateral-in-selector-row-${tokenData.symbol}`}>
        <div className="flex items-center gap-4">
          <div className="flex items-center gap-6">
            <TokenIcon symbol={tokenData.symbol} displaySize={16} />
            {tokenData.symbol}
          </div>

          <ArrowRightIcon className="text-slate-100" />
          <div className="flex items-center gap-4">
            <img
              src={getChainIcon(
                tokenData.balanceType === TokenBalanceType.GmxAccount ? GMX_ACCOUNT_PSEUDO_CHAIN_ID : networkId
              )}
              alt={getChainName(
                tokenData.balanceType === TokenBalanceType.GmxAccount ? GMX_ACCOUNT_PSEUDO_CHAIN_ID : networkId
              )}
              className="size-16"
            />
            {tokenData.balanceType === TokenBalanceType.GmxAccount ? (
              <Trans>GMX balance</Trans>
            ) : (
              getChainName(networkId)
            )}
          </div>
        </div>
      </TableTd>
    </SelectorBaseDesktopRow>
  );
}

function CollateralSelectorMobile(props: Props) {
  const close = useSelectorClose();

  const marginTokenSymbol = props.options?.[0]?.symbol;
  const renderOptions = (options: TokenData[] | undefined) =>
    options?.map((option) => (
      <CollateralListItemMobile
        key={`${option.address}-${option.balanceType}`}
        onSelect={() => {
          props.onSelect(option.address, option.balanceType === TokenBalanceType.GmxAccount);
          close();
        }}
        networkId={props.networkId}
        tokenData={option}
        variant={props.variant}
      />
    ));

  return (
    <SelectorBaseMobileList>
      {props.conversionOptions?.length ? (
        <div className="text-12 text-typography-secondary">
          <Trans>Margin token: {marginTokenSymbol}</Trans>
        </div>
      ) : null}
      {renderOptions(props.options)}
      {props.conversionOptions?.length ? (
        <div className="pt-8 text-12 text-typography-secondary">
          <Trans>Converted to {marginTokenSymbol} in the same order</Trans>
        </div>
      ) : null}
      {renderOptions(props.conversionOptions)}
    </SelectorBaseMobileList>
  );
}

function CollateralListItemMobile({
  variant,
  networkId,
  tokenData,
  onSelect,
}: {
  variant: "balance" | "destination";
  networkId: NetworkId;
  tokenData: TokenData;
  onSelect: () => void;
}) {
  const handleSelect = useCallback(() => {
    onSelect();
  }, [onSelect]);

  useEffect(() => {
    const symbol = tokenData.symbol;
    return () => {
      toast.dismiss(`error-collateral-${symbol}`);
    };
  }, [tokenData.symbol]);

  return (
    <SelectorBaseMobileButton onSelect={handleSelect}>
      {variant === "balance" ? (
        <CollateralBalanceRow networkId={networkId} tokenData={tokenData} />
      ) : (
        <div
          className="CollateralSelector-mobile-column-pool"
          data-qa={`collateral-in-selector-row-${tokenData.symbol}`}
        >
          <TokenIcon
            symbol={tokenData.symbol}
            displaySize={28}
            chainIdBadge={
              tokenData.balanceType === TokenBalanceType.GmxAccount ? GMX_ACCOUNT_PSEUDO_CHAIN_ID : networkId
            }
          />
          <div>{tokenData.symbol}</div>
        </div>
      )}
    </SelectorBaseMobileButton>
  );
}

/** Wallet and GMX Account rows can hold the same token, so the line under the symbol says where the balance is */
function CollateralBalanceRow({ networkId, tokenData }: { networkId: NetworkId; tokenData: TokenData }) {
  const isGmxAccount = tokenData.balanceType === TokenBalanceType.GmxAccount;

  return (
    <div data-qa={`collateral-in-selector-row-${tokenData.symbol}`}>
      <TokenBalanceRow
        symbol={tokenData.symbol}
        subtitle={isGmxAccount ? t`GMX Account` : getChainName(networkId)}
        chainIdBadge={isGmxAccount ? GMX_ACCOUNT_PSEUDO_CHAIN_ID : networkId}
        balance={tokenData.balance}
        balanceUsd={convertToUsd(tokenData.balance, tokenData.decimals, getMidPrice(tokenData.prices))}
        decimals={tokenData.decimals}
        isStable={tokenData.isStable}
      />
    </div>
  );
}
