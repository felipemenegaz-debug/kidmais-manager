'use client';

import { useEffect } from 'react';
import { guardarClique, lerFbc } from '@/lib/marketing/meta/clique';

export function fbcDoNavegador(empresaId?: string) {
  if (!empresaId) return;
  try {
    return lerFbc(window.localStorage, empresaId, Date.now());
  } catch {
    // O próprio acesso a localStorage pode falhar.
  }
}

export function capturarCliqueNoNavegador(empresaId: string, busca: URLSearchParams) {
  try {
    guardarClique(window.localStorage, empresaId, busca, Date.now());
  } catch {
    // O próprio acesso a localStorage pode falhar.
  }
}

export default function CapturarCliqueMeta({ empresaId }: { empresaId: string }) {
  useEffect(() => {
    capturarCliqueNoNavegador(empresaId, new URLSearchParams(window.location.search));
  }, [empresaId]);
  return null;
}
