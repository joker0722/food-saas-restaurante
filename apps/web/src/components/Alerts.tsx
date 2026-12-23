'use client';
import { useState } from 'react';
import { apiFetch } from '@/lib/api';
export function Alerts({ token }: { token?: string }) {
  const [status, set] = useState('');
  async function subscribe() {
    try {
      if (!('serviceWorker' in navigator) || !('PushManager' in window))
        return set('Avisos indisponíveis neste navegador');
      if ((await Notification.requestPermission()) !== 'granted') return set('Permissão não concedida');
      await navigator.serviceWorker.register('/sw.js');
      const reg = await navigator.serviceWorker.ready;
      const { key } = await apiFetch<{ key: string }>('/api/v1/public/push-key');
      const sub =
        (await reg.pushManager.getSubscription()) ??
        (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key }));
      await apiFetch(
        token ? '/api/v1/public/orders/track/' + token + '/alerts' : '/api/v1/auth/alerts',
        { method: 'POST', body: JSON.stringify(sub) },
      );
      set('Avisos ativados');
    } catch {
      set('Não foi possível ativar os avisos');
    }
  }
  return (
    <button
      className="mr-2 min-h-11 rounded-xl bg-orange-400/10 px-4 text-sm font-bold text-orange-300"
      onClick={subscribe}
    >
      {status || 'Ativar avisos de pedidos'}
    </button>
  );
}
