import { t } from "@lingui/macro";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { PropsWithChildren } from "react";

import { NOTIFICATIONS_DEVICE_KEY } from "config/localStorage";
import { NOTIFICATIONS_CHAIN_ID } from "config/notifications";
import {
  getIsInvalidSignatureError,
  getIsRegistrationLimitError,
  readStoredNotificationsDevice,
  registerThisDevice,
  type StoredNotificationsDevice,
  watchStoredNotificationsDevice,
  writeStoredNotificationsDevice,
} from "domain/notifications/deviceRegistration";
import {
  type NotificationsTurnOnResult,
  type NotificationsTurnOnSource,
  sendNotificationsDailyStateEvent,
  sendNotificationsTurnOffEvent,
  sendNotificationsTurnOnResultEvent,
} from "domain/notifications/notificationsAnalytics";
import {
  NotificationsApiError,
  sendTestNotification,
  unregisterNotificationsDevice,
} from "domain/notifications/notificationsApi";
import {
  getExistingPushSubscription,
  getNotificationPermission,
  getNotificationsSupport,
  type NotificationsSupport,
} from "domain/notifications/pushSubscription";
import { helperToast } from "lib/helperToast";
import { runExclusiveAcrossTabs } from "lib/runExclusiveAcrossTabs";
import { sleep } from "lib/sleep";
import { signMessage } from "lib/wallets/signing";
import { useIsWalletInitializing } from "lib/wallets/useIsWalletInitializing";
import useWallet from "lib/wallets/useWallet";

/** The states of this device in DES-86, plus the progress and the device-limit states. */
export type NotificationsStatus =
  | "unsupported"
  | "iosNotInstalled"
  | "blocked"
  | "noWallet"
  | "notAsked"
  | "off"
  | "turningOn"
  | "turningOff"
  | "on"
  | "turnOnFailed"
  | "limitReached"
  | "walletSwitchFailed";

export type NotificationsTestState =
  | "sending"
  | "sent"
  | "cooldown"
  | "notRegistered"
  | "rejected"
  | "noAnswer"
  | "failed";

type Operation = "turningOn" | "turningOff";

// `retry` is a wallet switch the user tries again from the tab, so it shows no toast. `resubscribe` follows an unblock.
type RegistrationKind = "turnOn" | "open" | "walletSwitch" | "retry" | "resubscribe";

type Issue =
  | { type: "turnOnFailed"; error: string }
  // `isWalletSwitch`: the wallet before keeps getting notifications on this device.
  | { type: "limitReached"; account: string; error?: string; isWalletSwitch: boolean }
  | { type: "walletSwitchFailed"; account: string; error: string }
  // The device may still be registered, so it stays on; the debug controls show the error.
  | { type: "syncFailed"; error: string };

export type NotificationsContextValue = {
  status: NotificationsStatus;
  /** This device gets notifications; while an operation runs, whether it got them when the operation started. */
  isTurnedOn: boolean;
  /** The wallet that gets notifications on this device, also with no wallet connected. */
  receivingAccount: string | undefined;
  /** The wallet notifications did not move to, or that needs a signature to add this device. */
  pendingAccount: string | undefined;
  error: string | undefined;
  testState: NotificationsTestState | undefined;
  turnOn: (source?: NotificationsTurnOnSource) => void;
  turnOff: () => void;
  /** Also asks the connected wallet for a signature at the device limit. */
  retry: () => void;
  sendTest: () => void;
};

const noop = () => undefined;

const CONFIRMATION_RETRY_DELAYS_MS = [2_000, 3_000, 5_000];

const NotificationsContext = createContext<NotificationsContextValue>({
  status: "unsupported",
  isTurnedOn: false,
  receivingAccount: undefined,
  pendingAccount: undefined,
  error: undefined,
  testState: undefined,
  turnOn: noop,
  turnOff: noop,
  retry: noop,
  sendTest: noop,
});

export function useNotificationsContext() {
  return useContext(NotificationsContext);
}

/** Whether the Notifications tab's switch shows on. It keeps its position until a request settles, also while a failed wallet switch is retried. */
export function getIsNotificationsSwitchOn(status: NotificationsStatus, isTurnedOn: boolean) {
  return (
    status === "on" ||
    status === "walletSwitchFailed" ||
    status === "turningOff" ||
    (status === "turningOn" && isTurnedOn)
  );
}

function getErrorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

