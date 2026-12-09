import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactElement } from 'react';
import { carregarComponente, cssFalso } from '../teste-componente.ts';
import * as protegerSaida from './protegerSaida.ts';
import * as contratadaMod from '../../../lib/contratos/modelo-empresa/contratada.ts';
import { comporContratada, erroContratada, mensagemPendencias, pendenciasPublicacao, type PerfilSede } from '../../../lib/contratos/modelo-empresa/contratada.ts';
import { diagnosticoModelo, type ConteudoModelo } from '../../../lib/contratos/modelo-empresa/conteudo.ts';
import { detectarValoresFixos } from '../../../lib/contratos/modelo-empresa/valores-fixos.ts';
import { CAMPOS_CONTRATO, CAMPOS_IDENTIFICACAO } from '../../../lib/contratos/modelo-empresa/campos.ts';

/** Partes de apresentação da revisão do modelo de contrato (plano v3): render estático, estados em texto e ícone. */
const m = carregarComponente('components/admin/modelo-contrato/partes.tsx', { './protegerSaida': protegerSaida, '../modelo-contrato.module.css': cssFalso, '@/lib/contratos/modelo-empresa/contratada': contratadaMod });
const html = (nome: string, props: object) => renderToStaticMarkup(m.render(nome, props) as ReactElement);
const ROTULOS = Object.fromEntries(CAMPOS_CONTRATO.map((c) => [c.chave, c.rotulo]));

const MODELO: ConteudoModelo = {
  titulo: 'Contrato', contratada: { nome: 'Buffet do Modelo', documento: '12.345.678/0001-95', endereco: 'Rua A, 1', representante: 'Ana' },
  preambulo: [], observacoes: [], cidadeAssinatura: 'Goiânia/GO',
  clausulas: [{ titulo: 'Objeto', texto: 'Festa {{festa.pacote}} em 28/10/2026, das 17:00 às 21:00, para {{festa.convidados}} convidados.' }],
};
const PERFIL: PerfilSede = { versao: 12, razao_social: 'Buffet do Perfil Ltda', cnpj: '11222333000181', sede_cep: '74000000', sede_logradouro: 'Rua B', sede_numero: '2', sede_sem_numero: false, sede_complemento: null, sede_bairro: 'Centro', sede_cidade: 'Goiânia', sede_uf: 'GO' };

test('ContadorPublicar: "x de 7" e o motivo em texto e ícone', () => {
  assert.match(html('ContadorPublicar', { incluidos: 7, total: 7, outrosProblemas: 0, contratadaErro: false, semPerfil: false }), /✓ 7 de 7 dados da festa e do valor.*✓ Pronto para publicar\./);
  assert.match(html('ContadorPublicar', { incluidos: 5, total: 7, outrosProblemas: 0, contratadaErro: false, semPerfil: false }), /! 5 de 7.*! Faltam 2 para publicar\./);
  assert.match(html('ContadorPublicar', { incluidos: 7, total: 7, outrosProblemas: 1, contratadaErro: false, semPerfil: false }), /! Antes de publicar: 1 problema no texto\./);
  assert.match(html('ContadorPublicar', { incluidos: 7, total: 7, outrosProblemas: 2, contratadaErro: false, semPerfil: false }), /! Antes de publicar: 2 problemas no texto\./);
  // Contrato criado do zero (08/12/2026): cada trecho com "[escreva aqui …]" conta, e a razão social e a cidade em branco aparecem junto.
  assert.match(html('ContadorPublicar', { incluidos: 7, total: 7, aEscrever: 5, outrosProblemas: 0, contratadaErro: false, semPerfil: false, pendencias: ['razao_social', 'cidade_assinatura'] }),
    /! Antes de publicar: 5 trechos a escrever e 2 dados em branco a preencher\./);
  assert.match(html('ContadorPublicar', { incluidos: 7, total: 7, aEscrever: 1, outrosProblemas: 1, contratadaErro: false, semPerfil: false, pendencias: ['cidade_assinatura'] }),
    /! Antes de publicar: 1 trecho a escrever, 1 outro problema no texto e 1 dado em branco a preencher\./);
  assert.match(html('ContadorPublicar', { incluidos: 7, total: 7, aEscrever: 3, outrosProblemas: 0, contratadaErro: false, semPerfil: false }), /! Antes de publicar: 3 trechos a escrever\./);
  assert.doesNotMatch(html('ContadorPublicar', { incluidos: 7, total: 7, aEscrever: 3, outrosProblemas: 0, contratadaErro: false, semPerfil: false }), /Pronto para publicar/);
  // Só os dados da empresa em branco: a frase completa de antes, com os nomes dos campos.
  assert.match(html('ContadorPublicar', { incluidos: 7, total: 7, outrosProblemas: 0, contratadaErro: false, semPerfil: false, pendencias: ['cidade_assinatura'] }), /! Antes de publicar, preencha/);
  assert.match(html('ContadorPublicar', { incluidos: 7, total: 7, outrosProblemas: 0, contratadaErro: true, semPerfil: false }), /✕ Não é possível publicar: os dados da empresa não puderam ser lidos\./);
  assert.match(html('ContadorPublicar', { incluidos: 7, total: 7, outrosProblemas: 0, contratadaErro: false, semPerfil: true }), /Só quem gere a empresa pode publicar/);
});

