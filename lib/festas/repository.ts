import type {DbExecutor} from '../db/contracts';
import {travarConfiguracaoAgenda} from '../agenda/trava-configuracao';
import {papelClienteInstalado} from '../contratos/papel-cliente-instalado';
export type Registro={id:string;[key:string]:unknown};
export type Festa=Registro & {contrato_id:string;revisao:number;versao_contratual_criacao_id:string};
export type Contrato={id:string;fechamento_id:string;status:string;cancelado_em:string|null;versao_id:string;estado:string;status_versao:string;numero_versao:number;snapshot:{evento:{convidados:number;convidadosFaturados?:number;data:string};[key:string]:unknown}};
export async function contrato(tx:DbExecutor,id:string,lock=false):Promise<Contrato>{
 // Liberar agenda com mais de um salão (rodada 2): empresa → configuração COMPARTILHADA antes da primeira trava de linha (convites e festas).
 if(lock){const pre=(await tx.query<{fechamento_id:string;empresa_id:string|null}>('SELECT c.fechamento_id,f.empresa_id::text empresa_id FROM contratos c JOIN fechamentos f ON f.id=c.fechamento_id WHERE c.id=$1',[id])).rows[0];if(pre?.empresa_id)await travarConfiguracaoAgenda(tx,pre.empresa_id,{modo:'COMPARTILHADA',linha:'KEY_SHARE'});if(pre)await tx.query('SELECT id FROM fechamentos WHERE id=$1 FOR UPDATE',[pre.fechamento_id]);await tx.query('SELECT id FROM contratos WHERE id=$1 FOR UPDATE',[id]);await tx.query('SELECT contrato_id FROM contrato_fluxos WHERE contrato_id=$1 FOR UPDATE',[id]);}
 return (await tx.query<Contrato>(`SELECT c.id,c.fechamento_id,c.status,c.cancelado_em::text,f.versao_vigente_id versao_id,e.estado,v.status status_versao,v.numero_versao,v.snapshot FROM contratos c JOIN contrato_fluxos f ON f.contrato_id=c.id JOIN contrato_versoes v ON v.id=f.versao_vigente_id LEFT JOIN contrato_edicoes e ON e.contrato_versao_id=v.id WHERE c.id=$1`,[id])).rows[0];
}
export async function filhos(tx:DbExecutor,id:string){
 const result:Record<string,Registro[]>={};
 for(const table of ['tarefas','pendencias','contagens_convidados','solicitacoes','eventos'])result[table]=(await tx.query<Registro>(`SELECT * FROM festa_${table} WHERE festa_id=$1 ORDER BY ${table==='eventos'||table==='contagens_convidados'?'sequencia':'id'}`,[id])).rows;
 result.buffet=(await tx.query<Registro>('SELECT festa_id id,* FROM festa_buffet WHERE festa_id=$1',[id])).rows;
 return result;
}
export async function contagens(tx:DbExecutor,f:Festa){
 const atuais=(await tx.query<Registro>(`WITH RECURSIVE cadeia AS (
 SELECT c.id raiz,c.id,c.observado_em,c.sequencia ordem,c.total_presentes FROM festa_contagens_convidados c WHERE festa_id=$1 AND corrige_contagem_id IS NULL
 UNION ALL SELECT p.raiz,c.id,p.observado_em,p.ordem,c.total_presentes FROM cadeia p JOIN festa_contagens_convidados c ON c.corrige_contagem_id=p.id WHERE c.festa_id=$1)
 SELECT * FROM cadeia p WHERE NOT EXISTS(SELECT 1 FROM festa_contagens_convidados c WHERE c.corrige_contagem_id=p.id) ORDER BY observado_em DESC,ordem DESC LIMIT 1`,[f.id])).rows[0]??null;
 return {atual:atuais};
}

// 124 (PAPEL_CLIENTE): também é elegível a versão assinada eletronicamente SÓ pelo buffet e em papel pelo cliente, com o
// registro da Gestão. O PostgreSQL resolve contrato_assinaturas_papel antes de avaliar o filtro do método (42P01 sem a 124,
// achado do Astra), então o ramo papel só entra no SQL quando a tabela existe; sem a 124 fica o predicado anterior, intacto.
const elegivelBase="c.status='ASSINADO' AND v.status='ASSINADA' AND e.estado='CONCLUIDA' AND ";
const duasDigitais="(SELECT count(DISTINCT a.parte) FROM contrato_assinaturas a WHERE a.contrato_versao_id=v.id AND a.parte IN ('KIDMAIS','CLIENTE'))=2";
const ramoPapel="(v.aceite_metodo='PAPEL_CLIENTE' AND EXISTS(SELECT 1 FROM contrato_assinaturas_papel p WHERE p.contrato_versao_id=v.id AND p.contrato_id=c.id) AND (SELECT array_agg(DISTINCT a.parte::text) FROM contrato_assinaturas a WHERE a.contrato_versao_id=v.id)=ARRAY['KIDMAIS'])";
export function formalizacaoElegivelSql(com124:boolean){return com124?elegivelBase+'('+duasDigitais+' OR '+ramoPapel+')':elegivelBase+duasDigitais;}
export async function sqlFormalizacaoElegivel(tx:DbExecutor){return formalizacaoElegivelSql(await papelClienteInstalado(tx));}
export async function formalizacaoCompleta(tx:DbExecutor,versaoId:string){return (await tx.query(`SELECT v.id FROM contratos c JOIN contrato_fluxos cf ON cf.contrato_id=c.id JOIN contrato_versoes v ON v.id=cf.versao_vigente_id JOIN contrato_edicoes e ON e.contrato_versao_id=v.id WHERE v.id=$1 AND ${await sqlFormalizacaoElegivel(tx)}`,[versaoId])).rows.length>0;}
