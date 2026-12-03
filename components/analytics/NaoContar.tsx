'use client';

import { useEffect, useState } from 'react';
import { CHAVE_UMAMI_DESLIGADO } from '@/lib/analytics/umami';

type Armazenamento = Pick<Storage, 'setItem' | 'removeItem'>;

export function salvarEscolha(armazenamento: Armazenamento, desativar: boolean): boolean {
    try {
        if (desativar) armazenamento.setItem(CHAVE_UMAMI_DESLIGADO, '1');
        else armazenamento.removeItem(CHAVE_UMAMI_DESLIGADO);
        return true;
    } catch {
        return false;
    }
}

// Até o acesso a window.localStorage pode lançar. Estas funções só o acessam dentro do try.
const armazenamentoLocal: Armazenamento = {
    setItem: (chave, valor) => window.localStorage.setItem(chave, valor),
    removeItem: (chave) => window.localStorage.removeItem(chave),
};

export default function NaoContar() {
    const [escolha, setEscolha] = useState<{ desativar: boolean; guardou: boolean } | null>(null);

    useEffect(() => {
        const guardou = salvarEscolha(armazenamentoLocal, true);
        // eslint-disable-next-line react-hooks/set-state-in-effect -- só o navegador pode confirmar a gravação inicial
        setEscolha({ desativar: true, guardou });
    }, []);

    let mensagem = 'Carregando a preferência de contagem…';
    let acao = 'Tentar de novo';
    if (escolha) {
        if (!escolha.guardou) mensagem = 'Este navegador não guardou a escolha.';
        else if (escolha.desativar) {
            mensagem = 'Este navegador está fora da contagem de visitas do iA.Fest.';
            acao = 'Voltar a contar';
        } else {
            mensagem = 'As visitas deste navegador voltaram a contar no iA.Fest.';
            acao = 'Não contar de novo';
        }
    }

    return (
        <>
            <p role="status">{mensagem}</p>
            <p>
                A escolha vale só para este navegador neste aparelho. Visitas em janela anônima,
                em outro navegador ou após limpar os dados do site voltam a contar.
                Repita em cada aparelho.
            </p>
            {escolha && (
                <button type="button" onClick={() => {
                    const desativar = escolha.guardou ? !escolha.desativar : escolha.desativar;
                    setEscolha({ desativar, guardou: salvarEscolha(armazenamentoLocal, desativar) });
                }}>
                    {acao}
                </button>
            )}
        </>
    );
}
