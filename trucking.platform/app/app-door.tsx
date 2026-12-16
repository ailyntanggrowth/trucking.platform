"use client";
// LA PUERTA (16 dic 2026). Es lo único compartido entre M&A King y Five Star.
//
// Cada LINK entra DIRECTO a su compañía (lib/company-hosts.ts), sin botones:
// - makingtruckservice.com → M&A King (AneyMario, Gleybis y la dueña).
// - el dominio de Five Star → Five Star (Lázaro, y la dueña).
// 1. Si no ha entrado antes en ese teléfono, pone su correo y contraseña.
// 2. El SERVIDOR revisa si tiene permiso para esa compañía
//    (lib/active-company.ts). Si no, sale "No tienes acceso" (sin nombrar la
//    otra compañía).
// 3. Quien tiene las dos (hoy solo la dueña) cambia adentro con el botón ⇄;
//    lo que escogió se recuerda mientras la pestaña esté abierta.
// 4. Abre la app de esa compañía: app/ma-king-app.tsx o
//    app/fivestar/five-star-app.tsx. Cada app tiene su propio código.
// (La pantalla del camión con dos botones quedó guardada en
//  app-door.module.css por si algún día se quiere volver a usar.)
import { useEffect, useState } from "react";
import { useAuth } from "../lib/use-auth";
import { translate, type Lang } from "../lib/i18n";
import { listCompanies, switchCompany, type CompanyList } from "../lib/company-actions";
import { MA_KING_COMPANY_ID, FIVE_STAR_COMPANY_ID, companyForHost } from "../lib/company-hosts";
import AuthGate from "./auth-gate";
import MAKingApp from "./ma-king-app";
import FiveStarApp from "./fivestar/five-star-app";
import styles from "./app-door.module.css";

// La compañía que escogió con el ⇄ (solo quien tiene dos). Vive mientras la
// pestaña esté abierta; al cerrar la app o cerrar sesión vuelve a la del link.
export const CHOSEN_COMPANY_KEY = 'chosenCompany';
export function rememberCompany(id: string | null) {
  try { if (id) sessionStorage.setItem(CHOSEN_COMPANY_KEY, id); else sessionStorage.removeItem(CHOSEN_COMPANY_KEY); } catch {}
}

export type AppCompany = {
  companyList: CompanyList | null;
  switchingCompany: boolean; setSwitchingCompany: (v: boolean) => void;
  companyError: string; setCompanyError: (v: string) => void;
};

function setBrand(companyId: string) {
  const root = document.documentElement;
  if (companyId === FIVE_STAR_COMPANY_ID) root.dataset.brand = 'fivestar'; else delete root.dataset.brand;
  document.title = companyId === FIVE_STAR_COMPANY_ID ? 'Five Star Trucking & Logistics' : 'M&A King Truck Service';
}

export default function AppDoor() {
  const lang: Lang = 'es';
  const t = (es: string) => translate(lang, es);
  const auth = useAuth();
  const [linkCompany, setLinkCompany] = useState<string | null>(null);
  useEffect(() => { const c = companyForHost(window.location.host); setLinkCompany(c); setBrand(c); }, []);

  const [companyList, setCompanyList] = useState<CompanyList | null>(null);
  const [noAccess, setNoAccess] = useState(false);
  const [doorError, setDoorError] = useState('');
  const [switchingCompany, setSwitchingCompany] = useState(false);
  const [companyError, setCompanyError] = useState('');
  useEffect(() => {
    if (!linkCompany || auth.status !== 'ready' || !auth.accessToken) return;
    let cancelled = false;
    (async () => {
      try {
        const token = await auth.accessToken();
        let list = await listCompanies(token);
        const ids = list.companies.map(c => c.id);
        if (!ids.includes(linkCompany)) { if (!cancelled) setNoAccess(true); return; }
        let chosen: string | null = null;
        try { chosen = sessionStorage.getItem(CHOSEN_COMPANY_KEY); } catch {}
        const target = chosen && ids.includes(chosen) ? chosen : linkCompany;
        if (list.activeId !== target) { await switchCompany(token, target); list = await listCompanies(token); }
        if (!cancelled) { setBrand(list.activeId); setCompanyList(list); setNoAccess(false); setDoorError(''); }
      } catch (e) { if (!cancelled) setDoorError((e as Error).message || 'error'); }
    })();
    return () => { cancelled = true; };
  }, [linkCompany, auth.status, auth.accessToken]);
  useEffect(() => { if (auth.status === 'signedOut') { setCompanyList(null); setNoAccess(false); setDoorError(''); if (linkCompany) setBrand(linkCompany); } }, [auth.status, linkCompany]);

  if (!linkCompany) return null;
  const company: AppCompany = { companyList, switchingCompany, setSwitchingCompany, companyError, setCompanyError };
  const signOutBox = (text: string) => <main className={styles.plain}><div className={styles.inner}>
    <p className={styles.message}>{text}</p>
    <button type="button" className={styles.back} onClick={() => { rememberCompany(null); void auth.signOut(); }}>{t('Cerrar sesión')}</button>
  </div></main>;
  return <AuthGate auth={auth} lang={lang} t={t} title={linkCompany === FIVE_STAR_COMPANY_ID ? 'FIVE STAR' : 'M&A KING'}>
    {noAccess ? signOutBox(t('No tienes acceso con esta cuenta.'))
      : doorError ? signOutBox(doorError)
      : !companyList ? <p role="status" className={styles.loading}>{t('Cargando…')}</p>
      : companyList.activeId === FIVE_STAR_COMPANY_ID ? <FiveStarApp auth={auth} company={company} />
      : companyList.activeId === MA_KING_COMPANY_ID ? <MAKingApp auth={auth} company={company} />
      : signOutBox(t('No tienes acceso con esta cuenta.'))}
  </AuthGate>;
}
