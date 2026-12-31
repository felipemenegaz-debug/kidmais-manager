'use client';

import { useEffect, useState } from 'react';
import { linkWhatsApp } from '@/lib/equipe/convites-mensagem';
import type { detalharVisita } from '@/lib/visitas/painel';
import { MotivoPerda } from '../admin/oportunidades/MotivoPerda';
import { enviarMarketing, useMarketing } from '../admin/marketing/comum';
import { chaveDoHorario, EscolherHorario, Janela } from './Janela';
import { API_VISITAS } from './usar-visitas';
import { diaBr, levaLink, maisDias, mensagem, nomeDe, quando, type DadosVisitas, type Visita } from './textos';
import styles from './visitas.module.css';

export type TipoDialogo = 'aprovar' | 'aceitou' | 'sugerir' | 'recusar' | 'cancelar' | 'avisar' | 'faltou' | 'fechou' | 'funil';
type Detalhe = Awaited<ReturnType<typeof detalharVisita>>;
type Props = { tipo: TipoDialogo; visita: Visita; manteve?: boolean; dados: DadosVisitas; gravando: boolean; falha: string; aoFechar: () => void;
  aoGravar: (comando: { acao: string } & Record<string, unknown>, seguir?: Visita) => void };

export const acaoEmTexto = (a: { tipo: string; data: string }) => `${a.tipo} em ${diaBr(a.data)}`;

export function QuemRecebe({ dados, valor, aoMudar }: { dados: DadosVisitas; valor: string; aoMudar: (id: string) => void }) {
  return <label className={styles.cheio}>Quem recebe a família<select required value={valor} onChange={(e) => aoMudar(e.target.value)}>
    <option value="">Escolha</option>{dados.responsaveis.map((r) => <option key={r.id} value={r.id}>{r.nome}</option>)}</select></label>;
}
export const responsavelInicial = (dados: DadosVisitas, atual: string | null = null) =>
  [atual, dados.usuarioId].find((id) => id && dados.responsaveis.some((r) => r.id === id)) ?? '';

function Resposta({ nome, valor, escolhida, aoMudar, titulo, ajuda, desativada }: { nome: string; valor: string; escolhida: string; aoMudar: (v: string) => void; titulo: string; ajuda: string; desativada?: boolean }) {
  return <label className={styles.resposta}><input type="radio" name={nome} value={valor} required checked={escolhida === valor} disabled={desativada} onChange={() => aoMudar(valor)} />
    <span><b>{titulo}</b><small>{ajuda}</small></span></label>;
}

