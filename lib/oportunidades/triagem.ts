import { z } from 'zod';
import type { DbExecutor } from '../db/contracts.ts';
import { registrarAuditoria } from '../clientes/repositories/auditoria.repository.ts';
import { exigirContatoEditavel } from '../marketing/conversao.ts';
import { conflito, naoEncontrado } from '../marketing/erros.ts';
import { chaveTravaTelefone, variantesTelefone } from '../marketing/contatos.ts';
import { SQL_SAIDA_DA_EQUIPE } from './mensagem-proposta.ts';
import { FRASE_RETORNO_EQUIPE, sqlDataPrometida, sinaisDoPainel } from './fila-comercial.ts';
import { ambienteDoDeploy } from './ambiente.ts';
import { hojeSaoPaulo } from '../marketing/utm.ts';
import { acaoAberta, temRascunhoFollowup } from './service.ts';

export const MOTIVOS_ARQUIVO = ['TESTE', 'FORNECEDOR', 'ENGANO'] as const;

export const pedidoTriagem = z.object({
  acao: z.literal('triagem'),
  operacao: z.enum(['arquivar','restaurar','atender','spam','duplicado']),
  contatos: z.array(z.object({
    id: z.string().uuid().toLowerCase(), versao: z.string().regex(/^[0-9]+$/),
    esperada: z.string().uuid().nullable(), versaoAcao: z.string().regex(/^[0-9]+$/).optional(), promessa: z.string().uuid().optional(),
  }).strict()).min(1).max(25),
  motivo: z.enum(MOTIVOS_ARQUIVO).optional(),
  original: z.string().uuid().toLowerCase().optional(),
}).strict().refine(p => new Set(p.contatos.map(i=>i.id)).size===p.contatos.length
  && (p.contatos.length===1 || ['arquivar','restaurar','spam'].includes(p.operacao))
  && (p.motivo === undefined || p.operacao === 'arquivar')
  && (p.operacao==='duplicado' ? !!p.original && p.original!==p.contatos[0].id : !p.original));

type Pedido = z.infer<typeof pedidoTriagem>;
export function destino(status:string, op:Pedido['operacao']) {
  if(op==='restaurar'){
    if(status==='ARQUIVADO_ATENDIMENTO') return 'EM_ATENDIMENTO';
    if(['ARQUIVADO','SPAM','DUPLICADO'].includes(status)) return 'NOVO';
  } else if(status==='NOVO' || status==='EM_ATENDIMENTO'){
    if(op==='atender' && status==='NOVO') return 'EM_ATENDIMENTO';
    if(op==='arquivar') return status==='NOVO'?'ARQUIVADO':'ARQUIVADO_ATENDIMENTO';
    if(status==='NOVO' && op==='spam') return 'SPAM';
    if(status==='NOVO' && op==='duplicado') return 'DUPLICADO';
  }
  return conflito('O contato mudou de etapa. Atualize antes de continuar.');
}

export async function temTriagem(tx:DbExecutor){
  return (await tx.query<{ok:boolean}>(`SELECT EXISTS (SELECT 1 FROM pg_constraint
    WHERE conrelid=to_regclass('public.marketing_contatos') AND conname='marketing_contatos_triagem_ck' AND convalidated) AS ok`)).rows[0]?.ok===true;
}

