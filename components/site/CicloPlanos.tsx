'use client';
import { useState, type ReactNode } from 'react';
import type { Ciclo } from '@/lib/site/catalogo';
import { cx } from './estilos';
import { registrarEvento } from '@/lib/analytics/umami';

/** Só a seleção é hidratada; os cards e os preços são renderizados no servidor. */
export default function CicloPlanos({ children }: { children: ReactNode }) {
    const [ciclo, setCicloAtual] = useState<Ciclo>('mensal');
    const setCiclo = (novo: Ciclo) => { setCicloAtual(novo); registrarEvento('preco-ciclo', { ciclo: novo }); };
    return <div data-ciclo={ciclo}>
        <div className={cx('cycle')} role="group" aria-label="Ciclo de cobrança"><button type="button" aria-pressed={ciclo === 'mensal'} onClick={() => setCiclo('mensal')}>Mensal</button><button type="button" aria-pressed={ciclo === 'anual'} onClick={() => setCiclo('anual')}>Anual <span className={cx('save')}>2 meses grátis</span></button></div>
        <p className={cx('srOnly')} aria-live="polite">{ciclo === 'anual' ? 'Mostrando preços anuais' : 'Mostrando preços mensais'}</p>
        {children}
    </div>;
}
