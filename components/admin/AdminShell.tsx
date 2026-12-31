'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { adminFetch, trocarEmpresaAtiva } from '@/lib/http/admin-fetch';
import { encerrarBuscasDaAba, marcaDaSessao, registrarContextoEmpresa, reiniciarContextoEmpresa, saidaDaSessaoEmAndamento, sessaoObsoletaDesde } from '@/lib/http/contexto-empresa-cliente';
import { conferirLeituraDaSessao, enderecoFinal } from '@/lib/enderecos/cliente';
import styles from './shell.module.css';
import tokens from './tokens.module.css';
import admin from './admin.module.css';
import Link from 'next/link';
import { AdminIcon, type AdminIconName } from './AdminIcon';
import { itemAtivo, itensNavegacao, VISITAS_MARKETING, type MenuSatisfacaoNavegacao, type PermissoesNavegacao } from '@/lib/admin/navegacao';
import { lembrarCsrf, sairDaSessao } from './sair';
import { PermissoesAdminContext } from './PermissoesAdmin';
import { TelaInteiraContext } from './tela-inteira';

type LeituraSessaoShell = { ok?: boolean; data: { usuarioId?: string | null; csrf: string; sessaoId: string; nome: string | null; contexto?: unknown; comercial?: unknown; cadastroAberto?: boolean; recursos?: { financeiroCompleto?: boolean; marketing?: boolean; pedidosNovos?:number; atendimentoAguardando?: number; satisfacao?: unknown; fechamentoNegociado?: boolean; equipe?: boolean; lembretes?: boolean; visitas?: number | null } } };
type ContextoSessaoCliente = { empresas: { id: string; nome: string; papel: string }[]; empresaAtual: { id: string; nome: string } | null; gestaoNaEmpresa: boolean; plataforma: boolean; desenvolvedor: boolean; selecaoNecessaria: boolean };
import { BotaoPerguntarKidmais, PerguntarKidmaisProvider } from './inteligencia/PerguntarKidmais';
import LogoEmpresa, { LogoEmpresaContext, MarcaEmpresa, useLogoEmpresa } from './LogoEmpresa';
import AvisoContexto from './AvisoContexto';
import AvisoSemUso from './AvisoSemUso';
import AvisoComercial, { type ComercialCliente } from './AvisoComercial';
import { ExportacaoEmpresasSuspensas } from './ExportacaoDados';
import { AssistenteAgendaPendente } from './AssistenteAgenda';
import { ROTA_AJUDA } from '@/lib/suporte/rota';
import { artigoDaRota, rotaDaAjuda, type ArtigoPublicado } from '@/lib/suporte/ajuda-da-tela';
import { hojeBrasilia } from '@/lib/financeiro/calculos';
import { EmpresaSuporteContext } from './ajuda/CodigoSuporte';
import { CONSENTIMENTO_MCP, loginDestaPagina } from '@/lib/http/retorno-login';
import { iniciarSondagemVisitas } from './sondagem-visitas';
import { cabecalhoDaLeitura } from '@/lib/http/uso-da-pagina';

/** Telas que continuam abertas com o acesso comercial BLOQUEADO: conta e cobrança (as APIs seguem a mesma lista). */
// Créditos de IA: saldo e devolução de pacote pago continuam acessíveis com a empresa bloqueada (a compra recusa no servidor).
const ROTAS_ABERTAS_BLOQUEADO = ['/admin/conexoes-ia', '/admin/perfil', '/admin/assinatura', '/admin/assinatura/retorno', '/admin/configuracoes/creditos', '/admin/inicio', ROTA_AJUDA];
/** Telas abertas sem empresa ativa: conta e ajuda (nenhum dado de negócio). */
const ROTAS_ABERTAS_SEM_EMPRESA = ['/admin/conexoes-ia', '/admin/perfil', ROTA_AJUDA];

