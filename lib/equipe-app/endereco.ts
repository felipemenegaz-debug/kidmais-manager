import type { DbExecutor } from '../db/contracts';
import { exigir } from '../festas/domain';
import { somenteDigitos } from '../acessos/validacao';
import { letras } from './textos';
import { UFS, type Endereco } from './endereco-texto';

/** Endereço da conta do aplicativo (M02-F5b, migration 178). Só a própria pessoa grava; no buffet, só a Gestão vê. */
export async function cadastroAppInstalado(tx: DbExecutor) {
  return (await tx.query<{ ok: boolean }>(`SELECT to_regclass('public.equipe_cadastro_codigos') IS NOT NULL AND to_regclass('public.equipe_cadastro_pedidos') IS NOT NULL
    AND to_regclass('public.equipe_pessoa_enderecos') IS NOT NULL AS ok`)).rows[0]?.ok === true;
}

const limpo = (v: string) => v.trim().replace(/\s+/g, ' ');
export function conferirEndereco(i: Endereco | undefined): Endereco {
  exigir(i, 'Preencha seu endereço.', 400);
  const r: Endereco = { cep: somenteDigitos(i.cep), logradouro: limpo(i.logradouro), numero: limpo(i.numero), complemento: limpo(i.complemento), bairro: limpo(i.bairro),
    cidade: limpo(i.cidade), uf: i.uf.trim().toUpperCase() };
  exigir(/^\d{8}$/.test(r.cep), 'Confira o CEP, com 8 números.', 400);
  exigir(letras(r.logradouro) >= 2 && letras(r.logradouro) <= 160, 'Confira a rua ou quadra.', 400);
  exigir(letras(r.numero) >= 1 && letras(r.numero) <= 20, 'Confira o número. Sem número, escreva S/N.', 400);
  exigir(letras(r.complemento) <= 80, 'O complemento ficou comprido. Use até 80 letras.', 400);
  exigir(letras(r.bairro) >= 2 && letras(r.bairro) <= 80, 'Confira o bairro.', 400);
  exigir(letras(r.cidade) >= 2 && letras(r.cidade) <= 80, 'Confira a cidade.', 400);
  exigir((UFS as readonly string[]).includes(r.uf), 'Escolha o estado.', 400);
  return r;
}

/** Grava o endereço e diz se mudou. Chame com a pessoa já presa. */
export async function gravarEndereco(tx: DbExecutor, pessoaId: string, e: Endereco) {
  return ((await tx.query(`INSERT INTO equipe_pessoa_enderecos AS x (pessoa_id,cep,logradouro,numero,complemento,bairro,cidade,uf) VALUES($1,$2,$3,$4,$5,$6,$7,$8)
    ON CONFLICT (pessoa_id) DO UPDATE SET cep=excluded.cep,logradouro=excluded.logradouro,numero=excluded.numero,complemento=excluded.complemento,bairro=excluded.bairro,
      cidade=excluded.cidade,uf=excluded.uf,atualizado_em=clock_timestamp()
    WHERE (x.cep,x.logradouro,x.numero,x.complemento,x.bairro,x.cidade,x.uf) IS DISTINCT FROM (excluded.cep,excluded.logradouro,excluded.numero,excluded.complemento,excluded.bairro,excluded.cidade,excluded.uf)
    RETURNING pessoa_id`, [pessoaId, e.cep, e.logradouro, e.numero, e.complemento || null, e.bairro, e.cidade, e.uf])).rowCount ?? 0) > 0;
}

export async function lerEndereco(tx: DbExecutor, pessoaId: string): Promise<Endereco | null> {
  return (await tx.query<Endereco>(`SELECT cep,logradouro,numero,COALESCE(complemento,'') AS complemento,bairro,cidade,uf FROM equipe_pessoa_enderecos WHERE pessoa_id=$1::uuid`, [pessoaId])).rows[0] ?? null;
}
