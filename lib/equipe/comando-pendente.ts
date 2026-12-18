/**
 * Estado do envio da tela da equipe (C2, D1, D2 e D3 da revisão r2), sem banco e sem React.
 *
 * Um estado só para todos os envios da tela, com uma regra só (`decidir`). Fases:
 *   LIVRE     nada em andamento; o formulário pode ser editado e enviado.
 *   ENVIANDO  um POST em andamento. Qualquer outro pedido (Salvar, Enter, duplo clique, Salvar mesmo assim, Tentar de novo,
 *             trocar de alvo, Cancelar) é recusado até a resposta chegar. Resposta de outro envio (seq diferente) é descartada.
 *   AVISOS    o servidor pediu confirmação de avisos (409 AVISOS, resultado definitivo: nada foi gravado). O aviso fica preso
 *             ao alvo e ao corpo que o originaram; o formulário fica travado (a tela diz para usar "Voltar e ajustar" para
 *             editar). "Salvar mesmo assim" envia ESSE corpo com confirmarAvisos e chave nova. Editar, voltar ou trocar de
 *             alvo descarta o aviso; Salvar com o aviso aberto é recusado.
 *   INCERTO   o envio pode ter sido gravado (timeout, rede, 5xx, corpo que não é a resposta da API, inclusive a 404 em HTML
 *             de quando a chave é desligada com a tela aberta). Guarda o envio EFETIVO (endereço, corpo exato e chave).
 *             "Tentar de novo" e "Salvar" (botão, Enter) repetem esse envio com a mesma chave: o servidor devolve o que
 *             gravou em vez de criar outra vaga. Nenhum outro caminho substitui a chave nem envia outro comando: trocar de
 *             alvo, editar, cancelar e confirmar avisos são recusados até a pessoa repetir o envio ou conferir o que foi
 *             salvo ("Conferir o que foi salvo" recarrega a equipe; só uma recarga bem-sucedida libera).
 *
 * Recarregar a página apaga o estado em memória: a tela volta a ler a equipe do servidor, que é o mesmo que conferir.
 */

export type Desfecho = 'DEFINITIVO' | 'INCERTO';
export type Aviso = { tipo: string; mensagem: string };
export type EnvioTela = { url: string; corpo: Record<string, unknown>; sucesso: string };
/** Envio como vai ao servidor: corpo exato (com confirmarAvisos quando for o caso) e chave de repetição. */
export type EnvioEfetivo = EnvioTela & { chave: string };

export type EstadoEnvio =
  | { fase: 'LIVRE' }
  | { fase: 'ENVIANDO'; alvo: string; seq: number; efetivo: EnvioEfetivo; original: EnvioTela }
  | { fase: 'AVISOS'; alvo: string; original: EnvioTela; avisos: Aviso[] }
  | { fase: 'INCERTO'; alvo: string; efetivo: EnvioEfetivo };

export type RespostaApi = { ok: boolean; erro?: string; codigo?: string; avisos?: Aviso[] };

export type Pedido =
  /** Submit do formulário: botão Salvar, Enter, duplo clique. Sem `envio` quando o formulário está travado (não é lido). */
  | { tipo: 'SALVAR'; alvo: string; envio?: EnvioTela }
  | { tipo: 'CONFIRMAR_AVISOS' }
  | { tipo: 'TENTAR_DE_NOVO' }
  | { tipo: 'VOLTAR_E_AJUSTAR' }
  /** Abrir outro editor, fechar o editor (Cancelar) ou recarregar a equipe pelo botão de tela antiga. */
  | { tipo: 'TROCAR_ALVO'; alvo: string }
  /** Primeira digitação num campo do formulário. */
  | { tipo: 'EDITAR' }
  /** A recarga de "Conferir o que foi salvo" terminou bem. */
  | { tipo: 'CONFERIDO' }
  | { tipo: 'RESPOSTA'; seq: number; desfecho: Desfecho; resposta: RespostaApi | null };

export type Efeito =
  | { tipo: 'NENHUM' }
  | { tipo: 'ENVIAR'; seq: number; efetivo: EnvioEfetivo }
  | { tipo: 'RECUSAR'; mensagem: string }
  | { tipo: 'DESCARTAR' }
  | { tipo: 'SUCESSO'; mensagem: string }
  | { tipo: 'AVISOS'; avisos: Aviso[] }
  | { tipo: 'ERRO'; resposta: RespostaApi }
  | { tipo: 'INCERTO' };

