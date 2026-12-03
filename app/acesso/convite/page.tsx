'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import admin from '@/components/admin/admin.module.css';
import { postarPublico, useTokenDoFragmento } from '@/components/acesso/token';

type AceiteEmpresa = { razaoSocial: string | null; documento: { rotulo: 'CNPJ' | 'CPF'; texto: string } | null; bloqueio: string | null; selo: string; termos: { versao: string }; privacidade: { versao: string } };
type Consulta = { situacao: 'INVALIDO' } | { situacao: 'PENDENTE' | 'EXPIRADO' | 'ACEITO' | 'CANCELADO' | 'EMPRESA_INDISPONIVEL'; empresa: string; email: string; nivel: string; contaExistente: boolean; aceiteEmpresa?: AceiteEmpresa };
type Aceito = { empresa: string; contaNova: boolean; aceiteEmpresa?: { registrado: true; comprovante: { enviado: boolean; destino: string; motivo?: string } } };
const MENSAGEM: Record<string, string> = {
    INVALIDO: 'Este link de convite é inválido. Confira se abriu o link completo do e-mail.',
    EXPIRADO: 'Este convite expirou. Peça um novo convite a quem enviou.',
    ACEITO: 'Este convite já foi aceito. Entre com seu e-mail e senha.',
    CANCELADO: 'Este convite foi cancelado. Peça um novo convite a quem enviou.',
    EMPRESA_INDISPONIVEL: 'O acesso a esta empresa está indisponível no momento.',
};

