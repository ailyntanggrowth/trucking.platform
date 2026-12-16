"use client";

import { useEffect, useRef, useState } from "react";
import { useFleet } from "../lib/use-fleet";
import { useFuel } from "../lib/use-fuel";
import { useLoads } from "../lib/use-loads";
import { useMyLoads } from "../lib/use-my-loads";
import { useSettlements } from "../lib/use-settlements";
import { useAuth } from "../lib/use-auth";
import { money, today } from "../lib/format";
import { translate, type Lang } from "../lib/i18n";
import { Truck, DollarSign, Users, Fuel as FuelIcon, FileText, ChevronRight, LogOut, TowerControl } from "lucide-react";
import ActiveDriversModule from "./active-drivers-module";
import LoadsModule from "./loads-module";
import FuelModule from "./fuel-module";
import SettlementsModule from "./settlements-module";
import UsersModule from "./users-module";
import MyLoadsModule from "./my-loads-module";
import MyInvoiceModule from "./my-invoice-module";
import AuthGate from "./auth-gate";
import TorreModule from "./torre-module";
import { useTorre } from "../lib/use-torre";
import { listCompanies, switchCompany, type CompanyList } from "../lib/company-actions";
import { CompanyContext } from "../lib/company-context";

// Cargas y Choferes y Flota se fusionaron en una sola entrada de menú (pedido
// directo de la dueña) —  "Mis Cargas" y
// "Mi Invoice" son módulos aparte (no la misma pantalla con datos filtrados
// visualmente) — cada uno pide sus propios datos ya acotados del servidor.
const nav = [
  {name:'Torre de Control',id:'torre',icon:'01'},
  {name:'Recorrido de cada chofer',id:'recorrido',icon:'02'},
  {name:'Resumen Semanal',id:'finanzas',icon:'03'},
  {name:'Combustible',id:'combustible',icon:'04'},
  {name:'Dispatcher',id:'miinvoice',icon:'05'},
  {name:'Choferes Activos',id:'choferes',icon:'06'},
  {name:'Usuarios y Permisos',id:'usuarios',icon:'07'},
  {name:'Mis Cargas',id:'miscargas',icon:'01'},
];
const navIcons: Record<string, typeof Truck> = { choferes: Users, recorrido: Truck, combustible: FuelIcon, finanzas: FileText, usuarios: Users, miinvoice: DollarSign, miscargas: Truck, torre: TowerControl };
// Saludo de bienvenida (pedido explícito): nombre fijo de la marca, no el
// nombre de la cuenta que inició sesión.
const WELCOME_NAME = 'MARIOYANE';
const FIVE_STAR_COMPANY_ID = '00000000-0000-0000-0000-000000000002';

