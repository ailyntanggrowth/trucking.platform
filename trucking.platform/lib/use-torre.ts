"use client";
import { useCallback, useEffect, useState } from 'react';
import type { TorreItem } from './torre';
import { getTorreItems } from './torre-actions';

// Avisos de la Torre de Control. Se piden al abrir y cada vez que la app vuelve
// a primer plano, para que el número rojo esté al día.
export function useTorre(getAccessToken: () => Promise<string>, enabled: boolean) {
  const [items, setItems] = useState<TorreItem[]>([]), [ready, setReady] = useState(false), [error, setError] = useState('');
  const refresh = useCallback(async () => {
    if (!enabled) return;
    try { setItems(await getTorreItems(await getAccessToken())); setReady(true); setError(''); }
    catch (e) { console.error(e); setError('No se pudo abrir la Torre de Control. Vuelve a intentarlo.'); }
  }, [getAccessToken, enabled]);
  useEffect(() => {
    void refresh();
    const wake = () => { if (document.visibilityState !== 'hidden') void refresh(); };
    window.addEventListener('focus', wake);
    document.addEventListener('visibilitychange', wake);
    window.addEventListener('pageshow', wake);
    // Las cargas del grupo llegan solas: se vuelve a mirar cada 30 segundos.
    const timer = window.setInterval(wake, 30_000);
    return () => { window.clearInterval(timer); window.removeEventListener('focus', wake); document.removeEventListener('visibilitychange', wake); window.removeEventListener('pageshow', wake); };
  }, [refresh]);
  const pending = items.filter(i => i.status === 'review').length;
  return { items, pending, ready, error, refresh, getAccessToken };
}
export type TorreController = ReturnType<typeof useTorre>;