/** Uma decisão sobre a visita. Guarda a visita como estava ao abrir: se ela mudou, o servidor recusa e a lista é lida de novo. */
export function DialogoVisita({ tipo, visita: v, manteve, dados, gravando, falha, aoFechar, aoGravar }: Props) {
  const doFunil = tipo === 'aprovar' || tipo === 'aceitou' || tipo === 'sugerir' || tipo === 'funil';
  const leitura = useMarketing<Detalhe>(doFunil ? `${API_VISITAS}?id=${encodeURIComponent(v.id)}` : null);
  const lido = leitura.dados, mudou = !!lido && lido.revisao !== v.revisao;
  // Recusado (próxima ação trocada, horário ocupado): relê para o próximo envio sair com o que vale agora.
  const { recarregar } = leitura;
  useEffect(() => { if (falha) recarregar(); }, [falha, recarregar]);
  const [recebidaPor, setRecebidaPor] = useState(responsavelInicial(dados, v.recebidaPor));
  const [horario, setHorario] = useState(''), [combinado, setCombinado] = useState(false), [recado, setRecado] = useState('');
  const [resposta, setResposta] = useState(''), [volta, setVolta] = useState(maisDias(dados.hoje, 2)), [contato, setContato] = useState('WhatsApp');
  const [motivo, setMotivo] = useState(''), [observacao, setObservacao] = useState('');
  const [copia, setCopia] = useState('');
  // O banco guarda só o hash do link, então cada aviso leva um link novo; os anteriores continuam abrindo.
  const pagina = tipo === 'avisar' && levaLink(v) ? dados.pagina : null;
  const [link, setLink] = useState<{ url: string | null } | null>(null), [tentativa, setTentativa] = useState(0);
  useEffect(() => {
    if (!pagina) return;
    let ativo = true;
    enviarMarketing<{ token?: string }>(API_VISITAS, { acao: 'link', id: v.id }).then((r) => { if (ativo) setLink({ url: r.token ? `${pagina}/pedido#${r.token}` : null }); }).catch(() => { if (ativo) setLink({ url: null }); });
    return () => { ativo = false; };
  }, [pagina, v.id, tentativa]);

  const nome = nomeDe(v), base = { id: v.id, revisao: v.revisao }, troca = v.situacao === 'TROCA_PEDIDA';
  const funil = { recebidaPor, acaoEsperada: lido?.acaoAberta?.id ?? null }, comRecado = recado.trim() ? { recado: recado.trim() } : {};
  const pronto = !doFunil || (!!lido && !mudou && !leitura.carregando);
  const perder = v.pode?.perder ?? 'SIM';
  const semPerda = perder === 'GESTAO' ? 'Só a Gestão encerra uma negociação já aberta.' : perder === 'CONTRATO' ? 'O contrato já foi assinado. O cancelamento é feito pela tela do contrato.' : null;

  const soVisita = perder === 'SO_VISITA', soRegistro = 'O cartão já saiu do funil. Fica só o registro nesta visita.';
  const escolhido = lido?.livres.find((h) => chaveDoHorario(h) === horario);

  const estado = doFunil && <>
    {leitura.carregando && !lido && <p className={styles.ajuda} role="status">Carregando…</p>}
    {!lido && leitura.falha && <div className={styles.falha} role="alert"><p>{leitura.falha.mensagem}</p><button type="button" onClick={leitura.recarregar}>Tentar de novo</button></div>}
    {mudou && <p className={styles.falha} role="alert">Esta visita mudou enquanto a tela estava aberta. Feche e confira de novo.</p>}
  </>;
  const erro = falha && <p className={styles.falha} role="alert">{falha}</p>;
  const lugar = lido?.acaoAberta && tipo !== 'funil' && <p className={styles.aviso}>{tipo === 'sugerir' && !combinado
    ? `A próxima ação deste cartão é “${acaoEmTexto(lido.acaoAberta)}”. Ela só dá lugar à visita quando a família aceitar.`
    : `A próxima ação deste cartão é “${acaoEmTexto(lido.acaoAberta)}”. Ela dá lugar à visita e continua no histórico.`}</p>;
  const pe = (rotulo: string, pode = pronto, voltar = 'Voltar') => <>{erro}<div className={styles.acoes}>
    <button type="submit" className={styles.principal} disabled={gravando || !pode}>{gravando ? 'Salvando…' : rotulo}</button>
    <button type="button" className={styles.leve} disabled={gravando} onClick={aoFechar}>{voltar}</button></div></>;
  const campoRecado = <div className={styles.campos}><label className={styles.cheio}>Recado para a família (opcional)<textarea rows={2} maxLength={300} value={recado} onChange={(e) => setRecado(e.target.value)} /></label></div>;
  const janela = { ocupada: gravando, aoFechar };

  switch (tipo) {
    case 'aprovar': return <Janela {...janela} titulo={troca ? 'Aceitar mudança' : 'Aprovar visita'} aoEnviar={() => { if (pronto) aoGravar({ acao: 'aprovar', ...base, ...funil }); }}>
      <p className={styles.ajuda}>{nome}, {quando(troca && v.novoHorario ? v.novoHorario : v)}, {v.pessoas} {v.pessoas > 1 ? 'pessoas' : 'pessoa'}.</p>
      {estado}<div className={styles.campos}><QuemRecebe dados={dados} valor={recebidaPor} aoMudar={setRecebidaPor} /></div>{lugar}{pe(troca ? 'Aceitar mudança' : 'Aprovar visita')}</Janela>;
    case 'aceitou': return <Janela {...janela} titulo="A família aceitou" aoEnviar={() => { if (pronto && v.novoHorario) aoGravar({ acao: 'sugerir', ...base, data: v.novoHorario.data, inicio: v.novoHorario.inicio, combinado: true, ...funil }); }}>
      <p className={styles.ajuda}>{nome}. A visita fica confirmada para {v.novoHorario && quando(v.novoHorario)}.</p>
      {estado}<div className={styles.campos}><QuemRecebe dados={dados} valor={recebidaPor} aoMudar={setRecebidaPor} /></div>{lugar}{pe('Confirmar visita')}</Janela>;
    case 'sugerir': return <Janela {...janela} titulo="Oferecer outro horário" aoEnviar={() => { if (pronto && escolhido) aoGravar({ acao: 'sugerir', ...base, data: escolhido.data, inicio: escolhido.inicio, combinado, ...comRecado, ...funil }); }}>
      <p className={styles.ajuda}>{nome}. {v.situacao === 'AGUARDANDO' || v.semResposta ? 'Pediu' : 'Horário de agora'}: {quando(v)}.</p>
      {estado}
      {lido && !mudou && (lido.livres.length ? <>
        <div className={styles.campos}>
          <EscolherHorario livres={lido.livres} valor={horario} aoMudar={setHorario} desativado={gravando} />
          <QuemRecebe dados={dados} valor={recebidaPor} aoMudar={setRecebidaPor} />
          <label className={`${styles.linha} ${styles.cheio}`}><input type="checkbox" checked={combinado} onChange={(e) => setCombinado(e.target.checked)} />Já combinei com a família</label>
        </div>
        <p className={styles.ajuda}>Sem marcar, o horário fica guardado até a família responder. Marcado, a visita já fica confirmada.</p>
        {!combinado && campoRecado}
      </> : <p className={styles.aviso}>{lido.horariosLigados ? 'Nenhum horário livre agora. Abra mais dias em Horários de visita.' : 'Os horários de visita estão desligados nesta unidade. Ligue em Horários de visita.'}</p>)}
      {lugar}{pe('Salvar horário', pronto && !!lido?.livres.length)}</Janela>;
    case 'recusar': return <Janela {...janela} titulo={troca ? 'Manter horário' : v.semResposta ? 'Encerrar pedido' : 'Recusar pedido'} aoEnviar={() => aoGravar({ acao: 'recusar', ...base, ...comRecado })}>
      <p className={styles.ajuda}>{troca ? `${nome} continua com a visita de ${quando(v)}. Só a mudança é recusada.` : `${nome} continua no funil. ${v.semResposta ? 'O pedido sai da sua lista.' : 'Só este horário é liberado.'}`}</p>
      {campoRecado}{pe(troca ? 'Manter horário' : v.semResposta ? 'Encerrar pedido' : 'Recusar pedido')}</Janela>;
    case 'cancelar': return <Janela {...janela} titulo="Cancelar visita" aoEnviar={() => aoGravar({ acao: 'cancelar', ...base, ...comRecado })}>
      <p className={styles.ajuda}>{nome}, {quando(v)}. O horário volta a ficar livre.</p>{campoRecado}{pe('Cancelar visita')}</Janela>;
    case 'avisar': {
      const unidade = dados.unidades.find((u) => u.id === v.unidadeId)?.nome, preparando = !!pagina && !link;
      const texto = mensagem(v, dados.buffet, manteve, link?.url, dados.endereco && [unidade, dados.endereco].filter(Boolean).join(', '));
      const copiar = async () => { setCopia(''); try { await navigator.clipboard.writeText(texto); setCopia('Mensagem copiada. Cole na conversa da família.'); } catch { setCopia('Não foi possível copiar. Selecione o texto e copie.'); } };
      return <Janela {...janela} titulo="Avisar a família" aoEnviar={() => aoGravar({ acao: 'avisada', ...base })}>
        <p className={styles.ajuda}>O sistema não manda sozinho. Envie esta mensagem à família pelo seu WhatsApp e depois toque em “Já avisei”.</p>
        <div className={styles.campos}><label className={styles.cheio}>Mensagem para {nome}<textarea className={styles.mensagem} readOnly aria-busy={preparando} value={preparando ? 'Preparando a mensagem…' : texto} /></label></div>
        {pagina && link && !link.url && <div className={styles.falha} role="alert"><p>Não foi possível criar o link do pedido. A mensagem está sem ele.</p><button type="button" onClick={() => { setLink(null); setTentativa((n) => n + 1); }}>Tentar de novo</button></div>}
        <p className={styles.ajuda} role="status">{copia}</p>{erro}
        <div className={styles.acoes}>
          {v.telefone && <button type="button" className={styles.principal} disabled={preparando} onClick={() => window.open(linkWhatsApp(v.telefone!, texto), '_blank', 'noopener,noreferrer')}>Abrir no WhatsApp</button>}
          <button type="button" disabled={preparando} onClick={() => void copiar()}>Copiar mensagem</button>
          <button type="submit" disabled={gravando}>{gravando ? 'Salvando…' : 'Já avisei'}</button>
          <button type="button" className={styles.leve} disabled={gravando} onClick={aoFechar}>Avisar depois</button>
        </div></Janela>;
    }
    case 'faltou': return <Janela {...janela} titulo={`${nome} faltou`} aoEnviar={() => aoGravar({ acao: 'faltou', ...base, depois: resposta })}>
      <fieldset className={styles.respostas} disabled={gravando}><legend>O que fazer</legend>
        <Resposta nome="faltou" valor="OUTRO_HORARIO" escolhida={resposta} aoMudar={setResposta} titulo="Oferecer outro horário" ajuda={soVisita ? soRegistro : 'Fica no funil, com a próxima ação “WhatsApp” para hoje.'} />
        <Resposta nome="faltou" valor="ENCERRAR" escolhida={resposta} aoMudar={setResposta} titulo="Encerrar a oportunidade" ajuda={soVisita ? soRegistro : semPerda ?? 'Vai para Perdidas, com o motivo “Parou de responder”.'} desativada={!!semPerda} />
      </fieldset>{pe('Salvar')}</Janela>;
    case 'fechou': return <Janela {...janela} titulo={`Fechou com ${nome}?`} aoEnviar={() => {
      if (resposta === 'fechou') aoGravar({ acao: 'fechou', ...base }, soVisita ? undefined : v);
      else if (resposta === 'pensando') aoGravar({ acao: 'pensando', ...base, data: volta, contato });
      else if (soVisita) aoGravar({ acao: 'nao-fechou', ...base });
      else aoGravar({ acao: 'nao-fechou', ...base, perda: { motivo, ...(observacao.trim() ? { observacao: observacao.trim() } : {}) } });
    }}>
      <fieldset className={styles.respostas} disabled={gravando}><legend>Resposta</legend>
        <Resposta nome="fechou" valor="fechou" escolhida={resposta} aoMudar={setResposta} titulo="Fechou" ajuda={soVisita ? soRegistro : 'A próxima ação vira “Enviar proposta”, para hoje. A venda só conta com contrato e sinal.'} />
        <Resposta nome="fechou" valor="pensando" escolhida={resposta} aoMudar={setResposta} titulo="Ainda está pensando" ajuda={soVisita ? soRegistro : 'Fica na etapa em que está, com data para voltar a falar.'} />
        <Resposta nome="fechou" valor="nao-fechou" escolhida={resposta} aoMudar={setResposta} titulo="Não fechou" ajuda={soVisita ? soRegistro : semPerda ?? 'Vai para Perdidas, com o motivo.'} desativada={!!semPerda} />
      </fieldset>
      {resposta === 'pensando' && !soVisita && <div className={styles.campos}><label>Voltar a falar em<input type="date" required min={dados.hoje} value={volta} onChange={(e) => setVolta(e.target.value)} /></label>
        <label>Por onde<select value={contato} onChange={(e) => setContato(e.target.value)}><option>WhatsApp</option><option>Ligar</option></select></label></div>}
      {resposta === 'nao-fechou' && !soVisita && <><MotivoPerda nome="motivo-visita" valor={motivo} aoMudar={setMotivo} desativado={gravando} />
        <div className={styles.campos}><label className={styles.cheio}>{motivo === 'Outro' ? 'Explique o motivo' : 'Observação (opcional)'}<textarea rows={2} maxLength={1000} required={motivo === 'Outro'} value={observacao} onChange={(e) => setObservacao(e.target.value)} /></label></div></>}
      {pe(resposta === 'fechou' && !soVisita ? 'Salvar e montar proposta' : 'Salvar', true, 'Responder depois')}</Janela>;
    case 'funil': return <Janela {...janela} titulo="Rever próxima ação" aoEnviar={() => { if (pronto) aoGravar(resposta === 'trocar' ? { acao: 'funil-trocar', ...base, ...funil } : { acao: 'funil-manter', ...base }); }}>
      <p className={styles.ajuda}>{nome}, visita de {quando(v)}. {lido && (lido.acaoAberta ? `A próxima ação do cartão é “${acaoEmTexto(lido.acaoAberta)}”.` : 'O cartão está sem próxima ação.')}</p>
      {estado}
      <fieldset className={styles.respostas} disabled={gravando}><legend>O que fazer</legend>
        {v.pode?.trocarAcao && <Resposta nome="funil" valor="trocar" escolhida={resposta} aoMudar={setResposta} titulo="Usar a visita como próxima ação" ajuda="A ação de agora dá lugar à visita e continua no histórico." />}
        <Resposta nome="funil" valor="manter" escolhida={resposta} aoMudar={setResposta} titulo="Deixar como está" ajuda="A visita continua marcada, e o cartão não muda." />
      </fieldset>
      {resposta === 'trocar' && <div className={styles.campos}><QuemRecebe dados={dados} valor={recebidaPor} aoMudar={setRecebidaPor} /></div>}{pe('Salvar')}</Janela>;
  }
}
