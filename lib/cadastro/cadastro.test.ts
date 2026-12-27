import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { DOCUMENTOS, DOCUMENTOS_COM_ACEITE, hashDocumento, MARCADORES, marcadoresPendentes, textoCanonico, versaoVigente, type TextoLegal } from './documentos-legais.ts';
import { conferirManifesto, type EntradaManifesto } from './manifesto-legal.ts';
import { VERSOES_PUBLICADAS } from './documentos-legais-historico.ts';
import { carregarModulo } from '../acessos/teste-carregador.ts';
import { rotaSemprePermitida } from '../assinatura/paywall.ts';

// publico.ts importa db/postgres (sem extensão): carregado com um banco falso que nunca é usado aqui.
const semBanco = { db: () => { throw new Error('sem banco'); }, withTransaction: () => { throw new Error('sem banco'); } };
type Publico = typeof import('./publico.ts');
const { exigirAgendaSemBloqueioGlobal, linkConfirmacao, mensagemConfirmacao, mensagemContaExistente, situacaoCadastro, validarPedidoCadastro } = carregarModulo('lib/cadastro/publico.ts', { 'db/postgres': semBanco }, new Map()) as unknown as Publico;

const VERSAO_DB = /^[0-9]{4}-[0-9]{2}-[0-9]{2}(-[a-z0-9]+)?$/;
const pedido = (o: Record<string, unknown> = {}) => ({
    nome: 'Ana Responsável', email: 'Ana@Exemplo.test ', senha: 'senha-forte-1', confirmacao: 'senha-forte-1',
    aceiteTermos: true, aceitePrivacidade: true, termosVersao: versaoVigente('TERMOS_USO').versao, privacidadeVersao: versaoVigente('PRIVACIDADE').versao, ...o,
});
const codigo = (f: () => unknown) => { try { f(); return 'OK'; } catch (e) { return (e as { code?: string }).code ?? (e as Error).message; } };

