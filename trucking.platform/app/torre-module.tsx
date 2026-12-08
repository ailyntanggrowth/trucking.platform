"use client";
import { useCallback, useEffect, useState, type DragEvent, type FormEvent } from 'react';
import { cancelFromTorre, completeTorreReview, createTorreUpload, dismissTorreItem, getTorreDocumentUrl, readTorreDocument } from '../lib/torre-actions';
import type { ReviewFields, TorreItem } from '../lib/torre';
import type { TorreController } from '../lib/use-torre';
import type { LoadsController } from '../lib/use-loads';
import type { FleetController } from '../lib/use-fleet';
import { supabaseBrowser } from '../lib/supabase-browser';
import { dayLabel, money } from '../lib/format';
import TorreWhatsApp from './torre-whatsapp';
import styles from './torre.module.css';

// Las fotos del teléfono pesan mucho: se reducen antes de subirlas, sin bajar
// tanto que se pierdan los números.
async function shrinkPhoto(file: File): Promise<File> {
  if (!file.type.startsWith('image/') || file.size < 1_500_000) return file;
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, 2400 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bitmap.width * scale); canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.85));
    return blob ? new File([blob], file.name.replace(/\.\w+$/, '') + '.jpg', { type: 'image/jpeg' }) : file;
  } catch { return file; }
}

