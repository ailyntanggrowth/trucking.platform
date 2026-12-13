"use client";
// Letrero rojo arriba de la Torre de Control cuando WhatsApp (Evolution) no está
// conectado. Se revisa al abrir, cada minuto y al volver a la pestaña.
import { useCallback, useEffect, useState } from 'react';
import { getWaAlert } from '../lib/wa-actions';
import styles from './torre.module.css';

export default function TorreWaAlert({ getAccessToken, t }: { getAccessToken: () => Promise<string>; t: (es: string) => string }) {
  const [message, setMessage] = useState('');
  const check = useCallback(async () => {
    try { const alert = await getWaAlert(await getAccessToken()); setMessage(alert.down ? alert.message : ''); }
    catch (e) { console.error(e); }
  }, [getAccessToken]);
  useEffect(() => {
    void check();
    const timer = window.setInterval(check, 60_000);
    const onFocus = () => { if (document.visibilityState === 'visible') void check(); };
    document.addEventListener('visibilitychange', onFocus);
    return () => { window.clearInterval(timer); document.removeEventListener('visibilitychange', onFocus); };
  }, [check]);
  if (!message) return null;
  return <div role="alert" className={styles.waDown}>{t(message)}</div>;
}
