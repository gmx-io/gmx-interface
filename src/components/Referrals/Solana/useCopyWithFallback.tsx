import { type ReactNode, useCallback, useEffect, useRef } from "react";
import { useCopyToClipboard } from "react-use";

import { helperToast } from "lib/helperToast";

type CopyRequest = { value: string; successMessage: string; manualLabel: ReactNode };

/**
 * Copy with honest feedback (the same rule as the PWA install cards and GT Points): the "copied" toast shows only
 * when the browser copied by itself. When copying failed or fell back to the browser's own copy prompt (which can be
 * cancelled), a toast that stays open shows the text to select and copy by hand.
 */
export function useCopyWithFallback() {
  const [copyState, copyToClipboard] = useCopyToClipboard();
  const requestRef = useRef<CopyRequest | undefined>(undefined);

  useEffect(() => {
    const request = requestRef.current;
    if (!request || copyState.value !== request.value) return;
    requestRef.current = undefined;

    if (!copyState.error && copyState.noUserInteraction) {
      helperToast.success(request.successMessage);
    } else {
      helperToast.info(<ManualCopy label={request.manualLabel} value={request.value} />, { autoClose: false });
    }
  }, [copyState]);

  return useCallback(
    (value: string, successMessage: string, manualLabel: ReactNode) => {
      requestRef.current = { value, successMessage, manualLabel };
      copyToClipboard(value);
    },
    [copyToClipboard]
  );
}

function ManualCopy({ label, value }: { label: ReactNode; value: string }) {
  return (
    <div className="flex flex-col gap-8">
      {label}
      <div className="text-body-small select-all break-all rounded-8 bg-slate-700 px-12 py-8 text-typography-primary">
        {value}
      </div>
    </div>
  );
}
