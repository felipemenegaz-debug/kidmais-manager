'use client';
import { useState, type FormEvent } from 'react';
import { postarPublico } from '@/components/acesso/token';
import { idadeEm } from '@/lib/equipe-app/idade';
import { linkDoApp, MSG_MENOR_DE_16, MSG_RESPONSAVEL, segredoDoTexto } from '@/lib/equipe-app/textos';
import { ENDERECO_VAZIO } from '@/lib/equipe-app/endereco-texto';
import e from './AppEquipe.module.css';
import { CamposEndereco } from './CamposEndereco';
import { instalar, trocarSegredo, useInstalacao } from './navegador';
import { CampoData } from './CampoData';
import { Campo, Topo } from './pecas';
import { QueroMeCadastrar } from './Pedido';

/** Primeiro acesso, entrada em outro aparelho e ligação de mais um buffet, pelo link pessoal. */
export type Situacao = { situacao: 'JA_ENTROU' | 'ENTRAR' | 'LIGAR' | 'CADASTRAR' | 'OUTRA_CONTA' | 'OUTRO_CADASTRO' | 'CONTA_PARCIAL' | 'INDISPONIVEL'; buffet?: string; nome?: string; mensagem?: string; cadastro?: { nome: string; telefone: string; comEndereco?: boolean } };
export type Versoes = { termosVersao: string; privacidadeVersao: string };
export const ENTRADA = '/equipe-app/api/entrada';

export function ColarLink() {
  const [texto, setTexto] = useState(''), [erro, setErro] = useState('');
  function abrir(ev: FormEvent) {
    ev.preventDefault();
    const s = segredoDoTexto(texto);
    if (s) trocarSegredo(s); else setErro('Não encontramos o link nesse texto. Copie a mensagem inteira que o buffet mandou.');
  }
  return <form className={e.card} onSubmit={abrir}>
    <h2>Já recebeu seu link?</h2>
    <Campo nome="Cole aqui o link que o buffet mandou" id="link" value={texto} onChange={ev => { setTexto(ev.target.value); setErro(''); }} autoComplete="off" autoCapitalize="none" spellCheck={false} aria-invalid={!!erro} aria-describedby={erro ? 'erro-link' : undefined} />
    {erro && <p className={e.erro} role="alert" id="erro-link">{erro}</p>}
    <button className={e.botao} disabled={!texto.trim()}>Abrir</button>
  </form>;
}

export function SemAcesso({ mensagem, aoPedir }: { mensagem?: string; aoPedir: (codigo: string) => void }) {
  return <><Topo titulo="Aplicativo da equipe" sub="Seus convites e suas festas em um lugar só." />
    <main className={e.corpo}>
      {mensagem && <p className={e.erro} role="alert">{mensagem}</p>}
      <ColarLink />
      <QueroMeCadastrar aoAbrir={aoPedir} />
    </main></>;
}

export function ConfirmarEntrada({ s, segredo, aoEntrar, aoDesistir }: { s: Situacao; segredo: string; aoEntrar: () => void; aoDesistir: () => void }) {
  const [enviando, setEnviando] = useState(false), [erro, setErro] = useState('');
  const ligar = s.situacao === 'LIGAR';
  async function entrar() {
    setEnviando(true); setErro('');
    const r = await postarPublico<Situacao>(ENTRADA, { acao: 'entrar', segredo, como: s.situacao });
    if (r.ok && r.data.situacao !== 'INDISPONIVEL') return aoEntrar();
    setErro(r.ok ? r.data.mensagem ?? '' : r.erro); setEnviando(false);
  }
  return <><Topo titulo={'Oi, ' + s.nome} sub={ligar ? s.buffet + ' quer chamar você para festas.' : 'Entre para ver seus convites e suas festas de ' + s.buffet + '.'} />
    <main className={e.corpo}>
      <section className={e.card}>
        <h2>{ligar ? 'Usar a mesma conta com ' + s.buffet : 'Entrar neste aparelho'}</h2>
        <p>{ligar ? 'Você continua com uma conta só. Este buffet não fica sabendo dos outros lugares em que você trabalha.' : 'Você fica com o acesso aberto por 30 dias e ele se renova sempre que você usa. Entre só no seu aparelho.'}</p>
        {erro && <p className={e.erro} role="alert">{erro}</p>}
        <button type="button" className={e.botao} onClick={entrar} disabled={enviando}>{enviando ? 'Abrindo…' : ligar ? 'Aceitar e continuar' : 'Entrar'}</button>
        <button type="button" className={e.discreto} onClick={aoDesistir} disabled={enviando}>Agora não</button>
      </section>
      <p className={e.nota}>Não é você? Não continue e avise o buffet que mandou o link.</p>
    </main></>;
}