/** Depois deste tempo sem resposta da verificação da sessão, a tela oferece saídas em vez de ficar só "Verificando sessão…". */
const DEMORA_VERIFICACAO_MS = 8000;
/** Depois de pedir a navegação da troca: se a página ainda existir (navegação cancelada), o seletor volta a funcionar. */
const ESPERA_NAVEGACAO_DA_TROCA_MS = 4000;

export default function AdminShell({ children, vitrine, artigosAjuda = [] }: {
    children: React.ReactNode;
    vitrine?: { nome: string; caminho: string };
    /** Artigos da central aprovados e públicos (lidos no layout do servidor): só eles viram "Ajuda desta tela". */
    artigosAjuda?: readonly ArtigoPublicado[];
}) {
    const pathReal = usePathname();
    const path = vitrine?.caminho ?? pathReal;
    const [name, setName] = useState<string | null>(vitrine?.nome ?? null);
    // D7: Configurações da empresa seguem o papel NA EMPRESA selecionada; as da instalação, a autoridade de plataforma.
    const [permissoesSessao, setPermissoes] = useState<PermissoesNavegacao>({ gestaoEmpresa: Boolean(vitrine), plataforma: Boolean(vitrine) });
    const [empresa, setEmpresa] = useState<{ nome: string; selecaoNecessaria: boolean; desenvolvedor: boolean } | null>(null);
    const [contexto, setContexto] = useState<ContextoSessaoCliente | null>(null);
    const [empresaComVisitas, setEmpresaComVisitas] = useState<string | null>(null);
    // Porta da festa: a própria tela pede. O ref vale para a leitura da sessão que já estava em andamento.
    const [telaInteira, setTelaInteira] = useState(false);
    const telaInteiraAgora = useRef(false);
    const acionarTelaInteira = useCallback((ativa: boolean) => { telaInteiraAgora.current = ativa; setTelaInteira(ativa); }, []);
    const empresaMarketing = permissoesSessao.marketing && contexto?.empresaAtual?.id;
    useEffect(() => {
        if (!empresaMarketing || telaInteira) return;
        return iniciarSondagemVisitas(
            (signal) => adminFetch('/api/admin/marketing/visitas', { method: 'HEAD', signal }),
            (disponivel) => setEmpresaComVisitas(disponivel ? empresaMarketing : null),
        );
    }, [empresaMarketing, telaInteira]);
    const [comercial, setComercial] = useState<ComercialCliente | null>(null);
    const [cadastroAberto, setCadastroAberto] = useState(false);
    const [trocando, setTrocando] = useState(false);
    const [saindo, setSaindo] = useState(false);
    const [demorou, setDemorou] = useState(false);
    const [erroEmpresa, setErroEmpresa] = useState('');
    const [aberto, setAberto] = useState(false);
    const [contaAberta, setContaAberta] = useState(false);
    const menuRef = useRef<HTMLButtonElement>(null);
    const painelRef = useRef<HTMLElement>(null);
    const contaRef = useRef<HTMLElement>(null);
    const contaBotaoRef = useRef<HTMLButtonElement>(null);
    const router = useRouter();
    // Sem tela carregada não há o que preservar na troca de host: a falha segue o caminho de hoje (plano D4, H23).
    const telaCarregada = useRef(false);
    // A leitura da sessão deste ciclo, para o "Continuar" do aviso de falta de uso; true = sessão aceita.
    const lerSessao = useRef<((semMarca: boolean) => Promise<unknown>) | null>(null);
    // Lida só com a sessão confirmada (como quando o menu montava o LogoEmpresa); a vitrine fica sem logo.
    const logo = useLogoEmpresa(Boolean(name) && !vitrine && path !== '/admin/login');
    useEffect(() => {
        if (vitrine || path === '/admin/login')
            return;
        let alive = true;
        // Resposta de leitura que saiu antes de uma troca de empresa desta página é da sessão anterior: ignorada.
        const ctxDe = (marca: ReturnType<typeof marcaDaSessao>) => ({ telaCarregada: () => telaCarregada.current, vivo: () => alive, aindaValida: () => !sessaoObsoletaDesde(marca) && !saidaDaSessaoEmAndamento() });
        // Vale só para a leitura pedida pelo botão: `carregar` monta o pedido antes de qualquer espera.
        let semMarcaAgora = false;
        const carregar = () => { const marca = marcaDaSessao(); let recusada = false; return fetch('/api/admin/autenticacao', { cache: 'no-store', headers: semMarcaAgora ? {} : cabecalhoDaLeitura() }).then(r => { recusada = r.status === 401; return conferirLeituraDaSessao<LeituraSessaoShell>({ resposta: r }, ctxDe(marca)); }, erro => conferirLeituraDaSessao<LeituraSessaoShell>({ erro }, ctxDe(marca))).then(b => {
            // Null: endereço mudou ou em verificação; a tela fica como está, sem login nem descarte.
            if (b === null)
                return;
            if (sessaoObsoletaDesde(marca))
                return;
            if (!b.ok || !b.data.usuarioId) {
                // Tela inteira: falha do sistema não é fim de sessão; a próxima leitura decide.
                if (telaInteiraAgora.current && !b.ok && !recusada) return;
                // Fim da sessão confirmado (expirada, revogada ou recusada): a busca guardada na aba sai antes da navegação.
                encerrarBuscasDaAba();
                setName(null);
                window.location.replace(loginDestaPagina());
            }
            else if (alive) {
                const c = b.data.contexto as ContextoSessaoCliente | undefined;
                lembrarCsrf(b.data.csrf);
                if (!registrarContextoEmpresa(b.data.sessaoId, c?.empresaAtual?.id ?? null)) return;
                telaCarregada.current = true;
                setName(b.data.nome);
                setContexto(c ?? null);
                setComercial((b.data.comercial as ComercialCliente | null | undefined) ?? null);
                setCadastroAberto(b.data.cadastroAberto === true);
                setEmpresaComVisitas((confirmada) => b.data.recursos?.marketing === true && confirmada === c?.empresaAtual?.id ? confirmada : null);
                setPermissoes({ gestaoEmpresa: Boolean(c?.gestaoNaEmpresa), plataforma: Boolean(c?.plataforma), financeiroCompleto: b.data.recursos?.financeiroCompleto !== false, marketing: b.data.recursos?.marketing === true, pedidosNovos:b.data.recursos?.pedidosNovos??0, atendimentoAguardando: b.data.recursos?.atendimentoAguardando ?? 0, satisfacao: menuSatisfacaoDe(b.data.recursos?.satisfacao), fechamentoNegociado: b.data.recursos?.fechamentoNegociado === true, equipe: b.data.recursos?.equipe === true, lembretes: b.data.recursos?.lembretes === true, visitas: b.data.recursos?.visitas ?? null });
                setEmpresa(c ? { nome: c.empresaAtual?.nome ?? '', selecaoNecessaria: c.selecaoNecessaria, desenvolvedor: c.desenvolvedor } : null);
                return true;
            }
        }).catch(() => { if (!sessaoObsoletaDesde(marca) && !telaInteiraAgora.current) { encerrarBuscasDaAba(); router.replace(loginDestaPagina()); } }); };
        lerSessao.current = (semMarca) => {
            semMarcaAgora = semMarca;
            try { return carregar(); }
            finally { semMarcaAgora = false; }
        };
        void carregar();
        // Estado final da troca de host: para o ciclo de sessão e o foco. A faixa do aviso continua à vista.
        const ciclo = () => { if (!enderecoFinal()) void carregar(); };
        const timer = window.setInterval(ciclo, 15000);
        const foco = ciclo;
        const outraAba = (e: StorageEvent) => { if (e.key === 'kidmais-contexto-alterado') reiniciarContextoEmpresa('A empresa ativa foi trocada em outra aba. Os dados desta tela foram descartados.'); };
        window.addEventListener('focus', foco);
        window.addEventListener('storage', outraAba);
        return () => { alive = false; clearInterval(timer); window.removeEventListener('focus', foco); window.removeEventListener('storage', outraAba); };
    }, [path, router, vitrine]);
    useEffect(() => {
        // Ninguém fica preso em "Verificando sessão…": passado o prazo, a tela oferece tentar de novo ou ir ao login.
        if (name || vitrine || path === '/admin/login')
            return;
        const prazo = window.setTimeout(() => setDemorou(true), DEMORA_VERIFICACAO_MS);
        return () => { clearTimeout(prazo); setDemorou(false); };
    }, [name, path, vitrine]);
    useEffect(() => {
        if (!aberto)
            return;
        const foco = painelRef.current?.querySelector<HTMLElement>('a, button');
        foco?.focus();
        const overflowAnterior = document.body.style.overflow;
        document.body.style.overflow = 'hidden';
        function tecla(evento: KeyboardEvent) {
            if (evento.key === 'Tab') {
                const controles = [menuRef.current, ...Array.from(painelRef.current?.querySelectorAll<HTMLElement>('a, button') ?? [])].filter((item): item is HTMLElement => item !== null);
                const primeiro = controles[0];
                const ultimo = controles[controles.length - 1];
                if (evento.shiftKey && document.activeElement === primeiro) {
                    evento.preventDefault();
                    ultimo?.focus();
                } else if (!evento.shiftKey && document.activeElement === ultimo) {
                    evento.preventDefault();
                    primeiro?.focus();
                }
            }
            // Esc já usado pelo menu da conta (defaultPrevented) não fecha a gaveta.
            if (evento.key !== 'Escape' || evento.defaultPrevented)
                return;
            setAberto(false);
            menuRef.current?.focus();
        }
        document.addEventListener('keydown', tecla);
        return () => {
            document.removeEventListener('keydown', tecla);
            document.body.style.overflow = overflowAnterior;
        };
    }, [aberto]);
    useEffect(() => {
        // Menu da conta: um clique fora dele o fecha.
        if (!contaAberta)
            return;
        function cliqueFora(evento: MouseEvent) {
            if (contaRef.current && !contaRef.current.contains(evento.target as Node))
                setContaAberta(false);
        }
        document.addEventListener('mousedown', cliqueFora);
        return () => document.removeEventListener('mousedown', cliqueFora);
    }, [contaAberta]);
    function sair() {
        if (saindo) return;
        setSaindo(true);
        // A saída tem prazo: ao terminar (confirmada ou não) a navegação já aconteceu; se não acontecer, o botão volta.
        void sairDaSessao().finally(() => setSaindo(false));
    }
    if (path === '/admin/login')
        return <div className={`${tokens.tema} ${styles.shell}`}>{children}</div>;
    if (!name)
        return <div className={tokens.tema}><div className={styles.carregando}><p role="status" style={{ margin: 0 }}>{saindo ? 'Saindo…' : 'Verificando sessão…'}</p>
            {demorou && !saindo && <div role="alert" style={{ marginTop: 16 }}><p>A verificação da sessão está demorando mais que o normal.</p>
                <p><button type="button" onClick={() => window.location.reload()}>Tentar novamente</button> <a href="/admin/login" style={{ marginLeft: 12 }}>Ir para o login</a></p></div>}
        </div></div>;
    const semEmpresa = !vitrine && contexto !== null && contexto.empresas.length === 0;
    const permissoes = { ...permissoesSessao, marketingVisitas: Boolean(empresaMarketing && empresaComVisitas === empresaMarketing) };
    const itens = semEmpresa ? [] : itensNavegacao(permissoes);
    const grupos = ['Principal', 'Operação', 'Marketing', 'Satisfação', 'Financeiro', 'Configurações'] as const;
    async function escolherEmpresa(id: string) {
        if (!id || trocando) return;
        setTrocando(true); setErroEmpresa('');
        try {
            // Janela de proteção contra respostas da sessão anterior com início e fim definidos (lib/http/admin-fetch.ts).
            const res = await trocarEmpresaAtiva(id);
            const b = await res.json();
            if (!res.ok || !b.ok) throw Error(b.erro ?? 'Não foi possível trocar de empresa.');
            try { localStorage.setItem('kidmais-contexto-alterado', String(Date.now())); } catch { /* Sem armazenamento, foco/poll revalidam as outras abas. */ }
            reiniciarContextoEmpresa();
            // Navegação cancelada (aviso de alterações não salvas → "Ficar"): a página continua e o seletor volta a funcionar.
            // Os dados antigos continuam descartados na próxima leitura (empresa da sessão ≠ empresa da página).
            window.setTimeout(() => setTrocando(false), ESPERA_NAVEGACAO_DA_TROCA_MS);
        } catch (e) { setErroEmpresa(e instanceof Error ? e.message : 'Não foi possível trocar de empresa.'); setTrocando(false); }
    }
    const seletor = contexto && contexto.empresas.length > 0 ? <label className={styles.seletorEmpresa}>Empresa ativa
        <select aria-label="Empresa ativa" disabled={trocando} value={contexto.empresaAtual?.id ?? ''} onChange={e => void escolherEmpresa(e.target.value)}>
            <option value="" disabled>Selecione uma empresa</option>
            {contexto.empresas.map(e => <option key={e.id} value={e.id}>{e.nome} · {e.papel === 'REPRESENTANTE_AUTORIZADO' ? 'Gestão' : 'Equipe'}</option>)}
        </select>
    </label> : null;
    function fechar() {
        setAberto(false);
        menuRef.current?.focus();
    }
    // Sem empresa com acesso ativo (ex.: só concessão de desenvolvedor, ou vínculos suspensos): nada de negócio é
    // oferecido; a pessoa ainda acessa o perfil, o painel do desenvolvedor (se tiver a concessão) e sai.
    const ajudaDaTela = vitrine ? null : artigoDaRota(path, artigosAjuda, hojeBrasilia());
    const semEmpresaConteudo = <main className={admin.page}><section aria-labelledby="t-sem-empresa"><h1 id="t-sem-empresa">Sem empresa ativa</h1>
        <p>Sua conta não tem acesso ativo a nenhuma empresa no momento. Se isso for inesperado, fale com a Gestão da empresa ou com quem administra a plataforma.</p>
        {cadastroAberto && <p data-retomar-cadastro>Começou o cadastro e não terminou? <Link href="/cadastro/empresa">Cadastrar sua empresa</Link></p>}
        <ul>
            <li><Link href="/admin/perfil">Meu perfil e senha</Link></li>
            <li><Link href={ROTA_AJUDA}>Ajuda e suporte</Link></li>
            {empresa?.desenvolvedor && <li><Link href="/desenvolvedor">Painel do desenvolvedor</Link></li>}
            <li><button type="button" disabled={saindo} onClick={sair}>{saindo ? 'Saindo…' : 'Sair'}</button></li>
        </ul></section><ExportacaoEmpresasSuspensas /></main>;
    return <div className={`${tokens.tema} ${styles.shell}`}><PerguntarKidmaisProvider>
        {!telaInteira && <button ref={menuRef} className={styles.menu} type="button" aria-expanded={aberto} aria-controls="menu-admin" onClick={() => setAberto((valor) => !valor)}><span>{aberto ? 'Fechar menu' : 'Abrir menu'}</span><b aria-hidden="true">{aberto ? '×' : '☰'}</b></button>}
        {aberto && !telaInteira && <button className={styles.cortina} type="button" aria-label="Fechar menu" onClick={fechar} />}
        <aside id="menu-admin" ref={painelRef} className={styles.sidebar} data-aberto={aberto} hidden={telaInteira}>
            <Link className={styles.brand} href="/admin/dashboard" aria-label="Dashboard" onClick={() => setAberto(false)}><LogoEmpresa /></Link>
            <nav aria-label="Menu administrativo">
                {grupos.map((grupo) => {
                    const links = itens.filter((item) => item.grupo === grupo);
                    if (links.length === 0) return null;
                    // O título do grupo Configurações é o atalho para a página das configurações (sem item de menu redundante).
                    const titulo = grupo === 'Configurações'
                        ? <Link className={styles.grupoLink} href="/admin/configuracoes" aria-current={path === '/admin/configuracoes' ? 'page' : undefined} onClick={() => setAberto(false)}>{grupo}</Link>
                        : grupo;
                    return <div key={grupo}><p className={styles.grupo}>{titulo}</p>{links.map((item) => <Link key={item.href} href={item.href} aria-current={itemAtivo(path, item.href, itens) ? 'page' : undefined} onClick={() => setAberto(false)}><span className={styles.navIcon}><AdminIcon name={iconeDaRota(item.href)} /></span>{item.rotulo}{(item.contador ?? 0) > 0 && <span className={styles.contador} aria-label={`${item.contador} ${item.rotuloContador ?? 'abertos'}`}>{item.contador}</span>}</Link>)}</div>;
                })}
                {semEmpresa && <div><p className={styles.grupo}>Conta</p><Link href="/admin/perfil" aria-current={path === '/admin/perfil' ? 'page' : undefined} onClick={() => setAberto(false)}><span className={styles.navIcon}><AdminIcon name="profile" /></span>Meu perfil e senha</Link>
                    <Link href={ROTA_AJUDA} aria-current={rotaDaAjuda(path) ? 'page' : undefined} onClick={() => setAberto(false)}><span className={styles.navIcon}><AdminIcon name="contact" /></span>Ajuda e suporte</Link>
                    {empresa?.desenvolvedor && <Link href="/desenvolvedor" onClick={() => setAberto(false)}><span className={styles.navIcon}><AdminIcon name="settings" /></span>Painel do desenvolvedor</Link>}</div>}
            </nav>
            {!semEmpresa && <BotaoPerguntarKidmais className={styles.perguntar} aoAbrir={() => setAberto(false)}><span className={styles.navIcon} aria-hidden="true">✦</span>Perguntar ao Copiloto</BotaoPerguntarKidmais>}
            {/* Conta compacta: uma linha no rodapé; o clique abre, acima dela, a troca de empresa, os links da conta e o Sair. */}
            <footer className={styles.contaCompacta} ref={contaRef} onKeyDown={(evento) => {
                // Esc fecha só o menu da conta (a gaveta do celular continua aberta). O React escuta no próprio document,
                // então stopPropagation não basta: a gaveta ignora o Esc com defaultPrevented.
                if (evento.key !== 'Escape' || !contaAberta) return;
                evento.preventDefault();
                setContaAberta(false);
                contaBotaoRef.current?.focus();
            }}>
                {empresa?.selecaoNecessaria && <p className={styles.avisoEmpresa} role="status">Selecione uma empresa para continuar.</p>}
                {contaAberta && <div id="menu-conta" className={styles.menuConta} role="group" aria-label="Conta">
                    {/* Com uma empresa só (e já ativa), não há o que trocar. */}
                    {contexto && (contexto.empresas.length > 1 || !contexto.empresaAtual) && seletor}
                    {empresa?.desenvolvedor && <Link className={styles.menuContaItem} href="/desenvolvedor" onClick={() => { setAberto(false); setContaAberta(false); }}>Painel do desenvolvedor</Link>}
                    {comercial?.cobrado && permissoes.gestaoEmpresa && <Link className={styles.menuContaItem} href="/admin/inicio" aria-current={path === '/admin/inicio' ? 'page' : undefined} onClick={() => { setAberto(false); setContaAberta(false); }}>Primeiros passos</Link>}
                    {cadastroAberto && <Link className={styles.menuContaItem} href="/cadastro/empresa">Cadastrar empresa</Link>}
                    <Link className={styles.menuContaItem} href="/admin/perfil" aria-current={path === '/admin/perfil' ? 'page' : undefined} onClick={() => { setAberto(false); setContaAberta(false); }}>Meu perfil e senha</Link>
                    {comercial?.cobrado && <Link className={styles.menuContaItem} href="/admin/assinatura" aria-current={path === '/admin/assinatura' ? 'page' : undefined} onClick={() => { setAberto(false); setContaAberta(false); }}>Assinatura</Link>}
                    {!semEmpresa && <Link className={styles.menuContaItem} href={ROTA_AJUDA} aria-current={rotaDaAjuda(path) ? 'page' : undefined} onClick={() => { setAberto(false); setContaAberta(false); }}>Ajuda e suporte</Link>}
                    <button type="button" className={styles.menuContaSair} disabled={saindo} onClick={sair}><AdminIcon name="logout" size={14} /> {saindo ? 'Saindo…' : 'Sair'}</button>
                </div>}
                <button ref={contaBotaoRef} type="button" className={styles.contaBotao} aria-expanded={contaAberta} aria-controls="menu-conta" aria-label={`Conta de ${name}: ${contaAberta ? 'fechar' : 'abrir'} menu`} onClick={() => setContaAberta((valor) => !valor)}>
                    {/* Com empresa ativa, o cartão mostra a marca e o nome da empresa; quem está logado vai na segunda linha. */}
                    {!semEmpresa && empresa?.nome
                        ? <><MarcaEmpresa logo={logo} nome={empresa.nome} /><span className={styles.contaTexto}><strong>{empresa.nome}</strong><small>{name} · {permissoes.gestaoEmpresa ? 'Gestão' : 'Equipe'}</small></span></>
                        : <><span className={styles.avatar} aria-hidden="true">{name.slice(0,1).toUpperCase()}</span><span className={styles.contaTexto}><strong>{name}</strong><small>{semEmpresa ? 'Sem empresa ativa' : permissoes.gestaoEmpresa ? 'Gestão' : 'Equipe'}</small></span></>}
                    <span className={styles.contaSeta} aria-hidden="true">{contaAberta ? '▾' : '▴'}</span>
                </button>
            </footer>
        </aside>
        <div className={styles.conteudo} data-tela-inteira={telaInteira || undefined}><AvisoContexto />{/* 093: assistente da agenda na primeira entrada de cada unidade (qualquer usuário); nunca por cima da ajuda, que é onde a pessoa vai entender a agenda. */}{!vitrine && !telaInteira && contexto?.empresaAtual && comercial?.nivel !== 'BLOQUEADO' && path !== CONSENTIMENTO_MCP && !rotaDaAjuda(path) && <AssistenteAgendaPendente key={contexto.empresaAtual.id} />}{!vitrine && !telaInteira && <AvisoComercial comercial={comercial} />}{erroEmpresa && <p role="alert">{erroEmpresa}</p>}{trocando ? <p role="status">Trocando de empresa…</p> : !vitrine && !contexto?.empresaAtual && !ROTAS_ABERTAS_SEM_EMPRESA.includes(path) && !rotaDaAjuda(path)
            ? (semEmpresa ? semEmpresaConteudo : <main className={admin.page}><section><h1>Empresa ativa</h1><p>Escolha a empresa que deseja acessar.</p>{seletor}</section><ExportacaoEmpresasSuspensas /></main>)
            : !vitrine && comercial?.nivel === 'BLOQUEADO' && !ROTAS_ABERTAS_BLOQUEADO.includes(path) && !rotaDaAjuda(path)
                ? <main className={admin.page}><section aria-labelledby="t-bloqueado"><h1 id="t-bloqueado">Acesso suspenso até a assinatura</h1>
                    <p>Os dados de {contexto?.empresaAtual?.nome ?? 'sua empresa'} continuam guardados. Nada foi apagado.</p>
                    <ul><li><Link href="/admin/assinatura">Ver assinatura e regularizar</Link></li><li><Link href={ROTA_AJUDA}>Falar com o suporte</Link></li><li><Link href="/admin/perfil">Meu perfil e senha</Link></li>
                        {empresa?.desenvolvedor && <li><Link href="/desenvolvedor">Painel do desenvolvedor</Link></li>}
                        <li><button type="button" disabled={saindo} onClick={sair}>{saindo ? 'Saindo…' : 'Sair'}</button></li></ul></section></main>
                : <EmpresaSuporteContext.Provider value={vitrine ? null : contexto?.empresaAtual?.id ?? null}><LogoEmpresaContext.Provider value={logo}>{ajudaDaTela && !telaInteira && <Link className={styles.ajudaDaTela} href={`${ROTA_AJUDA}/${ajudaDaTela}`} data-ajuda-da-tela={ajudaDaTela}><span aria-hidden="true">?</span> Ajuda desta tela</Link>}<TelaInteiraContext.Provider value={acionarTelaInteira}><PermissoesAdminContext.Provider value={permissoes}>{children}</PermissoesAdminContext.Provider></TelaInteiraContext.Provider></LogoEmpresaContext.Provider></EmpresaSuporteContext.Provider>}</div>
        {!vitrine && <AvisoSemUso lerSessao={async (semMarca) => await lerSessao.current?.(semMarca) === true} />}
    </PerguntarKidmaisProvider></div>;
}

