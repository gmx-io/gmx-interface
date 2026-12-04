import type { ReactNode } from "react";

export function GmSwapBoxContent({ children, submitButton }: { children: ReactNode; submitButton: ReactNode }) {
  return (
    <div className="flex flex-col rounded-b-8 bg-slate-900">
      <div className="flex flex-col gap-12 p-12">{children}</div>
      <div className="border-t border-slate-600 p-12">{submitButton}</div>
    </div>
  );
}