export function Cadastro({ s, segredo, hoje, versoes, aoEntrar }: { s: Situacao; segredo: string; hoje: string; versoes: Versoes; aoEntrar: () => void }) {
  const [f, setF] = useState({ nome: s.cadastro?.nome ?? '', cpf: '', nascimento: '', telefone: s.cadastro?.telefone ?? '', email: '', responsavelNome: '', responsavelTelefone: '' });
  const [endereco, setEndereco] = useState(ENDERECO_VAZIO), comEndereco = s.cadastro?.comEndereco === true;
  const [autoriza, setAutoriza] = useState(false), [aceite, setAceite] = useState(false), [enviando, setEnviando] = useState(false), [erro, setErro] = useState('');
  const idade = idadeEm(f.nascimento, hoje), pequena = idade !== null && idade < 16, menor = idade !== null && idade >= 16 && idade < 18;
  const campo = (k: keyof typeof f) => ({ id: k, value: f[k], required: true, onChange: (ev: React.ChangeEvent<HTMLInputElement>) => { setF({ ...f, [k]: ev.target.value }); setErro(''); } });
  async function enviar(ev: FormEvent) {
    ev.preventDefault(); setEnviando(true); setErro('');
    const { responsavelNome, responsavelTelefone, ...dados } = f;
    const r = await postarPublico<Situacao>(ENTRADA, { acao: 'cadastrar', segredo, ...dados, ...(comEndereco ? { endereco } : {}), aceite, ...versoes, ...(menor ? { responsavelNome, responsavelTelefone, responsavelAutoriza: autoriza } : {}) });
    if (r.ok && r.data.situacao !== 'INDISPONIVEL') return aoEntrar();
    setErro(r.ok ? r.data.mensagem ?? '' : r.erro); setEnviando(false);
  }
  return <><Topo titulo={'Oi, ' + s.nome} sub={s.buffet + ' quer chamar você para festas. Confira seus dados para começar.'} />
    <main className={e.corpo}><form className={e.card} onSubmit={enviar}>
      <h2>Seus dados</h2>
      <Campo nome="Nome completo" autoComplete="name" {...campo('nome')} />
      <Campo nome="CPF" inputMode="numeric" autoComplete="off" {...campo('cpf')} />
      <CampoData nome="Data de nascimento" id="nascimento" autoComplete="bday" hoje={hoje} valor={f.nascimento} aoMudar={v => { setF(x => ({ ...x, nascimento: v })); setErro(''); }} />
      <Campo nome="Celular com DDD" type="tel" autoComplete="tel" {...campo('telefone')} />
      <Campo nome="E-mail" type="email" autoComplete="email" {...campo('email')} />
      {comEndereco && <><h2>Seu endereço</h2><CamposEndereco valor={endereco} mudar={v => { setEndereco(v); setErro(''); }} /></>}
      <p className={e.nota}>{comEndereco ? 'A Gestão do buffet vê seu celular e seu endereço. ' : ''}O buffet não vê seu CPF nem sua data de nascimento.</p>
      {pequena && <p className={e.erro} role="alert">{MSG_MENOR_DE_16}</p>}
      {menor && <>
        <h2>Quem é responsável por você</h2>
        <p>{MSG_RESPONSAVEL}</p>
        <Campo nome="Nome completo do responsável" autoComplete="off" {...campo('responsavelNome')} />
        <Campo nome="Celular do responsável, com DDD" type="tel" autoComplete="off" {...campo('responsavelTelefone')} />
        <label className={e.marcar}><input type="checkbox" required checked={autoriza} onChange={ev => setAutoriza(ev.target.checked)} /><span>A pessoa responsável por mim sabe deste cadastro e autoriza que eu trabalhe em festas.</span></label>
        <p className={e.nota}>Até os 18 anos, você não pode trabalhar entre 22h e 5h. O buffet vê que você é menor de idade e o contato de quem é responsável por você.</p>
      </>}
      <label className={e.marcar}><input type="checkbox" required checked={aceite} onChange={ev => setAceite(ev.target.checked)} /><span>Li e aceito os <a href="/equipe-app/termos" target="_blank" rel="noopener">termos do aplicativo</a> e o <a href="/privacidade" target="_blank" rel="noopener">aviso de privacidade</a>.</span></label>
      {erro && <p className={e.erro} role="alert">{erro}</p>}
      <button className={e.botao} disabled={enviando || pequena}>{enviando ? 'Criando sua conta…' : 'Criar minha conta'}</button>
    </form></main></>;
}

export function Pronto({ nome, segredo, aoComecar }: { nome: string; segredo: string | null; aoComecar: () => void }) {
  const como = useInstalacao(), [copiado, setCopiado] = useState(false);
  return <><Topo titulo={'Tudo certo, ' + nome} sub="Seu acesso está aberto neste aparelho." />
    <main className={e.corpo}>
      {como !== 'instalado' && <section className={e.card}>
        <h2>Coloque na tela inicial</h2>
        <p>Assim o iA.Fest abre como um aplicativo, com um toque.</p>
        {como === 'botao' && <button type="button" className={e.secundario} onClick={() => void instalar()}>Instalar o aplicativo</button>}
        {como === 'iphone' && <><p>No Safari, toque em Compartilhar e depois em “Adicionar à Tela de Início”. Na primeira vez que abrir pelo ícone, cole o seu link. Faça isso hoje: o link vence e abre em só mais um lugar.</p>
          {segredo && <button type="button" className={e.secundario} onClick={() => navigator.clipboard.writeText(linkDoApp(window.location.origin, segredo)).then(() => setCopiado(true), () => undefined)}>{copiado ? 'Link copiado' : 'Copiar meu link'}</button>}</>}
        {como === 'menu' && <p>No menu do navegador, escolha “Instalar aplicativo” ou “Adicionar à tela inicial”.</p>}
      </section>}
      <button type="button" className={e.botao} onClick={aoComecar}>Começar</button>
    </main></>;
}