test('BlocoIdentificacao: as 4 origens e a prévia sem perfil; perfil = dados só leitura + representante do modelo', () => {
  const base = { modelo: MODELO.contratada, rotulos: ROTULOS, identificacao: CAMPOS_IDENTIFICACAO, bloqueado: false };
  const perfil = html('BlocoIdentificacao', { ...base, contratada: comporContratada(PERFIL, MODELO) });
  assert.match(perfil, /✓ Dados do Perfil da empresa \(versão 12\)\./);
  assert.match(perfil, /Buffet do Perfil Ltda.*11\.222\.333\/0001-81.*Rua B, 2, Centro, Goiânia\/GO, CEP 74000-000/);
  assert.match(perfil, /Representante \(do modelo\)/);
  assert.doesNotMatch(perfil, /value="Buffet do Modelo"/, 'sem misturar com o bloco do modelo');
  const incompleto = html('BlocoIdentificacao', { ...base, contratada: comporContratada({ ...PERFIL, sede_cep: null }, MODELO) });
  assert.match(incompleto, /! Do modelo: o perfil está incompleto \(falta CEP da sede\)\./);
  assert.match(incompleto, /value="Buffet do Modelo"/);
  assert.match(html('BlocoIdentificacao', { ...base, contratada: comporContratada(null, MODELO) }), /! Do modelo: a empresa ainda não tem Perfil\./);
  const erro = html('BlocoIdentificacao', { ...base, contratada: erroContratada('Não foi possível ler os dados da empresa no perfil.') });
  assert.match(erro, /✕ Erro: Não foi possível ler/);
  assert.doesNotMatch(erro, /<input/, 'erro não cai no bloco do modelo');
  assert.match(erro, />Atualizar dados da empresa<\/button>/, 'o botão que o aviso de erro cita existe nesse estado');
  const semGestao = html('BlocoIdentificacao', { ...base, contratada: null });
  assert.match(semGestao, /Prévia sem os dados do perfil/);
  assert.doesNotMatch(semGestao, /Atualizar dados da empresa/);
  assert.match(perfil, /href="\/admin\/configuracoes\/perfil-empresa" target="_blank"/, 'Completar no perfil em nova aba');
  assert.match(perfil, /aria-label="Campo: Nome do contratante"/);
  assert.match(perfil, /Idade, tema e RG vazios saem como “não informado”/);
  assert.match(html('BlocoIdentificacao', { ...base, bloqueado: true, contratada: comporContratada(null, MODELO) }), /<input[^>]*disabled=""/);
});