export default function Home() {
  const [activeModule,setActiveModule] = useState<string|null>(null);
  const lang: Lang = 'es';
  const t = (es:string) => translate(lang,es);
  const auth = useAuth();
  // Vista de prueba (pedido explícito, 7 oct): la dueña/administradora puede
  // abrir la app con ?verComo=dispatcher para ver exactamente lo que ve
  // Gleiby, sin entrar con su cuenta. Solo cambia lo que se muestra en
  // pantalla, solo si quien entró es dueña/administradora, y solo para el rol
  // dispatcher (el de chofer pide datos propios que esta cuenta no tiene).
  const realRole = auth.profile?.role;
  // Selector de compañía (solo la dueña, 15 dic 2026): M&A King y Five Star.
  const [companyList,setCompanyList] = useState<CompanyList|null>(null);
  const [switchingCompany,setSwitchingCompany] = useState(false);
  const [companyError,setCompanyError] = useState('');
  useEffect(()=>{
    if(auth.status!=='ready' || auth.profile?.role!=='owner' || !auth.accessToken) return;
    let cancelled=false;
    auth.accessToken().then(tk=>listCompanies(tk)).then(l=>{ if(!cancelled) setCompanyList(l); }).catch(()=>{});
    return ()=>{ cancelled=true; };
  },[auth.status,auth.profile?.role,auth.accessToken]);
  const activeCompany = companyList?.companies.find(c=>c.id===companyList.activeId);
  const inOtherCompany = !!companyList && companyList.activeId!==companyList.ownId;
  // Colores por compañía (15 dic 2026): Five Star en azul marino (app/theme.css); M&A sin cambios.
  // Se recuerda en el navegador para que al recargar no parpadee el color de M&A.
  const [isFiveStar,setIsFiveStar] = useState(false);
  useEffect(()=>{
    const root=document.documentElement;
    if(auth.status==='signedOut'){ delete root.dataset.brand; setIsFiveStar(false); return; }
    let brand='';
    try{ brand=localStorage.getItem('brand')||''; }catch{}
    if(companyList){ brand=companyList.activeId===FIVE_STAR_COMPANY_ID?'fivestar':''; try{ localStorage.setItem('brand',brand); }catch{} }
    if(brand) root.dataset.brand=brand; else delete root.dataset.brand;
    setIsFiveStar(brand==='fivestar');
  },[auth.status,companyList]);
  const [companyMenuOpen,setCompanyMenuOpen] = useState(false);
  const canSwitchCompany = realRole==='owner' && !!companyList && companyList.companies.length>1;
  // Nombre grande de arriba: M&A King, o el de la otra compañía ("Five Star" / "TRUCKING & LOGISTICS").
  const otherName = inOtherCompany && activeCompany ? activeCompany.name : '';
  const cut = otherName.toLowerCase().indexOf(' trucking');
  const brandTitle = otherName ? (cut>0 ? otherName.slice(0,cut) : otherName) : 'M&A King';
  const brandSubtitle = otherName ? (cut>0 ? otherName.slice(cut+1).toUpperCase() : '') : 'TRUCKING SERVICE';
  const brandInitials = otherName ? brandTitle.split(/\s+/).map(w=>w[0]).join('').slice(0,3).toUpperCase() : 'M&A';
  async function changeCompany(id:string){
    if(!auth.accessToken || !companyList || id===companyList.activeId) return;
    setSwitchingCompany(true); setCompanyError('');
    try{ await switchCompany(await auth.accessToken(),id); window.location.reload(); }
    catch(e){ setCompanyError((e as Error).message); setSwitchingCompany(false); }
  }
  const previewAsDispatcher = (realRole === 'owner' || realRole === 'admin') && typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('verComo') === 'dispatcher';
  const role = previewAsDispatcher ? 'dispatcher' : realRole;
  const isDriver = role === 'driver';
  // La dispatcher ve Cargas completo pero de solo lectura (pedido explícito):
  // no puede registrar, editar, cancelar, reportar roturas ni marcar salario
  // pagado — solo Dueño/Administrador.
  const canEditLoads = role === 'owner' || role === 'admin';
  // No hay Dashboard: la dueña lo eliminó por sentirse repetido con lo que ya
  // muestran los módulos. "Casa": Choferes Activos para el administrador,
  // Resumen Semanal para la dispatcher y Mis Cargas para un chofer.
  // La cuenta de la dueña (pedido explícito, 5 dic): su "casa" es la Torre de
  // Control, el primer módulo, y al abrir el sistema entra ahí directo (efecto
  // de abajo). Los demás siguen igual.
  const isOwnerHome = role === 'owner';
  const homeModule = isDriver ? 'miscargas' : isOwnerHome ? 'torre' : role === 'dispatcher' ? 'finanzas' : 'choferes';
  // El servidor valida la sesión y el rol en cada llamada (lib/auth-guard.ts):
  // los datos de la compañía solo se piden cuando hay sesión activa y el rol es de personal
  // (dueño, administrador, dispatcher). Un chofer solo pide sus propias cargas.
  const staffData = auth.status === 'ready' && (realRole === 'owner' || realRole === 'admin' || realRole === 'dispatcher');
  const fleet = useFleet(auth.accessToken, staffData);
  const fuel = useFuel(auth.accessToken, staffData);
  const loadsCtl = useLoads(auth.accessToken, staffData);
  const myLoads = useMyLoads(auth.accessToken, auth.status === 'ready' && realRole === 'driver');
  const settlementsCtl = useSettlements(auth.accessToken, staffData);
  // Torre de Control (4 dic): el asistente de IA, SOLO para la dueña (el servidor
  // también lo exige). El número rojo son las cargas que esperan su revisión.
  const torreCtl = useTorre(auth.accessToken, auth.status === 'ready' && role === 'owner');
  const torreBadge = torreCtl.pending > 0 ? <span className="torreBadge" aria-label={`${torreCtl.pending} por revisar`}>{torreCtl.pending}</span> : null;
  const moduleNames: Record<string,string> = Object.fromEntries(nav.map(item=>[item.id, item.name]));
  // Cada rol ve solo los módulos que le tocan — 'owner' y 'admin' ven lo
  // mismo (se ven idénticos en toda la interfaz, incluyendo Usuarios y
  // Permisos) — si por cualquier vía activeModule queda en un módulo que el
  // rol actual no puede ver, este efecto lo corrige solo.
  const moduleAccessByRole: Record<string,string[]> = {
    owner: ['choferes','recorrido','finanzas','combustible','miinvoice','usuarios','torre'],
    admin: ['choferes','recorrido','finanzas','combustible','miinvoice','usuarios'],
    // Gleiby también ve la tabla de cargas de Resumen Semanal (pedido explícito, 7 oct), en modo "solo tabla": sin dinero, salarios ni edición.
    dispatcher: ['finanzas','miinvoice'],
    driver: ['miscargas'],
  };
  const allowedModules = role ? (moduleAccessByRole[role] || ['finanzas']) : ['finanzas'];
  const visibleNav = nav.filter(item=>allowedModules.includes(item.id));
  // Solo una vez por apertura: salta la pantalla de bienvenida (START) para la dueña.
  const openedHome = useRef(false);
  useEffect(() => {
    if (auth.status!=='ready') { openedHome.current = false; return; }
    if (openedHome.current || !isOwnerHome) return;
    openedHome.current = true;
    setActiveModule(current => current ?? 'torre');
  }, [auth.status, isOwnerHome]);
  useEffect(() => {
    if (auth.status!=='ready' || !activeModule) return;
    if (!allowedModules.includes(activeModule)) setActiveModule(homeModule);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [auth.status, activeModule, allowedModules.join(','), homeModule]);

  // --- Cajón de navegación (drawer): se abre arrastrando desde el borde izquierdo
  // (mouse o dedo, vía Pointer Events) o tocando el botón. Antes era un sidebar
  // siempre visible; ahora es un overlay oculto por defecto en cualquier tamaño de pantalla.
  const [drawerOpen,setDrawerOpen] = useState(false);
  const [dragOffset,setDragOffset] = useState<number|null>(null);
  const drawerRef = useRef<HTMLElement>(null);
  const dragInfo = useRef<{startX:number;width:number;wasOpen:boolean}|null>(null);
  const dragOffsetRef = useRef<number|null>(null);
  function setOffset(v:number|null) { dragOffsetRef.current=v; setDragOffset(v); }
  function beginDrag(clientX:number, wasOpen:boolean) {
    const width = drawerRef.current?.offsetWidth || 300;
    dragInfo.current = {startX:clientX,width,wasOpen};
    setOffset(wasOpen?0:-width);
  }
  function onEdgePointerDown(e:React.PointerEvent) { if(drawerOpen) return; beginDrag(e.clientX,false); }
  function onDrawerPointerDown(e:React.PointerEvent) { beginDrag(e.clientX,true); }
  useEffect(()=>{
    function move(e:PointerEvent) {
      const info=dragInfo.current; if(!info) return;
      const delta=e.clientX-info.startX;
      const base=info.wasOpen?0:-info.width;
      setOffset(Math.min(0,Math.max(-info.width,base+delta)));
    }
    function up() {
      const info=dragInfo.current; if(!info) return;
      const off=dragOffsetRef.current ?? (info.wasOpen?0:-info.width);
      setDrawerOpen(off > -info.width*0.6);
      dragInfo.current=null; setOffset(null);
    }
    window.addEventListener('pointermove',move);
    window.addEventListener('pointerup',up);
    window.addEventListener('pointercancel',up);
    return ()=>{window.removeEventListener('pointermove',move);window.removeEventListener('pointerup',up);window.removeEventListener('pointercancel',up);};
  },[]);

  // --- Navegación con pila propia en memoria: cada módulo visitado queda
  // registrado aquí, así el botón "Atrás" funciona de verdad. No usamos
  // window.history: en este entorno history.back() dispara una recarga
  // completa de página (se confirmó vía Network: un GET / real), lo que
  // reiniciaba todo el estado de React (incluyendo el idioma). Una pila
  // propia nunca recarga la página.
  const [backStack,setBackStack] = useState<(string|null)[]>([]);
  function navigateTo(target:string|null) {
    setBackStack(prev=>activeModule===null?prev:[...prev,activeModule]);
    setActiveModule(target); setDrawerOpen(false);
  }
  function goBack() {
    setBackStack(prev=>{
      if(!prev.length) return prev;
      setActiveModule(prev[prev.length-1]);
      return prev.slice(0,-1);
    });
  }

  function go(id:string) {
    navigateTo(id);
    requestAnimationFrame(()=>{
      const element = document.getElementById('main-content');
      element?.scrollIntoView({behavior:'instant',block:'start'});
      element?.focus({preventScroll:true});
    });
  }
  return <AuthGate auth={auth} lang={lang} t={t}><CompanyContext.Provider value={isFiveStar}><main className="shell">
    <a className="skipLink" href="#main-content">{t('Saltar al contenido')}</a>

    <div className="edgeZone" onPointerDown={onEdgePointerDown} aria-hidden="true" />
    {(drawerOpen||dragOffset!==null) && <div className={`drawerBackdrop ${drawerOpen?'isOpen':''}`} onClick={()=>setDrawerOpen(false)} />}
    <aside ref={drawerRef} className={`drawer ${drawerOpen?'open':''}`} style={dragOffset!==null?{transform:`translateX(${dragOffset}px)`,transition:'none'}:undefined} onPointerDown={onDrawerPointerDown}>
      <div className="brandRow">
        <button className="brand brandButton" onClick={()=>navigateTo(homeModule)}><div className="brandMark">{brandInitials}</div><div className="brandName"><strong>{brandTitle}</strong><span>{brandSubtitle}</span></div></button>
        {canSwitchCompany && <button type="button" className="companySwap" aria-label={t('Cambiar de compañía')} title={t('Cambiar de compañía')} aria-expanded={companyMenuOpen} disabled={switchingCompany} onClick={()=>setCompanyMenuOpen(o=>!o)}>⇄</button>}
        {canSwitchCompany && companyMenuOpen && companyList && <div className="companyMenu">{companyList.companies.map(c=><button type="button" key={c.id} className={c.id===companyList.activeId?'selected':''} disabled={switchingCompany} onClick={()=>{ setCompanyMenuOpen(false); void changeCompany(c.id); }}>{c.id===companyList.activeId?'✓ ':''}{c.name}</button>)}</div>}
      </div>
      {companyError && <p className="companyError">{companyError}</p>}
      <div className="workspaceLabel">{t('OPERACIONES')}</div>
      <nav id="main-navigation" className="navList" aria-label={t('Navegación principal')}>{visibleNav.map(item=>{ const Icon = navIcons[item.id]; return <button key={item.id} className={`navItem ${activeModule===item.id?'active':''}`} aria-current={activeModule===item.id?'page':undefined} onClick={()=>go(item.id)}><span className="navIconWrap" aria-hidden="true"><Icon size={18}/></span><span className="navItemLabel">{t(item.name)}</span>{item.id==='torre' && torreBadge}<ChevronRight size={16} className="navChevron" aria-hidden="true"/></button>; })}</nav>
      <div className="sidebarBottom">
        {(realRole==='owner' || realRole==='admin') && !previewAsDispatcher && <button className="signOutBtn" style={{marginBottom:8}} onClick={()=>{window.location.href=window.location.pathname+'?verComo=dispatcher';}}>👁 {t('Ver como Gleiby')}</button>}
        <button className="signOutBtn" onClick={()=>void auth.signOut()}><LogOut size={16}/> {t('Cerrar sesión')}</button>
      </div>
    </aside>

    {previewAsDispatcher && <button onClick={()=>{window.location.href=window.location.pathname;}} style={{position:'fixed',top:8,right:8,zIndex:100,background:'#8a5a00',color:'#fff',padding:'6px 12px',borderRadius:20,fontSize:12,fontWeight:700,border:0,cursor:'pointer'}}>👁 {t('Vista de prueba: así ve Gleiby — toca aquí para salir')}</button>}
    {activeModule===null ? <section className="landingHero" id="main-content" tabIndex={-1}>
      <div className="landingHeroInner">
        <p className="eyebrow">{t('TRUCK SERVICE · PANEL PRINCIPAL')}</p>
        <h1>{isFiveStar ? 'FIVE STAR' : 'M&A KING'}</h1>
        <p className="heroGreeting">{t('Hola,')} {isFiveStar ? 'Lázaro' : WELCOME_NAME}</p>
        <p className="subtitle">{t('Tus cargas, tu equipo y tus números en un solo lugar.')}</p>
        <button className="heroCta" onClick={()=>navigateTo(homeModule)}>{t('START')}</button>
        <p className="heroHint">{t('Desliza desde el borde izquierdo para abrir el menú.')}</p>
      </div>
    </section> : <section className="content" id="main-content" tabIndex={-1} key={activeModule}>
      <nav className="miniNav" aria-label={t('Acceso rápido')}>
        <button className="miniNavItem" onClick={()=>setDrawerOpen(true)}>☰ {t('Barra')}</button>
        {role==='owner' && activeModule!=='torre' && <button className="miniNavItem" onClick={()=>go('torre')}><TowerControl size={16} aria-hidden="true"/> <span>Torre<span className="torreExtra"> de Control</span></span>{torreBadge}</button>}
        {inOtherCompany && activeCompany && <span className="companyBadge">🏢 {brandTitle}</span>}
        <div className="navSpacer"/>
        <span className="dateBadge">📅 {new Intl.DateTimeFormat('es',{weekday:'short',day:'numeric',month:'short',year:'numeric'}).format(new Date(`${today()}T12:00:00Z`))}</span>
      </nav>
      <div className="moduleView">
        <div className="moduleHero">
          <div className="moduleHeroText">
            <p className="eyebrow">{t('MÓDULO')} {nav.find(item=>item.id===activeModule)?.icon} · {inOtherCompany && activeCompany ? activeCompany.name.toUpperCase() : 'M&A KING'}</p>
            <h1>{t(moduleNames[activeModule])}</h1>
            <p className="moduleHeroSubtitle">{t(role==='dispatcher' && activeModule==='finanzas' ? 'Las cargas que se entregan hoy y la tabla de cargas de la semana.' : ({choferes:'Los choferes activos de cada grupo.',recorrido:'El recorrido de cada chofer desde que salió de FL.',combustible:'Combustible de la operación.',finanzas: isFiveStar ? 'La tabla de cargas de la semana, para mandarle a Lázaro cada lunes.' : 'La tabla de cargas de la semana y el resumen de dinero, para mandarle a Mario cada lunes.',usuarios:'Usuarios, roles y permisos.',torre:'Las cargas que lee la IA. Solo la ves tú.'} as Record<string,string>)[activeModule] || '')}</p>
          </div>
          <div className="moduleHeroImage" aria-hidden="true" />
          <span className="moduleHeroTag" aria-hidden="true">More<br/>Than Trucks<br/>A Family</span>
        </div>
        {activeModule==='torre' ? (role==='owner' ? <TorreModule torre={torreCtl} loads={loadsCtl} fleet={fleet} t={t}/> : null) : activeModule==='choferes' ? <ActiveDriversModule fleet={fleet} t={t}/> : activeModule==='recorrido' ? <LoadsModule loads={loadsCtl} fleet={fleet} settlements={settlementsCtl} canEdit={canEditLoads} lang={lang} t={t}/> : activeModule==='combustible' ? <FuelModule fuel={fuel} fleet={fleet} loads={loadsCtl} settlements={settlementsCtl} lang={lang} t={t}/> : activeModule==='finanzas' ? <SettlementsModule settlements={settlementsCtl} loads={loadsCtl} fuel={fuel} fleet={fleet} canEditLoads={canEditLoads} tableOnly={role==='dispatcher'} lang={lang} t={t}/> : activeModule==='usuarios' ? <UsersModule auth={auth} lang={lang} t={t}/> : activeModule==='miscargas' ? <MyLoadsModule myLoads={myLoads} lang={lang} t={t}/> : activeModule==='miinvoice' ? <MyInvoiceModule settlements={settlementsCtl} loads={loadsCtl} fleet={fleet} lang={lang} t={t}/> : <section className="panel sectionSpace"><div className="panelHeader"><div><h2>{t('Espacio del módulo')}</h2><p>{t('La navegación está lista. Las funciones de este módulo están pendientes de desarrollo.')}</p></div></div></section>}
      </div>
    </section>}

<style jsx>{`

                :global(*) { box-sizing: border-box; }
                :global(html) { color-scheme: light; overscroll-behavior-y: none; }
                :global(body) { margin: 0; background: #F7F8FA; color: var(--brand-ink,#30282A); font-family: Arial, Helvetica, sans-serif; font-size: 16px; line-height: 1.5; overscroll-behavior-y: none; }
                /* Teléfono (pedido explícito, 3 dic): la pantalla no se puede mover para los
                   lados — solo sube y baja. Las tablas anchas siguen deslizándose dentro de
                   su propio recuadro. Los campos a 16px evitan que el iPhone haga zoom al
                   escribir y deje la página corrida. */
                :global(html), :global(body) { max-width: 100%; overflow-x: clip; overscroll-behavior-x: none; }
                @media (max-width: 820px) {
                  :global(body) { touch-action: pan-y pinch-zoom; }
                  :global(input), :global(select), :global(textarea) { font-size: 16px !important; }
                }
                :global(body)::before { content:""; position:fixed; inset:0; z-index:-1; background:linear-gradient(180deg, rgba(247,248,250,.91), rgba(247,248,250,.96)), url('/truck-dusk.png') center 30% / cover no-repeat; }
                button { font: inherit; cursor: pointer; min-height: 44px; transition: background .15s; }
                button:focus-visible, .skipLink:focus-visible { outline: 3px solid var(--brand-soft,#A85C6A); outline-offset: 4px; }
                .skipLink { position: fixed; top: -100px; left: 16px; z-index: 60; background: white; color: var(--brand,#8B102A); padding: 12px; }
                .skipLink:focus { top: 12px; }
                .shell { min-height: 100vh; }
                /* Al usar "Exportar/Descargar PDF" (invoice del
                   despachador) el diálogo de impresión del navegador no debe
                   sacar el menú/cajón ni el banner del módulo — solo el
                   contenido que cada módulo decide mostrar. */
                @media print {
                  .skipLink, .edgeZone, .drawerBackdrop, .drawer, .miniNav, .moduleHero { display:none !important; }
                  .content { padding:0; max-width:none; }
                }
                .srOnly { position:absolute; width:1px; height:1px; overflow:hidden; clip-path:inset(50%); }

                .edgeZone { position:fixed; top:0; left:0; width:20px; height:100vh; z-index:40; touch-action:none; }
                .drawerBackdrop { position:fixed; inset:0; background:rgba(var(--brand-deep-rgb,20,8,12),.45); z-index:45; opacity:0; transition:opacity 280ms ease; }
                .drawerBackdrop.isOpen { opacity:1; }
                .drawer { position:fixed; top:0; left:0; height:100vh; width:min(300px,86vw); z-index:48; background:#FFFFFF; color:var(--brand-on-dark,#EBD5DA); padding:30px 16px 24px; display:flex; flex-direction:column; overflow-y:auto; touch-action:none; transform:translateX(calc(-100% - 24px)); transition:transform 320ms cubic-bezier(.16,1,.3,1); box-shadow:6px 0 24px #11151B30; }
                .drawer.open { transform:translateX(0); }
                .brandButton { border:0; width:100%; cursor:pointer; }
                .brand { display: flex; gap: 12px; align-items: center; padding: 0 8px 40px; color: white; text-align:left; background:transparent; }
                .brandMark { flex: 0 0 44px; height: 44px; background: var(--brand,#8B102A); border: 1px solid var(--brand-soft,#A85C6A); border-radius: 12px; display: grid; place-items: center; font-size: 13px; font-weight: 700; }
                .brand strong, .brand span { display: block; }.brand strong { font-size: 20px; }.brand span { font-size: 11px; letter-spacing: 1.5px; color: var(--brand-on-dark,#EBD5DA); }
                .workspaceLabel { color: var(--brand-on-dark-2,#D8B7BF); font-size: 12px; letter-spacing: 1.5px; font-weight: 700; padding: 0 12px 12px; }
                .navList { display: grid; gap: 6px; }.navItem { border: 1px solid transparent; background: transparent; color: var(--brand-on-dark,#EBD5DA); min-height: 52px; border-radius: 10px; text-align: left; padding: 10px 14px; display: flex; align-items: center; gap: 12px; font-size: 15px; white-space:normal; transition:background 220ms ease, color 220ms ease, border-color 220ms ease, transform 180ms ease; }.navItem:hover { background: var(--brand,#8B102A); color: white; }.navItem.active { background:#C5A46D; color:#3A2E14; border-color:#C5A46D; font-weight:700; box-shadow:0 2px 10px rgba(0,0,0,.2); }
                .navIconWrap { flex-shrink:0; display:grid; place-items:center; color:#C5A46D; }.navItem.active .navIconWrap { color:#3A2E14; }
                .navItemLabel { flex:1; }
                .miniNavItem { white-space:nowrap; }
                @media(max-width:460px) { .torreExtra { display:none; } }
                .torreBadge { flex:0 0 auto; background:#d93025; color:#fff; border-radius:20px; min-width:20px; height:20px; padding:0 6px; display:inline-grid; place-items:center; font-size:12px; font-weight:800; line-height:1; }
                .navChevron { flex-shrink:0; opacity:.6; }
                .sidebarBottom { margin-top: auto; padding-top: 32px; display:grid; gap:14px; }
                .sidebarBottom::before { content:""; border-top:1px solid var(--brand-line,#8F4F5B); }
                .signOutBtn { display:flex; align-items:center; justify-content:center; gap:8px; width:100%; border:1px solid rgba(255,255,255,.2); background:rgba(255,255,255,.06); color:#fff; border-radius:10px; font-weight:700; font-size:14px; }
                .signOutBtn:hover { background:rgba(255,255,255,.14); }
                .brandRow { position:relative; display:flex; align-items:center; gap:8px; padding-bottom:40px; }
                .brandRow .brand { flex:1 1 auto; min-width:0; padding:0 4px; gap:10px; }
                .brandName { min-width:0; }
                .brandRow .brandName span { font-size:10px; letter-spacing:1px; }
                .companySwap { flex:0 0 40px; height:40px; border-radius:10px; border:1px solid #C5A46D; background:rgba(197,164,109,.14); color:#C5A46D; font-size:20px; cursor:pointer; }
                .companyMenu { position:absolute; left:0; right:0; top:52px; z-index:2; display:grid; gap:2px; background:#fff; border-radius:12px; padding:6px; box-shadow:0 12px 30px rgba(0,0,0,.5); }
                .companyMenu button { border:0; background:transparent; color:#1d2229; text-align:left; padding:12px; border-radius:8px; font-size:14px; font-weight:600; cursor:pointer; }
                .companyMenu button:hover, .companyMenu button.selected { background:var(--brand-tint,#f5ebed); color:var(--brand,#8B102A); }
                .companyError { margin:-28px 8px 16px; font-size:12px; color:#ffb4a9; }
                .companyBadge { white-space:nowrap; background:#C5A46D; color:#3a2a08; border-radius:20px; padding:6px 12px; font-size:12px; font-weight:800; }

                .content { max-width: 1920px; margin: 0 auto; padding: 0 clamp(20px, 3vw, 48px) 40px; animation:enterPanel 320ms ease-out; }
                @import url('https://fonts.googleapis.com/css2?family=Dancing+Script:wght@600&display=swap');
                .moduleView { padding-top:28px; }.moduleView>.filterLabel { max-width:360px; }
                .moduleHero { position:relative; overflow:hidden; display:flex; align-items:stretch; gap:18px; background:#F7F8FA; border:1px solid #E9DCD4; border-radius:14px; margin-bottom:18px; min-height:100px; }
                .moduleHeroText { flex:1 1 auto; min-width:0; padding:18px 0 18px 22px; align-self:center; }
                .moduleHero h1 { margin:4px 0 6px; font-size:24px; color:#11151B; }
                .moduleHeroSubtitle { margin:0; color:#59616D; font-size:13px; max-width:480px; }
                .moduleHeroImage { position:relative; isolation:isolate; flex:0 0 clamp(140px,22%,240px); background:url('/truck-dusk.png') center 55% / cover no-repeat; filter:grayscale(1); opacity:.3; }
                .moduleHeroImage::before { content:""; position:absolute; inset:0; z-index:1; background:linear-gradient(90deg,#F7F8FA 0%,rgba(247,248,250,0) 30%); }
                .moduleHeroTag { flex:0 0 auto; align-self:center; font-family:'Dancing Script',cursive; font-size:16px; color:#9AA1AB; text-align:right; line-height:1.2; padding-right:22px; }
                @media(max-width:760px) { .moduleHero { flex-direction:column; min-height:0; }.moduleHeroText { padding:16px 16px 0; }.moduleHero h1 { font-size:20px; }.moduleHeroImage { flex-basis:80px; }.moduleHeroTag { display:none; } }
                .dateBadge { border:1px solid var(--brand-border,#E3DADD); border-radius:16px; padding:5px 12px; font-size:12px; color:#59616D; font-weight:600; white-space:nowrap; }
                .miniNav { display:flex; align-items:center; gap:6px; padding:14px clamp(20px,3vw,48px); border-bottom:1px solid var(--brand-border,#E3DADD); background:#fff; }
                .miniNavItem { display:inline-flex; align-items:center; gap:6px; border:0; border-bottom:3px solid transparent; border-radius:0; background:transparent; color:#59616D; font-weight:700; font-size:14px; padding:8px 4px; margin-right:14px; min-height:auto; }
                .miniNavItem.active { color:var(--brand,#8B102A); border-bottom-color:var(--brand,#8B102A); }
                .miniNavItem:hover { background:transparent; color:var(--brand,#8B102A); }
                .pageIntro { display: flex; justify-content: space-between; align-items: center; gap: 24px; padding: 32px 0 24px; }.eyebrow { color: var(--brand,#8B102A); font-size: 12px; font-weight: 700; letter-spacing: 1.2px; margin: 0 0 10px; }.pageIntro h1 { margin: 0; font-size: clamp(26px, 2.3vw, 36px); line-height: 1.2; letter-spacing: -.8px; color: #11151B; }.pageIntro h1 span { color: var(--brand-line,#8F4F5B); }.subtitle { color: #59616D; font-size: 16px; margin: 10px 0 0; }
                .panel { min-width: 0; background: #fff; border: 1px solid var(--brand-border,#E3DADD); border-radius: 12px; box-shadow: 0 3px 14px #11151B04; }.panelHeader { display: flex; justify-content: space-between; align-items: flex-start; flex-wrap: wrap; gap: 12px; padding: 22px; }.panelHeader h2 { margin: 0; color: #11151B; font-size: 20px; line-height: 1.3; }.panelHeader p { margin: 6px 0 0; color: #59616D; font-size: 14px; }.textButton { border: 0; background: transparent; color: var(--brand,#8B102A); font-size: 14px; font-weight: 700; padding: 8px; border-radius:8px; transition:background 180ms ease; }.textButton:hover { background: var(--brand-tint,#F5EBED); }
                .alertCount { background: var(--brand-tint,#F5EBED); color: var(--brand,#8B102A); border-radius: 50%; width: 28px; height: 28px; display: grid; place-items: center; font-size: 14px; font-weight: 700; }
                .bottomGrid { display: grid; grid-template-columns: minmax(0, 1.2fr) minmax(0, 1fr); gap: 20px; margin-top: 20px; }.selectButton { border: 1px solid var(--brand-border-2,#D6C6CB); color: #59616D; background: white; border-radius: 8px; font-size: 14px; padding: 8px 12px; transition:background 200ms ease, border-color 200ms ease, color 200ms ease, transform 180ms ease; }.selectButton[aria-pressed=true] { background:#C5A46D; border-color:#C5A46D; color:#3A2E14; font-weight:700; }
                @media (max-width: 1200px) { .bottomGrid { grid-template-columns: 1fr; } }
                @media (max-width: 1000px) { .pageIntro { flex-wrap: wrap; } }
                @media (max-width: 760px) { .content { padding: 0 16px 28px; }.pageIntro { align-items: stretch; gap: 20px; flex-direction: column; padding: 24px 0; }.pageIntro h1 { font-size: 28px; }.eyebrow { font-size: 12px; letter-spacing: .7px; }.panelHeader { padding: 18px 16px; } }

                .sectionSpace { margin-top:24px; scroll-margin-top:20px; }
                h2 { color:#11151B; font-size:22px; }.sourceNotice { display:flex; justify-content:space-between; align-items:center; gap:16px; padding:18px; border:1px solid var(--brand-border,#E3DADD); background:#fff; border-radius:12px; margin-bottom:20px; }.sourceNotice p { margin:4px 0 0; font-size:14px; color:#59616D; }.sourceNotice button { flex-shrink:0; }
                .reviewBanner { display:flex; width:100%; align-items:center; justify-content:space-between; gap:24px; padding:26px; background:var(--brand,#8B102A); color:white; border:0; border-radius:14px; text-align:left; margin-bottom:24px; }.reviewBanner h2 { color:white; margin:8px 0; font-size:26px; }.reviewBanner p { margin:0; color:var(--brand-tint-2,#F0DEE3); }.reviewBanner .eyebrow { color:var(--brand-tint-2,#F0DEE3); }.reviewNumber { font-size:48px; font-weight:700; min-width:140px; }.reviewNumber span { display:block; font-size:15px; }
                .filterLabel { display:grid; gap:5px; font-size:14px; color:#59616D; }select,input { font:inherit; min-height:44px; max-width:100%; padding:8px 12px; border:1px solid var(--brand-border-2,#D6C6CB); border-radius:8px; background:white; color:#11151B; }select:focus-visible,input:focus-visible,summary:focus-visible { outline:3px solid var(--brand-soft,#A85C6A); outline-offset:3px; }
                .statusGrid { display:grid; grid-template-columns:repeat(6,minmax(0,1fr)); gap:10px; padding:0 22px 22px; }.statusGrid button { border:1px solid var(--brand-border,#E3DADD); border-radius:10px; padding:12px; background:#F7F5F3; color:#11151B; transition:background 200ms ease, border-color 200ms ease, transform 180ms ease, box-shadow 200ms ease; }.statusGrid strong { display:block; font-size:26px; }.statusGrid span { font-size:14px; }
                .emptyState { color:#59616D; padding:0 22px 22px; margin:8px 0 0; font-size:15px; }.detailNote { grid-column:1/-1; font-size:14px; color:#59616D; background:#F7F5F3; padding:14px; border-radius:8px; }.financeNote { margin:0 22px 22px; }
                .panelLinkWrap { padding:0 22px 22px; }
                .driverSummary { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:16px; padding:0 22px 22px; }.driverSummary div { padding:14px; border-radius:10px; background:#F7F5F3; }.driverSummary strong,.driverSummary span { display:block; }.driverSummary strong { font-size:24px; color:#11151B; overflow-wrap:anywhere; }.driverSummary span { font-size:14px; color:#59616D; }.plainList { list-style:none; padding:0 22px 16px; margin:0; }.plainList li { border-top:1px solid var(--brand-border,#E3DADD); display:flex; justify-content:space-between; gap:12px; padding:16px 0; font-size:15px; }.plainList span { color:#59616D; }.plainList .alertLine { display:grid; gap:5px; }.plainList li button.alertLine { all:unset; display:grid; gap:5px; width:100%; min-height:0; cursor:pointer; }.plainList li button.alertLine:hover strong { color:var(--brand,#8B102A); }.activityScroll { max-height:210px; overflow-y:auto; }.activityScroll .plainList { padding-bottom:4px; }.attentionScroll { max-height:210px; overflow-y:auto; }.attentionScroll .plainList { padding-bottom:4px; }
                .financeGrid { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:16px; padding:0 22px 22px; }.financeGrid>div { border:1px solid var(--brand-border,#E3DADD); border-radius:10px; padding:18px; }.financeGrid span,.financeGrid strong,.financeGrid small { display:block; }.financeGrid span { color:#59616D; font-size:14px; }.financeGrid strong { font-size:28px; color:#11151B; margin-top:6px; overflow-wrap:anywhere; }.financeGrid small { color:#59616D; margin-top:6px; }.profit { background:var(--brand-tint,#F5EBED); }.quickGrid { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:12px; }.quickGrid button { text-align:left; min-height:52px; }.integrationNote { padding:0; margin-top:16px; }
                @media(max-width:1200px) { .statusGrid { grid-template-columns:repeat(3,minmax(0,1fr)); } }
                @media(max-width:760px) { .sourceNotice { align-items:stretch; flex-direction:column; }.reviewBanner { align-items:flex-start; flex-direction:column; padding:20px; gap:16px; }.reviewNumber { font-size:38px; }.reviewNumber span { display:inline; margin-left:18px; }.financeGrid,.quickGrid { grid-template-columns:repeat(2,minmax(0,1fr)); }.statusGrid { padding:0 16px 16px; grid-template-columns:repeat(2,minmax(0,1fr)); }.plainList,.driverSummary,.financeGrid,.panelLinkWrap { padding-left:16px; padding-right:16px; }.plainList li { flex-wrap:wrap; }.financeGrid strong { font-size:23px; }.filterLabel { width:100%; }.financeNote { margin:0 16px 16px; } }
                @media(max-width:380px) { .financeGrid,.quickGrid,.driverSummary { grid-template-columns:1fr; }.reviewNumber span { display:block; margin:0; } }

                @keyframes enterPanel { from { opacity:0; transform:translateY(12px); } to { opacity:1; transform:translateY(0); } }
                .pageIntro, .sourceNotice, .reviewBanner, .bottomGrid, .sectionSpace { animation:enterPanel 420ms ease-out backwards; }
                .sourceNotice { animation-delay:40ms; }.reviewBanner { animation-delay:80ms; }
                button { transition:background 200ms ease, border-color 200ms ease, box-shadow 200ms ease, transform 180ms ease, color 200ms ease; }
                button:active { transform:scale(.985); }
                @media(hover:hover) and (pointer:fine) {
                  .quickGrid button:hover { transform:translateY(-3px) scale(1.03); border-color:#C5A46D; box-shadow:0 10px 24px #11151B18; z-index:1; }
                  .reviewBanner:hover { transform:translateY(-2px) scale(1.01); background:#11151B; box-shadow:0 8px 22px #11151B22; }
                  .heroCta:hover { background:#fff; transform:scale(1.04); }
                  .navItem:hover { transform:scale(1.03); }
                  .statusGrid button:hover { transform:scale(1.05); border-color:#C5A46D; box-shadow:0 6px 16px #11151B14; z-index:1; }
                  .selectButton:hover:not([aria-pressed=true]) { transform:scale(1.05); border-color:#C5A46D; box-shadow:0 6px 14px #11151B12; }
                }
                button:active { background-color:#C5A46D22; }
                @media(prefers-reduced-motion:reduce) {
                  *, *::before, *::after { animation:none !important; transition:none !important; }
                  button:hover, button:active { transform:none !important; }
                }

                .pageIntro { position:relative; isolation:isolate; overflow:hidden; min-height:420px; margin:24px 0; padding:32px; border-radius:16px; background:var(--brand-night,#24171D); }
                .pageIntro::before { content:""; position:absolute; inset:0; z-index:-2; background:url('/driver-night.png') center 42% / cover no-repeat; }
                .pageIntro::after { content:""; position:absolute; inset:0; z-index:-1; background:linear-gradient(180deg,rgba(var(--brand-deep-rgb,20,10,14),.05) 0%,rgba(var(--brand-deep-rgb,20,10,14),.1) 70%,rgba(var(--brand-deep-rgb,20,10,14),.55) 100%); }
                .pageIntroTag { position:absolute; top:20px; right:24px; color:var(--brand-on-dark-3,#F1CDD5); font-size:12px; font-weight:700; letter-spacing:1.2px; background:rgba(0,0,0,.35); padding:7px 14px; border-radius:20px; }
                .pageIntroNotice { position:absolute; left:50%; top:50%; right:auto; bottom:auto; transform:translate(-50%,-50%); margin:0; background:transparent; border:0; padding:0; flex-direction:column; text-align:center; gap:14px; max-width:min(560px,80%); }
                .pageIntroNotice strong { color:#fff; font-size:22px; text-shadow:0 2px 10px rgba(0,0,0,.65); }.pageIntroNotice p { color:var(--brand-on-dark-3,#F1CDD5); text-shadow:0 1px 6px rgba(0,0,0,.65); }
                @media(max-width:760px) { .pageIntro { min-height:280px; padding:24px; justify-content:flex-start; }.pageIntro::before { background-position:70% 30%; }.pageIntroTag { top:16px; right:16px; font-size:11px; padding:6px 12px; }.pageIntroNotice strong { font-size:18px; } }

                .pageIntro h1 { font-size:clamp(32px,4vw,52px); font-weight:800; letter-spacing:1px; line-height:1.08; }
                @media(max-width:760px) { .pageIntro h1 { font-size:34px; }.pageIntro .eyebrow { font-size:12px; letter-spacing:.6px; } }

                /* Pantalla de bienvenida a pantalla completa (antes de elegir un módulo) */
                .landingHero { position:relative; isolation:isolate; min-height:100svh; display:flex; align-items:center; padding:0 clamp(24px,6vw,72px); }
                .landingHero::before { content:""; position:absolute; inset:0; z-index:-2; background:url('/truck-dusk.png') center 59% / cover no-repeat; }
                .landingHero::after { content:""; position:absolute; inset:0; z-index:-1; background:linear-gradient(90deg,rgba(var(--brand-deep-rgb,32,13,22),.95) 0%,rgba(var(--brand-deep-rgb,40,15,24),.85) 42%,rgba(var(--brand-deep-rgb,40,15,24),.25) 75%,rgba(var(--brand-deep-rgb,40,15,24),.08) 100%); }
                .landingHeroInner { max-width:640px; animation:enterPanel 520ms ease-out; }
                .landingHeroInner .eyebrow { color:var(--brand-on-dark-3,#F1CDD5); }
                .landingHeroInner h1 { color:#fff; font-size:clamp(40px,6vw,72px); font-weight:800; letter-spacing:1px; line-height:1.05; margin:0; }
                .landingHeroInner .heroGreeting { color:white; font-size:20px; margin:18px 0 0; }
                .landingHeroInner .subtitle { color:var(--brand-tint-4,#F4E9ED); font-size:16px; margin-top:8px; }
                .heroCta { margin-top:32px; border:0; background:var(--brand-on-dark,#EBD5DA); color:#11151B; padding:14px 26px; border-radius:12px; font-weight:700; font-size:16px; box-shadow:0 8px 24px rgba(0,0,0,.2); transition:background 200ms ease, transform 180ms ease; }
                .heroHint { color:var(--brand-on-dark-2,#D8B7BF); font-size:13px; margin-top:18px; }
                @media(max-width:760px) { .landingHero { padding:0 20px 64px; align-items:flex-end; } .landingHero::before { background-position:76% 64%; } .landingHeroInner h1 { font-size:44px; } }
`}</style>
</main></CompanyContext.Provider></AuthGate>;
}
