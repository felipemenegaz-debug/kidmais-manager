'use client';

import { useEffect, useRef, useState } from 'react';
import type { consultarHorarios } from '@/lib/visitas/service';
import type { TipoVisita } from '@/lib/visitas/regras';
import { enviarMarketing, useMarketing } from '../admin/marketing/comum';
import { QuemRecebe, acaoEmTexto, responsavelInicial } from './DialogoVisita';
import { chaveDoHorario, EscolherHorario, Janela } from './Janela';
import { API_VISITAS } from './usar-visitas';
import { NOMES, type DadosVisitas } from './textos';
import styles from './visitas.module.css';

type Horarios = Awaited<ReturnType<typeof consultarHorarios>>;
type Cartao = { nome: string | null; alvo: { tipo: 'CONTATO' | 'FECHAMENTO'; id: string }; acaoAberta: { id: string; tipo: string; data: string } | null } | null;
const CANAIS = [['TELEFONE', 'Telefone'], ['PRESENCIAL', 'Pessoalmente'], ['WHATSAPP', 'WhatsApp']] as const;
const digitos = (v: string) => v.replace(/\D/g, '');

/** "Marcar visita": quem pediu por telefone ou pessoalmente. Confere o número antes, porque a família pode já ter cartão no funil. */
export function NovaVisita({ dados, gravando, falha, incerta = false, aoFechar, aoGravar }: { dados: DadosVisitas; gravando: boolean; falha: string; incerta?: boolean; aoFechar: () => void; aoGravar: (c: { acao: string } & Record<string, unknown>) => void }) {
  const { dados: horarios, falha: semHorarios, recarregar } = useMarketing<Horarios>(`${API_VISITAS}/horarios`);
  const [tipo, setTipo] = useState<TipoVisita>('VISITA'), [unidade, setUnidade] = useState(dados.unidades[0]?.id ?? '');
  const [nome, setNome] = useState(''), [telefone, setTelefone] = useState(''), [canal, setCanal] = useState('TELEFONE'), [pessoas, setPessoas] = useState('2');
  const [horario, setHorario] = useState(''), [recebidaPor, setRecebidaPor] = useState(responsavelInicial(dados));
  const [conferido, setConferido] = useState<{ telefone: string; cartao: Cartao } | null>(null), [conferindo, setConferindo] = useState(false), [erro, setErro] = useState('');
  // Recusado: outro pedido pode ter ficado com o horário, então a lista é lida de novo. Resposta perdida não relê: a visita pode ter sido
  // gravada, e o mesmo envio, com a mesma chave e o mesmo horário, devolve ela.
  useEffect(() => { if (falha && !incerta) recarregar(); }, [falha, incerta, recarregar]);
  /** A chave acompanha o que a pessoa pediu: repetir o mesmo envio não marca duas vezes; mudar algo é outro pedido. */
  const envio = useRef({ conteudo: '', chave: '' });

  const opcao = horarios?.lista.find((h) => h.tipo === tipo && (h.unidade.id ?? '') === unidade);
  const cartao = conferido?.telefone === digitos(telefone) ? conferido.cartao : undefined;
  const ocupada = gravando || conferindo;
  const limpar = () => { setHorario(''); setErro(''); };

  async function enviar() {
    const numero = digitos(telefone);
    if (!/^[0-9]{10,15}$/.test(numero)) { setErro('Informe o WhatsApp com DDD.'); return; }
    if (nome.trim().length < 2) { setErro('Informe o nome.'); return; }
    const escolhido = opcao?.livres.find((h) => chaveDoHorario(h) === horario);
    if (!escolhido) { setErro('Escolha o horário.'); return; }
    setErro('');
    let atual = cartao;
    if (atual === undefined) {
      setConferindo(true);
      try { atual = (await enviarMarketing<{ cartao: Cartao }>(API_VISITAS, { acao: 'conferir-telefone', telefone: numero })).cartao; }
      catch (e) { setErro(e instanceof Error && !(e instanceof TypeError) ? e.message : 'Não foi possível conferir o telefone. Tente de novo.'); return; }
      finally { setConferindo(false); }
      setConferido({ telefone: numero, cartao: atual });
      // Já existe cartão: mostra o aviso e espera a pessoa confirmar.
      if (atual) return;
    }
    const { data, inicio } = escolhido, pedido = { unidadeId: unidade || null, tipo, data, inicio, pessoas: Number(pessoas) }, quem = { nome: nome.trim(), telefone: numero, canal };
    // O que a tela conferiu (cartão e próxima ação) e quem recebe não mudam a chave: o servidor reconhece a repetição sem eles.
    const conteudo = JSON.stringify([pedido, quem]);
    if (envio.current.conteudo !== conteudo) envio.current = { conteudo, chave: crypto.randomUUID() };
    aoGravar({ acao: 'marcar', chave: envio.current.chave, ...pedido, recebidaPor, acaoEsperada: atual?.acaoAberta?.id ?? null, quem: { ...quem, cartaoEsperado: atual?.alvo ?? null } });
    // Se o servidor recusar porque a próxima ação mudou, o novo envio confere o telefone outra vez.
    setConferido(null);
  }

  return <Janela titulo="Marcar visita" ocupada={ocupada} aoFechar={aoFechar} aoEnviar={() => void enviar()}>
    <p className={styles.ajuda}>Para quem pediu por telefone ou pessoalmente. Já entra confirmada.</p>
    <div className={styles.campos}>
      <label>Nome<input required minLength={2} maxLength={120} autoComplete="off" value={nome} onChange={(e) => setNome(e.target.value)} /></label>
      <label>WhatsApp com DDD<input required type="tel" inputMode="tel" maxLength={30} autoComplete="off" value={telefone} onChange={(e) => { setTelefone(e.target.value); setErro(''); }} /></label>
      <label>Como pediu<select value={canal} onChange={(e) => setCanal(e.target.value)}>{CANAIS.map(([c, r]) => <option key={c} value={c}>{r}</option>)}</select></label>
      <label>Quantas pessoas<input required type="number" inputMode="numeric" min={1} max={50} value={pessoas} onChange={(e) => setPessoas(e.target.value)} /></label>
      <label>Tipo<select value={tipo} onChange={(e) => { setTipo(e.target.value as TipoVisita); limpar(); }}>{Object.entries(NOMES).map(([t, r]) => <option key={t} value={t}>{r}</option>)}</select></label>
      {dados.unidades.length > 1 && <label>Unidade<select value={unidade} onChange={(e) => { setUnidade(e.target.value); limpar(); }}>{dados.unidades.map((u) => <option key={u.id ?? ''} value={u.id ?? ''}>{u.nome}</option>)}</select></label>}
      {opcao && opcao.livres.length > 0 && <EscolherHorario livres={opcao.livres} valor={horario} aoMudar={(h) => { setHorario(h); setErro(''); }} desativado={ocupada} />}
      <QuemRecebe dados={dados} valor={recebidaPor} aoMudar={setRecebidaPor} />
    </div>
    {!horarios && !semHorarios && <p className={styles.ajuda} role="status">Carregando os horários…</p>}
    {!horarios && semHorarios && <div className={styles.falha} role="alert"><p>Não foi possível carregar os horários.</p><button type="button" onClick={recarregar}>Tentar de novo</button></div>}
    {opcao && !opcao.livres.length && <p className={styles.aviso}>{opcao.configuracao.ativa ? 'Nenhum horário livre agora. Abra mais dias em Horários de visita.' : 'Os horários estão desligados. Ligue em Horários de visita antes de marcar.'}</p>}
    {cartao && <p className={styles.aviso} role="alert">Este telefone já está no funil{cartao.nome ? `, como ${cartao.nome}` : ''}. A visita entra nesse cartão.{cartao.acaoAberta ? ` A próxima ação “${acaoEmTexto(cartao.acaoAberta)}” dá lugar à visita e continua no histórico.` : ''} Confira e toque em “Marcar assim mesmo”.</p>}
    {(erro || falha) && <p className={styles.falha} role="alert">{erro || falha}</p>}
    <div className={styles.acoes}>
      <button type="submit" className={styles.principal} disabled={ocupada || !opcao?.livres.length}>{gravando ? 'Salvando…' : conferindo ? 'Conferindo o telefone…' : cartao ? 'Marcar assim mesmo' : 'Marcar visita'}</button>
      <button type="button" className={styles.leve} disabled={ocupada} onClick={aoFechar}>Voltar</button>
    </div>
  </Janela>;
}
