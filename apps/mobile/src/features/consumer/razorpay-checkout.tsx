import { useRef } from 'react';
import { Linking } from 'react-native';
import { WebView, type WebViewMessageEvent } from 'react-native-webview';

import { getRazorpayUpiHandoffUrl, isAllowedRazorpayNavigation } from './recharge-workflows.mjs';

export type RazorpayCheckoutResult = {
  razorpay_order_id: string;
  razorpay_payment_id: string;
  razorpay_signature: string;
};

export function RazorpayCheckout({
  amountPaise,
  keyId,
  orderId,
  onResult,
  onDismiss,
  onFailure,
}: {
  amountPaise: number;
  keyId: string;
  orderId: string;
  onResult: (result: RazorpayCheckoutResult) => void;
  onDismiss: () => void;
  onFailure: (description?: string) => void;
}) {
  const webViewRef = useRef<WebView<{}> | null>(null);
  const amount = JSON.stringify(amountPaise);
  const key = JSON.stringify(keyId);
  const order = JSON.stringify(orderId);
  const html = `<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"></head><body><script src="https://checkout.razorpay.com/v1/checkout.js"></script><script>
    const options = { key: ${key}, order_id: ${order}, amount: ${amount}, currency: 'INR', name: 'Worli Dairy', description: 'Wallet recharge',
      handler: function (response) { window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'success', response })); },
      modal: { ondismiss: function () { window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'dismissed' })); } } };
    const checkout = new Razorpay(options);
    checkout.on('payment.failed', function (response) { window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'failed', description: response.error && response.error.description })); });
    checkout.open();
  </script></body></html>`;

  function handleMessage(event: WebViewMessageEvent) {
    try {
      const message: unknown = JSON.parse(event.nativeEvent.data);
      if (!isRecord(message)) return;
      if (message.type === 'dismissed') {
        onDismiss();
        return;
      }
      if (message.type === 'failed') {
        onFailure(typeof message.description === 'string' ? message.description : undefined);
        return;
      }
      if (message.type !== 'success' || !isRecord(message.response)) return;
      const result = message.response;
      if (result.razorpay_order_id !== orderId
        || typeof result.razorpay_payment_id !== 'string'
        || typeof result.razorpay_signature !== 'string') return;
      onResult({
        razorpay_order_id: result.razorpay_order_id,
        razorpay_payment_id: result.razorpay_payment_id,
        razorpay_signature: result.razorpay_signature,
      });
    } catch {
      // Malformed checkout messages are ignored. The server remains authoritative.
    }
  }

  function handleNavigation(request: { url: string }) {
    if (isAllowedRazorpayNavigation(request.url)) return true;
    const upiUrl = getRazorpayUpiHandoffUrl(request.url);
    if (upiUrl) {
      void Linking.openURL(upiUrl).catch(() => onFailure('Unable to open a UPI payment app.'));
      return false;
    }
    onFailure('Blocked unexpected navigation from Razorpay checkout.');
    return false;
  }

  function handleNewWindow(event: { nativeEvent: { targetUrl: string } }) {
    const targetUrl = event.nativeEvent.targetUrl;
    if (!isAllowedRazorpayNavigation(targetUrl)) {
      const upiUrl = getRazorpayUpiHandoffUrl(targetUrl);
      if (upiUrl) {
        void Linking.openURL(upiUrl).catch(() => onFailure('Unable to open a UPI payment app.'));
        return;
      }
      const { scheme, hostname } = getNavigationLogDetails(targetUrl);
      console.warn('[Razorpay] blocked unexpected new-window navigation', { scheme, hostname });
      return;
    }
    webViewRef.current?.injectJavaScript(`window.location.assign(${JSON.stringify(targetUrl)}); true;`);
  }

  return (
    <WebView<{}>
      source={{ html }}
      javaScriptEnabled
      ref={webViewRef}
      // Keep non-HTTP schemes in the WebView routing path so they are validated before any handoff.
      originWhitelist={[
        'about:blank', 'http://*', 'https://*', 'upi://*', 'intent://*',
      ]}
      onShouldStartLoadWithRequest={handleNavigation}
      onOpenWindow={handleNewWindow}
      onMessage={handleMessage}
    />
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function getNavigationLogDetails(rawUrl: string): { scheme: string; hostname: string | null } {
  try {
    const parsedUrl = new URL(rawUrl);
    return { scheme: parsedUrl.protocol.slice(0, -1), hostname: parsedUrl.hostname || null };
  } catch {
    const scheme = /^([a-z][a-z\d+.-]*):/i.exec(rawUrl)?.[1]?.toLowerCase() ?? 'unknown';
    return { scheme, hostname: null };
  }
}
