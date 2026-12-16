export type CheckoutLockSource = 'cart';

let activeSource: CheckoutLockSource | null = null;

/**
 * Acquires the checkout lock so concurrent checkout submissions cannot run together.
 */
export function acquireCheckoutLock(source: CheckoutLockSource): boolean {
  if (activeSource !== null && activeSource !== source) {
    return false;
  }
  activeSource = source;
  return true;
}

export function releaseCheckoutLock(source?: CheckoutLockSource): void {
  if (!source || activeSource === source) {
    activeSource = null;
  }
}

export function isManualCheckoutActive(): boolean {
  return activeSource === 'cart';
}

export function isCheckoutLockHeld(): boolean {
  return activeSource !== null;
}