const EXTENSIONS: Record<string, string> = { 'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };

// Un archivo pegado o arrastrado a veces llega sin extensión o sin tipo: se
// completa uno con el otro. Devuelve null si no es PDF ni foto.
function usableFile(file: File): File | null {
  const extension = file.name.includes('.') ? file.name.split('.').pop()!.toLowerCase() : '';
  const type = EXTENSIONS[file.type] ? file.type : Object.keys(EXTENSIONS).find(k => EXTENSIONS[k] === (extension === 'jpeg' ? 'jpg' : extension));
  if (!type) return null;
  const name = extension === EXTENSIONS[type] || (extension === 'jpeg' && type === 'image/jpeg') ? file.name : `${file.name || 'pegado'}.${EXTENSIONS[type]}`;
  return new File([file], name, { type });
}

export default function TorreModule({ torre, loads, fleet, t }: { torre: TorreController; loads: LoadsController; fleet: FleetController; t: (es: string) => string }) {
  const [reading, setReading] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; message: string } | null>(null);
  const drivers = fleet.state.drivers.filter(d => d.active).sort((a, b) => a.name.localeCompare(b.name));
  const driverName = (id: string) => fleet.state.drivers.find(d => d.id === id)?.name || '—';
  const review = torre.items.filter(i => i.status === 'review');
  const cancelled = torre.items.filter(i => i.status === 'cancelled');
  const done = torre.items.filter(i => i.status === 'added' || i.status === 'duplicate');

  // Copiar en WhatsApp y pegar aquí (pedido explícito, 4 dic), o arrastrar.
  const [picked, setPicked] = useState<File | null>(null), [dragging, setDragging] = useState(false);
  const take = useCallback((files: FileList | undefined | null) => {
    if (!files?.length) return;
    const file = usableFile(files[0]);
    if (!file) { setNotice({ ok: false, message: t('Eso no es un PDF ni una foto.') }); return; }
    setPicked(file);
    setNotice(files.length > 1 ? { ok: false, message: t('Va uno a la vez: tomé el primero.') } : null);
  }, [t]);
  useEffect(() => {
    const paste = (event: ClipboardEvent) => {
      const files = event.clipboardData?.files;
      if (files?.length) { event.preventDefault(); take(files); return; }
      // Pegar texto en una casilla sigue funcionando normal.
      if (!(event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement)) setNotice({ ok: false, message: t('No llegó ningún archivo al pegar. Prueba arrastrándolo hasta el recuadro.') });
    };
    window.addEventListener('paste', paste);
    return () => window.removeEventListener('paste', paste);
  }, [take, t]);
  const drop = (event: DragEvent) => { event.preventDefault(); setDragging(false); take(event.dataTransfer.files); };

  async function upload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (reading) return;
    const form = event.currentTarget;
    const fields = new FormData(form);
    if (!picked || !picked.size) { setNotice({ ok: false, message: t('Pega o escoge el PDF o la foto.') }); return; }
    setReading(true); setNotice(null);
    try {
      const file = await shrinkPhoto(picked);
      const slot = await createTorreUpload(await torre.getAccessToken(), file.name);
      if (!slot.ok || !slot.path || !slot.token) { setNotice(slot); return; }
      const sent = await supabaseBrowser().storage.from('ai-documents').uploadToSignedUrl(slot.path, slot.token, file, { contentType: file.type });
      if (sent.error) { setNotice({ ok: false, message: t('No se pudo subir el archivo. Vuelve a intentarlo.') }); return; }
      setNotice(await readTorreDocument(await torre.getAccessToken(), slot.path, file.name, String(fields.get('driver') || '')));
      form.reset(); setPicked(null);
      await Promise.all([torre.refresh(), loads.refresh()]);
    } catch (e) {
      console.error(e);
      setNotice({ ok: false, message: t('No se pudo terminar la lectura. Revisa la Torre antes de volver a subirlo.') });
      void torre.refresh(); void loads.refresh();
    } finally { setReading(false); }
  }

  async function openDocument(id: string) {
    // La ventana se abre antes de esperar la respuesta; si no, el iPhone la bloquea.
    const opened = window.open('', '_blank');
    const result = await getTorreDocumentUrl(await torre.getAccessToken(), id).catch(() => ({ ok: false, url: '' }));
    if (!result.ok) { opened?.close(); setNotice({ ok: false, message: t('No se pudo abrir el documento.') }); return; }
    if (opened) opened.location.href = result.url; else window.location.href = result.url;
  }

  async function dismiss(id: string) {
    const result = await dismissTorreItem(await torre.getAccessToken(), id).catch(() => ({ ok: false, message: t('No se pudo quitar.') }));
    if (!result.ok) setNotice(result);
    await torre.refresh();
  }

  async function saved(message: string) {
    setNotice({ ok: true, message });
    await Promise.all([torre.refresh(), loads.refresh()]);
  }

  return <div className={styles.torre}>
    {torre.error && <div role="alert" className={styles.error}>{torre.error}</div>}
    <TorreWhatsApp getAccessToken={torre.getAccessToken} drivers={drivers} t={t} />

    <form className={styles.card} onSubmit={upload}>
      <h3>{t('Subir una carga')}</h3>
      <div className={`${styles.drop} ${dragging ? styles.dragging : ''}`} onDragOver={e => { e.preventDefault(); setDragging(true); }} onDragLeave={() => setDragging(false)} onDrop={drop}>
        {picked
          ? <><strong>{picked.name}</strong><button type="button" disabled={reading} onClick={() => setPicked(null)}>{t('Cambiar')}</button></>
          : <><strong>{t('Pega aquí (Command + V)')}</strong><span>{t('o arrastra el PDF o la foto hasta este recuadro, o escógelo:')}</span>
            {/* Solo en teléfono/tableta (pedido explícito, 8 dic): el iPhone únicamente muestra "Pegar" sobre una casilla editable, no sobre un recuadro. */}
            <div className={styles.pasteSlot} role="textbox" aria-label={t('Mantén presionado aquí y toca Pegar')} contentEditable suppressContentEditableWarning inputMode="none" spellCheck={false} autoCorrect="off" autoCapitalize="off"
              onBeforeInput={e => e.preventDefault()} onPaste={e => e.preventDefault()} onDrop={e => e.preventDefault()}>{t('Mantén presionado aquí y toca Pegar')}</div>
            <input aria-label={t('Escoger PDF o foto')} type="file" accept="application/pdf,image/jpeg,image/png,image/webp" onChange={e => { take(e.target.files); e.target.value = ''; }} /></>}
      </div>
      <div className={styles.fields}>
        <label>{t('Chofer (como lo escriben en el grupo)')}<input name="driver" autoComplete="off" /></label>
      </div>
      <button className={styles.primary} disabled={reading}>{reading ? t('Leyendo… puede tardar un minuto') : t('Leer con IA')}</button>
      <p className={styles.note}>{t('Si todo se lee claro, la carga se guarda en la tabla de una vez.')}</p>
    </form>

    {notice && <div role="status" className={notice.ok ? styles.success : styles.error}>{notice.message}</div>}

    <section>
      <h3>{t('Por revisar')} {review.length > 0 && <span className={styles.count}>{review.length}</span>}</h3>
      {!torre.ready && !torre.error ? <p className={styles.empty}>{t('Cargando…')}</p>
        : review.length === 0 ? <p className={styles.empty}>{t('Nada pendiente.')}</p>
        : review.map(item => {
          const who = item.driverId ? driverName(item.driverId) : item.messageText || item.extracted.driverName;
          if (item.reading) return <div key={item.id} className={styles.row}><div><strong>{t('Leyendo…')}</strong><span>{item.fileName || item.messageText}</span></div></div>;
          if (item.kind === 'cancel') return <CancelCard key={item.id} item={item} who={item.driverId ? driverName(item.driverId) : ''} torre={torre} t={t} onSaved={saved} onDismiss={() => dismiss(item.id)} />;
          // La llave cambia cuando llega el nombre del chofer, para que la casilla se actualice.
          return <ReviewCard key={`${item.id}-${item.driverId}`} item={item} who={who} drivers={drivers} torre={torre} t={t} onSaved={saved} onOpen={() => openDocument(item.id)} onDismiss={() => dismiss(item.id)} />;
        })}
    </section>

    <section>
      <h3>{t('Canceladas')}</h3>
      {cancelled.length === 0 ? <p className={styles.empty}>{t('Ninguna todavía.')}</p>
        : cancelled.map(item => <div key={item.id} className={styles.row}>
          <div><strong>{item.extracted.loadNumber}</strong><span>{driverName(item.driverId)}</span>{item.messageText && <span>«{item.messageText}»</span>}</div>
          <button onClick={() => dismiss(item.id)}>{t('Quitar')}</button>
        </div>)}
    </section>

    <section>
      <h3>{t('Leídas por la IA')}</h3>
      {done.length === 0 ? <p className={styles.empty}>{t('Todavía no hay ninguna.')}</p>
        : done.map(item => {
          const load = loads.state.loads.find(l => l.id === item.loadId);
          return <div key={item.id} className={styles.row}>
            <div>
              <strong>{load?.loadNumber || item.extracted.loadNumber}</strong>
              <span className={item.status === 'added' ? styles.tagAdded : styles.tagRepeated}>{item.status === 'added' ? t('Puesta en la tabla') : t('Ya estaba puesta')}</span>
              {load && <span>{driverName(load.driverId)} · {money(load.amount)} · {dayLabel(load.pickupDate)}{load.deliveryDate ? ` → ${dayLabel(load.deliveryDate)}` : ''} · {load.pickupState}-{load.deliveryState}</span>}
            </div>
            <div className={styles.actions}>
              <button onClick={() => openDocument(item.id)}>{t('Ver documento')}</button>
              <button onClick={() => dismiss(item.id)}>{t('Quitar')}</button>
            </div>
          </div>;
        })}
    </section>
  </div>;
}