function getTestErrorState(error: unknown) {
  switch (error instanceof NotificationsApiError ? error.status : undefined) {
    case 404:
    case 410:
      return "notRegistered";
    case 422:
      return "rejected";
    case 429:
      return "cooldown";
    case undefined:
      return "noAnswer";
    default:
      return "failed";
  }
}

function getIsFailedWalletSwitch(issue: Issue | undefined) {
  return issue?.type === "walletSwitchFailed" || (issue?.type === "limitReached" && issue.isWalletSwitch);
}

// An enabled device whose permission was reset gets nothing until it is turned on again.
function getIsReceiving(stored: StoredNotificationsDevice, permission: NotificationPermission) {
  return stored.enabled && permission === "granted";
}

// The API's registration reaches this device only through the browser's subscription. The browser drops it on blocking
// and may replace it while the app is closed; then a failed registration leaves no wallet receiving here.
async function getIsStoredEndpointSubscribed(endpoint: string | undefined) {
  const subscription = await getExistingPushSubscription().catch(() => null);

  return endpoint !== undefined && subscription?.endpoint === endpoint;
}

function useNotificationPermission(isSupported: boolean) {
  const [permission, setPermission] = useState(getNotificationPermission);

  useEffect(() => {
    if (!isSupported) {
      return;
    }

    const update = () => setPermission(getNotificationPermission());
    let permissionStatus: PermissionStatus | undefined;
    let isUnmounted = false;

    // Users change the permission in browser settings, outside the app.
    document.addEventListener("visibilitychange", update);
    navigator.permissions
      ?.query({ name: "notifications" })
      .then((status) => {
        if (!isUnmounted) {
          permissionStatus = status;
          status.onchange = update;
        }
      })
      .catch(noop);

    return () => {
      isUnmounted = true;
      document.removeEventListener("visibilitychange", update);
      if (permissionStatus) {
        permissionStatus.onchange = null;
      }
    };
  }, [isSupported]);

  return [permission, setPermission] as const;
}

function getStatus({
  support,
  operation,
  permission,
  issue,
  stored,
  account,
}: {
  support: NotificationsSupport;
  operation: Operation | undefined;
  permission: NotificationPermission;
  issue: Issue | undefined;
  stored: StoredNotificationsDevice;
  account: string | undefined;
}): NotificationsStatus {
  if (support !== "supported") {
    return support;
  }

  if (operation) {
    return operation;
  }

  if (permission === "denied") {
    return "blocked";
  }

  const isOn = getIsReceiving(stored, permission);

  if (isOn && getIsFailedWalletSwitch(issue)) {
    return "walletSwitchFailed";
  }

  if (issue?.type === "limitReached" || issue?.type === "turnOnFailed") {
    return issue.type;
  }

  if (isOn) {
    return "on";
  }

  if (!account && !stored.account) {
    return "noWallet";
  }

  return permission === "default" ? "notAsked" : "off";
}

