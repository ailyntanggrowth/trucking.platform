"use client";
// La página principal es solo la PUERTA (app/app-door.tsx): después de entrar
// abre la app de M&A King (app/ma-king-app.tsx) o la de Five Star
// (app/fivestar/five-star-app.tsx). Separadas el 16 dic 2026.
import AppDoor from "./app-door";

export default function Home() {
  return <AppDoor />;
}
