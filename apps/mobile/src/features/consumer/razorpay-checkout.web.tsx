import { useEffect, useRef } from 'react';
import { View } from 'react-native';

import { StatePanel } from '@/components/ui/state-panel';
import { Text } from '@/components/ui/text';
import { createCheckoutDisposalGuard } from './recharge-workflows.mjs';
import type { RazorpayCheckoutResult } from './razorpay-checkout';

type RazorpayOptions = {
  key: string;
  order_id: string;
  amount: number;
  currency: 'INR';
  name: string;
  description: string;
  handler: (response: RazorpayCheckoutResult) => void;
  modal: { ondismiss: () => void };
};

type RazorpayInstance = {
  open(): void;
  on(event: 'payment.failed', callback: (response: { error?: { description?: string } }) => void): void;
  close(): void;
};

declare global {
  interface Window {
    Razorpay?: new (options: RazorpayOptions) => RazorpayInstance;
  }
}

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
  const callbacks = useRef({ onResult, onDismiss, onFailure });
  callbacks.current = { onResult, onDismiss, onFailure };

  useEffect(() => {
    const lifecycle = createCheckoutDisposalGuard();
    let checkout: RazorpayInstance | undefined;
    const script = document.createElement('script');
    script.src = 'https://checkout.razorpay.com/v1/checkout.js';
    script.async = true;
    script.onload = () => {
      if (lifecycle.isDisposed()) return;
      if (!window.Razorpay) {
        callbacks.current.onFailure('Razorpay checkout did not initialize.');
        return;
      }
      checkout = new window.Razorpay({
        key: keyId,
        order_id: orderId,
        amount: amountPaise,
        currency: 'INR',
        name: 'Worli Dairy',
        description: 'Wallet recharge',
        handler: (response) => callbacks.current.onResult(response),
        modal: { ondismiss: () => callbacks.current.onDismiss() },
      });
      checkout.on('payment.failed', (response) => callbacks.current.onFailure(response.error?.description));
      checkout.open();
    };
    script.onerror = () => {
      if (!lifecycle.isDisposed()) callbacks.current.onFailure('Razorpay checkout could not be loaded.');
    };
    document.head.appendChild(script);
    return () => {
      lifecycle.dispose();
      checkout?.close();
      script.remove();
    };
  }, [amountPaise, keyId, orderId]);

  return (
    <View style={{ flex: 1, minHeight: 400, justifyContent: 'center' }}>
      <Text>Opening secure Razorpay checkout…</Text>
      <StatePanel title="Payment confirmation" message="Your wallet balance updates only after the payment is confirmed." />
    </View>
  );
}
