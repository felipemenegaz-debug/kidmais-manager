'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { linkNegociacao } from '@/lib/marketing/acoes-ui';
import { enviarMarketing } from '../admin/marketing/comum';
import { usePermissoesAdmin } from '../admin/PermissoesAdmin';
import { DialogoVisita, type TipoDialogo } from './DialogoVisita';
import { NovaVisita } from './NovaVisita';
import { SeloVisita } from './VisitaNoPainel';
import { API_VISITAS, useVisitas } from './usar-visitas';
import { NOMES, detalhe, diaBr, nomeDe, prazo, quando, resultado, semana, separar, type Aba, type Visita } from './textos';
import styles from './visitas.module.css';

/** Visitas ao buffet (189, fatia 2): pedidos para responder, próximas e histórico. O servidor diz o que cada pessoa pode fazer. */
const ABAS: Array<[Aba, string, string]> = [['voce', 'Precisam de você', 'Nada para responder agora.'], ['proximas', 'Próximas', 'Nenhuma visita marcada.'], ['historico', 'Histórico', 'Nenhuma visita encerrada.']];
/** Depois destes, a família precisa saber: a mensagem pronta abre em seguida. */
const AVISAM = ['aprovar', 'sugerir', 'recusar', 'cancelar'];
const FEITO: Record<string, string> = {
  marcar: 'Visita marcada.', aprovar: 'Visita confirmada.', sugerir: 'Horário salvo.', recusar: 'Resposta salva.', cancelar: 'Visita cancelada.', compareceu: 'Presença salva. Agora diga se a família fechou.',
  fechou: 'Resposta salva. A próxima ação é enviar a proposta.', pensando: 'Resposta salva, com data para voltar a falar.', 'nao-fechou': 'Oportunidade encerrada, com o motivo.', faltou: 'Falta salva.',
  avisada: 'Marcado: a família já foi avisada.', 'funil-trocar': 'A visita virou a próxima ação.', 'funil-manter': 'A próxima ação ficou como estava.',
};
type Aberto = { tipo: TipoDialogo; visita: Visita; manteve?: boolean };

