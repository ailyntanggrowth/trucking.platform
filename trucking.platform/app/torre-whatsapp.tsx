"use client";
// Conexión con WhatsApp dentro de la Torre de Control (solo la dueña): conectar
// con el código QR, encender/apagar, escoger los grupos y los apodos.
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  addWhatsAppNickname, connectWhatsApp, disconnectWhatsApp, getWaOverview, listWhatsAppGroups, pollWhatsApp,
  removeWhatsAppNickname, setWhatsAppEnabled, setWhatsAppGroup, type WaOverview, type WaResult,
} from '../lib/wa-actions';
import styles from './torre.module.css';

type Props = { getAccessToken: () => Promise<string>; drivers: { id: string; name: string }[]; t: (es: string) => string };

export default function TorreWhatsApp({ getAccessToken, drivers, t }: Props) {
  const [data, setData] = useState<WaOverview | null>(null);
  const [qr, setQr] = useState(''), [waiting, setWaiting] = useState(false);
  const [busy, setBusy] = useState(false), [notice, setNotice] = useState<WaResult | null>(null);
  const [allGroups, setAllGroups] = useState<{ id: string; name: string }[] | null>(null), [search, setSearch] = useState('');
  const [leaving, setLeaving] = useState(false);

  const load = useCallback(async () => {
    try { setData(await getWaOverview(await getAccessToken())); }
    catch (e) { console.error(e); setNotice({ ok: false, message: t('No se pudo abrir la parte de WhatsApp.') }); }
  }, [getAccessToken, t]);
  useEffect(() => { void load(); }, [load]);

  // Mientras se muestra el código QR: mirar si ya lo escaneó y renovarlo (vence pronto).
  useEffect(() => {
    if (!waiting) return;
    let ticks = 0, working = false;
    const timer = window.setInterval(async () => {
      if (working) return;
      working = true; ticks++;
      try {
        const result = await pollWhatsApp(await getAccessToken(), !qr || ticks % 6 === 0);
        if (result.state === 'open') { setWaiting(false); setQr(''); setNotice({ ok: true, message: t('¡WhatsApp conectado! Ahora enciende tu grupo.') }); await load(); }
        else if (result.qr) setQr(result.qr);
        if (ticks > 60) { setWaiting(false); setQr(''); setNotice({ ok: false, message: t('El código venció. Toca "Conectar WhatsApp" otra vez.') }); }
      } catch (e) { console.error(e); }
      finally { working = false; }
    }, 4000);
    return () => window.clearInterval(timer);
  }, [waiting, qr, getAccessToken, load, t]);

  async function run(action: (token: string) => Promise<WaResult>) {
    if (busy) return null;
    setBusy(true); setNotice(null);
    try {
      const result = await action(await getAccessToken());
      if (result.message) setNotice(result);
      await load();
      return result;
    } catch (e) { console.error(e); setNotice({ ok: false, message: t('No se pudo hacer. Vuelve a intentarlo.') }); return null; }
    finally { setBusy(false); }
  }

  async function connect() {
    const result = await run(connectWhatsApp);
    if (result?.ok && result.qr !== undefined) { setQr(result.qr); setWaiting(true); }
  }

  async function showGroups() {
    if (busy) return; setBusy(true); setNotice(null);
    try {
      const result = await listWhatsAppGroups(await getAccessToken());
      if (result.ok) setAllGroups(result.groups); else setNotice(result);
    } catch (e) { console.error(e); setNotice({ ok: false, message: t('No se pudo traer la lista de grupos. Vuelve a intentarlo.') }); }
    finally { setBusy(false); }
  }

  async function addNickname(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget, fields = new FormData(form);
    const result = await run(token => addWhatsAppNickname(token, String(fields.get('nickname') || ''), String(fields.get('driver') || '')));
    if (result?.ok) form.reset();
  }

  if (!data) return <section className={styles.card}><h3>WhatsApp</h3>{notice ? <div role="alert" className={styles.error}>{notice.message}</div> : <p className={styles.empty}>{t('Cargando…')}</p>}</section>;

  const connected = data.state === 'open';
  const on = new Set(data.groups.map(g => g.id));
  const wanted = search.trim().toLowerCase();
  const shown = (allGroups ?? []).filter(g => !wanted || g.name.toLowerCase().includes(wanted));
  const status = !data.configured ? t('Falta configurar el mensajero en Vercel.')
    : data.state === 'error' ? data.problem
    : connected ? (data.enabled ? t('Conectado y leyendo ✅') : t('Conectado, pero apagado ⏸️'))
    : t('No está conectado.');

  return <section className={styles.card}>
    <h3>WhatsApp</h3>
    <p className={styles.status}>{status}</p>
    {notice && <div role="status" className={notice.ok ? styles.success : styles.error}>{notice.message}</div>}

    {data.configured && !connected && <>
      <p className={styles.note}>{t('Al escanear el código autorizas la conexión de tu número. La plataforma recibe los mensajes, pero solo guarda y lee los de los grupos que enciendas.')}</p>
      <button type="button" className={styles.primary} disabled={busy || waiting} onClick={() => void connect()}>{busy ? t('Preparando…') : t('Conectar WhatsApp')}</button>
      {waiting && <div className={styles.qr}>
        {qr ? <img src={qr} alt={t('Código QR para conectar WhatsApp')} width={280} height={280} /> : <p className={styles.empty}>{t('Preparando el código…')}</p>}
        <p className={styles.note}>{t('En tu teléfono: WhatsApp → Ajustes → Dispositivos vinculados → Vincular un dispositivo, y apunta a este código.')}</p>
        <button type="button" onClick={() => { setWaiting(false); setQr(''); }}>{t('Cerrar')}</button>
      </div>}
    </>}

    {connected && <div className={styles.actions}>
      <button type="button" className={data.enabled ? '' : styles.primary} disabled={busy} onClick={() => void (data.enabled ? run(token => setWhatsAppEnabled(token, false)) : run(connectWhatsApp))}>{data.enabled ? t('Apagar') : t('Encender')}</button>
      {leaving
        ? <><button type="button" className={styles.primary} disabled={busy} onClick={() => { setLeaving(false); setAllGroups(null); void run(disconnectWhatsApp); }}>{t('Sí, desconectar')}</button><button type="button" onClick={() => setLeaving(false)}>{t('No')}</button></>
        : <button type="button" disabled={busy} onClick={() => setLeaving(true)}>{t('Desconectar WhatsApp')}</button>}
    </div>}

    {(connected || data.groups.length > 0) && <div className={styles.block}>
      <h4>{t('Grupos que leo')}</h4>
      {data.groups.length === 0 && <p className={styles.empty}>{t('Ninguno todavía.')}</p>}
      {data.groups.map(g => <div key={g.id} className={styles.row}>
        <div><strong>{g.name}</strong></div>
        <button type="button" disabled={busy} onClick={() => void run(token => setWhatsAppGroup(token, g.id, g.name, false))}>{t('Dejar de leer')}</button>
      </div>)}
      {connected && (allGroups === null
        ? <button type="button" disabled={busy} onClick={() => void showGroups()}>{busy ? t('Buscando… puede tardar') : t('Agregar un grupo')}</button>
        : <>
          <input aria-label={t('Buscar grupo')} placeholder={t('Buscar grupo…')} value={search} onChange={e => setSearch(e.target.value)} />
          <div className={styles.groupList}>
            {shown.filter(g => !on.has(g.id)).map(g => <div key={g.id} className={styles.row}>
              <div><strong>{g.name}</strong></div>
              <button type="button" disabled={busy} onClick={() => void run(token => setWhatsAppGroup(token, g.id, g.name, true))}>{t('Leer este')}</button>
            </div>)}
          </div>
          <button type="button" onClick={() => { setAllGroups(null); setSearch(''); }}>{t('Cerrar la lista')}</button>
        </>)}
    </div>}

    <details className={styles.block}>
      <summary>{t('Apodos de los choferes')} ({data.nicknames.length})</summary>
      {data.nicknames.map(n => <div key={n.id} className={styles.row}>
        <div><strong>{n.nickname}</strong><span>{drivers.find(d => d.id === n.driverId)?.name || '—'}</span></div>
        <button type="button" disabled={busy} onClick={() => void run(token => removeWhatsAppNickname(token, n.id))}>{t('Quitar')}</button>
      </div>)}
      <form className={styles.fields} onSubmit={addNickname}>
        <label>{t('Apodo')}<input name="nickname" autoComplete="off" /></label>
        <label>{t('Chofer')}<select name="driver" defaultValue=""><option value="">{t('Escoge…')}</option>{drivers.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}</select></label>
        <button disabled={busy}>{t('Agregar apodo')}</button>
      </form>
    </details>
  </section>;
}