export function NotificationsContextProvider({ children }: PropsWithChildren) {
  const support = useMemo(getNotificationsSupport, []);
  const [permission, setPermission] = useNotificationPermission(support === "supported");
  const { account, signer } = useWallet();
  const isWalletInitializing = useIsWalletInitializing();

  const [stored, setStored] = useState(readStoredNotificationsDevice);
  const [operation, setOperation] = useState<Operation>();
  // The switch keeps its position until the operation settles.
  const [wasReceivingBeforeOperation, setWasReceivingBeforeOperation] = useState(false);
  // Set in the same tick as the click, so a second click before the next render starts nothing.
  const operationRef = useRef<Operation>();
  const [issue, setIssue] = useState<Issue>();
  const [testState, setTestState] = useState<NotificationsTestState>();

  // Operations run one at a time, also across tabs, and read the latest state, so a slow request for an earlier wallet
  // cannot land last and a turn-off in another tab is not undone.
  const storedRef = useRef(stored);
  const accountRef = useRef(account);
  accountRef.current = account;
  const queueRef = useRef(Promise.resolve());

  const enqueue = useCallback((operation: () => Promise<unknown>) => {
    queueRef.current = queueRef.current
      .then(() =>
        runExclusiveAcrossTabs(NOTIFICATIONS_DEVICE_KEY, () => {
          storedRef.current = readStoredNotificationsDevice();
          return operation();
        })
      )
      .then(noop, noop);
  }, []);

  useEffect(
    () =>
      watchStoredNotificationsDevice((device) => {
        storedRef.current = device;
        setStored(device);
      }),
    []
  );

  const sendTestTo = useCallback(async (endpoint: string) => {
    setTestState("sending");
    const result = await sendTestNotification(endpoint).then(() => "sent" as const, getTestErrorState);
    setTestState(result);
    return result;
  }, []);

  const updateStored = useCallback((update: Partial<StoredNotificationsDevice>) => {
    const next = { ...storedRef.current, ...update };
    storedRef.current = next;
    writeStoredNotificationsDevice(next);
    setStored(next);
  }, []);

  const unregisterLeftEndpoint = useCallback(
    async (endpoint: string) => {
      try {
        await unregisterNotificationsDevice(endpoint);
      } catch (error) {
        // Kept for the next app open unless the API will never take it.
        if (!(error instanceof NotificationsApiError && error.status === 400)) {
          return;
        }
      }

      if (storedRef.current.unregisterEndpoint === endpoint) {
        updateStored({ unregisterEndpoint: undefined });
      }
    },
    [updateStored]
  );

  const removeDevice = useCallback(async () => {
    const { endpoint, unregisterEndpoint } = storedRef.current;
    const endpointToUnregister = endpoint ?? unregisterEndpoint;
    updateStored({
      enabled: false,
      endpoint: undefined,
      unregisterEndpoint: endpointToUnregister,
      signature: undefined,
    });

    // Without its browser subscription the device gets nothing, even while the API still has the endpoint.
    const subscription = await getExistingPushSubscription().catch(() => null);
    await subscription?.unsubscribe().catch(noop);

    if (endpointToUnregister) {
      await unregisterLeftEndpoint(endpointToUnregister);
    }
  }, [unregisterLeftEndpoint, updateStored]);

  const register = useCallback(
    async (
      targetAccount: string,
      kind: RegistrationKind,
      sign?: (message: string) => Promise<string>
    ): Promise<NotificationsTurnOnResult | undefined> => {
      let isSigning = false;
      // A newer wallet switch replaces this one; it runs next in the queue.
      const getIsReplaced = () =>
        (kind === "walletSwitch" || kind === "retry") && !!accountRef.current && accountRef.current !== targetAccount;

      if (getIsReplaced()) {
        return undefined;
      }

      // Only a turn-on enables the device; the user may have turned it off since this was queued.
      if (kind !== "turnOn" && !storedRef.current.enabled) {
        return undefined;
      }

      const registerDevice = async () => {
        const { endpoint } = await registerThisDevice({
          account: targetAccount,
          stored: storedRef.current,
          sign:
            sign &&
            (async (message) => {
              isSigning = true;
              const signature = await sign(message);
              isSigning = false;
              return signature;
            }),
          onSigned: (signature) => updateStored({ signature }),
        });
        updateStored(
          kind === "turnOn"
            ? { enabled: false, account: targetAccount, endpoint: undefined, unregisterEndpoint: endpoint }
            : { enabled: true, account: targetAccount, endpoint }
        );
        return endpoint;
      };

      let endpoint: string | undefined;

      try {
        endpoint = await registerDevice();
        setIssue(undefined);

        if (kind === "turnOn") {
          const firstConfirmation = await sendTestTo(endpoint);
          let confirmation = firstConfirmation;

          for (const delay of CONFIRMATION_RETRY_DELAYS_MS) {
            if (confirmation !== "notRegistered") {
              break;
            }
            await sleep(delay);
            endpoint = await registerDevice();
            confirmation = await sendTestTo(endpoint);
          }

          const isKeptUnconfirmed = firstConfirmation === "cooldown" || firstConfirmation === "failed";
          if (confirmation !== "sent" && !isKeptUnconfirmed) {
            throw new Error("The push service did not confirm this device");
          }

          updateStored({ enabled: true, endpoint, unregisterEndpoint: undefined });
        }

        return "on";
      } catch (error) {
        if (kind === "turnOn" && endpoint) {
          await removeDevice();
        }

        if (getIsInvalidSignatureError(error)) {
          updateStored({ signature: undefined });
        }

        // A turn-off queued behind this registration decides the state.
        if (getIsReplaced() || operationRef.current === "turningOff") {
          return undefined;
        }

        const message = getErrorMessage(error);

        if (kind === "walletSwitch") {
          helperToast.error(t`Notifications didn't move to your new wallet`);
        }

        const isStillReceiving =
          (kind === "open" || kind === "walletSwitch" || kind === "retry") &&
          (await getIsStoredEndpointSubscribed(storedRef.current.endpoint));
        const isWalletSwitch =
          (kind === "walletSwitch" || kind === "retry") &&
          targetAccount !== storedRef.current.account &&
          isStillReceiving;

        if (getIsRegistrationLimitError(error) || getIsInvalidSignatureError(error)) {
          setIssue({
            type: "limitReached",
            account: targetAccount,
            error: getIsInvalidSignatureError(error) ? message : undefined,
            isWalletSwitch,
          });
        } else if (isSigning) {
          // The wallet did not sign.
          setIssue({ type: "limitReached", account: targetAccount, error: message, isWalletSwitch });
        } else if (isWalletSwitch) {
          setIssue({ type: "walletSwitchFailed", account: targetAccount, error: message });
        } else if (isStillReceiving) {
          setIssue({ type: "syncFailed", error: message });
        } else {
          setIssue({ type: "turnOnFailed", error: message });
        }

        if (isSigning) {
          return "signatureRefused";
        }

        return getIsRegistrationLimitError(error) && !sign ? "limitNoWallet" : "failed";
      }
    },
    [removeDevice, sendTestTo, updateStored]
  );

  const runOperation = useCallback(
    (nextOperation: Operation, run: () => Promise<unknown>) => {
      operationRef.current = nextOperation;
      setOperation(nextOperation);
      setWasReceivingBeforeOperation(getIsReceiving(storedRef.current, getNotificationPermission()));
      setIssue(undefined);
      enqueue(async () => {
        try {
          await run();
        } finally {
          operationRef.current = undefined;
          setOperation(undefined);
        }
      });
    },
    [enqueue]
  );

  // Only a click of the user may open a signature request, and only the wallet that gets notifications can sign.
  const getSign = useCallback(
    (targetAccount: string) =>
      signer && account === targetAccount
        ? (message: string) => signMessage({ signer, message, verificationChainId: NOTIFICATIONS_CHAIN_ID })
        : undefined,
    [account, signer]
  );

  // A retry after a failed turn-on counts for the place where the turn-on started.
  const turnOnSourceRef = useRef<NotificationsTurnOnSource>("notificationsTab");

  const startTurnOn = useCallback(
    (isRetry: boolean, source: NotificationsTurnOnSource) => {
      const targetAccount = account ?? storedRef.current.account;

      if (support !== "supported" || operationRef.current || !targetAccount) {
        return;
      }

      turnOnSourceRef.current = source;

      // Asked straight from the click: Safari ignores a permission request made after an await.
      const permissionRequest =
        getNotificationPermission() === "default" ? Promise.resolve(Notification.requestPermission()) : undefined;

      runOperation("turningOn", async () => {
        await permissionRequest?.catch(noop);
        const nextPermission = getNotificationPermission();
        setPermission(nextPermission);

        let result: NotificationsTurnOnResult | undefined;
        if (nextPermission === "granted") {
          result = await register(targetAccount, "turnOn", getSign(targetAccount));
        } else {
          // A closed prompt leaves the permission at "default".
          result = nextPermission === "denied" ? "permissionRefused" : "promptClosed";
        }

        if (result) {
          sendNotificationsTurnOnResultEvent({ result, isRetry, source });
        }
      });
    },
    [account, getSign, register, runOperation, setPermission, support]
  );

  const turnOn = useCallback(
    (source: NotificationsTurnOnSource = "notificationsTab") => startTurnOn(false, source),
    [startTurnOn]
  );

  const retry = useCallback(() => {
    if (operationRef.current) {
      return;
    }

    // Without a wallet the tab asks to connect one; turning on again would only re-add the previous wallet.
    if (getIsFailedWalletSwitch(issue)) {
      if (account) {
        runOperation("turningOn", () => register(account, "retry", getSign(account)));
      }
      return;
    }

    const storedAccount = storedRef.current.account;
    if (issue?.type === "syncFailed" && storedAccount) {
      const targetAccount = account ?? storedAccount;
      runOperation("turningOn", () => register(targetAccount, "open", getSign(targetAccount)));
      return;
    }

    startTurnOn(true, turnOnSourceRef.current);
  }, [account, getSign, issue, register, runOperation, startTurnOn]);

  const turnOff = useCallback(() => {
    if (operationRef.current) {
      return;
    }

    sendNotificationsTurnOffEvent();
    runOperation("turningOff", removeDevice);
  }, [removeDevice, runOperation]);

  const sendTest = useCallback(() => {
    const { endpoint } = storedRef.current;

    if (endpoint && testState !== "sending") {
      sendTestTo(endpoint);
    }
  }, [sendTestTo, testState]);

  const hasSyncedOnOpenRef = useRef(false);

  useEffect(
    function syncDevice() {
      if (support !== "supported" || isWalletInitializing) {
        return;
      }

      const current = storedRef.current;
      // A device that never turned on sends nothing to the API.
      const canRegister = current.enabled && getNotificationPermission() === "granted";

      if (!hasSyncedOnOpenRef.current) {
        hasSyncedOnOpenRef.current = true;

        if (current.unregisterEndpoint) {
          enqueue(async () => {
            const { enabled, endpoint, unregisterEndpoint } = storedRef.current;
            if (unregisterEndpoint && unregisterEndpoint !== endpoint) {
              await (enabled ? unregisterLeftEndpoint(unregisterEndpoint) : removeDevice());
            }
          });
        }

        // Also brings back a subscription the browser dropped, e.g. while the service worker was switched off.
        const targetAccount = account ?? current.account;
        if (canRegister && targetAccount) {
          enqueue(() => register(targetAccount, targetAccount === current.account ? "open" : "walletSwitch"));
        }
        return;
      }

      // A disconnect keeps the last wallet.
      if (!account) {
        return;
      }

      // Checked in the queue: a registration still in flight may change the wallet that gets notifications, e.g. a
      // switch to another wallet when this one is connected again. A device that is off stays off.
      enqueue(async () => {
        if (account !== storedRef.current.account && getIsReceiving(storedRef.current, getNotificationPermission())) {
          await register(account, "walletSwitch");
        }
      });

      if (account === current.account) {
        // Back on the wallet that gets notifications: a failed move to another one no longer matters. Another wallet's
        // device limit stays while this wallet gets nothing here either, so "Try again" can turn the device back on.
        setIssue((prev) =>
          (prev?.type === "walletSwitchFailed" ||
            (prev?.type === "limitReached" && (prev.isWalletSwitch || !current.enabled))) &&
          prev.account !== account
            ? undefined
            : prev
        );
      }
    },
    [account, enqueue, isWalletInitializing, register, removeDevice, support, unregisterLeftEndpoint]
  );

  const previousPermissionRef = useRef(permission);

  useEffect(
    function resubscribeWhenAllowedAgain() {
      const previousPermission = previousPermissionRef.current;
      previousPermissionRef.current = permission;

      // Allowing notifications again doesn't bring back the subscription the browser dropped on blocking. A turn-on and
      // the first sync after app open register by themselves.
      if (
        permission !== "granted" ||
        previousPermission === "granted" ||
        operationRef.current ||
        !hasSyncedOnOpenRef.current
      ) {
        return;
      }

      const current = storedRef.current;
      const targetAccount = accountRef.current ?? current.account;
      if (current.enabled && targetAccount) {
        enqueue(() => register(targetAccount, "resubscribe"));
      }
    },
    [enqueue, permission, register]
  );

  const value = useMemo((): NotificationsContextValue => {
    const status = getStatus({ support, operation, permission, issue, stored, account });

    return {
      status,
      isTurnedOn: operation ? wasReceivingBeforeOperation : getIsReceiving(stored, permission),
      receivingAccount: stored.account,
      pendingAccount:
        issue?.type === "walletSwitchFailed" || issue?.type === "limitReached" ? issue.account : undefined,
      error: issue && "error" in issue ? issue.error : undefined,
      testState,
      turnOn,
      turnOff,
      retry,
      sendTest,
    };
  }, [
    account,
    issue,
    operation,
    permission,
    retry,
    sendTest,
    stored,
    support,
    testState,
    turnOff,
    turnOn,
    wasReceivingBeforeOperation,
  ]);

  const hasSentDailyStateRef = useRef(false);

  useEffect(
    function sendDailyState() {
      // Before the wallet is known, a device with a wallet would show as having none.
      if (isWalletInitializing || hasSentDailyStateRef.current) {
        return;
      }

      hasSentDailyStateRef.current = true;
      sendNotificationsDailyStateEvent(value.status);
    },
    [isWalletInitializing, value.status]
  );

  return <NotificationsContext.Provider value={value}>{children}</NotificationsContext.Provider>;
}