test('PainelObrigatorios: "Incluído na Cláusula N" ou "Falta"; Trocar só com sugestão; Inserir sempre que falta', () => {
  const tela = { clausulas: MODELO.clausulas.map((c, i) => ({ id: `c${i}`, ...c })) };
  const h = html('PainelObrigatorios', { itens: diagnosticoModelo(MODELO).itens, sugestoes: detectarValoresFixos(tela.clausulas), bloqueado: false });
  assert.match(h, /✓ <strong>Pacote contratado<\/strong> — Incluído na Cláusula 1/);
  assert.match(h, /! <strong>Data da festa<\/strong> — Falta.*Trocar 28\/10\/2026 \(Cláusula 1\)/);
  assert.match(h, /! <strong>Horário de início<\/strong> — Falta.*Trocar das 17:00 às 21:00 \(Cláusula 1\)/);
  assert.match(h, /! <strong>Valor total do contrato<\/strong> — Falta<\/span><span[^>]*><button[^>]*aria-label="Inserir Valor total do contrato"/, 'sem sugestão: só Inserir');
  assert.match(h, /data-estado="falta"/);
});

test('ClausulaLeitura: campos como etiquetas e valores fixos tracejados, com nome acessível', () => {
  const clausula = { id: 'c0', ...MODELO.clausulas[0] };
  const h = html('ClausulaLeitura', { clausula, valoresFixos: detectarValoresFixos([clausula]), rotulos: ROTULOS });
  assert.match(h, /<span class="etiqueta" aria-label="Campo: Pacote contratado">Pacote contratado<\/span>/);
  assert.match(h, /<span class="tracejado" aria-label="Valor fixo: 28\/10\/2026, sugestão: Data da festa">28\/10\/2026<\/span>/);
  assert.match(h, /aria-label="Valor fixo: das 17:00 às 21:00, sugestão: Horário de início e de término"/);
  assert.match(h, /para <span class="etiqueta"[^>]*>Convidados contratados<\/span> convidados\./);
});

test('EstadoSalvamento: salvo, não salvo (com a ajuda do limite), salvando, incerto, não confirmado e falha ao conferir', () => {
  const b = { alterado: false, enviando: false, incerto: false, naoConfirmado: false, falhaConferir: false, salvoEm: '14:32' };
  assert.match(html('EstadoSalvamento', b), /✓ Salvo às 14:32/);
  assert.doesNotMatch(html('EstadoSalvamento', b), /Salve antes de sair/);
  const nao = html('EstadoSalvamento', { ...b, alterado: true });
  assert.match(nao, /● Alterações não salvas/);
  assert.ok(nao.includes(protegerSaida.AJUDA_LIMITE));
  assert.equal(protegerSaida.AJUDA_LIMITE, 'Salve antes de sair. Voltar pelo navegador, trocar de empresa, sair da conta ou a sessão expirar podem perder alterações não salvas sem a pergunta desta tela.');
  assert.match(html('EstadoSalvamento', { ...b, alterado: true, enviando: true }), /⟳ Salvando…/);
  assert.match(html('EstadoSalvamento', { ...b, alterado: true, incerto: true }), /! O salvamento não foi confirmado\. Ele pode ou não ter sido gravado, e ainda pode ser concluído\. <button[^>]*>Conferir/);
  assert.match(html('EstadoSalvamento', { ...b, alterado: true, naoConfirmado: true }), /ainda não foi confirmado no servidor/);
  assert.match(html('EstadoSalvamento', { ...b, alterado: true, falhaConferir: true }), /Tentar de novo/);
});

