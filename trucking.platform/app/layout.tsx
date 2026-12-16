import type { Metadata, Viewport } from "next";
import { headers } from "next/headers";
import { isFiveStarHost } from "../lib/company-hosts";
import "./theme.css";

// Nombre de la pestaña y del ícono del iPhone según el LINK (16 dic 2026):
// en el dominio de Five Star no aparece nada de M&A.
function fiveStarLink() { return isFiveStarHost(headers().get('host')); }

export async function generateMetadata(): Promise<Metadata> {
  const fs = fiveStarLink();
  return {
    title: fs ? "Five Star Trucking & Logistics" : "M&A King Truck Service",
    description: "Centro de operaciones para la gestión de flota y transporte.",
    // Para que "Añadir a pantalla de inicio" en iPhone abra la app como app
    // completa (sin la barra de Safari) en vez de una pestaña normal — sin
    // esto, iOS a veces trata cada apertura del ícono más como una pestaña
    // nueva de Safari que como la misma app, lo cual también afecta si la
    // sesión guardada se reconoce al volver a abrir.
    appleWebApp: { capable: true, statusBarStyle: 'black-translucent', title: fs ? 'Five Star' : 'M&A King' },
  };
}

// La lectura de un documento con IA (Torre de Control) puede tardar casi un minuto.
export const maxDuration = 60;

export async function generateViewport(): Promise<Viewport> {
  // Five Star (16 dic 2026, pedido de la dueña): sin zoom, la pantalla se queda
  // fija en el teléfono. M&A sigue igual que antes.
  if (fiveStarLink()) return { themeColor: '#1B3A66', width: 'device-width', initialScale: 1, maximumScale: 1, userScalable: false };
  return { themeColor: '#8B102A' };
}

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="es" data-brand={fiveStarLink() ? 'fivestar' : undefined}>
      <body>{children}</body>
    </html>
  );
}
