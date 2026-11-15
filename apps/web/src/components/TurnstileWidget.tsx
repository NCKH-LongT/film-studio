'use client';
import { useEffect, useRef } from 'react';

declare global { interface Window { turnstile?: { render: (node: HTMLElement, options: { sitekey: string; callback: (token: string) => void; 'expired-callback': () => void }) => string; reset: (id?: string) => void; remove: (id: string) => void } } }

export function TurnstileWidget({ siteKey, onToken, resetSignal }: { siteKey: string; onToken: (token: string) => void; resetSignal: number }) {
  const node = useRef<HTMLDivElement>(null);
  const widgetId = useRef<string | null>(null);
  useEffect(() => {
    if (!siteKey || !node.current) return;
    let cancelled = false;
    const render = () => { if (!cancelled && node.current && window.turnstile && !widgetId.current) widgetId.current = window.turnstile.render(node.current, { sitekey: siteKey, callback: onToken, 'expired-callback': () => onToken('') }); };
    if (window.turnstile) render();
    else {
      const script = document.getElementById('film-turnstile-script') as HTMLScriptElement | null;
      if (script) script.addEventListener('load', render, { once: true });
      else { const added = document.createElement('script'); added.id = 'film-turnstile-script'; added.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'; added.async = true; added.onload = render; document.head.appendChild(added); }
    }
    return () => { cancelled = true; if (widgetId.current) window.turnstile?.remove(widgetId.current); widgetId.current = null; };
  }, [siteKey, onToken]);
  useEffect(() => { if (resetSignal && widgetId.current) window.turnstile?.reset(widgetId.current); }, [resetSignal]);
  return siteKey ? <div ref={node} aria-label="Cloudflare xác minh đăng nhập" /> : null;
}