// A rota executa o lote em uma única transação. Nenhuma resolução ou criação de cliente nesta operação.
export async function triar(tx:DbExecutor,empresa:string,usuario:string,entrada:unknown){
  const p=pedidoTriagem.parse(entrada);
  if(!await temTriagem(tx)) conflito('A triagem ainda não foi habilitada neste ambiente.');
  const ids=p.contatos.map(c=>c.id);
  if(p.original) ids.push(p.original);
  // A captura do Wall-E também trava conversa antes do cartão. A releitura seguinte
  // usa outra instrução para enxergar o compromisso confirmado por quem estava gravando.
  const verificar=['arquivar','spam','duplicado'].includes(p.operacao) && await temRascunhoFollowup(tx);
  const emEnvio:string[]=[];
  if(p.operacao==='restaurar'){
    // A captura verifica os cartões ativos sob esta mesma trava antes de buscar o arquivado.
    // Obter as chaves em ordem, antes de travar cartões. A versão abaixo invalida uma troca de telefone.
    const tels=await tx.query<{telefone:string}>(`SELECT DISTINCT telefone FROM marketing_contatos
      WHERE empresa_id=$1 AND id=ANY($2::uuid[]) AND telefone IS NOT NULL AND fechamento_id IS NULL`,[empresa,ids]);
    const chaves=new Set(tels.rows.map(r=>chaveTravaTelefone(empresa,r.telefone)));
    for(const chave of [...chaves].sort()) await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))',[chave]);
  }
  if(verificar){
    try{
      const conversas=await tx.query<{id:string}>(`SELECT cv.id FROM whatsapp_atendimento_conversas cv
        JOIN whatsapp_atendimento_oportunidades w ON w.conversa_id=cv.id AND w.empresa_id=cv.empresa_id AND w.ambiente=cv.ambiente
        WHERE cv.empresa_id=$1 AND w.contato_id=ANY($2::uuid[]) AND cv.ambiente=$3 AND w.anonimizado_em IS NULL
        ORDER BY cv.id FOR UPDATE OF cv NOWAIT`,[empresa,ids,ambienteDoDeploy()]);
      // O retorno do provedor e o worker mudam a mensagem sem travar a conversa.
      // Reter as saídas que podem mudar a promessa até o commit do lote.
      if(conversas.rows.length){
        const mensagens=await tx.query<{id:string;estado:string;recente:boolean}>(`SELECT m.id,m.estado,
          greatest(m.iniciada_em,m.criada_em)>statement_timestamp()-interval '1 hour' AS recente
          FROM whatsapp_atendimento_mensagens m
          WHERE m.empresa_id=$1 AND m.ambiente=$2 AND m.conversa_id=ANY($3::uuid[])
            AND m.direcao='SAIDA' AND m.estado IN ('PENDENTE','ENVIANDO','INCERTO','SUBMETIDA','FALHOU')
            AND ${SQL_SAIDA_DA_EQUIPE}
            AND ${sqlDataPrometida('m.texto',"(m.criada_em AT TIME ZONE 'America/Sao_Paulo')::date",'$4')} IS NOT NULL
          ORDER BY m.id FOR UPDATE OF m NOWAIT`,[empresa,ambienteDoDeploy(),conversas.rows.map(c=>c.id),FRASE_RETORNO_EQUIPE]);
        // Manter até as travas de mensagens antigas, mas não congelar o cartão por um envio sem prova.
        for(const m of mensagens.rows) if(m.recente&&['PENDENTE','ENVIANDO','INCERTO'].includes(m.estado)) emEnvio.push(m.id);
      }
    }catch(e){
      if((e as {code?:string}).code==='55P03') conflito('Conversa em atualização. Atualize antes de continuar.');
      throw e;
    }
  }
  const linhas=(await tx.query<{id:string;status:string;versao:string;telefone:string|null;email:string|null;estabelecimento_id:string|null}>(`
    SELECT id,status,xmin::text AS versao,telefone,email,estabelecimento_id
    FROM marketing_contatos WHERE empresa_id=$1 AND id=ANY($2::uuid[]) AND fechamento_id IS NULL
    ORDER BY id FOR UPDATE`,[empresa,ids])).rows;
  if(linhas.length!==ids.length) naoEncontrado();
  for(const c of linhas) await exigirContatoEditavel(tx,c.id);
  const sinais=verificar?await sinaisDoPainel(tx,empresa,hojeSaoPaulo(),ids,Date.now(),emEnvio):[];
  const posicao=p.contatos.findIndex(c=>sinais.some(i=>i.id===c.id&&i.aguardar));
  if(posicao>=0) conflito('Há um retorno em envio no contato da posição '+(posicao+1)+' da seleção. Confira a conversa e atualize antes de continuar.');
  const promessas=new Map(sinais.map(i=>[i.id,i.promessa]));
  const original=linhas.find(c=>c.id===p.original);
  const transicoes = [];
  for(const c of linhas){
    if(c.id===p.original) continue;
    const alvo=p.contatos.find(a=>a.id===c.id)!;
    const aberta=await acaoAberta(tx,empresa,{id:c.id,tipo:'CONTATO'});
    if(c.versao!==alvo.versao || (aberta?.id??null)!==alvo.esperada || aberta?.versao!==alvo.versaoAcao) conflito();
    if(verificar && (promessas.get(c.id)??null)!==(alvo.promessa??null))
      conflito('O retorno combinado mudou. Atualize e confira o compromisso antes de continuar.');
    if(original && (!['NOVO','EM_ATENDIMENTO'].includes(original.status) ||
       original.estabelecimento_id!==c.estabelecimento_id ||
       !(c.telefone && original.telefone===c.telefone || c.email && original.email===c.email)))
      conflito('Escolha um contato ativo da mesma unidade com telefone ou e-mail igual.');
    transicoes.push({ c, alvo, status: destino(c.status,p.operacao) });
  }
  const alterados=[];
  for (const {c, alvo, status} of transicoes) {
    const novo=(await tx.query<{versao:string}>(`UPDATE marketing_contatos SET status=$3, atualizado_por=$4,
      atualizado_em=clock_timestamp() WHERE empresa_id=$1 AND id=$2 AND fechamento_id IS NULL RETURNING xmin::text AS versao`,
      [empresa,c.id,status,usuario])).rows[0];
    if(!novo) conflito();
    await registrarAuditoria({atorTipo:'USUARIO',usuarioId:usuario,
      acao:'OPORTUNIDADE_TRIAGEM',entidadeTipo:'MARKETING_CONTATO',entidadeId:c.id,
      origem:'CRM_INTERNO',dadosAntes:{status:c.status},dadosDepois:{status,empresaId:empresa,originalId:p.original,...(p.motivo ? {motivo:p.motivo} : {})}},tx);
    alterados.push({...alvo,versao:novo.versao});
  }
  if(p.operacao==='restaurar'){
    const pares=linhas.flatMap(c => c.telefone ? variantesTelefone(c.telefone).map(t => [c.id,t]) : []);
    if(pares.length){
      const com132=(await tx.query<{ok:boolean}>("SELECT to_regclass('public.whatsapp_atendimento_oportunidades') IS NOT NULL AS ok")).rows[0]?.ok;
      const corte=com132 ? "AND NOT EXISTS (SELECT 1 FROM whatsapp_atendimento_oportunidades w WHERE w.contato_id=k.id AND w.empresa_id=k.empresa_id AND (w.ambiente IS DISTINCT FROM $4::text OR w.anonimizado_em IS NOT NULL))" : '';
      const coincidencia=await tx.query<{ok:boolean}>(`SELECT EXISTS (
        SELECT 1 FROM marketing_contatos k
        JOIN unnest($2::uuid[], $3::text[]) AS restaurado(id,telefone) ON restaurado.telefone=k.telefone AND restaurado.id<>k.id
        WHERE k.empresa_id=$1::uuid AND k.fechamento_id IS NULL AND k.status IN ('NOVO','EM_ATENDIMENTO') ${corte}
      ) AS ok`,[empresa,pares.map(p=>p[0]),pares.map(p=>p[1]),...(com132?[ambienteDoDeploy()]:[])]);
      if(coincidencia.rows[0]?.ok) return {alterados,telefoneJaAtivo:true as const};
    }
  }
  return {alterados};
}
