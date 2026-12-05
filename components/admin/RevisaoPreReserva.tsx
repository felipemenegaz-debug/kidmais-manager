'use client';

import { useId, useState, type FormEvent } from 'react';
import { adminFetch } from '@/lib/http/admin-fetch';
import { formatarMoeda } from '@/lib/contratos/documento/formatters';
import { corpoSinal, formatarInstanteSP, rotuloDestino, rotuloMotivo, type AcaoSinal, type RevisaoPreReserva as Dados } from '@/lib/pre-reserva/apresentacao-admin';
import { extrairCodigoPix } from '@/lib/pre-reserva/politica';
import styles from './RevisaoComercial.module.css';
import { ComprovantesDoSinal } from './ComprovantesDoSinal';

export function RevisaoPreReserva({ dados, fechamentoId, atualizar, pedidoAtivo = true }: {
  dados: Dados; fechamentoId: string; atualizar: () => Promise<Dados | undefined>;
  // Fora de AGUARDANDO_CONTRATO o Pix confirmado vai para devolução, sem garantia (confirmacao.ts).
  pedidoAtivo?: boolean;
}) {
  const [valor, setValor] = useState('');
  const [referencia, setReferencia] = useState('');
  const [{ codigo, erro: erroPix }, setValidacaoPix] = useState<{ codigo?: string; erro?: string }>({});
  const dicaPixId = useId();
  const retornoPixId = useId();
  const [divergente, setDivergente] = useState<ReturnType<typeof corpoSinal> | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [desatualizada, setDesatualizada] = useState(false);
  const [erro, setErro] = useState('');
  const [mensagem, setMensagem] = useState('');

  function validarCodigoPix() {
    try {
      setValidacaoPix({ codigo: extrairCodigoPix(referencia) });
      return true;
    } catch (e) {
      if (!(e instanceof Error)) throw e;
      setValidacaoPix({ erro: e.message });
      return false;
    }
  }

  async function enviar(acao: AcaoSinal) {
    if (ocupado || desatualizada || (acao !== 'CONFIRMAR' && !divergente)) return;
    setOcupado(true);
    setErro('');
    setMensagem('');
    setDivergente(null);
    try {
      if (acao === 'CONFIRMAR' && !validarCodigoPix()) return;
      const corpo = acao === 'CONFIRMAR'
        ? corpoSinal(dados.sequencia, referencia, valor, acao)
        : { ...divergente!, acao };
      const resposta = await adminFetch(`/api/admin/fechamentos/${encodeURIComponent(fechamentoId)}/confirmar-sinal`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo),
      });
      const json = await resposta.json();
      if (!resposta.ok) {
        const aviso = json.erro ?? 'Confira o valor e o código do Pix no extrato.';
        if (resposta.status === 409) {
          try {
            const atual = await atualizar();
            if (json.codigo === 'PIX_VALOR_DIVERGENTE' && atual?.sequencia === corpo.aceiteSequencia &&
                atual.sinalCentavos === dados.sinalCentavos && atual.sinalCentavos !== corpo.valorCentavos) {
              setDivergente(corpo);
            }
          } catch {
            setDesatualizada(true);
            throw new Error(`${aviso} Atualize a página para conferir o pedido.`);
          }
        }
        throw new Error(aviso);
      }
      setMensagem(json.data.motivo
        ? `Recebimento Pix identificado. ${rotuloMotivo(json.data.motivo)}.`
        : 'Sinal registrado.');
      setValor('');
      setReferencia('');
      setValidacaoPix({});
      try { await atualizar(); }
      catch {
        setDesatualizada(true);
        throw new Error('Atualize a página para conferir a situação do pedido.');
      }
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Não foi possível registrar o sinal.');
    } finally {
      setOcupado(false);
    }
  }

  function confirmar(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    void enviar('CONFIRMAR');
  }

  return <section className={styles.card} style={{ overflowWrap: 'anywhere' }}>
    <h2>Pré-reserva</h2>
    <dl>
      <dt><strong>Aceite</strong></dt>
      <dd>Aceito em {formatarInstanteSP(dados.aceitoEm)}. Sinal esperado de {formatarMoeda(dados.sinalCentavos / 100)}.</dd>
      <dd>Festa de {formatarInstanteSP(dados.inicio)} a {formatarInstanteSP(dados.fim)} (São Paulo).</dd>
      <dd>Unidade {dados.unidade ?? 'não informada'} · Salão {dados.salao ?? 'não informado'}</dd>
      <dt><strong>Garantia</strong></dt>
      <dd>{dados.garantiaAte
        ? dados.garantia === 'ATIVA'
          ? `Pré-reserva garantida até ${formatarInstanteSP(dados.garantiaAte)} (São Paulo).`
          : `${rotuloMotivo(dados.garantia ?? '')}. Validade registrada até ${formatarInstanteSP(dados.garantiaAte)} (São Paulo).`
        : 'Sem garantia ativa.'}</dd>
      <dt><strong>Destino do dinheiro</strong></dt>
      <dd>Recebedor Pix do aceite: {dados.recebedor}.</dd>
      <dd>{dados.destinos.length ? dados.destinos.map(rotuloDestino).join(' · ') : 'Aguardando confirmação do sinal.'}</dd>
    </dl>
    <ComprovantesDoSinal fechamentoId={fechamentoId} />
    {erro && <p className={styles.error} role="alert">{erro}</p>}
    {mensagem && <p role="status">{mensagem}</p>}
    {!pedidoAtivo && <p role="note">Este pedido não está mais aguardando contrato. Se a família pagou o sinal, registre o Pix abaixo: ele vai para a fila de devolução, sem garantir o horário.</p>}
    <form onSubmit={confirmar}>
      <label>Valor recebido (R$)
        <input inputMode="decimal" value={valor} required disabled={ocupado || desatualizada}
          onChange={(e) => { setValor(e.target.value); setDivergente(null); }} />
      </label>
      <label>Código do Pix (EndToEndId)
        <textarea rows={2} value={referencia} required disabled={ocupado || desatualizada}
          aria-describedby={erroPix || codigo ? `${dicaPixId} ${retornoPixId}` : dicaPixId} aria-invalid={!!erroPix}
          onBlur={validarCodigoPix}
          onInvalid={(e) => { e.preventDefault(); validarCodigoPix(); }}
          onChange={(e) => { setReferencia(e.target.value); setDivergente(null); setValidacaoPix({}); }} />
      </label>
      <small id={dicaPixId}>Começa com E e tem 32 caracteres. No comprovante ou no extrato do banco aparece como &quot;ID da transação&quot;, &quot;Identificador&quot;, &quot;ID/Transação&quot; ou &quot;Código de autenticação&quot;. Pode colar o texto do comprovante: o sistema acha o código.</small>
      <div className={styles.actions}>
        <button type="submit" disabled={ocupado || desatualizada}>Confirmar sinal</button>
        {divergente && divergente.aceiteSequencia === dados.sequencia && <button type="button" disabled={ocupado || desatualizada}
          onClick={() => void enviar('REGISTRAR_DIVERGENTE_A_DEVOLVER')}>Conferi o crédito no extrato. Registrar para devolução</button>}
      </div>
      {erroPix && <p id={retornoPixId} className={styles.error} role="alert">{erroPix}</p>}
      {codigo && <p id={retornoPixId} role="status">Código encontrado: {codigo}</p>}
    </form>
  </section>;
}
