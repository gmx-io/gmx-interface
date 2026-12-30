import type { ChainName } from "config/chains";
import { EditingOrderSource } from "domain/synthetics/orders/types";
import { TradeMode, TradeType } from "domain/synthetics/trade";
import type { TradeShortcut } from "lib/keyboardShortcuts";

import type { WalletAnalyticsProvenance } from "./walletProvenance";

export type LandingPageViewEvent = {
  event: "LandingPageAction";
  data: {
    action: "PageView";
  };
};

type LandingPageButtonPosition = "MenuButton" | "StickyHeader" | "Title" | "Chains" | "LaunchSection" | "HeroSection";

export type LandingPageLaunchAppEvent = {
  event: "LandingPageAction";
  data:
    | {
        action: "SolanaNavigation";
        buttonPosition: LandingPageButtonPosition;
        shouldSeeConfirmationDialog: boolean;
      }
    | {
        action: "LaunchApp";
        buttonPosition: LandingPageButtonPosition;
        shouldSeeConfirmationDialog: boolean;
        chain: ChainName;
      };
};

export type LandingPageProtocolTokenEvent = {
  event: "LandingPageAction";
  data: {
    action: "ProtocolTokenAction";
    chain: ChainName | undefined;
    type: "GMX" | "GM" | "GLV" | "GLP";
  };
};

export type LandingPageFooterMenuEvent = {
  event: "LandingPageAction";
  data: {
    action: "FooterMenu";
    button: string;
  };
};

export type ConnectWalletClickEvent = {
  event: "ConnectWalletAction";
  data: {
    action: "ConnectWalletClick";
    position: "ActionButton" | "Header";
  };
};

export type ConnectWalletResultEvent = {
  event: "ConnectWalletAction";
  data: WalletAnalyticsProvenance & {
    action: "ConnectedSuccessfully" | "ConnectionFail";
    provider: string; // ProviderName
    ordersCount: number | undefined;
  };
};

export type DisconnectWalletEvent = {
  event: "ConnectWalletAction";
  data: {
    action: "Disconnect";
    network?: ChainName;
  };
};

export type OneClickPromotionEvent = {
  event: "OneClickPromotion";
  data:
    | {
        action: "PopupShown";
      }
    | {
        action: "EnableOneClickClicked";
      }
    | {
        action: "UserRejected";
      }
    | {
        action: "EnableOneClickSuccess";
      };
};

export type TradeBoxInteractionStartedEvent = {
  event: "TradeBoxAction";
  data: {
    action: "InteractionStarted";
    pair: string;
    sizeDeltaUsd?: number;
    amountUsd?: number;
    priceImpactDeltaUsd: number;
    priceImpactPercentage: number;
    isExpress: boolean;
    isExpress1CT: boolean;
    netRate1h: number;
    openInterestPercent: number;
    tradeType: TradeType;
    tradeMode: TradeMode;
    interactionId: string;
  };
};

export type TokenApproveClickEvent = {
  event: "TokenApproveAction";
  data: {
    action: "ApproveClick";
  };
};

export type TokenApproveResultEvent = {
  event: "TokenApproveAction";
  data: {
    action: "ApproveSuccess" | "ApproveFail";
  };
};

export type TradeBoxConfirmClickEvent = {
  event: "TradeBoxAction";
  data: {
    action: "IncreasePositionConfirmClick" | "DecreasePositionConfirmClick" | "SwapConfirmClick";
    pair: string;
    pool: string;
    type: "Short" | "Long" | "Swap";
    orderType: AnalyticsOrderType | undefined;
    tradeType: "InitialTrade" | "IncreaseSize" | "DecreaseSize" | "ClosePosition";
    sizeDeltaUsd?: number;
    amountUsd?: number;
    leverage: string;
    isLeverageEnabled?: boolean;
    isExpress: boolean;
    isExpress1CT: boolean;
    isTPSLCreated?: boolean;
    slCount?: number;
    tpCount?: number;
    chain: string;
    isFirstOrder: boolean;
    requestId: string;
    priceImpactDeltaUsd: number | undefined;
    priceImpactPercentage: number | undefined;
    netRate1h: number | undefined;
    interactionId: string | undefined;
    duration: number | undefined;
    partsCount: number | undefined;
  };
};

export type AnalyticsOrderType = "Limit" | "Market" | "TPSL" | "TWAP" | "StopMarket";

export type TradeBoxResultEvent = {
  event: "TradeBoxAction";
  data: {
    action:
      | "IncreasePositionSuccess"
      | "DecreasePositionSuccess"
      | "SwapSuccess"
      | "IncreasePositionFail"
      | "DecreasePositionFail"
      | "SwapFail";
    pair: string;
    pool: string;
    type: "Short" | "Long" | "Swap";
    orderType: AnalyticsOrderType | undefined;
    tradeType: "InitialTrade" | "IncreaseSize" | "DecreaseSize" | "ClosePosition";
    sizeDeltaUsd?: number;
    amountUsd?: number;
    leverage: string;
    isExpress: boolean;
    isExpress1CT: boolean;
    isTPSLCreated?: boolean;
    slCount?: number;
    tpCount?: number;
    chain: string;
    isFirstOrder: boolean;
    requestId: string;
    isLeverageEnabled?: boolean;
    isUserError: boolean;
    priceImpactDeltaUsd: number | undefined;
    priceImpactPercentage: number | undefined;
    netRate1h: number | undefined;
    interactionId: string | undefined;
    duration: number | undefined;
    partsCount: number | undefined;
  };
};

