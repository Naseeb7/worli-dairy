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

const RAZORPAY_UPI_PACKAGES = new Set([
  'com.google.android.apps.nbu.paisa.user',
  'com.phonepe.app',
  'net.one97.paytm',
  'in.org.npci.upiapp',
]);

function isValidUpiPaymentUri(value) {
  try {
    const target = new URL(value);
    const payees = target.searchParams.getAll('pa');
    const currencies = target.searchParams.getAll('cu');
    return target.hostname === 'pay'
      && target.username === ''
      && target.password === ''
      && target.port === ''
      && target.pathname === ''
      && target.hash === ''
      && payees.length === 1
      && /^[\w.-]{2,256}@[A-Za-z][\w.-]{1,63}$/.test(payees[0])
      && currencies.length <= 1
      && (currencies.length === 0 || currencies[0] === 'INR');
  } catch {
    return false;
  }
}

export function getRazorpayUpiHandoffUrl(value) {
  if (typeof value !== 'string' || value.length > 4096) return null;

  if (value.startsWith('upi://')) {
    return isValidUpiPaymentUri(value) ? value : null;
  }

  if (!value.startsWith('intent://')) return null;
  const marker = '#Intent;';
  const markerIndex = value.indexOf(marker);
  if (markerIndex < 0 || !value.endsWith(';end')) return null;

  const rawPaymentUri = `upi://${value.slice('intent://'.length, markerIndex)}`;
  if (!isValidUpiPaymentUri(rawPaymentUri)) return null;

  const intentOptions = value.slice(markerIndex + marker.length, -';end'.length).split(';');
  const options = new Map();
  for (const option of intentOptions) {
    const separatorIndex = option.indexOf('=');
    if (separatorIndex <= 0) return null;
    const name = option.slice(0, separatorIndex);
    const content = option.slice(separatorIndex + 1);
    if (options.has(name)) return null;
    options.set(name, content);
  }

  if (options.get('scheme') !== 'upi') return null;
  const packageName = options.get('package');
  if (packageName !== undefined && !RAZORPAY_UPI_PACKAGES.has(packageName)) return null;
  if ([...options.keys()].some((name) => !['scheme', 'package'].includes(name))) return null;

  return rawPaymentUri;
}

export function isAllowedRazorpayNavigation(value) {
  try {
    const target = new URL(value);
    if (target.href === 'about:blank') return true;
    return target.protocol === 'https:' && RAZORPAY_CHECKOUT_ORIGINS.has(target.origin);
  } catch {
    return false;
  }
}
