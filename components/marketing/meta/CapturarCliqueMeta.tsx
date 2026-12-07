'use client';

import { useEffect } from 'react';
import { guardarClique, lerFbc } from '@/lib/marketing/meta/clique';

export function fbcDoNavegador() {
  try {
    return lerFbc(window.localStorage, Date.now());
  } catch {
    // O próprio acesso a localStorage pode falhar.
  }
}

export default function CapturarCliqueMeta() {
  useEffect(() => {
    try {
      guardarClique(window.localStorage, window.location.search, Date.now());
    } catch {
      // O próprio acesso a localStorage pode falhar.
    }
  }, []);
  return null;
}
