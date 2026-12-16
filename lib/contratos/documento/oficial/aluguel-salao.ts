import { ehAluguelDoSalao, PERFIL_ALUGUEL_SALAO, perfilAluguelSalao } from './aluguel-salao-perfil.ts';
import { renderizarContratoOficialFestasV7 } from './festas-v7.ts';
import { renderizarContratoOficialFestasV8 } from './festas-v8.ts';
import { renderizarContratoOficialFestasV9 } from './festas-v9.ts';
import type { ContratoOficialClausula, ContratoOficialRenderizado, GerarContratoOficialInput } from './models.ts';

/**
 * Contrato do "Aluguel do Salão" da Kidmais (pedido de Felipe em 09/12/2026: "Adapte o da festa"). Pacote extra da dona
 * (código livre P_…, sorteado ao criar e diferente em cada ambiente): por isso é reconhecido pelo NOME congelado no
 * snapshot, sempre com código de extra. Renomear o pacote volta a "sem modelo oficial" (falha fechada), nunca para o
 * contrato de festa. Respostas de Felipe: sem cobrança por pessoa (o número de pessoas limita mesas e cadeiras), sem excedente no dia, sem cortesias, inclui brinquedos/atrações, mesas e
 * cadeiras e 1 gerente de festa, limpeza feita pelo cliente e sem taxa de confete, prorrogação e permanência como na festa, sem taxa de comida ou
 * bebida trazida. Parte do contrato de festa V7 (cabeçalho, partes, valor com adicionais, pagamento, atraso,
 * desistência, integridade e assinatura) e troca as cláusulas de festa pelas de locação.
 */
export { ehAluguelDoSalao, PERFIL_ALUGUEL_SALAO } from './aluguel-salao-perfil.ts';

const INICIO_OBJETO_FESTA = /^O presente contrato tem como objeto a prestação de serviços para realização da .+?, de acordo com as especificações constantes no Resumo da Contratação\. A festa será realizada no dia /;
const PESSOAS_FESTA = /, para (\d+) pessoas, na KidMais Festas localizada na /;
const VALOR_FESTA = /^O valor da festa contratada é de /;
const DESISTENCIA_FESTA = /valor total da festa contratada/;
const PREAMBULO_FESTA = 'Contrato de Prestação de Serviço para realização de festa';
export const ESPACO_CONVIDADOS = '__________';

export const CLAUSULAS_FIXAS_ALUGUEL = Object.freeze({
  3: 'O valor da locação não varia conforme o número de pessoas. O número de pessoas contratado define a quantidade de mesas e cadeiras disponibilizadas pela CONTRATADA, que é limitada. O número de pessoas poderá ser aumentado até 8 (oito) dias corridos antes da data do evento, mediante disponibilidade de mesas e cadeiras e respeitado o limite máximo de pessoas do pacote. Quando a contratação for fechada a menos de 8 (oito) dias do evento, qualquer aumento posterior dependerá de autorização expressa da CONTRATADA.',
  4: 'Todas as pessoas presentes no evento, de qualquer idade, contam no número de pessoas contratado.',
  5: 'A locação inclui o uso do espaço, dos brinquedos e das atrações, das mesas e das cadeiras, e a presença de 1 (um) gerente de festa durante o evento. Não estão incluídos limpeza, alimentação, bebidas, equipe de buffet, decoração, balões ou lembrancinhas, salvo itens contratados como adicional e listados na Cláusula 2.',
  8: 'Os horários deverão ser obedecidos, respeitando o início e o término já estabelecidos. Caso não haja outro evento posteriormente, a locação poderá ser prorrogada com o acréscimo de R$ 700,00 por hora ou fração superior a trinta minutos de tolerância. Em caso de permanência de convidados após o término do evento, será cobrada uma multa de R$ 175,00 a cada 15 minutos.',
  10: 'No caso de impossibilidade da CONTRATADA disponibilizar o espaço, ela devolverá o valor já pago pelo evento, pela mesma condição de pagamento que recebeu.',
  11: 'Alimentos, bebidas e materiais trazidos pelo CONTRATANTE ou por fornecedores contratados por ele são de inteira responsabilidade do CONTRATANTE, inclusive quanto à qualidade, à conservação e à quantidade. Fornecedores externos deverão seguir as orientações da CONTRATADA quanto a horário de montagem e desmontagem, acesso e uso das instalações.',
  13: 'A limpeza do espaço é de responsabilidade do CONTRATANTE. Ao término da locação, o espaço deverá ser devolvido limpo e nas mesmas condições em que foi entregue, livre de materiais do CONTRATANTE e de seus fornecedores.',
});