function ReviewCard({ item, who, drivers, torre, t, onSaved, onOpen, onDismiss }: {
  item: TorreItem; who: string; drivers: { id: string; name: string }[]; torre: TorreController; t: (es: string) => string;
  onSaved: (message: string) => void; onOpen: () => void; onDismiss: () => void;
}) {
  const x = item.extracted;
  const [fields, setFields] = useState<ReviewFields>({
    loadNumber: x.loadNumber, driverId: item.driverId, amount: x.totalPay,
    pickupDate: x.pickupDate, pickupState: x.pickupState, deliveryDate: x.deliveryDate, deliveryState: x.deliveryState,
  });
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [confirm, setConfirm] = useState(false);
  const set = (key: keyof ReviewFields) => (e: { target: { value: string } }) => {
    setFields(f => ({ ...f, [key]: key === 'amount' ? Number(e.target.value) : e.target.value }));
    setConfirm(false); setError('');
  };

  async function save(force: boolean) {
    if (busy) return; setBusy(true); setError('');
    try {
      const result = await completeTorreReview(await torre.getAccessToken(), item.id, fields, force);
      if (result.ok) { onSaved(result.message); return; }
      setError(result.message); setConfirm(Boolean(result.needsConfirm));
    } catch (e) { console.error(e); setError(t('No se pudo guardar. Vuelve a intentarlo.')); }
    finally { setBusy(false); }
  }

  return <form className={`${styles.card} ${styles.reviewCard}`} onSubmit={e => { e.preventDefault(); void save(false); }}>
    {/* De quién es la carga, en grande: es lo más importante del aviso (pedido explícito, 4 dic). */}
    <h4 className={styles.who}><span>{t('Revisa la carga de')}</span>{who || t('No sé de quién es')}</h4>
    <p className={styles.fileName}>{x.loadNumber ? `${t('Carga')} ${x.loadNumber} · ` : ''}{item.fileName}</p>
    {item.messageText && <p className={styles.fileName}>{t('Escribieron')}: «{item.messageText}»</p>}
    <ul className={styles.reasons}>{item.reasons.map(r => <li key={r}>{r}</li>)}</ul>
    <button type="button" onClick={onOpen}>{t('Ver documento')}</button>
    <div className={styles.fields}>
      <label>{t('Número de carga')}<input value={fields.loadNumber} onChange={set('loadNumber')} /></label>
      <label>{t('Chofer')}<select value={fields.driverId} onChange={set('driverId')}><option value="">{t('Escoge…')}</option>{drivers.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}</select></label>
      <label>{t('Precio')}<input type="number" inputMode="decimal" min="0" step="0.01" value={fields.amount || ''} onChange={set('amount')} /></label>
      <label>{t('Fecha de recogida')}<input type="date" value={fields.pickupDate} onChange={set('pickupDate')} /></label>
      <label>{t('Estado de recogida')}<input maxLength={2} value={fields.pickupState} onChange={set('pickupState')} /></label>
      <label>{t('Fecha de entrega')}<input type="date" value={fields.deliveryDate} onChange={set('deliveryDate')} /></label>
      <label>{t('Estado de entrega')}<input maxLength={2} value={fields.deliveryState} onChange={set('deliveryState')} /></label>
    </div>
    {error && <div role="alert" className={styles.error}>{error}</div>}
    <div className={styles.actions}>
      {confirm
        ? <button type="button" className={styles.primary} disabled={busy} onClick={() => void save(true)}>{t('Sí, guardarla igual')}</button>
        : <button className={styles.primary} disabled={busy}>{busy ? t('Guardando…') : t('Guardar en la tabla')}</button>}
      <button type="button" disabled={busy} onClick={onDismiss}>{t('Quitar')}</button>
    </div>
  </form>;
}

