'use client';
import { useCallback, useEffect, useState } from 'react';
import { dialogo } from '@/components/JanelaConfirmacao';
import type { AcaoLinkCliente, EstadoLinkCliente, LinkClienteEntregue } from '@/lib/area-familia/link-cliente';
import { adminFetch } from '@/lib/http/admin-fetch';
import { LinkNaTela, useEntregaDeLink, type LinkRecebido, type MotivoLink } from './link-entregue';
import styles from './LinkClienteCartao.module.css';

const urlDe = (clienteId: string) => `/api/admin/clientes/${encodeURIComponent(clienteId)}/area-familia`;
const diaMes = (d: Intl.DateTimeFormatOptions, iso: string) => new Date(iso).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo', ...d });
const dia = (iso: string) => diaMes({}, iso);
const curto = (iso: string) => diaMes({ day: '2-digit', month: '2-digit' }, iso);
// Data AAAA-MM-DD sem fuso (new Date('AAAA-MM-DD') é meia-noite UTC, o dia anterior em São Paulo).
const festaCurta = (d: string) => d.slice(5, 10).split('-').reverse().join('/');

export type VinculoLinkCliente = {
  clienteId: string | null;
  carregando: boolean;
  /** Nova leitura pedida com a anterior ainda na tela. */
  relendo: boolean;
  estado: EstadoLinkCliente | null;
  erro: string;
  recarregar: () => void;
};

/** Há link do cliente neste ambiente: função ligada, banco atualizado e chave dos links presente (D-LC-7). */
export const linkClienteEmUso = (v: VinculoLinkCliente) =>
  v.estado !== null && v.estado.recuperacao !== 'INDISPONIVEL' && v.estado.recuperacao !== 'SEM_SEGREDO';
/** O cartão vale para este cadastro. Cadastro juntado a outro segue com o link de cada festa. */
export const cartaoDisponivel = (v: VinculoLinkCliente) => linkClienteEmUso(v) && v.estado?.recuperacao !== 'CADASTRO_MESCLADO';

/** Estado do link do cliente, sem endereço. Quem não é da gestão e a área desligada ficam sem estado e sem erro. */
export function useLinkCliente(clienteId: string | null): VinculoLinkCliente {
  const [lido, setLido] = useState<{ clienteId: string; versao: number; estado: EstadoLinkCliente | null; erro: string } | null>(null);
  const [versao, setVersao] = useState(0);
  useEffect(() => {
    if (!clienteId) return;
    let ativo = true;
    const guardar = (estado: EstadoLinkCliente | null, erro = '') => { if (ativo) setLido({ clienteId, versao, estado, erro }); };
    adminFetch(urlDe(clienteId)).then(async (r) => {
      const j = await r.json();
      if (j.ok) guardar(j.data as EstadoLinkCliente);
      else if (r.status === 403 || j.codigo === 'AREA_FAMILIA_DESLIGADA') guardar(null);
      else guardar(null, j.erro || 'Não foi possível carregar o link do cliente.');
    }).catch(() => guardar(null, 'Não foi possível carregar o link do cliente.'));
    return () => { ativo = false; };
  }, [clienteId, versao]);
  const recarregar = useCallback(() => setVersao((v) => v + 1), []);
  const atual = lido?.clienteId === clienteId ? lido : null;
  return { clienteId, carregando: clienteId !== null && !atual, relendo: atual !== null && atual.versao !== versao, estado: atual?.estado ?? null, erro: atual?.erro ?? '', recarregar };
}

/**
 * Link do contratante: um por cliente e buffet (D-LC-8), o mesmo cartão na festa e na ficha. Mostrar e copiar sempre passam
 * pelo servidor, que registra quem viu. Só "Gerar link novo" troca o link. `aoAgir` avisa a tela em volta de cada pedido.
 */
type Props = { vinculo: VinculoLinkCliente; aoAgir?: () => void };
export default function LinkClienteCartao({ vinculo, aoAgir }: Props) {
  // Trocou de cliente: cartão novo, sem endereço, aviso ou pedido do anterior.
  return <Cartao key={vinculo.clienteId} vinculo={vinculo} aoAgir={aoAgir} />;
}

