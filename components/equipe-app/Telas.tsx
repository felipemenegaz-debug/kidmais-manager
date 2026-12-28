'use client';
import { useState, type FormEvent, type ReactNode } from 'react';
import { postarPublico } from '@/components/acesso/token';
import { diaEHora, textoCompensacao, textoValor } from '@/lib/equipe/convites-mensagem';
import type { ConviteDoApp, DadosDoApp, EscalaDoApp } from '@/lib/equipe-app/leitura';
import { telefoneBr } from '@/lib/equipe-app/codigo';
import { hora, lugar, MSG_EXCLUIR_PARCIAL, MSG_PARCIAL, quando } from '@/lib/equipe-app/textos';
import { ENDERECO_VAZIO, textoEndereco } from '@/lib/equipe-app/endereco-texto';
import e from './AppEquipe.module.css';
import type { Versoes } from './Entrada';
import { CamposEndereco } from './CamposEndereco';
import { ExcluirConta } from './ExcluirConta';
import { Campo, Dado, Topo } from './pecas';
import { ColarLink } from './Entrada';

const diaHora = (p: string) => `${p.slice(8, 10)}/${p.slice(5, 7)}, ${hora(p)}`;
const prazo = (p: string) => 'Responda até ' + diaHora(p);
const naFila = (p: string) => 'Na lista de espera até ' + diaHora(p);

export function Convites({ d, abrir, acao }: { d: DadosDoApp; abrir: (c: ConviteDoApp | EscalaDoApp) => void; acao: ReactNode }) {
  const n = d.convites.length, fila = d.espera, proxima = d.agenda[0];
  return <><Topo titulo={'Oi, ' + d.primeiroNome} sub={n ? `Você tem ${n === 1 ? '1 convite' : n + ' convites'} para responder.` : 'Nenhum convite esperando resposta.'} acao={acao} />
    <main className={e.corpo}>
      {d.convites.map(c => <section key={c.id} className={e.card}>
        <div className={e.entre}><h2>Convite novo</h2><span className={e.chip}>{prazo(c.prazo)}</span></div>
        <div className={e.entre}><div><p className={e.forte}>{c.funcao}</p><p className={e.nota}>{c.buffet}</p></div><span className={e.valor}>{textoValor(c.valorCentavos)}</span></div>
        <p>{quando(c.inicio, c.fim)}</p>
        {c.cheia && <p className={e.nota}>As vagas já foram preenchidas. Se aceitar, você entra na lista de espera.</p>}
        <button type="button" className={e.botao} onClick={() => abrir(c)}>Ver convite</button>
      </section>)}
      {fila.map(c => <section key={c.id} className={e.card}>
        <div className={e.entre}><h2>Na lista de espera</h2><span className={e.chip}>Até {diaHora(c.prazo)}</span></div>
        <div className={e.entre}><div><p className={e.forte}>{c.funcao}</p><p className={e.nota}>{c.buffet}</p></div><span className={e.valor}>{textoValor(c.valorCentavos)}</span></div>
        <p>{quando(c.inicio, c.fim)}</p>
        <p className={e.nota}>Se abrir uma vaga, o buffet manda um convite novo.</p>
        <button type="button" className={e.secundario} aria-label={`Ver detalhes da lista de espera: ${c.funcao}, ${c.buffet}, ${quando(c.inicio, c.fim)}`} onClick={() => abrir(c)}>Ver detalhes</button>
      </section>)}
      {!n && !fila.length && <section className={e.card}><h2>Tudo em dia</h2><p>Quando um buffet chamar você, o convite aparece aqui.</p></section>}
      {proxima && <section className={e.card}><h2>Próxima festa</h2><Festa f={proxima} /><button type="button" className={e.secundario} aria-label={`Ver detalhes da próxima festa: ${proxima.funcao}, ${proxima.buffet}, ${quando(proxima.inicio, proxima.fim)}`} onClick={() => abrir(proxima)}>Ver detalhes</button></section>}
    </main></>;
}

function Festa({ f }: { f: EscalaDoApp }) {
  return <div className={e.entre}><div><p className={e.forte}>{f.funcao}, {f.buffet}</p><p className={e.nota}>{quando(f.inicio, f.fim)}</p></div>
    <span className={`${e.chip} ${f.mudou ? e.alerta : e.ok}`}>{f.mudou ? 'Horário em revisão' : 'Na sua agenda'}</span></div>;
}

export function Agenda({ d, abrir, acao }: { d: DadosDoApp; abrir: (c: EscalaDoApp) => void; acao: ReactNode }) {
  return <><Topo titulo="Sua agenda" sub={d.agenda.length ? 'As festas em que você está na equipe.' : 'Nenhuma festa marcada por enquanto.'} acao={acao} />
    <main className={e.corpo}>
      {d.agenda.map(f => <section key={f.id} className={e.card}><Festa f={f} /><button type="button" className={e.secundario} aria-label={`Ver detalhes: ${f.funcao}, ${f.buffet}, ${quando(f.inicio, f.fim)}`} onClick={() => abrir(f)}>Ver detalhes</button></section>)}
      {!d.agenda.length && <section className={e.card}><h2>Agenda livre</h2><p>Quando você entrar na equipe de uma festa, ela aparece aqui com o horário, o lugar e o valor.</p></section>}
    </main></>;
}

