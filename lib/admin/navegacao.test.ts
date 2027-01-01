import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { configuracaoVisivel, itemAtivo, itensNavegacao } from './navegacao.ts';

test('a navegação só lista páginas existentes e esconde configuração sem Gestão', () => {
    const operacao = itensNavegacao(false);
    assert.deepEqual(operacao.map((item) => item.href), [
        '/admin/dashboard',
        '/clientes',
        '/admin/oportunidades',
        '/admin/contratos',
        '/admin/festas',
        '/admin/convites',
        '/admin/disponibilidade',
        '/admin/atendimento',
        '/admin/marketing',
        '/admin/marketing/campanhas',
        '/admin/marketing/canais',
        '/admin/marketing/origens',
        '/admin/marketing/site',
        '/admin/marketing/automacoes',
        '/admin/financeiro',
        '/admin/financeiro/contas-receber',
        '/admin/financeiro/contas-pagar',
        '/admin/financeiro/fluxo-caixa',
        '/admin/financeiro/relatorios',
    ]);
    assert.equal(operacao.some((item) => item.href.startsWith('/admin/configuracoes')), false);
    const gestao = itensNavegacao(true);
    assert.equal(gestao.some((item) => item.href === '/admin/configuracoes/perfil-empresa'), true);
    assert.equal(gestao.some((item) => item.href.includes('inexistente')), false);
    assert.equal(gestao.some((item) => item.rotulo === 'Tabelas de Preços' || item.href.includes('tabelas-preco')), false);
    const configuracao = gestao.filter((item) => item.grupo === 'Configurações').map((item) => item.rotulo);
    assert.deepEqual(configuracao, [
        // 23/11/2026 (pedido de Felipe): Perfil da empresa primeiro; a Pré-reserva virou seção da Agenda.
        'Perfil da empresa',
        'Opções de origem',
        'Agenda',
        'Salões',
        'Pacotes',
        'Itens do Buffet',
        'Documentos',
        'Usuários e acessos',
        'Descontos e formas de pagamento',
        'Meta',
        'IA e créditos',
    ]);
    assert.equal(configuracao.indexOf('Itens do Buffet'), configuracao.indexOf('Pacotes') + 1);
    // O grupo continua; só o item clicável redundante saiu. A rota segue acessível diretamente.
    assert.equal(gestao.some((item) => item.href === '/admin/configuracoes'), false);
});

test('plano sem financeiro completo esconde contas a pagar, fluxo e relatórios; mantém visão e contas a receber', () => {
    const financeiro = (financeiroCompleto?: boolean) => itensNavegacao({ gestaoEmpresa: true, plataforma: false, financeiroCompleto })
        .filter((item) => item.grupo === 'Financeiro').map((item) => item.href);
    const devolucoes = '/admin/financeiro/devolucoes-pre-reserva';
    assert.deepEqual(financeiro(false), ['/admin/financeiro', '/admin/financeiro/contas-receber', devolucoes]);
    const completo = ['/admin/financeiro', '/admin/financeiro/contas-receber', '/admin/financeiro/contas-pagar', '/admin/financeiro/fluxo-caixa', '/admin/financeiro/relatorios', devolucoes];
    assert.deepEqual(financeiro(true), completo);
    assert.deepEqual(financeiro(undefined), completo, 'sem informação do plano (teste, legado, isenta) nada é escondido');
    assert.equal(itensNavegacao({ gestaoEmpresa: true, plataforma: false, financeiroCompleto: false }).some((i) => i.href === '/admin/configuracoes/perfil-empresa'), true);
});