export const LIVRE: EstadoEnvio = Object.freeze({ fase: 'LIVRE' });
export const MSG_RESULTADO_INCERTO = 'Não foi possível confirmar se o comando foi salvo. Tente de novo (a repetição usa a mesma chave e não duplica) ou confira o que foi salvo.';
export const MSG_AGUARDE = 'Aguarde a resposta do envio anterior.';
export const MSG_RESOLVA_INCERTO = 'O envio anterior ficou sem confirmação. Antes de outra ação, tente de novo ou confira o que foi salvo.';
export const MSG_RESOLVA_AVISOS = 'Confira os avisos: salve mesmo assim ou clique em Voltar e ajustar para editar.';

/** Desfecho de uma tentativa: `falhou` = exceção (rede, timeout, abort); senão status HTTP e corpo lido (ou null). */
export function desfecho(r: { falhou: true } | { falhou?: false; status: number; corpo: unknown }): Desfecho {
  if (r.falhou) return 'INCERTO';
  if (r.status >= 500) return 'INCERTO';
  const c = r.corpo as { ok?: unknown } | null;
  if (!c || typeof c !== 'object' || typeof c.ok !== 'boolean') return 'INCERTO';
  return 'DEFINITIVO';
}

/** O formulário só aceita digitação no estado LIVRE (travado enquanto envia, com aviso aberto ou com resultado incerto). */
export const formularioLiberado = (e: EstadoEnvio) => e.fase === 'LIVRE';

type Ids = { chave: () => string; seq: () => number };

/** Regra única: dado o estado e o pedido, o próximo estado e o que a tela faz. Pura (chave e seq vêm de fora). */
export function decidir(e: EstadoEnvio, p: Pedido, ids: Ids): { estado: EstadoEnvio; efeito: Efeito } {
  const nada = { estado: e, efeito: { tipo: 'NENHUM' } as Efeito };
  const recusa = (mensagem: string) => ({ estado: e, efeito: { tipo: 'RECUSAR', mensagem } as Efeito });
  const enviar = (alvo: string, original: EnvioTela, efetivo: EnvioEfetivo) => {
    const seq = ids.seq();
    return { estado: { fase: 'ENVIANDO', alvo, seq, efetivo, original } as EstadoEnvio, efeito: { tipo: 'ENVIAR', seq, efetivo } as Efeito };
  };

  if (p.tipo === 'RESPOSTA') {
    if (e.fase !== 'ENVIANDO' || e.seq !== p.seq) return { estado: e, efeito: { tipo: 'DESCARTAR' } };
    if (p.desfecho === 'INCERTO' || !p.resposta) return { estado: { fase: 'INCERTO', alvo: e.alvo, efetivo: e.efetivo }, efeito: { tipo: 'INCERTO' } };
    const r = p.resposta;
    if (r.ok) return { estado: LIVRE, efeito: { tipo: 'SUCESSO', mensagem: e.efetivo.sucesso } };
    if (r.codigo === 'AVISOS') return { estado: { fase: 'AVISOS', alvo: e.alvo, original: e.original, avisos: r.avisos ?? [] }, efeito: { tipo: 'AVISOS', avisos: r.avisos ?? [] } };
    return { estado: LIVRE, efeito: { tipo: 'ERRO', resposta: r } };
  }

  switch (e.fase) {
    case 'ENVIANDO':
      return recusa(MSG_AGUARDE);
    case 'INCERTO':
      // Salvar e Tentar de novo repetem o envio EFETIVO guardado (mesmo corpo, mesma chave); nada mais passa.
      if (p.tipo === 'SALVAR' || p.tipo === 'TENTAR_DE_NOVO') return enviar(e.alvo, e.efetivo, e.efetivo);
      if (p.tipo === 'CONFERIDO') return { estado: LIVRE, efeito: { tipo: 'NENHUM' } };
      return recusa(MSG_RESOLVA_INCERTO);
    case 'AVISOS':
      if (p.tipo === 'CONFIRMAR_AVISOS') {
        const corpo = { ...e.original.corpo, confirmarAvisos: true };
        return enviar(e.alvo, e.original, { url: e.original.url, corpo, sucesso: 'Salvo com os avisos conferidos.', chave: ids.chave() });
      }
      if (p.tipo === 'VOLTAR_E_AJUSTAR' || p.tipo === 'EDITAR' || p.tipo === 'TROCAR_ALVO') return { estado: LIVRE, efeito: { tipo: 'NENHUM' } };
      if (p.tipo === 'SALVAR') return recusa(MSG_RESOLVA_AVISOS);
      return nada;
    case 'LIVRE':
      if (p.tipo === 'SALVAR' && p.envio) return enviar(p.alvo, p.envio, { ...p.envio, chave: ids.chave() });
      return nada;
  }
}
