import test from 'node:test';
import assert from 'node:assert/strict';
import type { DbExecutor } from '../db/contracts';
import { validarAmbienteFesta } from './ambiente.ts';
import { assinaturaEstruturaFesta016, assinaturaEstruturaFestaAtual, assinaturaEstruturaFestaCom104, assinaturaEstruturaFestaCom160, assinaturasEstruturaFestaAceitas } from './estrutura-016.ts';

test('estrutura final independe do nome físico do banco',async()=>{
    const tx={query:async(sql:string)=>{assert(!/current_database|kidmais_016_/i.test(sql));assert(!/\b(CREATE|ALTER|INSERT|UPDATE|DELETE|DROP)\b/.test(sql));return {rows:[{assinatura:assinaturaEstruturaFestaAtual,valida:true,nome:'kidmais_cloud_producao'}],rowCount:1};}} as DbExecutor;
    await validarAmbienteFesta(tx);
});
test('estrutura ausente/incompleta ou falha de catálogo devolve erro seguro',async()=>{
    for(const tx of [{query:async()=>({rows:[],rowCount:0})},{query:async()=>({rows:[{assinatura:'incompleta'}],rowCount:1})},{query:async()=>{throw Error('senha e SQL internos');}}]){
        await assert.rejects(validarAmbienteFesta(tx as DbExecutor),e=>e instanceof Error&&'status' in e&&e.status===503&&e.message==='Módulo Festa indisponível: instalação não validada.');
    }
});

test('baseline 016 válida sem delta 019 não habilita a formalização',async()=>{
    const tx={query:async()=>({rows:[{assinatura:assinaturaEstruturaFestaAtual,valida:false}],rowCount:1})} as DbExecutor;
    await assert.rejects(validarAmbienteFesta(tx),/instalação não validada/);
});

// S-E (plano rev. 4.1, R41-5): o consumidor real aceita exatamente os dois estados conhecidos, antes e depois da 104.
test('104: aceita só a estrutura antes e a depois da 104; a 016 pura e qualquer outra são recusadas',async()=>{
    assert.equal(assinaturasEstruturaFestaAceitas.length,3);
    assert.equal(new Set(assinaturasEstruturaFestaAceitas).size,3);
    for(const a of assinaturasEstruturaFestaAceitas)assert.match(a,/^[0-9a-f]{64}$/);
    assert.deepEqual([...assinaturasEstruturaFestaAceitas],[assinaturaEstruturaFestaAtual,assinaturaEstruturaFestaCom104,assinaturaEstruturaFestaCom160]);
    const com=(assinatura:string)=>({query:async()=>({rows:[{assinatura,valida:true}],rowCount:1})}) as DbExecutor;
    for(const a of assinaturasEstruturaFestaAceitas)await validarAmbienteFesta(com(a));
    for(const a of [assinaturaEstruturaFesta016,'0'.repeat(64),assinaturaEstruturaFestaCom104.toUpperCase()])
        await assert.rejects(validarAmbienteFesta(com(a)),/instalação não validada/);
});