export default function AceitarConvite() {
    const token = useTokenDoFragmento();
    const [consultaServidor, setConsulta] = useState<Consulta | null>(null);
    const [erro, setErro] = useState('');
    const [nome, setNome] = useState('');
    const [senha, setSenha] = useState('');
    const [confirmacao, setConfirmacao] = useState('');
    const [ocupado, setOcupado] = useState(false);
    const [aceito, setAceito] = useState<Aceito | null>(null);
    // A marcação vale só para o selo do que estava na tela quando a pessoa marcou: conteúdo novo (selo novo) chega desmarcado.
    const [marcadoNoSelo, setMarcadoNoSelo] = useState<string | null>(null);
    const [recarga, setRecarga] = useState(0);
    useEffect(() => {
        if (!token) return;
        let vivo = true;
        postarPublico<Consulta>('/api/acesso/convite', { acao: 'consultar', dados: { token } }).then((r) => {
            if (!vivo) return;
            if (r.ok) setConsulta(r.data);
            else setErro((antes) => antes ? `${antes} ${r.erro}` : r.erro);
        });
        return () => { vivo = false; };
    }, [token, recarga]);
    const consulta: Consulta | null = token === null ? { situacao: 'INVALIDO' } : consultaServidor;
    const aceiteMarcado = !!consulta && consulta.situacao === 'PENDENTE' && !!consulta.aceiteEmpresa && marcadoNoSelo === consulta.aceiteEmpresa.selo;
    return <main className={`${admin.page} ${admin.login}`}>
        <h1>iA.Fest</h1>
        <h2>Convite de acesso</h2>
        {!consulta && !erro && <p aria-live="polite">Conferindo o convite…</p>}
        {erro && !consulta && <p role="alert">{erro}</p>}
        {aceito ? <>
            <p role="status">Pronto! Seu acesso a <b>{aceito.empresa}</b> está ativo{aceito.contaNova ? ' e sua conta foi criada' : ''}.</p>
            {aceito.aceiteEmpresa && <p>Registramos o aceite dos Termos de Uso e do Aviso de Privacidade em nome da empresa. {aceito.aceiteEmpresa.comprovante.enviado
                ? <>Enviamos o comprovante para {aceito.aceiteEmpresa.comprovante.destino}.</>
                : <>Não conseguimos enviar o comprovante por e-mail agora; o aceite está registrado e a equipe iA.Fest pode reenviá-lo.</>}</p>}
            <p><Link href="/admin/login">Entrar no iA.Fest</Link></p>
        </> : consulta && consulta.situacao !== 'PENDENTE' ? <>
            <p role="alert">{MENSAGEM[consulta.situacao]}</p>
            <p><Link href="/admin/login">Ir para o login</Link></p>
        </> : consulta && consulta.situacao === 'PENDENTE' && <form onSubmit={async (e) => {
            e.preventDefault();
            if (!consulta.contaExistente && senha !== confirmacao) { setErro('A senha e a confirmação não conferem.'); return; }
            setOcupado(true);
            setErro('');
            const base = consulta.contaExistente ? { token, senha } : { token, nome: nome.trim(), senha, confirmacao };
            const a = consulta.aceiteEmpresa;
            const dados = a ? { ...base, aceiteEmpresa: marcadoNoSelo === a.selo, termosVersao: a.termos.versao, privacidadeVersao: a.privacidade.versao, seloAceite: a.selo } : base;
            const r = await postarPublico<Aceito>('/api/acesso/convite', { acao: 'aceitar', dados });
            setOcupado(false);
            if (r.ok) { setAceito(r.data); setSenha(''); setConfirmacao(''); }
            else {
                setErro(r.erro);
                // Algo mudou desde que a tela foi aberta (dados da empresa, textos ou a própria exigência da caixa): tirar o
                // formulário antigo da tela (nada pode ser marcado sobre ele), buscar os dados atuais e exigir nova marcação.
                if (r.status === 409) { setMarcadoNoSelo(null); setConsulta(null); setRecarga((n) => n + 1); }
            }
        }}>
            <p>Você foi convidado para acessar <b>{consulta.empresa}</b> como <b>{consulta.nivel}</b>.</p>
            <p>E-mail do convite: <b>{consulta.email}</b></p>
            {consulta.contaExistente ? <>
                <p>Este e-mail já tem uma conta no iA.Fest. Confirme com a sua senha atual para aceitar.</p>
                <label>Senha atual<input type="password" autoComplete="current-password" value={senha} onChange={(e) => setSenha(e.target.value)} required maxLength={512} /></label>
                <p><Link href="/acesso/recuperar">Esqueci minha senha</Link></p>
            </> : <>
                <label>Seu nome<input value={nome} onChange={(e) => setNome(e.target.value)} required maxLength={120} autoComplete="name" /></label>
                <label>Crie uma senha<input type="password" autoComplete="new-password" value={senha} onChange={(e) => setSenha(e.target.value)} required minLength={8} maxLength={128} /></label>
                <small>Entre 8 e 128 caracteres.</small>
                <label>Confirme a senha<input type="password" autoComplete="new-password" value={confirmacao} onChange={(e) => setConfirmacao(e.target.value)} required maxLength={128} /></label>
            </>}
            {consulta.aceiteEmpresa && (consulta.aceiteEmpresa.bloqueio
                ? <p role="alert">{consulta.aceiteEmpresa.bloqueio}</p>
                : <label style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}><input type="checkbox" checked={aceiteMarcado} onChange={(e) => setMarcadoNoSelo(e.target.checked && consulta.aceiteEmpresa ? consulta.aceiteEmpresa.selo : null)} required style={{ width: 'auto' }} />
                    <span>Li e aceito os <Link href="/termos" target="_blank">Termos de Uso</Link> (versão {consulta.aceiteEmpresa.termos.versao}) e o <Link href="/privacidade" target="_blank">Aviso de Privacidade</Link> (versão {consulta.aceiteEmpresa.privacidade.versao}), em nome de <b>{consulta.aceiteEmpresa.razaoSocial}</b>{consulta.aceiteEmpresa.documento ? <>, {consulta.aceiteEmpresa.documento.rotulo} {consulta.aceiteEmpresa.documento.texto}</> : null}.</span></label>)}
            <p role="alert">{erro}</p>
            <button type="submit" disabled={ocupado || !senha || (!consulta.contaExistente && (!nome.trim() || !confirmacao)) || (!!consulta.aceiteEmpresa && (!!consulta.aceiteEmpresa.bloqueio || !aceiteMarcado))}>{ocupado ? 'Confirmando…' : 'Aceitar convite'}</button>
        </form>}
    </main>;
}