/**
 * `resposta`: a parte de responder ao convite (ResponderConvite), montada pelo aplicativo com a sessão dele.
 * `respondido`: a pessoa já respondeu nesta tela; o prazo sai de cima.
 * `naEspera`: convite da lista de espera (B2b-2); em cima, até quando a fila vale no lugar do prazo para responder.
 */
export function Detalhe({ f, voltar, resposta, respondido, naEspera }: { f: ConviteDoApp | EscalaDoApp; voltar: () => void; resposta?: ReactNode; respondido?: boolean; naEspera?: boolean }) {
  const convite = 'prazo' in f, onde = lugar(f.local);
  return <><Topo titulo={f.funcao} sub={f.buffet} voltar={voltar} />
    <main className={e.corpo}>
      {!convite && f.mudou && <section className={e.aviso}><h2>O horário desta festa está em revisão</h2><p>A festa foi remarcada e o buffet ainda vai confirmar com você. Fale com ele antes de ir.</p></section>}
      <section className={e.card}><div className={e.entre}><div><p className={e.nota}>Você recebe</p><p className={f.valorCentavos === null ? e.valor : e.valorGrande}>{textoValor(f.valorCentavos)}</p></div>
        {convite && !respondido && <span className={e.chip}>{naEspera ? naFila(f.prazo) : prazo(f.prazo)}</span>}</div></section>
      <section className={e.card}><h2>O combinado</h2><dl className={e.lista}>
        <Dado nome="Quando">{quando(f.inicio, f.fim)}</Dado>
        <Dado nome="Onde">{onde || 'O buffet ainda vai confirmar o lugar.'}</Dado>
        {f.tarefas && <Dado nome="O que você vai fazer">{f.tarefas}</Dado>}
        {(convite || f.compensacaoCentavos !== null) && <Dado nome="Se o buffet dispensar você na chegada">{f.compensacaoCentavos ? 'O buffet combina pagar ' + textoCompensacao(f.compensacaoCentavos) + '.' : 'O combinado não prevê pagamento.'}</Dado>}
      </dl></section>
      {convite && resposta}
    </main></>;
}

