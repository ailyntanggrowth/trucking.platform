'use client';
import { createContext, useContext } from 'react';

// true cuando la dueña está dentro de Five Star (compañía de Lázaro): las
// pantallas esconden todo lo que es de Mario. M&A King queda como siempre.
export const CompanyContext = createContext(false);
export const useIsFiveStar = () => useContext(CompanyContext);