test('Marketing: some sem o recurso/capacidade (marketing: false); aparece no menu principal quando liberado', () => {
    const marketing = (valor?: boolean) => itensNavegacao({ gestaoEmpresa: false, plataforma: false, marketing: valor }).filter((i) => i.grupo === 'Marketing').map((i) => i.rotulo);
    assert.deepEqual(marketing(false), []);
    assert.deepEqual(marketing(true), ['Resultados', 'Campanhas', 'Canais de aquisição', 'Pedidos e contatos', 'Site do buffet', 'Acompanhamento']);
    assert.equal(itemAtivo('/admin/marketing/site/previa', '/admin/marketing/site', itensNavegacao(true)), true);
    assert.equal(itemAtivo('/admin/marketing/site', '/admin/marketing', itensNavegacao(true)), false);
});

test('o item ativo é o link mais específico', () => {
    const itens = itensNavegacao(true);
    assert.equal(itemAtivo('/admin/configuracoes/perfil-empresa', '/admin/configuracoes/perfil-empresa', itens), true);
    assert.equal(itemAtivo('/admin/configuracoes/perfil-empresa', '/admin/configuracoes', itens), false);
    assert.equal(itemAtivo('/admin/festas/1', '/admin/festas', itens), true);
    assert.equal(itemAtivo('/admin/login', '/admin/contratos', itens), false);
});

test('hub de Configurações: cartões da plataforma só para a plataforma; da empresa só para Gestão (mesma regra do menu)', () => {
    const empresaSemPlataforma = { gestaoEmpresa: true, plataforma: false };
    // 083: o WhatsApp é da empresa — a Gestão de uma contratante vê e conecta o próprio número.
    // 083: o WhatsApp é da empresa. Desde 04/12/2026 ele fica dentro da página Meta (um botão só no menu).
    assert.equal(configuracaoVisivel('/admin/configuracoes/meta', empresaSemPlataforma), true, 'Gestão da contratante vê o WhatsApp e a Meta da empresa');
    // 23/10/2026: o PDF de Pacotes saiu do hub e do menu (sem autoridade registrada, a regra genérica vale); Documentos é de Gestão.
    assert.equal(configuracaoVisivel('/admin/configuracoes/documentos', empresaSemPlataforma), true);
    assert.equal(configuracaoVisivel('/admin/configuracoes/perfil-empresa', empresaSemPlataforma), true);
    const equipe = { gestaoEmpresa: false, plataforma: false };
    assert.equal(configuracaoVisivel('/admin/configuracoes/acessos', equipe), false);
    // 093: a tela da agenda é de Gestão (o assistente da primeira entrada é de qualquer usuário, fora do hub).
    assert.equal(configuracaoVisivel('/admin/configuracoes/agenda', equipe), false);
    assert.equal(configuracaoVisivel('/admin/configuracoes/agenda', empresaSemPlataforma), true);
    assert.equal(configuracaoVisivel('/admin/configuracoes/meta', equipe), false, 'Equipe não configura o WhatsApp nem a Meta');
    const plataforma = { gestaoEmpresa: false, plataforma: true };
    assert.equal(configuracaoVisivel('/admin/configuracoes/meta', plataforma), false, 'a plataforma sem Gestão na empresa não configura o WhatsApp dela');
    assert.equal(configuracaoVisivel('/admin/configuracoes/documentos', plataforma), false, 'a plataforma sem Gestão na empresa não importa documentos dela pelo menu');
    assert.equal(configuracaoVisivel('/admin/configuracoes/documentos', equipe), false);
    // Rota sem autoridade registrada continua visível; sem as permissões do shell, nada muda.
    assert.equal(configuracaoVisivel('/admin/configuracoes/importar-tabela', equipe), true);
    assert.equal(configuracaoVisivel('/admin/configuracoes/meta', null), true);
    // Para toda rota do menu, o cartão segue exatamente o item do menu.
    for (const p of [empresaSemPlataforma, equipe, plataforma, { gestaoEmpresa: true, plataforma: true }]) {
        const menu = new Set(itensNavegacao(p).map((i) => i.href));
        assert.equal(menu.has('/admin/financeiro/devolucoes-pre-reserva'), p.gestaoEmpresa);
        for (const href of ['/admin/configuracoes/perfil-empresa', '/admin/configuracoes/agenda', '/admin/configuracoes/pacotes', '/admin/configuracoes/catalogo', '/admin/configuracoes/acessos', '/admin/configuracoes/meta', '/admin/configuracoes/documentos'])
            assert.equal(configuracaoVisivel(href, p), menu.has(href), href);
    }
});