export function Cartao({ vinculo, aoAgir }: Props) {
  const { clienteId, estado, recarregar } = vinculo;
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState('');
  const [aviso, setAviso] = useState('');
  const { entrega, entregar, esconder } = useEntregaDeLink();

  if (vinculo.erro) return <div className={styles.cartao}>
    {!vinculo.relendo && <p role="alert">{vinculo.erro}</p>}
    <div role="status">{vinculo.relendo ? 'Carregando o link…' : ''}</div>
    <button type="button" className={styles.botao} aria-disabled={vinculo.relendo} onClick={() => { if (!vinculo.relendo) recarregar(); }}>Tentar de novo</button>
  </div>;
  if (!clienteId || !estado || !cartaoDisponivel(vinculo)) return null;

  const linkAtual = estado.link?.id ?? null;

  async function pedir(acao: AcaoLinkCliente): Promise<LinkRecebido | null> {
    setOcupado(true); setErro(''); setAviso(''); aoAgir?.();
    try {
      const j = await (await adminFetch(urlDe(clienteId as string), {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ acao }),
      })).json();
      if (!j.ok) { setErro(j.erro || 'Não foi possível concluir.'); recarregar(); return null; }
      const dados = j.data as LinkClienteEntregue;
      if (dados.geradoAgora) setAviso(dados.caminho ? 'Link gerado.' : 'Link novo gerado. Ele poderá ser copiado quando houver uma festa com a área aberta.');
      if (dados.linkId !== linkAtual) recarregar();
      return dados;
    } catch {
      setErro('Não foi possível concluir. Confira o link antes de repetir.');
      recarregar();
      return null;
    } finally { setOcupado(false); }
  }
  const acao = (motivo: MotivoLink, qual: AcaoLinkCliente = motivo) => void entregar(motivo, () => pedir(qual));

  async function gerarNovo(origem: HTMLElement) {
    const festas = estado!.linksDeFestaAtivos > 0 ? ' Os links antigos enviados por festa também.' : '';
    const texto = `O link atual deixa de funcionar.${festas} Os aparelhos já conectados continuam conectados.`;
    if (await dialogo.confirmar('Gerar link novo', texto, undefined, origem)) acao('MOSTRAR', 'GERAR_NOVO');
  }

  const festa = estado.festasAbertas[0];
  const pronto = estado.recuperacao === 'DISPONIVEL';
  return <div className={styles.cartao}>
    {estado.link
      ? <p><strong>Link do cliente</strong> · gerado em {dia(estado.link.geradoEm)}{estado.link.geradoPor ? ` por ${estado.link.geradoPor}` : ''}</p>
      : <p><strong>Link do cliente</strong> · ainda não gerado. É um só para todas as festas deste cliente.</p>}
    {estado.link && pronto && <p className={styles.mascara}><span aria-hidden="true">••••••••••••••••</span><span className={styles.soLeitor}>Link escondido</span></p>}
    {estado.link
      ? <p>{festa ? `Funciona agora: festa de ${festaCurta(festa.data)} aberta até ${curto(festa.fechaEm)}.`
        : 'Sem festa com a área aberta: o link volta a funcionar quando houver uma nova festa.'}</p>
      : !festa && <p>Sem festa com a área aberta: o link poderá ser gerado quando houver uma nova festa.</p>}
    {estado.recuperacao === 'LINK_ANTIGO' && <p>Este link não pode mais ser mostrado. Se a família perdeu o link, gere um novo.</p>}
    {!estado.link && estado.linksDeFestaAtivos > 0 && <p>O link de festa já enviado continua funcionando.</p>}
    <div className={styles.acoes}>
      {estado.recuperacao === 'SEM_LINK' && festa && <button type="button" className={styles.botao} disabled={ocupado} onClick={() => acao('MOSTRAR', 'GERAR')}>Gerar o link do cliente</button>}
      {pronto && festa && <>
        <button type="button" className={styles.botao} disabled={ocupado} onClick={() => acao('COPIAR_MENSAGEM')}>Copiar mensagem pronta</button>
        <button type="button" className={styles.botao} disabled={ocupado} onClick={() => acao('COPIAR_LINK')}>Copiar link</button>
        <button type="button" className={styles.botao} disabled={ocupado} onClick={() => acao('MOSTRAR')}>Mostrar link</button>
      </>}
      {estado.link && <button type="button" className={styles.botao} disabled={ocupado} onClick={(e) => void gerarNovo(e.currentTarget)}>Gerar link novo</button>}
    </div>
    {erro && <p role="alert">{erro}</p>}
    <LinkNaTela entrega={entrega} linkId={linkAtual} aviso={aviso} onEsconder={esconder} />
    {pronto && festa && <p className={styles.nota}>Ver ou copiar fica registrado.</p>}
  </div>;
}
