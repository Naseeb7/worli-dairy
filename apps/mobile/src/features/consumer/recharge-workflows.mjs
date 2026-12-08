export function parseRechargeAmountToPaise(value) {
  const normalized = value.trim();
  if (!/^\d+(?:\.\d{1,2})?$/.test(normalized)) return null;
  const [rupees, fraction = ''] = normalized.split('.');
  const paise = Number(rupees) * 100 + Number(fraction.padEnd(2, '0'));
  return Number.isSafeInteger(paise) && paise > 0 ? paise : null;
}

export function isRechargeSettled(recharge) {
  return recharge?.status === 'settled';
}

export function describeRechargeStatus(recharge) {
  switch (recharge.status) {
    case 'settled': return 'Settled';
    case 'abandoned': return 'Abandoned';
    case 'order_creation_pending': return 'Creating payment order';
    case 'order_creation_unknown': return 'Payment order requires reconciliation';
    case 'awaiting_payment': return 'Awaiting payment confirmation';
  }
}

export function createRechargeIdempotencyKey(userId, now = Date.now(), random = Math.random()) {
  return `${userId}:${now}:${random.toString(36).slice(2)}`.slice(0, 128);
}

export function getRechargeCreateAttempt(current, userId, amountPaise, now, random) {
  return current ?? { amountPaise, idempotencyKey: createRechargeIdempotencyKey(userId, now, random) };
}

export function classifyRechargeVerification(result, recharge) {
  if (result?.outcome === 'reconciliation_required' || result?.paymentStatus === 'reconciliation_required') {
    return 'reconciliation_required';
  }
  if (result?.outcome === 'processed' && recharge?.status === 'settled') return 'settled';
  return 'pending';
}

export function isDefinitiveRechargeValidationError(status) {
  return status === 400 || status === 422;
}

export function createRechargeSessionGuard(sessionKey) {
  let active = true;
  return {
    isActive(candidateKey) {
      return active && candidateKey === sessionKey;
    },
    dispose() {
      active = false;
    },
  };
}

export function createCheckoutDisposalGuard() {
  let disposed = false;
  return {
    isDisposed() {
      return disposed;
    },
    dispose() {
      disposed = true;
    },
  };
}

const RAZORPAY_CHECKOUT_ORIGINS = new Set([
  'https://checkout.razorpay.com',
  'https://api.razorpay.com',
]);

export function isAllowedRazorpayNavigation(value) {
  try {
    const target = new URL(value);
    if (target.href === 'about:blank') return true;
    return target.protocol === 'https:' && RAZORPAY_CHECKOUT_ORIGINS.has(target.origin);
  } catch {
    return false;
  }
}