test('o hub filtra os cartões pelas permissões do shell, e a tela do WhatsApp mostra o motivo real da recusa', () => {
    const pagina = readFileSync('components/admin/HubConfiguracoes.tsx', 'utf8');
    assert.ok(pagina.includes('<CartoesConfiguracoes cards={cartoes} />'));
    const cartoes = readFileSync('components/admin/CartoesConfiguracoes.tsx', 'utf8');
    assert.ok(cartoes.includes("configuracaoVisivel('/admin/configuracoes/' + card.route, permissoes)"));
    const shell = readFileSync('components/admin/AdminShell.tsx', 'utf8');
    assert.ok(shell.includes('<PermissoesAdminContext.Provider value={permissoes}>{children}</PermissoesAdminContext.Provider>'));
    const whatsapp = readFileSync('components/admin/WhatsappConfiguracao.tsx', 'utf8');
    assert.ok(!whatsapp.includes("catch { if (ativo) setErro('Não foi possível carregar"), 'não esconde a mensagem do servidor');
    assert.ok(whatsapp.includes('falhaCarga ? null : <p>Carregando…</p>'), 'sem "Carregando…" depois da falha');
});

test('menu e hub (pedido de Felipe, 23/10/2026): Documentos em Configurações (07/12/2026); sem Importar contratos em Operação; sem PDF de Pacotes', () => {
    const gestao = itensNavegacao({ gestaoEmpresa: true, plataforma: true });
    assert.equal(gestao.some((item) => item.href === '/admin/contratos/importar'), false, 'o atalho de importar contratos fica em Contratos, Festas e Documentos');
    assert.equal(gestao.some((item) => item.href.includes('tabela-pacotes')), false);
    const documentos = gestao.find((item) => item.href === '/admin/configuracoes/documentos');
    assert.deepEqual(documentos, { href: '/admin/configuracoes/documentos', rotulo: 'Documentos', grupo: 'Configurações' });
    assert.deepEqual(gestao.filter((item) => item.grupo === 'Configurações').map((item) => item.rotulo), ['Perfil da empresa', 'Opções de origem', 'Agenda', 'Salões', 'Pacotes', 'Itens do Buffet', 'Documentos', 'Usuários e acessos', 'Descontos e formas de pagamento', 'Meta', 'IA e créditos']);
    const hub = readFileSync('components/admin/HubConfiguracoes.tsx', 'utf8');
    assert.doesNotMatch(hub, /tabela-pacotes|PDF de Pacotes/);
    assert.match(hub, /route:'documentos'/);
    const shell = readFileSync('components/admin/AdminShell.tsx', 'utf8');
    assert.match(shell, /href\.includes\('configuracoes\/documentos'\)\) return 'pdf'/);
    assert.doesNotMatch(shell, /contratos\/importar/);
});

