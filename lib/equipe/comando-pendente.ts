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
 *             salvo ("Conferir o que foi salvo").
 *   CONFERINDO "Conferir o que foi salvo" em andamento (E2 da r3): guarda o mesmo envio e a mesma chave e recusa todo pedido
 *             (Salvar, Enter, Tentar de novo, trocar de alvo, editar, cancelar) até a leitura voltar. A conclusão leva a
 *             sequência e a chave da conferência; se não corresponderem ao estado atual, é descartada sem mudar nada, antes
 *             de a tela aplicar os dados lidos ou fechar o editor. Só libera (LIVRE) com todas as leituras ok
 *             (leiturasConferidas, E1); falha volta ao INCERTO com o mesmo envio e a mesma chave.
 *
 * Recarregar a página apaga o estado em memória: a tela volta a ler a equipe do servidor, que é o mesmo que conferir.
 */

export type Desfecho = 'DEFINITIVO' | 'INCERTO';
/** conflitoVisto: só nos convites (M02-F2 r3); ao confirmar, a tela devolve exatamente os conflitos que mostrou. */
export type Aviso = { tipo: string; mensagem: string; conflitoVisto?: string };
export type EnvioTela = { url: string; corpo: Record<string, unknown>; sucesso: string };
/** Envio como vai ao servidor: corpo exato (com confirmarAvisos quando for o caso) e chave de repetição. */
export type EnvioEfetivo = EnvioTela & { chave: string };

export type EstadoEnvio =
  | { fase: 'LIVRE' }
  | { fase: 'ENVIANDO'; alvo: string; seq: number; efetivo: EnvioEfetivo; original: EnvioTela }
  /** novo: o servidor pediu confirmação de novo depois de "Salvar mesmo assim" (apareceu outro conflito; r4, P3 da Fable). */
  | { fase: 'AVISOS'; alvo: string; original: EnvioTela; avisos: Aviso[]; novo?: boolean }
  | { fase: 'INCERTO'; alvo: string; efetivo: EnvioEfetivo }
  | { fase: 'CONFERINDO'; alvo: string; efetivo: EnvioEfetivo; seq: number };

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
  /** "Conferir o que foi salvo": só sai do INCERTO para o CONFERINDO. */
  | { tipo: 'CONFERIR' }
  /** A conferência `seq` (do envio de chave `chave`) leu tudo com sucesso. */
  | { tipo: 'CONFERIDO'; seq: number; chave: string }
  /** A conferência `seq` falhou (rede, leitura com ok:false ou resposta que não é da API). */
  | { tipo: 'FALHA_CONFERENCIA'; seq: number; chave: string }
  | { tipo: 'RESPOSTA'; seq: number; desfecho: Desfecho; resposta: RespostaApi | null };

export type Efeito =
  | { tipo: 'NENHUM' }
  | { tipo: 'ENVIAR'; seq: number; efetivo: EnvioEfetivo }
  | { tipo: 'RECUSAR'; mensagem: string }
  | { tipo: 'DESCARTAR' }
  | { tipo: 'SUCESSO'; mensagem: string }
  | { tipo: 'AVISOS'; avisos: Aviso[] }
  | { tipo: 'ERRO'; resposta: RespostaApi }
  | { tipo: 'INCERTO' }
  | { tipo: 'CONFERIR'; seq: number; chave: string }
  /** Conferência concluída: a tela aplica os dados lidos e fecha o editor. Traz o envio conferido para orientar a pessoa. */
  | { tipo: 'CONFERIDO'; alvo: string; efetivo: EnvioEfetivo };

export const LIVRE: EstadoEnvio = Object.freeze({ fase: 'LIVRE' });
export const MSG_RESULTADO_INCERTO = 'Não foi possível confirmar se o comando foi salvo. Tente de novo (a repetição usa a mesma chave e não duplica) ou confira o que foi salvo.';
export const MSG_AGUARDE = 'Aguarde a resposta do envio anterior.';
export const MSG_RESOLVA_INCERTO = 'O envio anterior ficou sem confirmação. Antes de outra ação, tente de novo ou confira o que foi salvo.';
export const MSG_RESOLVA_AVISOS = 'Confira os avisos: salve mesmo assim ou clique em Voltar e ajustar para editar.';
export const MSG_CONFLITO_NOVO = 'Apareceu outro conflito de horário depois da sua confirmação. Confira de novo.';
export const MSG_CONFERINDO = 'Aguarde a conferência do que foi salvo terminar.';

/** E1: a conferência só conta se vieram TODAS as leituras esperadas e cada uma é resposta da API com ok: true. */
export function leiturasConferidas(rs: unknown, esperadas: number): boolean {
  if (!Array.isArray(rs) || rs.length !== esperadas) return false;
  return rs.every(r => !!r && typeof r === 'object' && (r as { ok?: unknown }).ok === true);
}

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
    if (r.codigo === 'AVISOS') {
      const novo = e.efetivo.corpo.confirmarAvisos === true;
      return { estado: { fase: 'AVISOS', alvo: e.alvo, original: e.original, avisos: r.avisos ?? [], ...(novo ? { novo } : {}) }, efeito: { tipo: 'AVISOS', avisos: r.avisos ?? [] } };
    }
    return { estado: LIVRE, efeito: { tipo: 'ERRO', resposta: r } };
  }

  if (p.tipo === 'CONFERIDO' || p.tipo === 'FALHA_CONFERENCIA') {
    // Conclusão de outra conferência (ou de nenhuma): descartada antes de qualquer efeito.
    if (e.fase !== 'CONFERINDO' || e.seq !== p.seq || e.efetivo.chave !== p.chave) return { estado: e, efeito: { tipo: 'DESCARTAR' } };
    if (p.tipo === 'FALHA_CONFERENCIA') return { estado: { fase: 'INCERTO', alvo: e.alvo, efetivo: e.efetivo }, efeito: { tipo: 'INCERTO' } };
    return { estado: LIVRE, efeito: { tipo: 'CONFERIDO', alvo: e.alvo, efetivo: e.efetivo } };
  }

  switch (e.fase) {
    case 'ENVIANDO':
      return recusa(MSG_AGUARDE);
    case 'CONFERINDO':
      return recusa(MSG_CONFERINDO);
    case 'INCERTO':
      // Salvar e Tentar de novo repetem o envio EFETIVO guardado (mesmo corpo, mesma chave); nada mais passa.
      if (p.tipo === 'SALVAR' || p.tipo === 'TENTAR_DE_NOVO') return enviar(e.alvo, e.efetivo, e.efetivo);
      if (p.tipo === 'CONFERIR') {
        const seq = ids.seq();
        return { estado: { fase: 'CONFERINDO', alvo: e.alvo, efetivo: e.efetivo, seq }, efeito: { tipo: 'CONFERIR', seq, chave: e.efetivo.chave } };
      }
      return recusa(MSG_RESOLVA_INCERTO);
    case 'AVISOS':
      if (p.tipo === 'CONFIRMAR_AVISOS') {
        // Convites (r3): a confirmação leva os conflitos mostrados; se o servidor achar um novo, pede para conferir de novo.
        const vistos = e.avisos.flatMap(a => a.conflitoVisto ? [a.conflitoVisto] : []);
        const corpo = { ...e.original.corpo, confirmarAvisos: true, ...(vistos.length ? { conflitosVistos: vistos } : {}) };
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
