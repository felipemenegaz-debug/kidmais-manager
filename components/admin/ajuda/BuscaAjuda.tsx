'use client';
import { useRef, useState } from 'react';
import Link from 'next/link';
import workspace from '@/components/admin/workspace.module.css';
import ajuda from '@/components/admin/ajuda/ajuda.module.css';
import { consultaAdmin } from '@/lib/http/admin-fetch';

export type ArtigoDaLista = { id: string; titulo: string; href: string };
type Resultado = { href: string; titulo: string; secao: string; trecho: string };

/** Busca da central de ajuda. O termo fica só em memória e vai no corpo de POST /api/ajuda/busca: dado pessoal não vai em URL. */
export default function BuscaAjuda({ artigos, limite }: { artigos: ArtigoDaLista[]; limite: number }) {
    const [texto, setTexto] = useState('');
    const [consulta, setConsulta] = useState('');
    const [resultados, setResultados] = useState<Resultado[] | null>(null);
    const [erro, setErro] = useState('');
    // Só a resposta do último pedido é aplicada.
    const pedido = useRef(0);

    async function buscar() {
        const termo = texto.trim().slice(0, limite);
        const n = ++pedido.current;
        setConsulta(termo); setErro(''); setResultados(null);
        if (!termo) return;
        try {
            const r = await consultaAdmin('/api/ajuda/busca', { q: termo });
            const corpo = await r.json().catch(() => null) as { ok?: boolean; data?: Resultado[]; erro?: string } | null;
            if (n !== pedido.current) return;
            if (!r.ok || !corpo?.ok) { setErro(corpo?.erro || 'Não foi possível buscar agora. Tente novamente.'); return; }
            setResultados(corpo.data ?? []);
        }
        catch (e) {
            if (n === pedido.current) setErro(e instanceof Error ? e.message : 'Não foi possível buscar agora. Tente novamente.');
        }
    }
    function limpar() {
        pedido.current += 1;
        setTexto(''); setConsulta(''); setErro(''); setResultados(null);
    }

    return <>
        <form className={ajuda.busca} role="search" onSubmit={(e) => { e.preventDefault(); void buscar(); }}>
            <label htmlFor="busca-ajuda">Buscar na ajuda</label>
            <input id="busca-ajuda" type="search" value={texto} onChange={(e) => setTexto(e.target.value)} maxLength={limite} placeholder="Ex.: enviar contrato para assinatura" />
            <button type="submit">Buscar</button>
            {consulta && <button type="button" onClick={limpar}>Limpar</button>}
        </form>
        {erro && <p role="alert" data-erro-busca>{erro}</p>}
        {!consulta && <ul className={ajuda.lista} data-lista>{artigos.map((a) => <li key={a.id}><Link href={a.href}>{a.titulo}</Link></li>)}</ul>}
        {consulta && !erro && !resultados && <p className={workspace.muted} role="status">Buscando…</p>}
        {consulta && resultados && (resultados.length > 0
            ? <ul className={ajuda.resultados} data-resultados>{resultados.map((r) => <li key={r.href}><Link href={r.href}>{r.titulo} — {r.secao}</Link><p className={workspace.muted}>{r.trecho}</p></li>)}</ul>
            : <p data-sem-resultado>Nenhum artigo encontrado para “{consulta}”. Tente outras palavras ou fale com a equipe abaixo.</p>)}
    </>;
}