export type TradeBoxWarningShownEvent = {
  event: "TradeBoxAction";
  data: {
    action: "WarningShown";
    message: "InsufficientLiquidity";
    pair: string;
    pool: string;
    type: "Short" | "Long" | "Swap";
    orderType: AnalyticsOrderType | undefined;
    tradeType: "InitialTrade" | "IncreaseSize";
    isExpress: boolean;
    isExpress1CT: boolean;
    sizeDeltaUsd: number;
    leverage: string;
    chain: ChainName;
    isFirstOrder: boolean;
  };
};

export type TradeBoxPoolLowerFeeWarningShownEvent = {
  event: "TradeBoxAction";
  data: {
    action: "LowerFeeInDifferentPoolWarningShown";
    sourcePool: string;
    sourcePair: string;
    pool: string;
    pair: string;
  };
};

export type TradeBoxWarningSwitchPoolClickEvent = {
  event: "TradeBoxAction";
  data: {
    action: "WarningSwitchPoolClick";
    sourcePool: string;
    sourcePair: string;
    pool: string;
    pair: string;
  };
};

export type MaxActionClickEvent = {
  event: "MaxAction";
  data: {
    action: "MaxClick" | "KeepGasClick";
  };
};

export type PoolsPageBuyConfirmEvent = {
  event: "PoolsPageAction";
  data: {
    action: "BuyConfirm";
    type: "GM" | "GLV";
    poolName: string;
    glvAddress: string;
    amountUsd: number;
    isFirstBuy: boolean;
  };
};

export type PoolsPageBuyResultEvent = {
  event: "PoolsPageAction";
  data: {
    action: "BuySuccess" | "BuyFail";
    type: "GM" | "GLV";
    poolName: string;
    glvAddress: string;
    amountUsd: number;
    isFirstBuy: boolean;
    isUserError: boolean;
  };
};

export type SharePositionClickEvent = {
  event: "SharePositionAction";
  data: {
    action: "SharePositionClick";
  };
};

export type SharePositionActionSource = "auto-prompt" | "positions-list" | "trade-history-list" | "account-dashboard";

export type SharePositionActionEvent = {
  event: "SharePositionAction";
  data: {
    action:
      | "Copy"
      | "CopyImage"
      | "ShareImage"
      | "ShareTwitter"
      | "ShareTelegram"
      | "PromptShown"
      | "PromptClose"
      | "ReferralCodeCreated";
    source?: SharePositionActionSource;
    hasReferralCode?: boolean;
    doNotShowAgain?: boolean;
  };
};

export type WrappedWishEvent = {
  event: "WrappedWish";
  data: {
    /** the first part of the wish; longer wishes go on in `wish_2`, `wish_3`… */
    wish: string;
    wishParts: number;
    year: number;
    population: WrappedPopulation;
  } & Record<`wish_${number}`, string>;
};

export type WrappedPopulation = "evm" | "solana";

export type WrappedStoryEventProps = {
  passNumber: number;
  cardsTotal: number;
  population: WrappedPopulation;
};

export type WrappedShareMethod = "telegram" | "x" | "copyImage" | "downloadImage" | "copyLink" | "nativeShare";

export type WrappedExitType = "closeButton" | "navigateAway" | "tabClosed";

export type WrappedActionData =
  | { action: "wrappedClick"; source: "menu" | "campaignCard" }
  | ({
      action: "cardView";
      cardName: string;
      cardIndex: number;
      cardMode: "guess" | "show";
      isRevisit: boolean;
    } & WrappedStoryEventProps)
  | ({ action: "shareClick"; cardName: string; cardIndex: number } & WrappedStoryEventProps)
  | ({
      action: "shareMethodClick";
      cardName: string;
      cardIndex: number;
      shareMethod: WrappedShareMethod;
      hasReferralCode: boolean;
    } & WrappedStoryEventProps)
  | ({
      action: "wrappedFinish";
      durationSec: number;
      cardsViewed: number;
      sharesCount: number;
    } & WrappedStoryEventProps)
  | ({
      action: "wrappedBounce";
      lastCardName: string;
      lastCardIndex: number;
      exitType: WrappedExitType;
      durationSec: number;
      cardsViewed: number;
      sharesCount: number;
    } & WrappedStoryEventProps)
  | ({ action: "replayClick"; cardName: string } & WrappedStoryEventProps)
  | { action: "visitFromWrapped"; hasReferralCode: boolean; landingPage: string };

export type WrappedActionEvent = {
  event: "wrapped2026Action";
  data: WrappedActionData;
};

export type ReferralCreateCodeEvent = {
  event: "ReferralCodeAction";
  data: {
    action: "CreateCode";
  };
};

export type ReferralShareEvent = {
  event: "ReferralCodeAction";
  data: {
    action: "ShareTwitter" | "CopyCode";
  };
};

export type DepthChartInteractionEvent = {
  event: "TradePageAction";
  data: {
    action: "DepthChartInteraction";
    pair: string;
  };
};

export type KeyboardShortcutName =
  | TradeShortcut
  | "NextMarket"
  | "PreviousMarket"
  | "OpenHighlightedMarket"
  | "CloseShortcutList";

export type TradePageKeyboardShortcutEvent = {
  event: "TradePageAction";
  data: {
    action: "KeyboardShortcut";
    shortcut: KeyboardShortcutName;
  };
};

export type TradePageEditOrderEvent = {
  event: "TradePageAction";
  data: {
    action: "EditOrder";
    orderType: AnalyticsOrderType | undefined;
    pair: string;
    source: EditingOrderSource;
  };
};

export type MultichainActionEvent = {
  event: "MultichainAction";
  data: {
    action: "DepositSuccess" | "WithdrawalSuccess";
    settlementChain: ChainName;
    sourceChain: ChainName;
    sizeInUsd: number;
    asset: string;
    isFirstTime: boolean;
  };
};