function exigir(condicao: boolean, onde: string): asserts condicao {
  if (!condicao) throw new Error(`Base jurídica do Aluguel do Salão divergente (${onde}).`);
}

export function renderizarContratoAluguelSalao(input: GerarContratoOficialInput): ContratoOficialRenderizado {
  const pacote = input.snapshot.evento.pacote;
  exigir(ehAluguelDoSalao(pacote), 'pacote');
  const perfil = perfilAluguelSalao(input.templateVersao ?? PERFIL_ALUGUEL_SALAO.templateVersao);
  exigir(perfil !== null, 'versão');
  // Base: contrato de festa da mesma versão (V7, V8 ou V9, cláusulas iguais) de um pacote sem excedente configurado; as cláusulas de festa são todas substituídas.
  const snapshot = structuredClone(input.snapshot);
  snapshot.evento.pacote = { ...snapshot.evento.pacote, codigo: 'COMPACTA' };
  const renderizarFesta = { 7: renderizarContratoOficialFestasV7, 8: renderizarContratoOficialFestasV8, 9: renderizarContratoOficialFestasV9 }[perfil.templateVersao];
  const festa = renderizarFesta({ ...input, snapshot, templateVersao: perfil.templateVersao });
  const c = (numero: number) => {
    const clausula = festa.clausulas[numero - 1];
    exigir(clausula?.numero === numero, `Cláusula ${numero}`);
    return clausula;
  };
  exigir(festa.clausulas.length === 18, 'número de cláusulas');

  const objeto = c(1);
  exigir(INICIO_OBJETO_FESTA.test(objeto.texto) && PESSOAS_FESTA.test(objeto.texto), 'Cláusula 1');
  const textoObjeto = objeto.texto
    .replace(INICIO_OBJETO_FESTA, 'O presente contrato tem como objeto a locação do espaço da KidMais Festas para realização de evento do CONTRATANTE, de acordo com as especificações constantes no Resumo da Contratação. O evento será realizado no dia ')
    // Felipe 09/12: o número de convidados do aluguel fica em branco, para a Kidmais preencher (mesas e cadeiras limitadas).
    .replace(PESSOAS_FESTA, `, para até ${ESPACO_CONVIDADOS} pessoas, na KidMais Festas localizada na `);
  const destaquesObjeto = (objeto.destaques ?? []).slice(1).filter((d) => !/^\d+ pessoas$/.test(d));

  const valor = c(2);
  exigir(VALOR_FESTA.test(valor.texto), 'Cláusula 2');
  const desistencia = c(9);
  exigir(DESISTENCIA_FESTA.test(desistencia.texto), 'Cláusula 9');
  exigir(festa.preambulo.length === 1 && festa.preambulo[0].includes(PREAMBULO_FESTA), 'preâmbulo');

  const textos: Array<Pick<ContratoOficialClausula, 'texto' | 'destaques'>> = [
    { texto: textoObjeto, destaques: destaquesObjeto },
    { ...valor, texto: valor.texto.replace(VALOR_FESTA, 'O valor da locação contratada é de ') },
    { texto: CLAUSULAS_FIXAS_ALUGUEL[3] },
    { texto: CLAUSULAS_FIXAS_ALUGUEL[4] },
    { texto: CLAUSULAS_FIXAS_ALUGUEL[5] },
    c(6),
    c(7),
    { texto: CLAUSULAS_FIXAS_ALUGUEL[8] },
    { ...desistencia, texto: desistencia.texto.replace(DESISTENCIA_FESTA, 'valor total da locação contratada') },
    { texto: CLAUSULAS_FIXAS_ALUGUEL[10] },
    { texto: CLAUSULAS_FIXAS_ALUGUEL[11] },
    c(13),
    { texto: CLAUSULAS_FIXAS_ALUGUEL[13] },
    c(15),
    c(18),
  ];
  const clausulas: ContratoOficialClausula[] = textos.map(({ texto, destaques }, i) =>
    destaques ? { numero: i + 1, texto, destaques } : { numero: i + 1, texto });

  return {
    ...festa,
    titulo: 'CONTRATO DE LOCAÇÃO DE ESPAÇO PARA EVENTO',
    subtitulo: pacote.nome.toUpperCase(),
    pacoteCodigo: pacote.codigo,
    pacoteNome: pacote.nome,
    preambulo: [festa.preambulo[0].replace(PREAMBULO_FESTA, 'Contrato de Locação de Espaço para realização de evento')],
    clausulas,
    modeloCodigo: perfil.modeloCodigo,
    templateVersao: perfil.templateVersao,
  };
}