export default function VisitasBuffet() {
  const router = useRouter();
  const { lido, reler } = useVisitas(true, usePermissoesAdmin()?.visitas);
  const [aba, setAba] = useState<Aba>('voce');
  const [aberto, setAberto] = useState<Aberto | 'nova' | null>(null);
  const [gravando, setGravando] = useState(false);
  const [aviso, setAviso] = useState<{ texto: string; falhou: boolean } | null>(null);
  const [falha, setFalha] = useState(''), [incerta, setIncerta] = useState(false);
  const titulo = useRef<HTMLHeadingElement>(null), focar = useRef(false);
  // Depois de gravar, o botão que abriu a janela pode ter saído da tela: o foco vai para o título.
  useEffect(() => {
    if (!focar.current || aberto || gravando) return;
    focar.current = false;
    if (!document.activeElement || document.activeElement === document.body) titulo.current?.focus();
  });

  const dados = lido?.dados;
  const grupos = separar(dados?.itens ?? []);
  const parado = gravando || Boolean(lido?.erro);
  const abrir = (tipo: TipoDialogo, visita: Visita) => { setFalha(''); setAviso(null); setAberto({ tipo, visita }); };
  const fechar = () => { setFalha(''); setAberto(null); focar.current = true; };

  /** `seguir`: a proposta, depois de "Fechou". */
  async function gravar(comando: { acao: string } & Record<string, unknown>, seguir?: Visita) {
    if (gravando) return;
    setGravando(true); setFalha(''); setAviso(null);
    try {
      const { id } = await enviarMarketing<{ id: string }>(API_VISITAS, comando);
      const novos = await reler(), depois = novos?.itens.find((v) => v.id === id);
      // Cartão que já saiu do funil: a resposta fica só na visita.
      const soVisita = !!aberto && aberto !== 'nova' && aberto.visita.pode?.perder === 'SO_VISITA' && ['fechou', 'pensando', 'nao-fechou'].includes(comando.acao);
      setAviso({ texto: soVisita ? 'Resposta salva.' : FEITO[comando.acao], falhou: false });
      focar.current = true;
      setAberto(AVISAM.includes(comando.acao) && depois?.pode?.avisar ? { tipo: 'avisar', visita: depois, manteve: comando.acao === 'recusar' } : null);
      if (seguir) await montarProposta(seguir);
    } catch (e) {
      const texto = e instanceof TypeError ? 'Não foi possível confirmar se foi salvo. Confira a lista antes de repetir.' : e instanceof Error ? e.message : 'Não foi possível salvar.';
      const codigo = (e as { codigo?: unknown } | null)?.codigo;
      // A visita mudou, ou não se sabe se gravou: a janela mostra dados velhos, então fecha e a lista é lida de novo.
      if (aberto === 'nova' || (aberto && codigo !== 'VISITA_MUDOU' && !(e instanceof TypeError))) { setFalha(texto); setIncerta(e instanceof TypeError); }
      else { setAviso({ texto, falhou: true }); setAberto(null); focar.current = true; }
      void reler();
    } finally { setGravando(false); }
  }
  async function montarProposta(v: Visita) {
    if (v.alvo.tipo === 'FECHAMENTO') { router.push(`/admin/fechamentos/${encodeURIComponent(v.alvo.id)}/revisao`); return; }
    try {
      const { clienteId } = await enviarMarketing<{ clienteId: string }>('/api/admin/marketing/contatos', { acao: 'preparar-negociacao', id: v.alvo.id });
      router.push(linkNegociacao({ clienteId, dataDesejada: v.festaData, convidados: v.festaConvidados }));
    } catch { setAviso({ texto: 'Resposta salva, mas a proposta não abriu. Abra o cartão em Oportunidades para continuar.', falhou: true }); }
  }

  function botoes(v: Visita) {
    const p = v.pode;
    if (!p) return null;
    const nome = nomeDe(v), b = (tipo: TipoDialogo, rotulo: string, classe?: string) =>
      <button key={tipo} type="button" className={classe} disabled={parado} aria-label={`${rotulo}: ${nome}`} onClick={() => abrir(tipo, v)}>{rotulo}</button>;
    const forte = styles.principal, leve = styles.leve;
    if (v.situacao === 'TROCA_PEDIDA') return [b('aprovar', 'Aceitar mudança', forte), b('recusar', 'Manter horário'), p.cancelar && b('cancelar', 'Cancelar', leve)];
    if (v.situacao === 'AGUARDANDO') return [b('aprovar', 'Aprovar', forte), p.sugerir && b('sugerir', 'Outro horário'), b('recusar', 'Recusar', leve)];
    if (p.presenca) return [
      <button key="compareceu" type="button" className={forte} disabled={parado} aria-label={`Compareceu: ${nome}`} onClick={() => void gravar({ acao: 'compareceu', id: v.id, revisao: v.revisao })}>Compareceu</button>,
      b('faltou', 'Faltou')];
    if (p.resultado) return b('fechou', 'Fechou?', forte);
    return [
      p.avisar && b('avisar', 'Avisar a família', forte),
      p.manterAcao && b('funil', 'Rever próxima ação', p.avisar ? undefined : forte),
      v.situacao === 'OUTRO_HORARIO' && p.sugerir && b('aceitou', 'A família aceitou'),
      p.sugerir && b('sugerir', v.semResposta ? 'Oferecer horário' : 'Outro horário'),
      p.cancelar ? b('cancelar', 'Cancelar', leve) : p.recusar && b('recusar', v.semResposta ? 'Encerrar pedido' : 'Desistir da visita', leve),
    ];
  }
  function cartao(v: Visita) {
    return <li key={v.id} className={styles.visita}>
      <div className={styles.quem}>
        <h3>{nomeDe(v)} <SeloVisita visita={v} />{v.avisoPendente && <span className={styles.selo} data-tom="atencao">Família não avisada</span>}</h3>
        <p className={styles.marcada}>{NOMES[v.tipo]}: {quando(v)}</p>
        <p>{detalhe(v, dados!.unidades)}</p>
        {v.responderAte && <p>Responda até {prazo(v.responderAte)}</p>}
        {v.jaTemVisita && <p>Esta família tem mais de um pedido ou visita em aberto.</p>}
        {resultado(v) && <p>{resultado(v)}</p>}
      </div>
      <div className={styles.botoes}>{botoes(v)}</div>
      {v.situacao === 'TROCA_PEDIDA' && v.novoHorario && <p className={styles.aviso}>A família pede para mudar para {quando(v.novoHorario)}. O horário de agora continua valendo até você responder.</p>}
      {v.situacao === 'OUTRO_HORARIO' && v.novoHorario && <p className={styles.aviso}>Novo horário oferecido: {quando(v.novoHorario)}. {v.seguraOAtual ? 'O horário de agora vale até a família aceitar.' : 'A visita só vale quando a família aceitar.'}</p>}
      {v.conflitoComFesta && <p className={styles.aviso}>Entrou uma festa neste horário. A festa continua valendo: ofereça outro horário à família.</p>}
      {v.funilPendente && <p className={styles.aviso}>O cartão desta família tem outra próxima ação combinada. Escolha se a visita entra no lugar dela.</p>}
    </li>;
  }

  const [, , vazio] = ABAS.find(([a]) => a === aba)!;
  return <main className={styles.pagina}>
    <div className={styles.topo}>
      <div><h1 ref={titulo} tabIndex={-1}>Visitas ao buffet</h1>{dados && <p className={styles.intro}>Hoje é {semana(dados.hoje)}, {diaBr(dados.hoje)}.</p>}</div>
      {dados && <div className={styles.botoes}>
        <Link href="/admin/visitas/horarios">Horários de visita</Link>
        {dados.podeEditar && <button type="button" className={styles.principal} disabled={parado} onClick={() => { setFalha(''); setAviso(null); setAberto('nova'); }}>Marcar visita</button>}
      </div>}
    </div>
    {!lido && <p className={styles.vazio} role="status">Carregando as visitas…</p>}
    {lido?.erro && <div className={`${styles.aviso} ${styles.faixaAviso}`} role="alert"><p>{lido.erro}</p>{lido.podeTentar && <button type="button" onClick={() => void reler()}>Tentar de novo</button>}</div>}
    <div role="status">{aviso && !aviso.falhou && <p className={styles.bom}>{aviso.texto}</p>}</div>
    {aviso?.falhou && <p className={`${styles.aviso} ${styles.faixaAviso}`} role="alert">{aviso.texto}</p>}
    {dados && <>
      {!dados.podeEditar && <p className={`${styles.ajuda} ${styles.faixaAviso}`}>Você pode ver as visitas. Para responder, peça à Gestão a permissão de editar o funil.</p>}
      <div className={styles.abas} role="group" aria-label="Visitas">{ABAS.map(([a, rotulo]) =>
        <button key={a} type="button" aria-pressed={a === aba} onClick={() => setAba(a)}>{rotulo}<b>{grupos[a].length}</b></button>)}</div>
      <section className={styles.card} aria-label={ABAS.find(([a]) => a === aba)![1]}>
        {grupos[aba].length ? <ul className={styles.lista}>{grupos[aba].map(cartao)}</ul> : <p className={styles.vazio}>{vazio}</p>}
      </section>
    </>}
    {dados && aberto && (aberto === 'nova'
      ? <NovaVisita dados={dados} gravando={gravando} falha={falha} incerta={incerta} aoFechar={fechar} aoGravar={(c) => void gravar(c)} />
      : <DialogoVisita key={`${aberto.tipo}-${aberto.visita.id}`} tipo={aberto.tipo} visita={aberto.visita} manteve={aberto.manteve} dados={dados} gravando={gravando} falha={falha} aoFechar={fechar} aoGravar={(c, seguir) => void gravar(c, seguir)} />)}
  </main>;
}