test('documentos legais: versão no formato do banco, hash SHA-256 estável do texto exibido (tabelas incluídas), versão definitiva sem marcadores', () => {
    assert.deepEqual(Object.keys(DOCUMENTOS).sort(), ['DPA', 'PRIVACIDADE', 'TERMOS_USO']);
    assert.deepEqual([...DOCUMENTOS_COM_ACEITE], ['TERMOS_USO', 'PRIVACIDADE'], 'só estes têm linha própria na 069 (CHECK aceites_documento_check)');
    const rotas = new Set<string>();
    for (const d of Object.values(DOCUMENTOS)) {
        assert.match(d.versao, VERSAO_DB);
        assert.ok(d.versao.length <= 40, 'cabe na coluna e no schema do pedido');
        assert.match(hashDocumento(d), /^[0-9a-f]{64}$/);
        assert.equal(hashDocumento(d), hashDocumento({ ...d, secoes: d.secoes.map((s) => ({ ...s })) }), 'determinístico');
        assert.notEqual(hashDocumento(d), hashDocumento({ ...d, secoes: [...d.secoes, { titulo: 'x', paragrafos: ['y'] }] }), 'mudança no texto muda o hash');
        assert.equal(d.minuta, false, 'versão definitiva de 03/11 (R-5): sem parecer jurídico, risco assumido por Felipe');
        assert.doesNotMatch(textoCanonico(d), /\[A DEFINIR\]/, `${d.documento}: as lacunas L1–L11 viraram texto ou marcador específico`);
        assert.deepEqual(marcadoresPendentes(d), [], `${d.documento}: a versão publicada não tem marcadores`);
        assert.doesNotMatch(textoCanonico(d), /minuta|revisão jurídica/i, `${d.documento}: não promete revisão que não existe`);
        assert.equal(new Set(d.secoes.map((s) => s.titulo)).size, d.secoes.length, `${d.documento}: títulos únicos (chave da tela)`);
        const ids = d.secoes.flatMap((s) => s.id ? [s.id] : []);
        assert.equal(new Set(ids).size, ids.length, `${d.documento}: âncoras únicas`);
        for (const s of d.secoes) {
            if (!s.tabela) continue;
            const tabela = s.tabela;
            assert.ok(tabela.linhas.every((l) => l.length === tabela.colunas.length), `${d.documento}/${s.titulo}: linhas completas`);
            const semTabela = { ...d, secoes: d.secoes.map((x) => x === s ? { ...x, tabela: undefined } : x) };
            assert.notEqual(hashDocumento(d), hashDocumento(semTabela), `${d.documento}/${s.titulo}: a tabela entra no hash`);
            assert.match(textoCanonico(d), new RegExp(tabela.linhas[0].map((c) => c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join(' \\| ')));
        }
        rotas.add(d.rota);
    }
    assert.deepEqual([...rotas].sort(), ['/acordo-de-tratamento', '/privacidade', '/termos']);
    assert.match(textoCanonico(DOCUMENTOS.TERMOS_USO), /não comprova titularidade, existência da empresa ou poderes de representação/);
    // Sem tabela, o texto canônico é o mesmo formato de antes (título, versão, títulos e parágrafos).
    assert.equal(textoCanonico({ documento: 'TERMOS_USO', titulo: 'T', versao: '2026-01-01', minuta: true, rota: '/termos', secoes: [{ titulo: 'A', paragrafos: ['b', 'c'] }] }), 'T\nVersão 2026-01-01\nA\nb\nc');
});

test('documentos legais 17/11 (R-5 sobre o staging com contratante PF/PJ e guarda dos clientes do buffet): versões novas, responsável Demerzel Labs, DPA incorporado aos Termos e controles descritos', () => {
    assert.equal(DOCUMENTOS.TERMOS_USO.versao, '2026-12-10-termos');
    assert.equal(DOCUMENTOS.PRIVACIDADE.versao, '2026-12-27-privacidade');
    assert.equal(DOCUMENTOS.DPA.versao, '2026-12-10-dpa');
    for (const d of Object.values(DOCUMENTOS)) {
        const texto = textoCanonico(d);
        assert.match(texto, /contato@demerzellabs\.com\.br/, `${d.documento}: canal oficial`);
        assert.doesNotMatch(texto, /felipemenegaz@gmail\.com|glass@demerzellabs\.com\.br/, `${d.documento}: contatos anteriores removidos`);
        assert.doesNotMatch(texto, /R\$/, `${d.documento}: os textos legais não citam preços`);
        assert.doesNotMatch(texto, /Mary Marra|20\.119\.900|EPP/, `${d.documento}: o novo CNPJ substitui a EPP (decisão de Felipe, 21/10)`);
        assert.ok(texto.includes('Demerzel Labs Ltda., CNPJ 69.938.612/0001-26, com sede no SCRN 704/705, Bloco D, Loja 12, Asa Norte, Brasília/DF, CEP 70730-640 (“Demerzel Labs”)'), `${d.documento}: identifica a responsável pelo CNPJ (D-REC-1, 03/11)`);
        assert.doesNotMatch(texto, /“Kidmais”|\bKidmais\b(?! Manager| Festas)/, `${d.documento}: o termo definido é a Demerzel Labs, não o buffet`);
        for (const prefixo of Object.values(MARCADORES)) assert.ok(!texto.includes(prefixo), `${d.documento}: sem ${prefixo}`);
    }
    const termos = textoCanonico(DOCUMENTOS.TERMOS_USO), privacidade = textoCanonico(DOCUMENTOS.PRIVACIDADE), dpa = textoCanonico(DOCUMENTOS.DPA);
    // DPA aceito por incorporação: os Termos citam versão e SHA-256 completo; mudar o DPA obriga nova versão dos Termos.
    assert.ok(termos.includes(`Acordo de Tratamento de Dados, versão ${versaoVigente('DPA').versao}, impressão digital ${versaoVigente('DPA').hash}`));
    assert.match(termos, /integra estes Termos e é aceito junto com eles, pelo contratante/);
    // 7/60 continuam consistentes.
    assert.doesNotMatch(termos, /por um período/, 'somente leitura sempre com o prazo aprovado');
    assert.equal(termos.match(/somente leitura por 60 dias/g)?.length, 2, 'as duas seções citam os mesmos 60 dias');
    assert.equal(termos.match(/7 dias para regularizar/g)?.length, 2);
    // Decisões de Felipe (L1, L2) e textos da Astra.
    assert.match(termos, /15 dias de teste grátis, sem cartão e sem cobrança automática/);
    assert.match(termos, /Nos primeiros 7 dias da primeira ativação paga, devolveremos integralmente o valor pago/);
    assert.match(termos, /devolução proporcional aos dias não utilizados/);
    assert.match(termos, /nem cobramos de volta o desconto Fundador/);
    assert.match(termos, /por até 12 meses contados da suspensão/);
    assert.match(termos, /pelo menos 30 dias de antecedência da exclusão programada/);
    assert.match(termos, /continuam sendo dela/);
    assert.match(termos, /Pessoas ligadas à Demerzel Labs também atuam no mercado de buffets infantis, no buffet Kidmais Festas, que é empresa cliente da plataforma/);
    assert.match(privacidade, /__Host-kidmais_admin, com validade máxima de 8 horas/);
    assert.match(privacidade, /Os filtros reduzem a exposição, mas não garantem anonimização/);
    assert.match(privacidade, /região Virginia, Estados Unidos/);
    assert.match(privacidade, /Google Gemini e DeepSeek são integrações disponíveis no sistema e não habilitadas/);
    assert.match(privacidade, /em até 15 dias contados do pedido/);
    assert.match(privacidade, /O encarregado pelo tratamento de dados pessoais é Felipe Menegaz, que atende pelo mesmo canal, contato@demerzellabs\.com\.br/, 'L11 decidido por Felipe (21/10)');
    for (const prestador of ['Render', 'Asaas', 'Resend', 'Meta/WhatsApp', 'OpenAI', 'Google Gemini', 'ViaCEP', 'DeepSeek'])
        assert.ok(DOCUMENTOS.PRIVACIDADE.secoes.some((s) => s.tabela?.linhas.some((l) => l[0] === prestador)), `relação de prestadores: ${prestador}`);
    // Conteúdo mínimo do anexo de L4 (Astra).
    for (const titulo of ['Instruções e duração', 'Titulares e dados tratados', 'Uso próprio e confidencialidade', 'Segurança e acesso de suporte', 'Suboperadores',
        'Transferências internacionais', 'Direitos dos titulares e assistência', 'Incidentes de segurança', 'Término: devolução, exclusão e cópias de segurança'])
        assert.ok(DOCUMENTOS.DPA.secoes.some((s) => s.titulo === titulo), `DPA: seção ${titulo}`);
    assert.match(dpa, /pelo menos 30 dias de antecedência\. Nesse prazo, o Contratante pode apresentar objeção fundamentada/);
    assert.match(dpa, /meta contratual de até 24 horas a partir da ciência/);
    assert.match(dpa, /não é o prazo legal de comunicação à ANPD/);
    // Pendências que Felipe precisa ver (não decididas) e controles que ainda não existem.
    // Decisões de Felipe de 21/10 à tarde (11-DECISOES-FELIPE): L10, L11, tabela de retenção e reajuste saíram de DECISÃO PENDENTE.
    assert.match(termos, /no máximo uma vez a cada 12 meses, pela variação acumulada do IPCA \(IBGE\)/);
    assert.match(termos, /com aviso de pelo menos 30 dias antes da primeira cobrança reajustada\. O reajuste não altera o valor de período já pago/);
    assert.match(privacidade, /O prazo padrão recomendado é de 12 meses sem atividade para eliminar as conversas e suas mídias/, 'L10 descrito como recomendação (P16, 03/11)');
    assert.match(dpa, /ciclo máximo de 90 dias, incluindo cópias locais/);
    for (const linha of ['Até 10 anos após o término', 'em regra cinco anos', 'Seis meses', '12 meses, salvo necessidade', 'eliminar 30 dias após a festa', 'Ciclo máximo de 90 dias'])
        assert.ok(privacidade.includes(linha), `tabela de retenção aprovada: ${linha}`);
    // Decisões de Felipe de 03/11 (R-5): ponto urgente 4, ECA Digital, Gemini, mecanismo de transferência e processos manuais.
    // D-OF-1 (13/11, rodada R-5 sobre staging 15/11): a IA do atendimento pode ser ligada pela empresa cujo plano a inclui; substitui a P8.
    assert.doesNotMatch(privacidade, /não está habilitada para nenhuma empresa/, 'D-OF-1: a P8 (IA no WhatsApp desligada) saiu');
    assert.match(privacidade, /a inteligência artificial só funciona para a empresa cliente cujo plano inclui esse recurso e que liga o assistente no painel/, 'D-OF-1: plano + assistente ligado');
    assert.match(privacidade, /Mensagens com termos de saúde não são enviadas ao modelo de conversa: são tratadas pelas regras automáticas ou passam para a equipe da empresa, e o cliente pode pedir atendimento humano a qualquer momento/, 'D-OF-1: saúde fora do modelo');
    assert.doesNotMatch(privacidade, /saúde não são enviadas ao modelo e vão para a equipe/, 'r3 P2-1: saúde não promete passagem à equipe');
    assert.match(privacidade, /O número de respostas automáticas por conversa é limitado; atingido esse limite, ou se o provedor de IA estiver indisponível, a conversa passa para a equipe da empresa/, 'D-OF-1: limite e indisponibilidade');
    for (const doc of [privacidade, dpa]) assert.match(doc, /assistente do atendimento pelo WhatsApp/, 'D-OF-1: OpenAI no atendimento na relação de prestadores');
    assert.match(termos, /O atendimento com inteligência artificial pelo WhatsApp, nos planos que o incluem, é oferecido com uso justo, sem número garantido de conversas/, 'D-OF-1: uso justo nos Termos');
    assert.match(privacidade, /O Google Gemini não está habilitado para nenhuma empresa/, 'P7');
    assert.match(termos, /As páginas públicas de convite destinam-se aos responsáveis pelos convidados/, 'T13: ECA Digital');
    assert.doesNotMatch(termos, /não são indexadas/, 'P3: noindex é instrução aos buscadores, não garantia');
    assert.match(termos, /Toda alteração do Acordo de Tratamento de Dados e as mudanças relevantes destes Termos .+ exigirão novo aceite/, 'P3: reaceite alinhado ao DPA');
    assert.match(termos, /encerrado no registro do pedido, preservadas a somente leitura e a exportação previstas/, 'P2: encerramento anual não corta a consulta');
    assert.match(privacidade, /Enquanto a empresa não configurar um prazo, as conversas não são eliminadas automaticamente/, 'P16: modo sem prazo');
    for (const doc of [privacidade, dpa]) {
        assert.match(doc, /A Meta\/WhatsApp incorpora as cláusulas-padrão contratuais da ANPD \(Resolução CD\/ANPD nº 19\/2024\)/, 'D7: só a Meta já adota as cláusulas-padrão');
        assert.match(doc, /Os contratos públicos de tratamento de dados de Render, Resend e OpenAI, consultados pela Demerzel Labs, não incluem essas cláusulas-padrão/, 'D7 r4.3: conclusão limitada aos contratos públicos consultados');
        assert.doesNotMatch(doc, /demais suboperadores sediados fora do Brasil|não divulga/, 'D7 r4.3: sem generalizar além dos quatro examinados');
        assert.doesNotMatch(doc, /solicitou|solicitadas/, 'D7 r4.2: sem afirmar pedido sem comprovante');
        assert.doesNotMatch(doc, /art\. 33, IX|execução do contrato com/, 'D7 r4: sem base legal que não cobre crianças e convidados');
        assert.doesNotMatch(doc, /cláusulas contratuais específicas|quando o prestador as oferecer/, 'D7: sem mecanismo não adotado');
    }
    assert.match(termos, /No plano anual, o encerramento antecipado é pedido na mesma área/, 'T8: ferramenta da área Assinatura (097), não processo manual');
    assert.match(termos, /A exportação completa dos demais dados .+ pode ser pedida pelo canal oficial e é entregue em até 15 dias/, 'T10: processo manual');
    // P9 substituído pelos textos 2026-12-10 (A3): a importação de contratos por IA passou a ser descrita; ver o teste da A3.
    assert.match(privacidade, /Importação de contratos\. A importação de contratos por IA permite que a empresa cliente envie um contrato/, 'P9 (A3)');
    assert.match(privacidade, /de 1 dia a 10 anos, sob sua responsabilidade/, 'P16: o texto descreve o que o sistema aplica');
    assert.ok(DOCUMENTOS.PRIVACIDADE.secoes.some((s) => s.id === 'transferencias' && s.tabela?.colunas.includes('Instrumento contratual e situação do mecanismo de transferência')), 'P13: relação de transferências por destinatário');
    {
        // R-5 r4.1 (Astra P2-1/P3-2): a coluna não sugere suficiência e a autorização do responsável não volta como mecanismo.
        const tabela = DOCUMENTOS.PRIVACIDADE.secoes.find((s) => s.id === 'transferencias')?.tabela;
        assert.ok(tabela, 'tabela de transferências');
        const col = tabela.colunas.indexOf('Instrumento contratual e situação do mecanismo de transferência');
        assert.ok(col >= 0 && !tabela.colunas.includes('Mecanismo'), 'P2-1: coluna sem sugestão de mecanismo suficiente');
        for (const nome of ['Render', 'Resend', 'OpenAI']) {
            const linha = tabela.linhas.find((l) => l[0] === nome);
            assert.ok(linha, nome);
            assert.match(linha[col], /mecanismo do art\. 33 da LGPD ainda não demonstrado/, `P2-1: ${nome}`);
            assert.doesNotMatch(linha[col], /autoriza|consentimento/i, `P3-2: ${nome} sem autorização como mecanismo`);
        }
        assert.doesNotMatch(textoCanonico(DOCUMENTOS.PRIVACIDADE), /mecanismo legal utilizado/, 'P2-1');
        for (const d of [DOCUMENTOS.PRIVACIDADE, DOCUMENTOS.DPA]) assert.match(textoCanonico(d), /mecanismo de transferência previsto no art\. 33 da LGPD ainda não está demonstrado/, `P2-1: ${d.documento}`);
    }
    for (const s of [...DOCUMENTOS.PRIVACIDADE.secoes, ...DOCUMENTOS.DPA.secoes].filter((x) => x.tabela?.colunas[0] === 'Prestador' || x.tabela?.colunas[0] === 'Suboperador'))
        assert.equal(s.tabela!.colunas[1], 'Entidade e país', `${s.titulo}: P11/D6`);
    assert.deepEqual(Object.fromEntries(Object.values(DOCUMENTOS).map((d) => [d.documento, marcadoresPendentes(d).length])), { TERMOS_USO: 0, PRIVACIDADE: 0, DPA: 0 }, 'R-5: nenhum marcador');
    assert.match(termos, /em “Desistir da contratação”, mesmo quando a devolução automática não estiver disponível/);
    assert.match(termos, /a equipe da Demerzel Labs analisa o pedido: tratando-se de arrependimento legal/);
    assert.match(termos, /se o e-mail não chegar, o protocolo da tela continua valendo/);
    assert.match(termos, /Também enviamos uma cópia do comprovante para o e-mail de quem contratou; uma falha nesse envio não invalida o comprovante\.\n/, 'comprovante por e-mail sem marcador: a conferência exige ASSINATURA_COMPROVANTE_EMAIL=true');
});

test('grupo B (22/10): contratante PF/PJ, teste por documento, Fundador com reserva e prazo, continuidade, síntese, comprovante e CPF no aviso', () => {
    const termos = textoCanonico(DOCUMENTOS.TERMOS_USO), privacidade = textoCanonico(DOCUMENTOS.PRIVACIDADE), dpa = textoCanonico(DOCUMENTOS.DPA);
    assert.match(termos, /contratado por pessoa física \(CPF\) ou jurídica \(CNPJ\)/);
    assert.match(termos, /A pessoa física contrata em nome próprio, com seu nome civil e CPF/);
    assert.match(termos, /O nome comercial não substitui a identificação do contratante/);
    assert.doesNotMatch(termos, /Cada CNPJ tem um único teste/);
    assert.match(termos, /a formalização da mesma operação de CPF para CNPJ, feita pelo atendimento, não gera novo teste/);
    assert.match(termos, /fim do 7º dia seguinte à confirmação, às 23h59 do horário de Brasília/);
    assert.match(termos, /não em 168 horas, e não se confunde com o direito de arrependimento/);
    assert.match(termos, /sem cobrança complementar automática/);
    assert.match(termos, /preservados o preço contratado, o benefício e sua data original de término, sem concessão de novo período/);
    assert.match(termos, /Antes de confirmar a contratação, a tela apresenta uma síntese/);
    assert.doesNotMatch(termos, /conferir que a página de planos e a tela de contratação exibem todos esses itens/, 'síntese implementada');
    assert.ok(DOCUMENTOS.TERMOS_USO.secoes.some((x) => x.id === 'comprovante'), '/termos#comprovante');
    assert.match(termos, /as versões integrais dos documentos aceitos continuam disponíveis para consulta, inclusive depois de novas versões/);
    assert.match(termos, /contratações por CPF ou CNPJ/);
    assert.match(dpa, /\(“Contratante”\): a pessoa física que contrata em nome próprio, com seu nome civil e CPF, ou a pessoa jurídica/);
    assert.match(dpa, /o titular atua como controlador dos dados de seus clientes/);
    assert.doesNotMatch(dpa, /\bEmpresa\b/, 'termo definido único no Acordo');
    assert.match(privacidade, /nome civil e CPF \(pessoa física, que contrata em nome próprio\)/);
    assert.ok(DOCUMENTOS.PRIVACIDADE.secoes.some((x) => x.id === 'cpf'), '/privacidade#cpf');
    assert.match(privacidade, /O mascaramento não é anonimização/);
    assert.match(privacidade, /Asaas \| Asaas Gestão Financeira Instituição de Pagamento S\.A\. \(Brasil\) \| Cobrança da assinatura e pagamentos \| Nome civil e CPF \(pessoa física\) ou razão social e CNPJ/);
    assert.match(privacidade, /registros de continuidade CPF → CNPJ \| Durante o contrato/);
});

test('privacidade v2 sobre a minuta5a (#199): a seção de IA mantém a âncora e os compromissos dos convites com IA publicados', () => {
    const ia = DOCUMENTOS.PRIVACIDADE.secoes.find((s) => s.titulo === 'Recursos de inteligência artificial');
    assert.equal(ia?.id, 'inteligencia-artificial', 'LINK_AVISO_IA do editor de convites');
    const texto = ia!.paragrafos.join(' ');
    for (const trecho of [/A geração de imagens e convites utiliza a OpenAI; o provedor utilizado é informado no momento da geração/, /nome e idade da criança, data, local e endereço do evento e fotografia opcional/,
        /autorização específica do responsável legal/, /a cada geração/, /É possível criar o convite sem IA/, /revogada para usos futuros no editor do convite ou pelo canal de privacidade/,
        /Provedores, finalidades e condições de armazenamento constam da relação de prestadores/, /A ativação de cada recurso depende da verificação de suas condições contratuais/])
        assert.match(texto, trecho);
    const prestadores = textoCanonico(DOCUMENTOS.PRIVACIDADE);
    assert.match(prestadores, /OpenAI para a geração de convites com IA/, 'R2-P3-2: convites na seção de prestadores');
    assert.match(prestadores, /Google Gemini \| Google LLC \(Estados Unidos\) \| Geração de artes de convite com IA \| Nenhum \| Integração disponível, não habilitada/);
    assert.match(prestadores, /OpenAI \| OpenAI OpCo, LLC \(Estados Unidos\) \| Geração de convites com IA/);
    assert.match(prestadores, /Resend \| Plus Five Five, Inc\., que opera a Resend \(Estados Unidos\)/, 'entidade do DPA público da Resend (31/12/2025)');
});

test('cadastro: telas e API apontam para o Acordo de Tratamento de Dados; a rota pública existe', () => {
    assert.match(readFileSync('app/acordo-de-tratamento/page.tsx', 'utf8'), /DOCUMENTOS\.DPA/);
    assert.match(readFileSync('app/api/cadastro/route.ts', 'utf8'), /acordoTratamento: versaoVigente\('DPA'\)\.versao/);
    for (const tela of ['app/cadastro/page.tsx', 'app/cadastro/empresa/page.tsx'])
        assert.match(readFileSync(tela, 'utf8'), /href="\/acordo-de-tratamento"/, tela);
    assert.match(readFileSync('lib/cadastro/publico.ts', 'utf8'), /acordoTratamento: \{ versao: versaoVigente\('DPA'\)\.versao, hash: versaoVigente\('DPA'\)\.hash \}/);
    assert.match(readFileSync('components/cadastro/DocumentoLegal.tsx', 'utf8'), /id=\{s\.id\}/);
    const ancoras = (d: keyof typeof DOCUMENTOS) => DOCUMENTOS[d].secoes.flatMap((s) => s.id ? [s.id] : []);
    for (const id of ['cancelamento', 'contato']) assert.ok(ancoras('TERMOS_USO').includes(id), `/termos#${id}`);
    for (const id of ['tratamento-de-dados', 'exclusao-de-dados', 'inteligencia-artificial']) assert.ok(ancoras('PRIVACIDADE').includes(id), `/privacidade#${id}`);
});

test('cadastro só abre com flag, e-mail configurado e criação direta desligada', () => {
    const base = { CADASTRO_PUBLICO_ATIVO: 'true', USUARIOS_CRIACAO_DIRETA: 'desativada', EMAIL_PROVIDER: 'arquivo', EMAIL_ARQUIVO_DIR: process.platform === 'win32' ? 'C:\\tmp\\x' : '/tmp/x', NODE_ENV: 'development' };
    assert.equal(situacaoCadastro(base).ativo, true);
    assert.equal(situacaoCadastro({ ...base, CADASTRO_PUBLICO_ATIVO: undefined }).ativo, false);
    assert.match(situacaoCadastro({ ...base, USUARIOS_CRIACAO_DIRETA: undefined }).motivo ?? '', /criação direta/);
    assert.match(situacaoCadastro({ ...base, EMAIL_PROVIDER: 'desativado' }).motivo ?? '', /e-mail/);
    assert.equal(situacaoCadastro({ ...base, RENDER: 'true' }).ativo, false, 'provedor de arquivo nunca vale em deploy');
});

test('pedido: e-mail normalizado; exige aceites da versão vigente e senha válida; nada de banco', () => {
    assert.equal(validarPedidoCadastro(pedido()).email, 'ana@exemplo.test');
    assert.equal(codigo(() => validarPedidoCadastro(pedido({ aceiteTermos: false }))), 'DADOS_INVALIDOS');
    assert.equal(codigo(() => validarPedidoCadastro(pedido({ aceitePrivacidade: undefined }))), 'DADOS_INVALIDOS');
    assert.equal(codigo(() => validarPedidoCadastro(pedido({ termosVersao: '2020-01-01' }))), 'DADOS_INVALIDOS');
    assert.equal(codigo(() => validarPedidoCadastro(pedido({ privacidadeVersao: '2026-10-13-minuta' }))), 'DADOS_INVALIDOS', 'o texto anterior não autoriza um novo aceite da versão atual');
    assert.equal(codigo(() => validarPedidoCadastro(pedido({ privacidadeVersao: '2026-10-15-minuta' }))), 'DADOS_INVALIDOS', 'a revisão anterior também exige novo aceite');
    assert.equal(codigo(() => validarPedidoCadastro(pedido({ privacidadeVersao: '2026-10-15-minuta2' }))), 'DADOS_INVALIDOS', 'a revisão da retenção exige aceite do texto atualizado');
    assert.equal(codigo(() => validarPedidoCadastro(pedido({ privacidadeVersao: '2026-10-15-minuta4' }))), 'DADOS_INVALIDOS', 'a troca do canal de contato exige aceite do texto atualizado');
    assert.equal(codigo(() => validarPedidoCadastro(pedido({ termosVersao: '2026-10-13-minuta' }))), 'DADOS_INVALIDOS', 'termos anteriores ao canal único também exigem novo aceite');
    assert.equal(codigo(() => validarPedidoCadastro(pedido({ termosVersao: '2026-10-20-minuta' }))), 'DADOS_INVALIDOS', 'termos publicados em 20/10 não cobrem o DPA incorporado na v2');
    assert.equal(codigo(() => validarPedidoCadastro(pedido({ privacidadeVersao: '2026-10-20-minuta5' }))), 'DADOS_INVALIDOS', 'o aviso publicado em 20/10 exige aceite do texto v2');
    assert.equal(codigo(() => validarPedidoCadastro(pedido({ privacidadeVersao: '2026-10-21-minuta5a' }))), 'DADOS_INVALIDOS', 'o aviso publicado em 21/10 (#199, convites com IA) exige aceite do texto definitivo');
    assert.equal(codigo(() => validarPedidoCadastro(pedido({ termosVersao: '2026-10-22-minuta', privacidadeVersao: '2026-10-22-minuta6' }))), 'DADOS_INVALIDOS', 'a minuta v2 (nunca publicada em production) não vale');
    for (const [termosVersao, privacidadeVersao] of [['2026-10-21-minuta', '2026-10-22-minuta6'], [versaoVigente('TERMOS_USO').versao, '2026-10-21-minuta6']])
        assert.equal(codigo(() => validarPedidoCadastro(pedido({ termosVersao, privacidadeVersao }))), 'DADOS_INVALIDOS', 'a primeira candidata v2 (21/10, nunca publicada) não vale');
    assert.equal(codigo(() => validarPedidoCadastro(pedido({ privacidadeVersao: versaoVigente('DPA').versao }))), 'DADOS_INVALIDOS', 'a versão do DPA não substitui a da privacidade');
    assert.equal(codigo(() => validarPedidoCadastro(pedido({ senha: 'curta', confirmacao: 'curta' }))), 'SENHA_INVALIDA');
    assert.equal(codigo(() => validarPedidoCadastro(pedido({ confirmacao: 'outra-senha-1' }))), 'SENHA_INVALIDA');
    assert.equal(codigo(() => validarPedidoCadastro(pedido({ extra: 1 }))), 'DADOS_INVALIDOS', 'campos estranhos recusados');
});

test('mensagens: token só no fragmento do link; conta existente não recebe link de confirmação', () => {
    const token = 'A'.repeat(43);
    const link = linkConfirmacao(token, 'https://manager.exemplo.test');
    assert.equal(link, `https://manager.exemplo.test/cadastro/confirmar#t=${token}`);
    const m = mensagemConfirmacao('ana@exemplo.test', link);
    assert.ok(m.texto.includes(link) && m.html.includes(link));
    const existente = mensagemContaExistente('ana@exemplo.test', 'https://manager.exemplo.test');
    assert.doesNotMatch(existente.texto + existente.html, /#t=|cadastro\/confirmar/);
});

test('rotas do cadastro: sempre permitidas pelo paywall; pedido responde 202 igual com after(); confirmação abre sessão; empresa usa a guarda', () => {
    assert.equal(rotaSemprePermitida('/api/cadastro/empresa'), true);
    const pedidoRota = readFileSync('app/api/cadastro/route.ts', 'utf8');
    assert.match(pedidoRota, /after\(async \(\) =>/);
    assert.match(pedidoRota, /responder\(\{ ok: true, data: \{ mensagem: MENSAGEM_PEDIDO_CADASTRO \} \}, 202\)/);
    assert.match(readFileSync('app/api/cadastro/confirmar/route.ts', 'utf8'), /verificarOrigem\(request\)/);
    const empresa = readFileSync('app/api/cadastro/empresa/route.ts', 'utf8');
    assert.match(empresa, /exigirApiAdminCrmDisponivel\(request\)/);
    assert.match(empresa, /MENSAGEM_CNPJ_EXISTENTE/);
    const servico = readFileSync('lib/cadastro/publico.ts', 'utf8');
    assert.doesNotMatch(servico, /plataforma_desenvolvedores|REPRESENTANTE_AUTORIZADO'\)\s*,\s*\$|papel\s*=\s*'REPRESENTANTE_AUTORIZADO'\s+WHERE id/, 'cadastro nunca concede plataforma');
    assert.match(servico, /inserirIdentidadeNeutra\(tx, p\.email/);
});

test('E2: cadastro público recusa (503) enquanto houver bloqueio de agenda antigo sem empresa; falha de leitura também recusa', async () => {
    const consultas: string[] = [];
    const tx = (n: unknown) => ({ query: async (sql: string) => { consultas.push(sql); return { rows: n === undefined ? [] : [{ n }], rowCount: 1 }; } });
    const erro = async (p: Promise<unknown>) => { try { await p; return 'OK'; } catch (e) { return `${(e as { code?: string }).code}:${(e as { httpStatus?: number; status?: number }).httpStatus ?? (e as { status?: number }).status}`; } };
    assert.equal(await erro(exigirAgendaSemBloqueioGlobal(tx(0) as never)), 'OK');
    assert.equal(await erro(exigirAgendaSemBloqueioGlobal(tx(2) as never)), 'CADASTRO_INDISPONIVEL:503');
    assert.equal(await erro(exigirAgendaSemBloqueioGlobal(tx(undefined) as never)), 'CADASTRO_INDISPONIVEL:503', 'sem resposta: fechado');
    assert.match(consultas[0], /empresa_id IS NULL AND ativo AND data >= current_date/);
    const fonte = readFileSync(new URL('./publico.ts', import.meta.url), 'utf8');
    assert.match(fonte, /await exigirAgendaSemBloqueioGlobal\(tx\);\s+if \(!await consumirLimite\(tx, 'IDENTIFICADOR', sessao\.usuario_id, REGRA_EMPRESA\)\)/, 'dentro do cadastro da empresa, antes de criá-la');
});

test('guarda dos clientes do buffet (17/11): prazos, campanhas, criança e anonimização no DPA e no Aviso, sem prometer automatismo inexistente', () => {
    const dpa = textoCanonico(DOCUMENTOS.DPA), aviso = textoCanonico(DOCUMENTOS.PRIVACIDADE), termos = textoCanonico(DOCUMENTOS.TERMOS_USO);
    for (const titulo of ['Guarda dos dados dos clientes do Contratante', 'Campanhas, fidelidade e dados de crianças', 'Fim dos prazos: anonimização'])
        assert.ok(DOCUMENTOS.DPA.secoes.some((s) => s.titulo === titulo), `DPA: seção ${titulo}`);
    assert.ok(DOCUMENTOS.PRIVACIDADE.secoes.some((s) => s.titulo === 'Guarda dos dados dos clientes do buffet e campanhas'));
    for (const trecho of ['5 anos contados da data da festa ou do último pagamento', 'até 5 anos sem festa nem contato', '2 anos sem contato', 'Só com autorização do responsável', 'não renovam os prazos'])
        assert.ok(dpa.includes(trecho), `DPA: ${trecho}`);
    for (const trecho of ['autorização de mensagens confirmada', 'como deixar de receber', 'não seguem para quem pediu para sair'])
        assert.ok(dpa.includes(trecho) && aviso.includes(trecho), `DPA e Aviso: ${trecho}`);
    // Sem automatismo inexistente: a anonimização é por procedimento enquanto não houver rotina. O lembrete de aniversário:
    // desde o Aviso 2026-12-13 (fidelidade 3b) a autorização é registrada, mas o Aviso não promete envio (teste do 2026-12-13).
    assert.ok(dpa.includes('Enquanto a anonimização automática não estiver em operação, a Demerzel Labs aplica estes prazos por procedimento operacional'));
    assert.ok(dpa.includes('ele não oferece lembrete de aniversário') && aviso.includes('o contratante pessoa física pode autorizar o lembrete dos próximos aniversários'));
    assert.ok(dpa.includes('ciclo máximo de 90 dias; se houver restauração, a eliminação é reaplicada'));
    // Astra r1: saída sem garantia por telefone/e-mail antes de existir; prazo por finalidade; exceção restrita; nunca depois do vencimento.
    assert.ok(dpa.includes('O envio de campanhas pelo sistema só será ligado quando o pedido de saída for conferido também pelo telefone e pelo e-mail'));
    assert.ok(!dpa.includes('para que um novo cadastro ou uma importação não volte a chamar a pessoa'));
    assert.ok(dpa.includes('Cada prazo vale para a sua finalidade') && aviso.includes('Cada prazo vale para a sua finalidade'));
    assert.ok(dpa.includes('preserva só os registros necessários à cobrança ou à disputa'));
    assert.ok(dpa.includes('até 30 dias antes do vencimento, nunca depois, salvo na primeira aplicação'));
    assert.ok(dpa.includes('um único aviso alcança os dados já vencidos e os que vencem no mês do aviso e no seguinte; cada um é eliminado no primeiro dia do mês do seu vencimento ou 30 dias depois do aviso, o que for mais tarde'), 'Astra r2/r3: regra da primeira aplicação explícita no DPA');
    // Astra r1 P2: o Aviso dá ao titular os três critérios.
    for (const trecho of ['ou do cancelamento, se a festa foi cancelada', 'Só renova esses prazos o contato que parte da pessoa', 'enquanto o buffet for assinante do iA.Fest'])
        assert.ok(aviso.includes(trecho), `Aviso: ${trecho}`);
    assert.ok(termos.includes('“Guarda dos dados dos clientes do Contratante” e “Fim dos prazos: anonimização”'), 'Termos remetem às seções do DPA');
    for (const titulo of ['Guarda dos dados dos clientes do Contratante', 'Fim dos prazos: anonimização'])
        assert.ok(DOCUMENTOS.DPA.secoes.some((s) => s.titulo === titulo), `remissão dos Termos aponta para seção existente: ${titulo}`);
});

test('guarda dos clientes (Astra r3): primeira aplicação e ciclo normal — aviso mínimo de 30 dias e antecipação máxima de 30 dias', () => {
    const DIA = 86_400_000;
    const utc = (a: number, m: number, d: number) => Date.UTC(a, m - 1, d);
    const primeiroDoMes = (t: number) => { const x = new Date(t); return Date.UTC(x.getUTCFullYear(), x.getUTCMonth(), 1); };
    const somaMeses = (t: number, n: number) => { const x = new Date(t); return Date.UTC(x.getUTCFullYear(), x.getUTCMonth() + n, 1); };
    // Regra do DPA (“Fim dos prazos: anonimização”) e do calendário (seção 2, itens 8.3 e 8.6).
    const execucaoTransicao = (d: number, venc: number) => Math.max(primeiroDoMes(venc), d + 30 * DIA);
    const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
    // Casos do parecer.
    assert.equal(iso(execucaoTransicao(utc(2027, 4, 1), utc(2027, 4, 15))), '2027-05-01');
    assert.equal(iso(execucaoTransicao(utc(2027, 4, 1), utc(2027, 5, 15))), '2027-05-01');
    assert.equal(iso(execucaoTransicao(utc(2027, 7, 1), utc(2027, 8, 31))), '2027-08-01');
    assert.equal(iso(execucaoTransicao(utc(2027, 2, 1), utc(2027, 3, 1))), '2027-03-03');
    // Varredura: todo D (dia 1º de 2027–2028) e todo vencimento até o fim do mês D+1.
    for (let m = 0; m < 24; m++) {
        const d = Date.UTC(2027, m, 1);
        for (let venc = d - 400 * DIA; venc < somaMeses(d, 2); venc += DIA) {
            const exec = execucaoTransicao(d, venc);
            assert.ok(exec - d >= 30 * DIA, `aviso mínimo: D=${iso(d)} venc=${iso(venc)}`);
            assert.ok(venc - exec <= 30 * DIA, `antecipação máxima: D=${iso(d)} venc=${iso(venc)}`);
            if (exec > venc) assert.ok(venc < d + 30 * DIA && exec === d + 30 * DIA, `atraso só na exceção do DPA: D=${iso(d)} venc=${iso(venc)}`);
        }
        // Ciclo normal: aviso em D para o mês D+2, execução no 1º de D+2.
        for (let venc = somaMeses(d, 2); venc < somaMeses(d, 3); venc += DIA) {
            const exec = somaMeses(d, 2);
            assert.ok(exec - d >= 30 * DIA && venc - exec <= 30 * DIA && exec <= venc, `ciclo normal: D=${iso(d)} venc=${iso(venc)}`);
        }
    }
});

test('manifesto versão → hash (R-5): conteúdo novo exige versão nova, DPA novo exige Termos novos e o histórico publicado fica guardado', () => {
    const pasta = 'lib/cadastro/textos-legais';
    const manifesto = (JSON.parse(readFileSync(`${pasta}/manifesto.json`, 'utf8')) as { versoes: EntradaManifesto[] }).versoes;
    const ler = (arquivo: string) => { try { return readFileSync(`${pasta}/${arquivo}`, 'utf8'); } catch { return null; } };
    assert.deepEqual(conferirManifesto(DOCUMENTOS, manifesto, ler), []);
    for (const [documento, versao] of [['TERMOS_USO', '2026-10-20-minuta'], ['PRIVACIDADE', '2026-10-21-minuta5a']])
        assert.ok(manifesto.some((e) => e.documento === documento && e.versao === versao), `versão publicada em production guardada: ${documento}@${versao}`);
    for (const [documento, versao] of [['TERMOS_USO', '2026-11-15-termos'], ['PRIVACIDADE', '2026-11-15-privacidade'], ['DPA', '2026-11-15-dpa'], ['TERMOS_USO', '2026-11-17-termos'],
        ['PRIVACIDADE', '2026-11-17-privacidade'], ['DPA', '2026-11-17-dpa'], ['TERMOS_USO', '2026-11-25-termos'], ['TERMOS_USO', '2026-12-01-termos']])
        assert.ok(manifesto.some((e) => e.documento === documento && e.versao === versao), `versão publicada em staging guardada: ${documento}@${versao}`);
    // Controle negativo 1: obrigação do DPA alterada mantendo a versão (a mutação da revisão do Astra de 03/11).
    const trocar = (d: TextoLegal, de: string, para: string) => ({ ...d, secoes: d.secoes.map((s) => ({ ...s, paragrafos: s.paragrafos.map((p) => p.replace(de, para)) })) });
    const dpaMutado = trocar(DOCUMENTOS.DPA, 'avisará o Contratante', 'avisará prontamente o Contratante');
    assert.notEqual(hashDocumento(dpaMutado), hashDocumento(DOCUMENTOS.DPA), 'a mutação muda o texto');
    assert.ok(conferirManifesto({ ...DOCUMENTOS, DPA: dpaMutado }, manifesto, ler).some((e) => e.startsWith(`DPA@${DOCUMENTOS.DPA.versao}: conteúdo mudou sem nova versão`)));
    // Controle negativo 2: o mesmo DPA mutado com versão nova registrada, sem nova versão dos Termos.
    const dpaNovo = { ...dpaMutado, versao: '2099-01-01-dpa' };
    const comDpaNovo = [...manifesto, { documento: 'DPA' as const, versao: dpaNovo.versao, sha256: hashDocumento(dpaNovo), arquivo: 'novo.txt' }];
    const lerNovo = (arquivo: string) => arquivo === 'novo.txt' ? textoCanonico(dpaNovo) : ler(arquivo);
    assert.deepEqual(conferirManifesto({ ...DOCUMENTOS, DPA: dpaNovo }, comDpaNovo, lerNovo), [`TERMOS_USO@${DOCUMENTOS.TERMOS_USO.versao}: o DPA mudou sem nova versão dos Termos`]);
    // Controle negativo 3: Termos alterados mantendo a versão; 4: versão repetida; 5: texto guardado adulterado.
    assert.ok(conferirManifesto({ ...DOCUMENTOS, TERMOS_USO: trocar(DOCUMENTOS.TERMOS_USO, 'sem multa', 'sem multa nem aviso') }, manifesto, ler)
        .some((e) => e.startsWith(`TERMOS_USO@${DOCUMENTOS.TERMOS_USO.versao}: conteúdo mudou sem nova versão`)));
    assert.ok(conferirManifesto(DOCUMENTOS, [...manifesto, manifesto[0]], ler).some((e) => e.endsWith('versão repetida no manifesto')));
    assert.ok(conferirManifesto(DOCUMENTOS, manifesto, (a) => (ler(a) ?? '') + ' ').every((e) => /não corresponde ao hash|diverge do publicado/.test(e)));
    assert.match(readFileSync('.gitattributes', 'utf8'), /^lib\/cadastro\/textos-legais\/\*\.txt -text$/m, 'checkout sem CRLF nos textos canônicos');
});

test('Termos: devolução por Pix volta à conta de origem, como no estorno do código', () => {
    const termos = textoCanonico(DOCUMENTOS.TERMOS_USO);
    assert.match(termos, /no cartão de crédito ou no Pix, o valor volta ao cartão ou à conta que fez o pagamento/);
    assert.match(termos, /no boleto, ou se o estorno pelo meio original não for possível, pediremos os dados bancários da empresa/);
    assert.doesNotMatch(termos, /para Pix ou boleto, pediremos os dados bancários/);
    const codigo = readFileSync('lib/assinatura/devolucao.ts', 'utf8');
    assert.match(codigo, /FORMAS_ESTORNO_API = new Set\(\['PIX', 'CREDIT_CARD'\]\)/, 'texto depende de Pix e cartão terem estorno pela API');
});

test('R-5 r5.2: a Gupshup deixou de ser usada (decisão de Felipe, só Meta) e não aparece em nenhum texto legal', () => {
    for (const d of Object.values(DOCUMENTOS))
        assert.doesNotMatch(textoCanonico(d), /Gupshup/i, d.documento);
    const meta = DOCUMENTOS.PRIVACIDADE.secoes.find((s) => s.id === 'prestadores')?.tabela?.linhas.find((l) => l[0] === 'Meta/WhatsApp');
    assert.match(meta?.[2] ?? '', /códigos de verificação/, 'os códigos de verificação passam a sair só pela Meta');
});

test('Termos 25/11 (r2): tarifas da Meta na conta do WhatsApp Business do Contratante (número próprio), contagem por empresa, teto de no máximo 1.000 com aviso em 80%, número da Demerzel Labs fora (mantido nos Termos 2026-12-01 e 2026-12-02)', () => {
    const t = textoCanonico(DOCUMENTOS.TERMOS_USO);
    assert.equal(DOCUMENTOS.TERMOS_USO.versao, '2026-12-10-termos');
    assert.equal(DOCUMENTOS.DPA.versao, '2026-12-10-dpa');
    assert.ok(!t.includes('estão incluídas no plano'), 'não promete mais tarifas da Meta incluídas no plano');
    for (const trecho of [
        'sem cobrança adicional da Demerzel Labs',
        'eventuais tarifas da Meta são cobradas pela Meta diretamente nessa conta',
        'a Demerzel Labs não paga nem repassa essas tarifas',
        'Quando o atendimento usa um número do próprio Contratante, conectado à conta do WhatsApp Business dele',
        'por empresa e por mês do calendário de São Paulo',
        'mesmo que depois falhem ou sejam canceladas e mesmo que o número mude no mês',
        'mensagens enviadas pelo número fora do sistema não entram nessa contagem',
        'limite mensal, de no máximo 1.000 mensagens, com aviso no painel a partir de 80% desse limite (800, no limite de 1.000)',
        'a partir daí só a equipe responde, as mensagens dela continuam contando',
        'Se a contagem não puder ser feita, as respostas automáticas também param',
        'as mensagens da equipe não entram na contagem nem geram aviso no painel',
        'que não falharam nem foram canceladas',
        'Quando o atendimento usa um número fornecido pela Demerzel Labs, as tarifas da Meta desse número ficam com a Demerzel Labs',
        'A faixa sem tarifa e os valores são definidos pela Meta e podem mudar.',
        'Os códigos de verificação enviados pela Demerzel Labs não são cobrados do Contratante.',
        'Quaisquer franquias ou pacotes futuros serão informados na página de planos antes da contratação.',
    ]) assert.ok(t.includes(trecho), trecho);
});

test('textos 2026-12-02: transcrição das mensagens de voz do atendimento (D-TA-1 áudio inteiro, D-TA-2 aviso na conversa, D-TA-3 saúde dita)', () => {
    const privacidade = textoCanonico(DOCUMENTOS.PRIVACIDADE), termos = textoCanonico(DOCUMENTOS.TERMOS_USO), dpa = textoCanonico(DOCUMENTOS.DPA);
    for (const trecho of [
        'Quando a empresa cliente usa o assistente com inteligência artificial, mensagens de voz curtas enviadas pelo cliente podem ser convertidas em texto, como descrito na seção seguinte.',
        'a mensagem de voz gravada pelo cliente no próprio WhatsApp (formato Ogg/Opus), com até 60 segundos e até 1 MiB (cerca de 1 megabyte), pode ser encaminhada ao provedor de transcrição indicado na relação de prestadores',
        'O arquivo de áudio é usado só para essa conversão e não é guardado pelo iA.Fest',
        'O áudio é enviado inteiro: os filtros de dados pessoais e a regra de termos de saúde descritos acima se aplicam ao texto depois de transcrito, e não ao áudio.',
        'inclusive dados pessoais ou de saúde e vozes de outras pessoas, chegam ao provedor de transcrição',
        'Em regra, a resposta automática a uma mensagem de voz traz um aviso de que o áudio foi transcrito automaticamente, enquanto esse aviso ainda não tiver sido enviado naquela conversa; por isso o aviso pode aparecer mais de uma vez.',
        'O aviso pode não acompanhar a resposta quando não couber na mensagem ou quando a transcrição for desligada antes do envio; nesses casos, o aviso pode aparecer em uma resposta automática posterior a outra mensagem de voz.',
        'Mensagens de voz mais longas ou maiores, em outro formato, ou de empresa sem o assistente ligado não são enviadas ao provedor e passam para a equipe da empresa.',
        'OpenAI para a geração de convites com IA, para o assistente do atendimento pelo WhatsApp, para a transcrição de mensagens de voz desse atendimento e para a leitura de contratos na importação por IA; e ViaCEP',
        'podem ser enviados textos, mensagens de voz, documentos, imagens e dados da festa',
    ]) assert.ok(privacidade.includes(trecho), trecho);
    assert.doesNotMatch(privacidade, /Mensagens com termos de saúde não são enviadas ao modelo:/, 'D-TA-3: o áudio com saúde vai ao provedor de transcrição');
    // r2 (Astra r1, P2-3 e P2-4): o texto não promete envio nem aviso que o sistema pode não fazer.
    assert.doesNotMatch(privacidade, /é encaminhada ao provedor de transcrição|a resposta leva um aviso/);
    // r3 (Astra r2, P2): duas respostas seguidas sem espaço para o aviso também saem sem ele; o texto não promete a seguinte.
    assert.doesNotMatch(privacidade, /segue na próxima resposta automática/);
    // Os dois limites do texto são os do código e são inclusivos (recusa só acima de 60 s e acima de 1 MiB; só Ogg/Opus tem a duração medida).
    const transcricao = readFileSync('lib/inteligencia/modelos/transcricao.ts', 'utf8');
    for (const trecho of ['export const SEGUNDOS_MAXIMOS_AUDIO = 60;', 'export const BYTES_MAXIMOS_AUDIO = 1024 * 1024;', 'audio.bytes.byteLength > BYTES_MAXIMOS_AUDIO) return { ok: false, causa: "GRANDE_DEMAIS" }',
        'if (medida > SEGUNDOS_MAXIMOS_AUDIO) return { ok: false, causa: "LONGO_DEMAIS" }', 'if (medida === null) return { ok: false, causa: "SEM_DURACAO" }'])
        assert.ok(transcricao.includes(trecho), trecho);
    const linha = (d: TextoLegal, secao: string) => d.secoes.find((x) => x.id === secao)?.tabela?.linhas.find((l) => l[0] === 'OpenAI') ?? [];
    const prestador = linha(DOCUMENTOS.PRIVACIDADE, 'prestadores');
    assert.equal(prestador[2], 'Geração de convites com IA, assistente do atendimento pelo WhatsApp, transcrição de mensagens de voz e importação de contratos');
    assert.ok(prestador[3]?.includes('; mensagens de voz de até 60 segundos, sem filtros, para transcrição;'));
    assert.ok(prestador[4]?.endsWith('não prometemos retenção zero. A transcrição só ocorre quando a empresa liga o assistente; o iA.Fest não guarda o áudio'));
    const transferencia = DOCUMENTOS.PRIVACIDADE.secoes.flatMap((x) => x.tabela?.linhas ?? []).filter((l) => l[0] === 'OpenAI' && l[1] === 'Estados Unidos');
    assert.equal(transferencia.length, 1);
    assert.ok(transferencia[0][2].includes('; mensagens de voz do atendimento, sem filtros;'));
    assert.equal(transferencia[0][3], 'Geração de convites com IA, assistente do atendimento pelo WhatsApp, transcrição de mensagens de voz, importação de contratos e leitura do modelo de contrato e da tabela de preços');
    assert.match(transferencia[0][4], /mecanismo do art. 33 da LGPD ainda não demonstrado/, 'mecanismo sem mudança');
    const sub = DOCUMENTOS.DPA.secoes.flatMap((x) => x.tabela?.linhas ?? []).find((l) => l[0] === 'OpenAI');
    assert.deepEqual(sub?.slice(2), ['Geração de convites com inteligência artificial, assistente do atendimento pelo WhatsApp, transcrição de mensagens de voz do atendimento e leitura de contratos na importação por IA, leitura do modelo de contrato e da tabela de preços',
        'Dados selecionados da festa e, com confirmação a cada geração, fotografia e imagens da galeria; mensagens da conversa, com filtros; mensagens de voz de até 60 segundos, sem filtros; contratos enviados na importação e o modelo de contrato e a tabela de preços do Contratante, sem filtros',
        // Revisão r3 (Astra P2, Fable P3): a leitura do modelo e da tabela de preços não depende da liberação da importação.
        'Ativo para convites com IA e para o atendimento, inclusive a transcrição de voz, quando o Contratante liga o assistente, para a importação de contratos, quando liberada ao Contratante, e para a leitura do modelo de contrato e da tabela de preços sempre que o envio a provedor externo estiver ligado, inclusive sem a importação liberada']);
    assert.ok(DOCUMENTOS.DPA.secoes.find((x) => x.id === 'instrucoes')?.paragrafos.includes('Ao ligar o assistente do atendimento pelo WhatsApp, o Contratante instrui a Demerzel Labs a encaminhar ao suboperador de transcrição as mensagens de voz recebidas de seus clientes, para conversão em texto. Cabe ao Contratante, como controlador, informar seus clientes sobre esse tratamento e definir a base legal aplicável, inclusive quando a gravação contiver dados sensíveis ou de crianças.'));
    assert.ok(termos.includes('um teto mensal de processamento. A transcrição de mensagens de voz faz parte desse atendimento e conta no mesmo teto. Quando um limite'));
    // Nenhuma afirmação nova sobre a OpenAI. r3 (Astra r2, P3): só as afirmações protegidas (treinamento, retenção e
    // local) vinculadas ao prestador entram na comparação: as linhas da tabela cuja primeira célula é "OpenAI" e, no texto
    // corrido, as frases que nomeiam a OpenAI ou o provedor/suboperador de transcrição. Cada uma é partida em cláusulas
    // (células, frases e partes separadas por ponto e vírgula) e as que falam de treinamento, retenção ou local têm de ser
    // as MESMAS, palavra por palavra, das versões anteriores. Outras cláusulas do documento (por exemplo o título "Cookies e
    // armazenamento no navegador") ficam fora.
    const anterior = (arquivo: string) => readFileSync(`lib/cadastro/textos-legais/${arquivo}`, "utf8");
    const pares = [[privacidade, anterior("PRIVACIDADE-2026-11-17-privacidade.txt")], [termos, anterior("TERMOS_USO-2026-12-01-termos.txt")], [dpa, anterior("DPA-2026-11-17-dpa.txt")]];
    // Merge de staging (01/12/2026): os Termos 2026-12-02 são os 2026-12-01 do Fundador mais só a frase do áudio, com a
    // versão e o DPA incorporado novos.
    const fundador = anterior("TERMOS_USO-2026-12-01-termos.txt");
    const frase = 'um teto mensal de processamento. A transcrição de mensagens de voz faz parte desse atendimento e conta no mesmo teto. Quando um limite';
    assert.equal(fundador.split('um teto mensal de processamento. Quando um limite').length, 2);
    assert.equal(fundador.replace('Versão 2026-12-01-termos', 'Versão 2026-12-10-termos')
        .replace('um teto mensal de processamento. Quando um limite', () => frase)
        .replace('2026-11-17-dpa, impressão digital 3b78ffa320658f58ec8277f9385a42908cfeb8618632a00a50a4da9e4e6f5fde', () => `${DOCUMENTOS.DPA.versao}, impressão digital ${hashDocumento(DOCUMENTOS.DPA)}`), termos);
    const PRESTADOR = /OpenAI|provedor de transcrição|suboperador de transcrição/;
    const PROTEGIDA = /trein|retenç|retid|mantid[oa]s? temporariamente|monitoramento de abuso|resid[eê]ncia|Estados Unidos/i;
    const partes = (s: string) => s.split(/ \| |(?<=[.;:])\s+/).map((c) => c.trim().replace(/[.;:]$/, '')).filter(Boolean);
    const afirmacoesOpenAi = (t: string) => t.split('\n').flatMap((linha) => linha.startsWith('OpenAI | ')
        ? partes(linha)
        : partes(linha).filter((frase) => PRESTADOR.test(frase))).filter((c) => PROTEGIDA.test(c)).sort();
    for (const [texto, antigo] of pares) assert.deepEqual(afirmacoesOpenAi(texto), afirmacoesOpenAi(antigo));
    // O filtro seleciona de fato as afirmações (filtro vazio reprova): a do treinamento e a da retenção estão no Aviso, e o
    // local da OpenAI no Aviso e no DPA.
    const doAviso = afirmacoesOpenAi(pares[0][1]);
    assert.ok(doAviso.some((c) => c.startsWith('A OpenAI informa que dados enviados à API não são usados para treinar modelos por padrão')), 'treinamento');
    assert.ok(doAviso.includes('não prometemos retenção zero'), 'retenção');
    for (const antigo of [pares[0][1], pares[2][1]]) assert.ok(afirmacoesOpenAi(antigo).includes('OpenAI OpCo, LLC (Estados Unidos)'), 'local');
    // Controle negativo: a inversão de sentido sobre o treinamento reprova.
    const invertido = privacidade.replace('dados enviados à API não são usados para treinar', 'dados enviados à API são usados para treinar');
    assert.notEqual(invertido, privacidade);
    assert.notDeepEqual(afirmacoesOpenAi(invertido), afirmacoesOpenAi(pares[0][1]));
    // Controle: editar um título sem relação com a OpenAI não muda a comparação.
    const titulo = privacidade.replace('Cookies e armazenamento no navegador', 'Cookies e dados guardados no navegador');
    assert.notEqual(titulo, privacidade);
    assert.deepEqual(afirmacoesOpenAi(titulo), afirmacoesOpenAi(pares[0][1]));
});

test('Termos 01/12 (decisão de Felipe): Fundador com 20% do 13º mês em diante sem interrupção; interrupção definida; recontratação paga o preço do plano; DPA inalterado (mantido nos Termos 2026-12-02)', () => {
    // Os Termos 2026-12-01 (Fundador, com o DPA 2026-11-17) ficam guardados; os 2026-12-02 (áudio) mantêm a cláusula.
    const guardado = readFileSync('lib/cadastro/textos-legais/TERMOS_USO-2026-12-01-termos.txt', 'utf8');
    const manifesto = (JSON.parse(readFileSync('lib/cadastro/textos-legais/manifesto.json', 'utf8')) as { versoes: EntradaManifesto[] }).versoes;
    assert.equal(manifesto.find((e) => e.documento === 'TERMOS_USO' && e.versao === '2026-12-01-termos')?.dpa?.versao, '2026-11-17-dpa');
    assert.equal(DOCUMENTOS.TERMOS_USO.versao, '2026-12-10-termos');
    for (const t of [guardado, textoCanonico(DOCUMENTOS.TERMOS_USO)]) {
        assert.ok(!t.includes('a assinatura segue pelo preço vigente do plano'), 'não diz mais que volta ao preço cheio');
        for (const trecho of [
            'A condição Fundador dá 40% de desconto pelo prazo informado na oferta, de 12 meses.',
            'a assinatura segue com 20% de desconto sobre o preço vigente do plano enquanto continuar ativa, sem interrupção',
            'com aviso de pelo menos 30 dias enviado ao e-mail do responsável cadastrado',
            'Interrupção é o encerramento da assinatura, por cancelamento ou por falta de pagamento',
            'o atraso pago antes do encerramento não é interrupção, nem a formalização de CPF para CNPJ descrita acima',
            'Quem contratar de novo depois de uma interrupção mantém os 40% até o fim dos 12 meses originais e, depois, paga o preço vigente do plano;',
            'no ciclo anual, essa nova contratação sai pelo preço vigente do plano, sem o desconto Fundador',
            'O desconto Fundador não é cobrado de volta em nenhuma hipótese, inclusive em cancelamento.',
        ]) assert.ok(t.includes(trecho), trecho);
    }
});

test('Aviso de privacidade 2026-12-07 (D-AFP-1, 07/12): descreve a área da família antes de ligar a chave em production', () => {
    const p = DOCUMENTOS.PRIVACIDADE;
    assert.equal(p.versao, '2026-12-27-privacidade');
    const titulos = p.secoes.map((s) => s.titulo);
    const area = p.secoes.find((s) => s.id === 'area-familia');
    assert.ok(area, 'seção própria com âncora');
    assert.equal(area.titulo, 'Área da família');
    assert.equal(titulos.indexOf('Área da família') + 1, titulos.indexOf('Guarda dos dados dos clientes do buffet e campanhas'), 'logo antes da guarda, que ela cita como seção seguinte');
    const texto = area.paragrafos.join('\n');
    for (const trecho of [
        'O buffet é o controlador desses dados e a Demerzel Labs atua como operadora.',
        'a criança aparece pelo primeiro nome e pela idade, sem a data de nascimento, e não exibimos CPF nem o telefone completo',
        'com os dados completos que constam deles',
        'O contrato, o resumo da contratação e os comprovantes que podem ser abertos na área',
        'código de uso único, válido por 10 minutos',
        'enviado por mensagem de WhatsApp ao número que consta do cadastro, pela Meta/WhatsApp',
        'sem endereço IP',
        'até 280 caracteres',
        'O aviso não registra o pagamento: quem confere é a equipe do buffet.',
        'a área de cada festa fecha 30 dias depois dela',
        'o segundo responsável só informa o CPF se ele tiver sido cadastrado',
        'nunca o IP',
        'de todos os seus aparelhos',
    ]) assert.ok(texto.includes(trecho), trecho);
    const linhas = p.secoes.flatMap((s) => s.tabela?.linhas ?? []);
    const cookie = linhas.find((l) => l[0] === '__Secure-kmaf-<código do buffet>');
    assert.ok(cookie, 'cookie da sessão da família na tabela');
    assert.match(cookie.join(' | '), /cookie de sessão do navegador, com acesso válido por no máximo 12 horas; com “lembrar”, até 30 dias/);
    assert.ok(linhas.some((l) => l[0].startsWith('Área da família (') && l[1].includes('30 dias depois da festa')), 'linha na tabela de retenção');
    assert.ok(textoCanonico(p).includes('Na área da família, usamos o cookie __Secure-kmaf-<código do buffet>'), 'parágrafo dos cookies cita o cookie');
    assert.ok(DOCUMENTOS_COM_ACEITE.includes('PRIVACIDADE'), 'mudança exige nova ciência/aceite');
});

test('textos 2026-12-10 (A3 do plano A): importação de contratos por IA descrita como recurso, com envio, prazos e pedidos', () => {
    const privacidade = textoCanonico(DOCUMENTOS.PRIVACIDADE), dpa = textoCanonico(DOCUMENTOS.DPA), termos = textoCanonico(DOCUMENTOS.TERMOS_USO);
    assert.doesNotMatch(privacidade, /importação de documentos por IA não está disponível/, 'a frase de indisponibilidade saiu');
    assert.doesNotMatch(privacidade, /a importação de documentos por IA são anunciados como recursos futuros/, 'a importação saiu dos recursos futuros');
    for (const trecho of [
        'Quando o arquivo tem texto, o texto extraído do arquivo, até o limite de tamanho do sistema, é enviado à OpenAI, junto com as cláusulas do modelo de contrato da própria empresa, se houver; quando é imagem, a imagem inteira é enviada.',
        // Revisão r3 (Astra P2): sem envio externo, só o PDF com texto é lido por regras; a imagem fica manual.
        'Enquanto o envio a provedor externo estiver desligado, nada é enviado: o PDF com texto é lido só por regras dentro do sistema, e a imagem fica para preenchimento manual.',
        'Esse envio não passa por filtros e inclui os dados pessoais que estiverem no documento',
        'PDFs sem texto, como os digitalizados, não são enviados e ficam para preenchimento manual.',
        'o arquivo e a leitura ficam guardados para a revisão, e nada entra no cadastro da festa sem a revisão de uma pessoa da empresa',
        'fica apenas um registro sem conteúdo do documento (datas, tamanho, impressão digital do arquivo e quem enviou)',
        'Se a importação não for concluída, o arquivo, a leitura e os dados em revisão são eliminados depois de 30 dias sem atividade.',
        // Decisão de Felipe depois da r3: a leitura revisada e os trechos da concluída saem em 30 dias (migration 158);
        // o PDF fica com o contrato. Sem festa vinculada, a guarda conta da conclusão (Astra r3 P2).
        'Se for concluída, a leitura revisada e os trechos usados na revisão também são eliminados depois de 30 dias sem atividade, e o arquivo original fica guardado com o registro da importação e com o contrato da festa, seguindo a guarda dos contratos; quando nenhuma festa chegar a ser vinculada, essa guarda conta da conclusão da importação.',
        'A empresa cliente pode pedir a eliminação antecipada pelo canal oficial; os clientes dela devem dirigir seus pedidos à própria empresa, que os encaminha.',
        'A leitura do modelo de contrato e a da tabela de preços da empresa, usadas para configurar o sistema, são finalidades próprias: enquanto o envio a provedor externo estiver ligado, elas enviam esses arquivos inteiros à OpenAI, mesmo para empresas sem a importação liberada',
        'O assistente da área administrativa é anunciado como recurso futuro e não faz parte da contratação atual',
    ]) assert.ok(privacidade.includes(trecho), trecho);
    const retencao = DOCUMENTOS.PRIVACIDADE.secoes.find((s) => s.id === 'retencao')?.tabela?.linhas.find((l) => l[0].startsWith('Importação de contratos por IA'));
    assert.match(retencao?.[1] ?? '', /Não concluída: eliminação de tudo após 30 dias sem atividade; fica um registro sem conteúdo\. Concluída: leitura revisada e trechos eliminados após 30 dias sem atividade; o arquivo original fica com o registro da importação e o contrato da festa e segue a guarda dos contratos \(sem festa vinculada, contada da conclusão\)/);
    assert.doesNotMatch(privacidade, /o arquivo original, a leitura revisada e os trechos ficam/, 'a concluída não guarda mais a leitura com o contrato');
    // A promessa dos 30 dias da concluída depende da 158 (ia_importacoes.dados da IMPORTADA).
    assert.ok(readFileSync('lib/importacao-contrato/eliminacao.ts', 'utf8').includes("to_regprocedure('public.kidmais_158_dados_eliminados(jsonb)')"));
    const finalidade = DOCUMENTOS.PRIVACIDADE.secoes.find((s) => s.id === 'finalidades')?.tabela?.linhas.find((l) => l[0] === 'Importação de contratos por IA');
    assert.match(finalidade?.[1] ?? '', /^Buffet controlador; Demerzel Labs operadora/);
    assert.match(finalidade?.[2] ?? '', /nada entra no cadastro da festa sem revisão/);
    assert.ok(DOCUMENTOS.DPA.secoes.find((x) => x.id === 'instrucoes')?.paragrafos.some((p) => p.startsWith('Ao usar a importação de contratos por IA, o Contratante instrui a Demerzel Labs a encaminhar ao suboperador o texto extraído ou a imagem do contrato enviado, sem filtros')));
    assert.match(dpa, /guardar ou eliminar o arquivo, a leitura e os trechos nos prazos do Aviso de privacidade/);
    // Os Termos 2026-12-10 só mudam pela versão e pela impressão digital do DPA incorporado.
    const anteriores = readFileSync('lib/cadastro/textos-legais/TERMOS_USO-2026-12-02-termos.txt', 'utf8');
    assert.equal(anteriores.replace('Versão 2026-12-02-termos', 'Versão 2026-12-10-termos')
        .replace('2026-12-02-dpa, impressão digital dbd2faf35d612fe1e20ac3f46d016b62cf2bc373178d5bfb0387be69dba5cbcb', () => `2026-12-10-dpa, impressão digital ${hashDocumento(DOCUMENTOS.DPA)}`), termos);
    // Os limites descritos são os do código: 30 dias, PDF/JPG/PNG.
    const eliminacao = readFileSync('lib/importacao-contrato/eliminacao.ts', 'utf8');
    assert.ok(eliminacao.includes("export const DIAS_RETENCAO = 30;"));
});

test('Aviso de privacidade 2026-12-11 (D-VF-3, 08/12): várias festas na área da família, sem mudar Termos nem DPA', () => {
    const p = DOCUMENTOS.PRIVACIDADE;
    assert.equal(p.versao, '2026-12-27-privacidade');
    assert.equal(DOCUMENTOS.TERMOS_USO.versao, '2026-12-10-termos', 'Termos não mudam');
    assert.equal(DOCUMENTOS.DPA.versao, '2026-12-10-dpa', 'DPA não muda');
    const area = p.secoes.find((s) => s.id === 'area-familia');
    assert.ok(area);
    const texto = area.paragrafos.join('\n');
    for (const trecho of [
        'Quem contratou mais de uma festa no mesmo buffet, com o mesmo cadastro, vê pela mesma entrada as festas com a área aberta e passa de uma para outra sem novo código.',
        'só para consulta, as festas anteriores dos últimos 5 anos, contados da data de cada festa',
        'dados da festa, resumo dos pagamentos e documentos, sem nenhuma ação',
        'As festas anteriores só aparecem enquanto houver uma festa com a área aberta naquele buffet; nenhum registro é copiado de uma festa para outra.',
        'O segundo responsável vê apenas a festa em que foi cadastrado.',
        'a área de cada festa fecha 30 dias depois dela',
    ]) assert.ok(texto.includes(trecho), trecho);
    const linha = p.secoes.flatMap((s) => s.tabela?.linhas ?? []).find((l) => l[0].startsWith('Área da família ('));
    assert.ok(linha?.[1].includes('as festas anteriores dos últimos 5 anos ficam visíveis ao contratante, só para consulta, enquanto houver festa com a área aberta no mesmo buffet'), 'linha da retenção');
    const anterior = VERSOES_PUBLICADAS.find((v) => v.documento === 'PRIVACIDADE' && v.versao === '2026-12-10-privacidade');
    assert.equal(anterior?.hash, '2736a35a147c2ca6ca2ddb9bf962302781939aef7bdfeb1efc7d3fbb54e29800', 'o Aviso 2026-12-10 publicado fica no histórico');
});

test('Aviso de privacidade 2026-12-13 (fidelidade 3b, G-1/H-1/H-3): lembrete de aniversário autorizado na área, sem mudar Termos nem DPA', () => {
    const p = DOCUMENTOS.PRIVACIDADE;
    assert.equal(p.versao, '2026-12-27-privacidade');
    assert.equal(DOCUMENTOS.TERMOS_USO.versao, '2026-12-10-termos', 'Termos não mudam');
    assert.equal(DOCUMENTOS.DPA.versao, '2026-12-10-dpa', 'DPA não muda');
    assert.ok(textoCanonico(DOCUMENTOS.DPA).includes('Enquanto o sistema não registrar essa autorização'), 'a frase do DPA continua (G-1)');
    const texto = textoCanonico(p);
    assert.ok(!texto.includes('Hoje o iA.Fest não oferece esse lembrete.'), 'sai a frase de que o lembrete não existe');
    assert.ok(!texto.includes('Ainda não oferecido pelo sistema.'), 'sai da tabela de finalidades');
    for (const trecho of [
        'o contratante pessoa física pode autorizar o lembrete dos próximos aniversários da criança da festa, marcando uma opção que começa desmarcada',
        'registramos quem autorizou, a data e a versão deste aviso apresentada',
        'A área mostra a escolha registrada, que se encerra quando o responsável a desliga, na área ou pedindo ao buffet, quando a criança ou o contrato da festa mudam e quando a data de nascimento é apagada; repor a data não religa a escolha.',
        'O uso para contato só acontece dentro do prazo de uso do contato para campanhas',
        'um pedido para sair das campanhas do buffet impede o uso da autorização, mesmo que a escolha continue aparecendo na área',
    ]) assert.ok(texto.includes(trecho), trecho);
    const linhas = p.secoes.flatMap((s) => s.tabela?.linhas ?? []);
    const finalidade = linhas.find((l) => l[0] === 'Lembrete de aniversário da criança');
    assert.ok(finalidade?.[2].includes('nos próximos aniversários') && finalidade[2].includes('usado só dentro do prazo de contato para campanhas'), 'H-3 e o limite de uso na tabela de finalidades');
    const retencao = linhas.find((l) => l[0].startsWith('Área da família ('));
    assert.ok(retencao?.[1].includes('a autorização do lembrete de aniversário e o registro dela, mesmo depois de encerrada, seguem a guarda do cadastro do cliente'), 'H-1 na retenção');
    assert.ok(!/envia(mos|rá)? (o )?lembrete/i.test(texto), 'o Aviso não promete envio');
    const anterior = VERSOES_PUBLICADAS.find((v) => v.documento === 'PRIVACIDADE' && v.versao === '2026-12-11-privacidade');
    assert.equal(anterior?.hash, 'e0f5784fe816ab63a0152ea9ff0fe2f9a4f1d5862f6176c669718c7bf74cdf5f', 'o Aviso 2026-12-11 publicado fica no histórico');
});

test('Aviso de privacidade 2026-12-16 (link do cliente, D-LC-10): link do cadastro na área da família, sem mudar Termos nem DPA', () => {
    const p = DOCUMENTOS.PRIVACIDADE;
    assert.equal(p.versao, '2026-12-27-privacidade');
    assert.equal(DOCUMENTOS.TERMOS_USO.versao, '2026-12-10-termos', 'Termos não mudam');
    assert.equal(DOCUMENTOS.DPA.versao, '2026-12-10-dpa', 'DPA não muda');
    const area = p.secoes.find((s) => s.id === 'area-familia')!.paragrafos.join('\n');
    // Os dois trechos aprovados por Felipe em 14/12/2026, inteiros.
    for (const trecho of [
        'guardamos apenas a impressão digital (hash). O link é gerado a partir de uma chave secreta do sistema, o que permite à equipe do buffet mostrá-lo de novo à família; cada vez que a equipe vê ou copia o link, isso fica registrado.',
        'O link pessoal de quem contratou é do cadastro dele no buffet, e não de uma festa: é o mesmo para todas as festas e só muda quando o buffet gera um link novo. Ele só dá acesso enquanto houver uma festa com a área aberta, e a área de cada festa fecha 30 dias depois dela, ou antes, se o contrato for cancelado ou a festa invalidada. O link do segundo responsável vale, no máximo, até o fechamento da área da festa dele. O link deixa de valer quando o buffet gera um novo ou quando o cadastro é mesclado, eliminado ou anonimizado. Os dados da área seguem a guarda dos dados do contrato da festa, descrita na seção seguinte.',
    ]) assert.ok(area.includes(trecho), trecho);
    assert.ok(!area.includes('O link pessoal vale, no máximo, até o fechamento da área.'), 'sai a regra antiga do link');
    const retencao = p.secoes.flatMap((s) => s.tabela?.linhas ?? []).find((l) => l[0].startsWith('Área da família ('));
    assert.ok(retencao?.[1].includes('seguem a guarda do cadastro do cliente, conforme a mesma seção, assim como o link de quem contratou (só a impressão digital) e o registro de quem da equipe o gerou, viu ou copiou'), 'guarda do link do cliente, como no calendário de eliminações');
    const anterior = VERSOES_PUBLICADAS.find((v) => v.documento === 'PRIVACIDADE' && v.versao === '2026-12-13-privacidade');
    assert.equal(anterior?.hash, 'ad9fcd29523dbfafdc2c713bc0a3b333e07574eaa1cda897025ab4754a3c80fc', 'o Aviso 2026-12-13 publicado fica no histórico');
});

test('Aviso de privacidade 2026-12-24 (D-EF-8): profissionais que trabalham nas festas, sem mudar Termos nem DPA', () => {
    const p = DOCUMENTOS.PRIVACIDADE;
    assert.equal(p.versao, '2026-12-27-privacidade');
    assert.equal(DOCUMENTOS.TERMOS_USO.versao, '2026-12-10-termos', 'Termos não mudam');
    assert.equal(DOCUMENTOS.DPA.versao, '2026-12-10-dpa', 'DPA não muda');
    const secao = p.secoes.find((s) => s.id === 'profissionais')!.paragrafos.join('\n');
    // A regra aprovada por Felipe em 24/12/2026: 5 anos, 12 meses, quem atende e o que fica do pagamento.
    for (const trecho of ['guardados por 5 anos, contados da última festa trabalhada naquele buffet', 'eliminados 12 meses depois do último convite', 'fale com a Gestão do buffet que cadastrou você',
        'aceitou um convite com compensação por dispensa combinada e não chegou a trabalhar, o mesmo prazo conta da data daquela festa', 'nem tem compensação combinada, o nome também sai na hora',
        'ficam guardados só para comprovar o pagamento, até o fim dos 5 anos']) assert.ok(secao.includes(trecho), trecho);
    assert.ok(p.secoes.find((s) => s.id === 'retencao')!.tabela!.linhas.some((l) => l[0].startsWith('Profissionais que trabalham nas festas (')), 'linha da retenção');
    assert.ok(readFileSync('app/acesso/equipe/page.tsx', 'utf8').includes('href="/privacidade#profissionais"'), 'a página do convite leva à seção');
    const anterior = VERSOES_PUBLICADAS.find((v) => v.documento === 'PRIVACIDADE' && v.versao === '2026-12-16-privacidade');
    assert.equal(anterior?.hash, '781e59e8ea1c0c723d21e68b49879c5eedc0f203815685eafedfb4d3ce3077dd', 'o Aviso 2026-12-16 publicado fica no histórico');
});

test('Aviso de privacidade 2026-12-25: conta do aplicativo da equipe e exclusão pelo Perfil, sem mudar Termos nem DPA', () => {
    const p = DOCUMENTOS.PRIVACIDADE;
    assert.equal(p.versao, '2026-12-27-privacidade');
    assert.equal(DOCUMENTOS.TERMOS_USO.versao, '2026-12-10-termos', 'Termos não mudam');
    assert.equal(DOCUMENTOS.DPA.versao, '2026-12-10-dpa', 'DPA não muda');
    const secao = p.secoes.find((s) => s.id === 'conta-equipe')!.paragrafos.join('\n');
    // As três regras aprovadas por Felipe em 24/12/2026: a ficha fica com o buffet, festa que não terminou impede, a data de nascimento confirma.
    for (const trecho of ['A exclusão não apaga o cadastro nem o registro das festas que ficam com cada buffet', 'desde que não esteja na equipe de uma festa que ainda não terminou', 'confirmando a data de nascimento',
        'O buffet não vê o CPF, a data de nascimento nem os outros buffets da pessoa', 'por até 2 anos']) assert.ok(secao.includes(trecho), trecho);
    assert.ok(p.secoes.find((s) => s.id === 'retencao')!.tabela!.linhas.some((l) => l[0] === 'Conta do aplicativo da equipe'), 'linha da retenção');
    const anterior = VERSOES_PUBLICADAS.find((v) => v.documento === 'PRIVACIDADE' && v.versao === '2026-12-24-privacidade');
    assert.equal(anterior?.hash, '7f80965f8ba0742c077634a31e98e9617ded6655c0e96a4f5544ed3e14c98f28', 'o Aviso 2026-12-24 publicado fica no histórico');
});

test('Aviso de privacidade 2026-12-27: Pix das parcelas pela conta do buffet no Asaas, sem mudar Termos nem DPA', () => {
    const p = DOCUMENTOS.PRIVACIDADE;
    assert.equal(p.versao, '2026-12-27-privacidade');
    assert.equal(DOCUMENTOS.TERMOS_USO.versao, '2026-12-10-termos', 'Termos não mudam');
    assert.equal(DOCUMENTOS.DPA.versao, '2026-12-10-dpa', 'DPA não muda');
    // Texto aprovado por Felipe em 27/12/2026, inteiro.
    const area = p.secoes.find((s) => s.id === 'area-familia')!.paragrafos;
    assert.ok(area.includes('O buffet pode conectar a própria conta do Asaas para receber por Pix as parcelas da festa. Nesse caso, quando a família toca em “Pagar com Pix” na área “Minha festa”, enviamos à conta do buffet no Asaas o nome e o CPF de quem contratou a festa, ou a razão social e o CNPJ, se for empresa, junto com o valor, o vencimento, o número da parcela e um código interno da cobrança. Não enviamos dados da criança, telefone, e-mail nem endereço, e pedimos ao Asaas que não mande avisos de cobrança à família. Depois, consultamos no Asaas a situação da cobrança, o valor, a tarifa, as datas e eventuais devoluções, para mostrar o pagamento à equipe do buffet, que confere e confirma o recebimento. O buffet é o controlador desses dados e a Demerzel Labs atua como operadora. Se o buffet desconectar a conta, deixamos de enviar dados novos; o que já está no Asaas continua na conta do buffet, conforme as regras do Asaas.'));
    // O que o Aviso promete é o que o adaptador envia: cliente só com nome e documento, sem avisos; cobrança sem outro dado da pessoa.
    const asaas = readFileSync('lib/pagamentos/pix/provedor/asaas.ts', 'utf8');
    assert.ok(asaas.includes("chamar('POST', '/customers', { name: nome.trim().slice(0, 100), cpfCnpj: doc, notificationDisabled: true })"), 'cliente enviado ao Asaas');
    assert.ok(asaas.includes("customer: cliente, billingType: 'PIX', value: valorCentavos / 100, dueDate: vencimento, description: descricao.slice(0, 100), externalReference: referencia,"), 'cobrança enviada ao Asaas');
    const finalidade = p.secoes.find((s) => s.id === 'finalidades')!.tabela!.linhas.find((l) => l[0] === 'Pix das parcelas pelo Asaas');
    assert.match(finalidade?.[1] ?? '', /^Buffet controlador; Demerzel Labs operadora/);
    const linhas = p.secoes.flatMap((s) => s.tabela?.linhas ?? []);
    assert.equal(linhas.find((l) => l[0] === 'Asaas')?.[2], 'Cobrança da assinatura');
    assert.equal(linhas.find((l) => l[0] === 'Asaas (conta do buffet)')?.[4], 'Em uso somente nos buffets que conectam a própria conta');
    assert.ok(!textoCanonico(p).includes('Asaas para cobrança e pagamentos'), 'sai a frase genérica');
    const anterior = VERSOES_PUBLICADAS.find((v) => v.documento === 'PRIVACIDADE' && v.versao === '2026-12-25-privacidade');
    assert.equal(anterior?.hash, 'e361746bc262928f9551c355b003d0b085d3f6b46a5ed08c146b35d5bb220962', 'o Aviso 2026-12-25 publicado fica no histórico');
});