// El grupo avisó de una cancelación y no está claro cuál es: ella escoge.
function CancelCard({ item, who, torre, t, onSaved, onDismiss }: {
  item: TorreItem; who: string; torre: TorreController; t: (es: string) => string;
  onSaved: (message: string) => void; onDismiss: () => void;
}) {
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [chosen, setChosen] = useState('');

  async function cancel(loadId: string) {
    if (busy) return; setBusy(true); setError('');
    try {
      const result = await cancelFromTorre(await torre.getAccessToken(), item.id, loadId);
      if (result.ok) { onSaved(result.message); return; }
      setError(result.message);
    } catch (e) { console.error(e); setError(t('No se pudo cancelar. Vuelve a intentarlo.')); }
    finally { setBusy(false); }
  }

  return <div className={`${styles.card} ${styles.reviewCard}`}>
    <h4 className={styles.who}><span>{t('Dijeron que se canceló')}</span>{who || t('No sé de quién es')}</h4>
    <p className={styles.fileName}>{t('Escribieron')}: «{item.messageText}»</p>
    <ul className={styles.reasons}>{item.reasons.map(r => <li key={r}>{r}</li>)}</ul>
    {item.candidates.map(c => <div key={c.id} className={styles.actions}>
      {chosen === c.id
        ? <><button type="button" className={styles.primary} disabled={busy} onClick={() => void cancel(c.id)}>{t('Sí, cancelar')} {c.label}</button><button type="button" onClick={() => setChosen('')}>{t('No')}</button></>
        : <button type="button" disabled={busy} onClick={() => setChosen(c.id)}>{t('Cancelar')}: {c.label}</button>}
    </div>)}
    {error && <div role="alert" className={styles.error}>{error}</div>}
    <button type="button" disabled={busy} onClick={onDismiss}>{t('Quitar aviso')}</button>
  </div>;
}