/** PS-4: só aceita o formato exato do servidor; qualquer outra coisa (ausente, null, malformado) esconde o grupo. */
function menuSatisfacaoDe(valor: unknown): MenuSatisfacaoNavegacao | null {
    const v = valor as Partial<MenuSatisfacaoNavegacao> | null | undefined;
    if (!v || typeof v.ver !== 'boolean' || typeof v.tratar !== 'boolean' || typeof v.retornosAbertos !== 'number') return null;
    return { ver: v.ver, tratar: v.tratar, retornosAbertos: v.retornosAbertos };
}

function iconeDaRota(href: string): AdminIconName {
    if (href.startsWith('/admin/satisfacao')) return href.endsWith('/retornos') ? 'contact' : 'reports';
    if (href === '/admin/marketing') return 'marketing';
    if (href.includes('/marketing/campanhas')) return 'campaign';
    if (href.includes('/marketing/canais')) return 'location';
    if (href.includes('/marketing/origens')) return 'origin';
    if (href.includes('/marketing/site')) return 'site';
    if (href === VISITAS_MARKETING.href) return 'site';
    if (href.includes('/marketing/automacoes')) return 'automation';
    if (href.includes('perfil-empresa')) return 'profile';
    if (href.includes('tabelas-preco') || href.includes('configuracoes/descontos')) return 'prices';
    if (href.includes('configuracoes/documentos')) return 'pdf';
    if (href.includes('fechamentos/negociados')) return 'contract';
    if (href === '/admin/equipes') return 'team';
    if (href === '/admin/lembretes') return 'reminders';
    if (href === '/admin/visitas') return 'location';
    if (href.includes('pacotes')) return 'packages';
    if (href.includes('catalogo')) return 'buffet';
    if (href.includes('clientes') || href.includes('acessos')) return 'users';
    if (href.includes('contratos')) return 'contract';
    if (href.includes('festas')) return 'cake';
    if (href.includes('convites')) return 'palette';
    if (href.includes('disponibilidade')) return 'calendar';
    if (href.includes('whatsapp') || href.includes('atendimento')) return 'contact';
    if (href.includes('dashboard')) return 'dashboard';
    if (href.includes('contas-receber')) return 'receive';
    if (href.includes('contas-pagar')) return 'pay';
    if (href.includes('fluxo-caixa')) return 'wallet';
    if (href.includes('relatorios')) return 'reports';
    if (href.endsWith('/financeiro')) return 'chart';
    return 'settings';
}
