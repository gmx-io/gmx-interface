import type { ReactNode } from "react";

export function KeyCap({ children }: { children: ReactNode }) {
  return (
    <kbd className="inline-block min-w-24 whitespace-nowrap rounded-4 border-1/2 border-slate-600 bg-white px-6 py-4 text-center font-[inherit] text-12 font-medium leading-1 text-typography-secondary dark:bg-slate-700">
      {children}
    </kbd>
  );
}
