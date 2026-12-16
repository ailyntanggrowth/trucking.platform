"use client";
import type { FleetController } from '../lib/use-fleet';
import { isCargoDriver } from '../lib/fleet';
import { Users } from 'lucide-react';
import { useIsFiveStar } from '../lib/company-context';
import styles from './cargas-flota.module.css';

// Módulo "Choferes Activos" (pedido explícito, 3 dic): lo que antes era la tira
// de arriba de Cargas, ahora en su propio módulo. "Ver flota completa" (la
// pantalla de choferes, camiones, trailers y documentos) se eliminó a pedido de
// ella; si hace falta, está en el historial de git.
const FLEET_GROUPS = ['Mario', 'Owner Operators', 'Lázaro'] as const;
const GROUP_TONE: Record<string, string> = { Mario: 'wine', 'Owner Operators': 'blue', 'Lázaro': 'green' };

export default function ActiveDriversModule({ fleet, t }: { fleet: FleetController; t: (es: string) => string }) {
  const isFiveStar = useIsFiveStar();
  const activeByGroup = FLEET_GROUPS.filter(g => !isFiveStar || g !== 'Mario').map(g => ({ group: g, drivers: fleet.state.drivers.filter(d => d.active && d.group === g && isCargoDriver(d)) }));
  const total = activeByGroup.reduce((n, g) => n + g.drivers.length, 0);

  return <div className={styles.wrap}>
    {fleet.error && <p className={styles.empty} role="alert">{fleet.error} <button onClick={() => void fleet.refresh()}>{t('Reintentar')}</button></p>}
    <section className={styles.driverStrip}>
      <div className={styles.driverStripHeader}>
        <h3><Users size={16} /> {t('Choferes activos')}</h3>
      </div>
      {total ? <div className={styles.driverColumns}>{activeByGroup.filter(g => g.drivers.length).map(g => <div className={styles.driverGroup} data-tone={GROUP_TONE[g.group]} key={g.group}>
        <span className={styles.driverGroupLabel}>{g.group === 'Mario' ? t('Grupo Mario') : g.group === 'Owner Operators' ? t('Owner Operators') : t('Grupo Lázaro')} <span className={styles.driverGroupCount}>{g.drivers.length}</span></span>
        <ul className={styles.driverList}>{g.drivers.map(d => <li className={styles.driverChip} key={d.id}>{d.name}</li>)}</ul>
      </div>)}</div>
        : <p className={styles.empty}>{fleet.ready ? t('No hay choferes activos todavía.') : t('Cargando…')}</p>}
    </section>
  </div>;
}
