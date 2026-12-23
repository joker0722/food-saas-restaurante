'use client';

import { useEffect, useState } from 'react';
import { Check, Cookie, ShieldCheck } from 'lucide-react';

const STORAGE_KEY = 'fs_cookie_consent_v1';

export function triggerCookieConsentIfNeeded() {
  if (typeof window === 'undefined') return;
  if (!localStorage.getItem(STORAGE_KEY)) {
    sessionStorage.setItem('fs_cookie_pending', '1');
    window.dispatchEvent(new Event('fs:show-cookie-consent'));
  }
}

export function CookieConsentBanner() {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const onTrigger = () => {
      if (!localStorage.getItem(STORAGE_KEY)) {
        setVisible(true);
      }
    };
    if (sessionStorage.getItem('fs_cookie_pending')) onTrigger();
    window.addEventListener('fs:show-cookie-consent', onTrigger);
    return () => window.removeEventListener('fs:show-cookie-consent', onTrigger);
  }, []);

  if (!visible) return null;

  const choose = (choice: 'accepted' | 'essential_only') => {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ choice, updatedAt: new Date().toISOString() })
    );
    if (choice === 'accepted') {
      const store = sessionStorage.getItem('fs_current_store');
      if (store) localStorage.setItem('fs_last_store', store);
    } else localStorage.removeItem('fs_last_store');
    sessionStorage.removeItem('fs_cookie_pending');
    setVisible(false);
  };

  return (
    <div className="fixed inset-x-0 bottom-3 z-[150] mx-auto max-w-xl px-3 sm:bottom-5">
      <div className="rounded-3xl border border-zinc-700/80 bg-zinc-900/95 p-4 shadow-2xl shadow-black/70 backdrop-blur-xl sm:p-5">
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-amber-500/15 text-amber-400">
            <Cookie className="h-5 w-5" />
          </div>
          <div className="min-w-0 flex-1">
            <h3 className="flex items-center gap-1.5 text-sm font-black text-white">
              Cookies & Privacidade (LGPD)
              <ShieldCheck className="h-4 w-4 text-emerald-400" />
            </h3>
            <p className="mt-1 text-xs leading-relaxed text-zinc-400">
              Os cookies essenciais mantêm sua sessão ativa. Se aceitar os opcionais, vamos lembrar a última loja neste aparelho. A permissão de localização é separada.
            </p>
          </div>
        </div>

        <div className="mt-4 grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => choose('essential_only')}
            className="rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-2.5 text-xs font-bold text-zinc-300 transition hover:border-zinc-500 hover:text-white"
          >
            Recusar Opcionais
          </button>
          <button
            type="button"
            onClick={() => choose('accepted')}
            className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-orange-600 to-amber-500 px-3 py-2.5 text-xs font-black text-white shadow-lg shadow-orange-600/25 transition hover:brightness-110"
          >
            <Check className="h-4 w-4 shrink-0" /> Aceitar Cookies
          </button>
        </div>
      </div>
    </div>
  );
}
