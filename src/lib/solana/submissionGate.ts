import { solanaActiveSession, type ActiveSolanaSession } from "./activeSession";

// Orders and Pools share one wallet prompt even when their views mount separately.
class SolanaSubmissionGate {
  current: symbol | undefined;
  readonly listeners = new Set<() => void>();

  getIsSubmitting() {
    return this.current !== undefined;
  }

  subscribe(listener: () => void) {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  acquire(session: ActiveSolanaSession) {
    if (this.current || !solanaActiveSession.getIsCurrent(session)) return undefined;
    const token = Symbol();
    this.current = token;
    let stopWatching: (() => void) | undefined;
    const release = () => {
      stopWatching?.();
      if (this.current !== token) return;
      this.current = undefined;
      this.notify();
    };
    stopWatching = solanaActiveSession.subscribe(() => {
      if (!solanaActiveSession.getIsCurrent(session)) release();
    });
    this.notify();
    return release;
  }

  notify() {
    this.listeners.forEach((listener) => listener());
  }
}

export const solanaSubmissionGate = new SolanaSubmissionGate();
export const subscribeToSolanaSubmission = (listener: () => void) => solanaSubmissionGate.subscribe(listener);
export const getIsSolanaSubmitting = () => solanaSubmissionGate.getIsSubmitting();