test('PS-4: grupo Satisfação só com recursos.satisfacao do servidor; Resultados por VER, Retornos por TRATAR com o número', () => {
    const base = { gestaoEmpresa: true, plataforma: false };
    const satisfacao = (p: Parameters<typeof itensNavegacao>[0]) => itensNavegacao(p).filter((i) => i.grupo === 'Satisfação').map((i) => [i.href, i.contador ?? null]);
    assert.deepEqual(satisfacao(base), [], 'ausente: grupo oculto (falha fechada)');
    assert.deepEqual(satisfacao({ ...base, satisfacao: null }), [], 'null: grupo oculto');
    assert.deepEqual(satisfacao(false), [], 'chamada antiga (boolean): grupo oculto');
    assert.deepEqual(satisfacao({ ...base, satisfacao: { ver: true, tratar: false, retornosAbertos: 0 } }), [['/admin/satisfacao', null]], 'só VER');
    assert.deepEqual(satisfacao({ ...base, satisfacao: { ver: false, tratar: true, retornosAbertos: 3 } }), [['/admin/satisfacao/retornos', 3]], 'só TRATAR');
    assert.deepEqual(satisfacao({ ...base, satisfacao: { ver: true, tratar: true, retornosAbertos: 2 } }), [['/admin/satisfacao', null], ['/admin/satisfacao/retornos', 2]], 'as duas');
    const itens = itensNavegacao({ ...base, satisfacao: { ver: true, tratar: true, retornosAbertos: 0 } });
    assert.equal(itemAtivo('/admin/satisfacao/retornos', '/admin/satisfacao/retornos', itens), true);
    assert.equal(itemAtivo('/admin/satisfacao/retornos', '/admin/satisfacao', itens), false, 'Retornos não acende Resultados');
    const shell = readFileSync('components/admin/AdminShell.tsx', 'utf8');
    assert.match(shell, /'Marketing', 'Satisfação', 'Financeiro'/, 'o shell renderiza o grupo');
    assert.match(shell, /satisfacao: menuSatisfacaoDe\(b\.data\.recursos\?\.satisfacao\)/, 'o shell lê recursos.satisfacao com validação de formato');
});

test('fatia 8: Atendimento mostra o número de conversas aguardando a equipe com rótulo próprio', () => {
    const base = { gestaoEmpresa: false, plataforma: false };
    const atendimento = (p: Parameters<typeof itensNavegacao>[0]) => itensNavegacao(p).find((i) => i.href === '/admin/atendimento');
    assert.equal(atendimento({ ...base, atendimentoAguardando: 4 })?.contador, 4);
    assert.equal(atendimento({ ...base, atendimentoAguardando: 4 })?.rotuloContador, 'aguardando');
    assert.equal(atendimento(base)?.contador, 0, 'sem o número do servidor: sem selo');
    const shell = readFileSync('components/admin/AdminShell.tsx', 'utf8');
    assert.match(shell, /item\.rotuloContador \?\? 'abertos'/);
    assert.match(shell, /atendimentoAguardando/);
});

test('Configurações (pedido de Felipe, 04/12/2026): um botão só, Meta, com o WhatsApp dentro; o endereço antigo continua', () => {
    const gestao = itensNavegacao({ gestaoEmpresa: true, plataforma: true }).map((item) => item.href);
    assert.equal(gestao.includes('/admin/configuracoes/whatsapp'), false, 'WhatsApp saiu do menu');
    assert.equal(gestao.includes('/admin/configuracoes/meta'), true);
    const hub = readFileSync('components/admin/HubConfiguracoes.tsx', 'utf8');
    assert.equal(hub.includes("route:'whatsapp'"), false, 'nem cartão do WhatsApp no hub');
    assert.ok(hub.includes("route:'meta', title:'Meta'"));
    const meta = readFileSync('components/admin/marketing/meta/MetaConfiguracao.tsx', 'utf8');
    assert.ok(meta.includes('<WhatsappConfiguracao embutida />'), 'a página Meta traz o WhatsApp');
    // O endereço registrado na Meta (META_OAUTH_REDIRECT_URI) segue servindo a tela inteira do WhatsApp.
    assert.ok(readFileSync('app/admin/configuracoes/whatsapp/page.tsx', 'utf8').includes('<WhatsappConfiguracao />'));
});