export function Perfil({ d, versoes, atualizar, aoSair, aoExcluir }: { d: DadosDoApp; versoes: Versoes; atualizar: () => void; aoSair: () => void; aoExcluir: () => void }) {
  const [editando, setEditando] = useState(false), [f, setF] = useState({ nome: d.pessoa.nome, email: d.pessoa.email ?? '', telefone: d.pessoa.telefone ?? '' });
  const [endereco, setEndereco] = useState(d.pessoa.endereco ?? ENDERECO_VAZIO);
  const [enviando, setEnviando] = useState(false), [erro, setErro] = useState(''), [certo, setCerto] = useState('');
  const [aceite, setAceite] = useState(false), semEndereco = !d.pessoa.endereco && !Object.values(endereco).some(v => v.trim());
  const outros = d.aparelhos.filter(a => !a.este);
  async function mandar(url: string, corpo: unknown, depois: () => void) {
    setEnviando(true); setErro(''); setCerto('');
    const r = await postarPublico(url, corpo);
    setEnviando(false);
    if (r.ok) depois(); else setErro(r.erro);
  }
  function salvar(ev: FormEvent) { ev.preventDefault(); void mandar('/equipe-app/api/dados', { ...f, ...(d.pessoa.contatoAutorizado && !semEndereco ? { endereco } : {}) }, () => { setEditando(false); setCerto('Seus dados foram salvos.'); atualizar(); }); }
  function aceitar(ev: FormEvent) { ev.preventDefault(); void mandar('/equipe-app/api/dados', { aceite, ...versoes }, () => { setCerto('Termos aceitos.'); atualizar(); }); }
  const campo = (k: keyof typeof f) => ({ id: k, value: f[k], required: true, onChange: (ev: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: ev.target.value }) });
  return <><Topo titulo="Seu perfil" sub={d.pessoa.nome} />
    <main className={e.corpo}>
      {erro && <p className={e.erro} role="alert">{erro}</p>}{certo && <p className={e.certo} role="status">{certo}</p>}
      <section className={e.card}><h2>Seus buffets neste aparelho</h2>
        {d.buffets.length ? <dl className={e.lista}>{d.buffets.map((b, i) => <Dado key={i} nome={b.funcoes.join(', ') || 'Equipe'}>{b.nome}</Dado>)}</dl> : <p>Nenhum buffet aberto neste aparelho.</p>}
        <p className={e.nota}>Trabalha com outro buffet no iA.Fest? Abra neste aparelho o link que ele mandou. Um buffet não vê os outros.</p></section>
      {d.pessoa.aceiteNovo && !d.pessoa.parcial && <form className={e.card} onSubmit={aceitar}><h2>Os termos mudaram</h2>
        <p>Os termos novos explicam como excluir a conta, o que sai e o que fica com cada buffet. Também explicam o histórico das festas e a nota.</p>
        {!d.pessoa.contatoAutorizado && <p>Ao aceitar, você permite que a Gestão de cada buffet com que você trabalha veja o celular e o endereço que você informar aqui.</p>}
        <label className={e.marcar}><input type="checkbox" required checked={aceite} onChange={ev => setAceite(ev.target.checked)} /><span>Li e aceito os <a href="/equipe-app/termos" target="_blank" rel="noopener">termos do aplicativo</a> e o <a href="/privacidade" target="_blank" rel="noopener">aviso de privacidade</a>.</span></label>
        <button className={e.botao} disabled={enviando}>Aceitar</button></form>}
      {editando && !d.pessoa.parcial ? <form className={e.card} onSubmit={salvar}><h2>Corrigir meus dados</h2>
        <Campo nome="Nome completo" autoComplete="name" {...campo('nome')} /><Campo nome="Celular com DDD" type="tel" autoComplete="tel" {...campo('telefone')} /><Campo nome="E-mail" type="email" autoComplete="email" {...campo('email')} />
        {d.pessoa.contatoAutorizado && <><h2>Seu endereço</h2><CamposEndereco valor={endereco} mudar={setEndereco} opcional={!d.pessoa.endereco} />
          <p className={e.nota}>A Gestão do buffet vê seu celular e seu endereço. Ela não vê seu CPF nem sua data de nascimento.</p></>}
        <button className={e.botao} disabled={enviando}>Salvar</button>
        <button type="button" className={e.discreto} disabled={enviando} onClick={() => setEditando(false)}>Cancelar</button></form>
        : d.pessoa.parcial ? <section className={e.card}><h2>Seus dados</h2><p>{MSG_PARCIAL}</p>{d.pessoa.podeExcluir === false && <p>{MSG_EXCLUIR_PARCIAL}</p>}{d.pessoa.podeExcluir === undefined && <p className={e.nota}>Não conseguiu? Escreva para contato@demerzellabs.com.br.</p>}</section>
        : <section className={e.card}><h2>Seus dados</h2><dl className={e.lista}>
          <Dado nome="Celular">{telefoneBr(d.pessoa.telefone)}</Dado><Dado nome="E-mail">{d.pessoa.email}</Dado>{d.pessoa.comEndereco && <Dado nome="Endereço">{d.pessoa.endereco ? textoEndereco(d.pessoa.endereco) : 'Ainda não informado.'}</Dado>}
          {d.pessoa.menorDeIdade && d.pessoa.responsavel && <Dado nome="Quem é responsável por você">{d.pessoa.responsavel}</Dado>}</dl>
          <button type="button" className={e.secundario} onClick={() => { setCerto(''); setF({ nome: d.pessoa.nome, email: d.pessoa.email ?? '', telefone: d.pessoa.telefone ?? '' }); setEndereco(d.pessoa.endereco ?? ENDERECO_VAZIO); setEditando(true); }}>Corrigir meus dados</button>
          <p className={e.nota}>Para corrigir CPF ou nascimento{d.pessoa.podeExcluir ? '' : ', ou para excluir sua conta'}, escreva para contato@demerzellabs.com.br.</p></section>}
      <ColarLink />
      <section className={e.card}><h2>Aparelhos com seu acesso</h2><dl className={e.lista}>{d.aparelhos.map((a, i) => <Dado key={i} nome={a.este ? 'Este aparelho' : 'Outro aparelho'}>Entrou em {diaEHora(a.desde)}</Dado>)}</dl>
        {outros.length > 0 && <button type="button" className={e.secundario} disabled={enviando} onClick={() => void mandar('/equipe-app/api/sair', { outros: true }, () => { setCerto('Os outros aparelhos saíram da sua conta.'); atualizar(); })}>Sair dos outros aparelhos</button>}
        <button type="button" className={e.discreto} disabled={enviando} onClick={() => void mandar('/equipe-app/api/sair', {}, aoSair)}>Sair deste aparelho</button>
        <p className={e.nota}>Aparelho que também abre outro buffet não aparece aqui. Para entrar de novo você vai precisar de um link novo do buffet.</p></section>
      {d.pessoa.podeExcluir && <ExcluirConta hoje={d.hoje} comResponsavel={!!d.pessoa.responsavel} aoExcluir={aoExcluir} aoPerderAcesso={atualizar} />}
      <p className={e.nota}><a href="/equipe-app/termos">Termos do aplicativo</a> · <a href="/privacidade" target="_blank" rel="noopener">Aviso de privacidade</a></p>
    </main></>;
}