test('tela: captura no document, beforeunload, abas por callback, nada no navegador, AdminShell e sair.ts intocados', () => {
  const tela = readFileSync('components/admin/ModeloContrato.tsx', 'utf8');
  assert.match(tela, /document\.addEventListener\('click', aoClicar, true\)/, 'captura antes do Link');
  assert.match(tela, /window\.addEventListener\('beforeunload', aoSair\)/);
  assert.match(tela, /registrarPerguntaDasAbas\(alterado \?/);
  assert.match(tela, /<button type="button" data-sem-protecao onClick=\{voltarLista\}>Voltar a Documentos<\/button>/);
  assert.match(tela, /if \(alterado\) \{ setSaida\(\{ lista: true \}\); return; \}/, '"Voltar a Documentos" pergunta antes');
  assert.doesNotMatch(tela, /localStorage|sessionStorage|indexedDB/, 'nada guardado no navegador');
  assert.match(tela, /contratadaConferida: vista/);
  assert.match(tela, /const bloqueado = publicando \|\| conflito \|\| Boolean\(encerrado\);/);
  assert.match(tela, /Este rascunho será descartado e não poderá ser publicado\. O registro continua guardado no sistema\. Descartar\?/);
  // Inventário: as únicas navegações da tela são a pergunta (router.push) e o link do perfil em nova aba.
  assert.deepEqual(tela.match(/router\.\w+/g), ['router.push']);
  assert.deepEqual(tela.match(/<Link\b/g), null);
  const abas = readFileSync('components/admin/Documentos.tsx', 'utf8');
  assert.match(abas, /<AbaDocumento key=\{i\.documento\}/);
  assert.match(abas, /<AbaDocumento href=\{ROTA_DOCUMENTOS\}>← Documentos<\/AbaDocumento>/);
  assert.doesNotMatch(abas, /<Link\b/);
  const aba = readFileSync('components/admin/modelo-contrato/AbaDocumento.tsx', 'utf8');
  assert.match(aba, /<Link href=\{href\} data-sem-protecao onClick=\{aoClicar\}/);
  for (const f of ['components/admin/AdminShell.tsx', 'components/admin/sair.ts']) {
    try { assert.doesNotMatch(readFileSync(f, 'utf8'), /protegerSaida|registrarPerguntaDasAbas/, f); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e; }
  }
});

test('abas: com a tela pedindo, a aba não navega; sem pedido, segue', () => {
  let pedido = '';
  protegerSaida.registrarPerguntaDasAbas((d) => { pedido = d; return true; });
  assert.equal(protegerSaida.abaPrecisaPerguntar('/admin/configuracoes/importar-documentos?documento=tabela'), true);
  assert.equal(pedido, '/admin/configuracoes/importar-documentos?documento=tabela');
  protegerSaida.registrarPerguntaDasAbas(null);
  assert.equal(protegerSaida.abaPrecisaPerguntar('/x'), false);
});

test('ListaValoresFixos: todos os valores que continuam nas cláusulas, inclusive os elegíveis a sugestão (revisão Astra P3)', () => {
  const clausulas = [
    { id: 'c0', titulo: null, texto: 'Festa em {{festa.data}}.' },
    { id: 'c1', titulo: null, texto: 'Festa em 28/10/2026. Pagamento até 01/10/2026.' },
  ];
  const fixos = detectarValoresFixos(clausulas);
  assert.equal(fixos.filter((f) => f.sugerir).length, 1);
  const h = html('ListaValoresFixos', { valoresFixos: fixos });
  assert.match(h, /Cláusula 2: <span class="tracejado">28\/10\/2026<\/span> \(parece ser: Data da festa\)/);
  assert.match(h, /Cláusula 2: <span class="tracejado">01\/10\/2026<\/span><\/span>/);
  assert.equal(html('ListaValoresFixos', { valoresFixos: [] }), '');
});

test('AvisoPendencias: o que falta (um, outro, ambos) e onde resolver; nada sem pendência', () => {
  const vazio = (nome: string, cidade: string) => ({ ...MODELO, contratada: { ...MODELO.contratada, nome }, cidadeAssinatura: cidade });
  const ambos = html('AvisoPendencias', { pendencias: pendenciasPublicacao(vazio('', ''), null), recemLido: true });
  assert.match(ambos, /! Modelo importado\. Antes de publicar, preencha a razão social da contratada e a cidade da assinatura\./);
  assert.match(ambos, /Razão social: em “1\. Identificação”.*Cidade da assinatura: em “Outros textos”/);
  const nome = html('AvisoPendencias', { pendencias: pendenciasPublicacao(vazio(' ', 'Goiânia/GO'), null), recemLido: true });
  assert.match(nome, /Modelo importado\. Antes de publicar, preencha a razão social da contratada\.<\/strong>/);
  assert.doesNotMatch(nome, /cidade da assinatura/i);
  const cidade = html('AvisoPendencias', { pendencias: pendenciasPublicacao(vazio('Buffet', ''), null), recemLido: true });
  assert.match(cidade, /Modelo importado\. Antes de publicar, preencha a cidade da assinatura\.<\/strong>/);
  assert.doesNotMatch(cidade, /razão social/i);
  // Sem recemLido (rascunho reaberto pela lista ou de "Corrigir modelo em uso"): o mesmo aviso, sem "Modelo importado.".
  const reaberto = html('AvisoPendencias', { pendencias: pendenciasPublicacao(vazio('', ''), null) });
  assert.match(reaberto, /<strong>! Antes de publicar, preencha a razão social da contratada e a cidade da assinatura\.<\/strong>/);
  assert.match(reaberto, /Razão social: em “1\. Identificação”.*Cidade da assinatura: em “Outros textos”/);
  assert.doesNotMatch(reaberto, /Modelo importado/);
  assert.match(html('AvisoPendencias', { pendencias: ['cidade_assinatura'], recemLido: false }), /<strong>! Antes de publicar, preencha a cidade da assinatura\.<\/strong>/);
  // Perfil completo fornece a razão social: não é pendência.
  assert.equal(html('AvisoPendencias', { pendencias: pendenciasPublicacao(vazio('', 'Goiânia/GO'), comporContratada(PERFIL, vazio('', ''))) }), '');
  assert.equal(html('AvisoPendencias', { pendencias: [] }), '');
  assert.equal(mensagemPendencias(['cidade_assinatura']), 'Antes de publicar, preencha a cidade da assinatura.');
});

test('ContadorPublicar: com pendência não diz "Pronto para publicar"', () => {
  const h = html('ContadorPublicar', { incluidos: 7, total: 7, outrosProblemas: 0, contratadaErro: false, semPerfil: false, pendencias: ['razao_social'] });
  assert.match(h, /! Antes de publicar, preencha a razão social da contratada\./);
  assert.doesNotMatch(h, /Pronto para publicar/);
});
test('AvisoPendencias sem a contratada efetiva (sem Gestão): razão social "a conferir", nunca pendência afirmada', () => {
  const so = html('AvisoPendencias', { pendencias: [], razaoSocialAConferir: true, recemLido: true });
  assert.match(so, /<strong>! Modelo importado\.<\/strong>/);
  assert.match(so, /Razão social em branco no modelo: quem gere a empresa confere esse dado \(Perfil da empresa\) antes de publicar\./);
  assert.doesNotMatch(so, /preencha a razão social/);
  const comCidade = html('AvisoPendencias', { pendencias: ['cidade_assinatura'], razaoSocialAConferir: true, recemLido: true });
  assert.match(comCidade, /Modelo importado\. Antes de publicar, preencha a cidade da assinatura\.<\/strong>/);
  assert.match(comCidade, /Cidade da assinatura: em “Outros textos”.*quem gere a empresa confere/);
  // Reaberto (sem recemLido), só "a conferir": título equivalente sem "Modelo importado.".
  const soReaberto = html('AvisoPendencias', { pendencias: [], razaoSocialAConferir: true });
  assert.match(soReaberto, /<strong>! Antes de publicar, confira a razão social da contratada\.<\/strong>/);
  assert.doesNotMatch(soReaberto, /Modelo importado|preencha a razão social/);
  assert.match(soReaberto, /quem gere a empresa confere esse dado/);
  const comCidadeReaberto = html('AvisoPendencias', { pendencias: ['cidade_assinatura'], razaoSocialAConferir: true });
  assert.match(comCidadeReaberto, /<strong>! Antes de publicar, preencha a cidade da assinatura\.<\/strong>/);
  assert.doesNotMatch(comCidadeReaberto, /Modelo importado/);
});

test('AvisoPendencias com erro na leitura do perfil: orienta "Atualizar dados da empresa", sem apontar o campo oculto', () => {
  const erro = html('AvisoPendencias', { pendencias: ['cidade_assinatura'], razaoSocialAConferir: true, perfilComErro: true });
  assert.match(erro, /os dados da empresa não puderam ser lidos: use “Atualizar dados da empresa” para conferir a razão social\./);
  assert.doesNotMatch(erro, /preencha a razão social|Contratada \(nome ou razão social\)|quem gere a empresa confere/);
  assert.match(erro, /Antes de publicar, preencha a cidade da assinatura\./);
});