test('Fechamentos negociados: no grupo Operação logo depois da Agenda, para Equipe e Gestão, só com a chave ligada', () => {
    const operacao = (p: Parameters<typeof itensNavegacao>[0]) => itensNavegacao(p).filter((item) => item.grupo === 'Operação').map((item) => item.href);
    const href = '/admin/fechamentos/negociados';
    for (const gestaoEmpresa of [false, true]) {
        const ligada = operacao({ gestaoEmpresa, plataforma: false, fechamentoNegociado: true });
        assert.equal(ligada.indexOf(href), ligada.indexOf('/admin/disponibilidade') + 1);
        assert.equal(itensNavegacao({ gestaoEmpresa, plataforma: false, fechamentoNegociado: true }).find((item) => item.href === href)?.rotulo, 'Fechamentos negociados');
        assert.equal(operacao({ gestaoEmpresa, plataforma: false, fechamentoNegociado: false }).includes(href), false);
        assert.equal(operacao({ gestaoEmpresa, plataforma: false }).includes(href), false, 'ausente = oculto');
    }
    assert.equal(operacao(true).includes(href), false);
});

test('Equipes (M02-F1b): no grupo Operação logo depois de Festas, só com a chave EQUIPE_ENABLED ligada', () => {
    const operacao = (p: Parameters<typeof itensNavegacao>[0]) => itensNavegacao(p).filter((item) => item.grupo === 'Operação').map((item) => item.href);
    const href = '/admin/equipes';
    for (const gestaoEmpresa of [false, true]) {
        const ligada = operacao({ gestaoEmpresa, plataforma: false, equipe: true });
        assert.equal(ligada.indexOf(href), ligada.indexOf('/admin/festas') + 1);
        assert.equal(itensNavegacao({ gestaoEmpresa, plataforma: false, equipe: true }).find((item) => item.href === href)?.rotulo, 'Equipes');
        assert.equal(operacao({ gestaoEmpresa, plataforma: false, equipe: false }).includes(href), false);
        assert.equal(operacao({ gestaoEmpresa, plataforma: false }).includes(href), false, 'ausente = oculto');
        const ambas = operacao({ gestaoEmpresa, plataforma: false, equipe: true, fechamentoNegociado: true });
        assert.equal(ambas.indexOf('/admin/fechamentos/negociados'), ambas.indexOf('/admin/disponibilidade') + 1, 'não desloca os Fechamentos negociados');
    }
    assert.equal(operacao(true).includes(href), false);
});

test('Lembretes (fatia 1a): logo depois do Atendimento WhatsApp, só com a chave LEMBRETES_ENABLED ligada', () => {
    const operacao = (p: Parameters<typeof itensNavegacao>[0]) => itensNavegacao(p).filter((item) => item.grupo === 'Operação').map((item) => item.href);
    const href = '/admin/lembretes';
    for (const gestaoEmpresa of [false, true]) {
        const ligada = operacao({ gestaoEmpresa, plataforma: false, lembretes: true });
        assert.equal(ligada.indexOf(href), ligada.indexOf('/admin/atendimento') + 1);
        assert.equal(operacao({ gestaoEmpresa, plataforma: false, lembretes: false }).includes(href), false);
        assert.equal(operacao({ gestaoEmpresa, plataforma: false }).includes(href), false, 'ausente = oculto');
    }
});

test('Visitas ao buffet (189): logo depois da Agenda, com o número para responder, só quando o servidor devolve o número', () => {
    const itens = (p: Parameters<typeof itensNavegacao>[0]) => itensNavegacao(p).filter((item) => item.grupo === 'Operação');
    const href = '/admin/visitas';
    for (const gestaoEmpresa of [false, true]) for (const visitas of [0, 3]) {
        const lista = itens({ gestaoEmpresa, plataforma: false, visitas, fechamentoNegociado: true }), i = lista.findIndex((x) => x.href === href);
        assert.equal(i, lista.findIndex((x) => x.href === '/admin/fechamentos/negociados') + 1);
        assert.deepEqual([lista[i].rotulo, lista[i].contador, lista[i].rotuloContador], ['Visitas ao buffet', visitas, 'para responder']);
        for (const oculto of [null, undefined]) assert.ok(!itens({ gestaoEmpresa, plataforma: false, visitas: oculto }).some((x) => x.href === href), 'ausente = oculto');
    }
});
