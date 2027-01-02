"use client";

import { useState } from "react";
import { aoDigitar } from "@/lib/equipe-app/data-digitada";
import { textoIdadeDaFesta, type IdadeDaFesta } from "@/lib/clientes/data-nascimento";

/**
 * Nascimento e idade do aniversariante na contratação (site e proposta). Com a data, a idade é calculada e deixa de ser
 * perguntada. Cadastro que já tem a data mostra só a idade: a data guardada não aparece nem se troca por aqui.
 */
export function CamposIdade({ id, rotuloIdade, guardada, texto, erroData, erroExterno, calculada, idade, aoMudarData, aoMudarIdade, classes }: {
  id: string; rotuloIdade: string; /** O cadastro escolhido já tem a data. */ guardada: boolean;
  texto: string; erroData: string | null; /** Erro já mostrado pela página (ao tentar seguir). */ erroExterno?: string | null;
  calculada: IdadeDaFesta | null; idade: number | ""; aoMudarData: (texto: string) => void; aoMudarIdade: (idade: number | "") => void;
  classes: { campo: string; erro: string; idade: string };
}) {
  const [conferir, setConferir] = useState(false);
  const erro = erroExterno || (conferir ? erroData : null);
  return <>
    {!guardada && (
      <div className={classes.campo}>
        <label htmlFor={id}>Data de nascimento (opcional)</label>
        <input id={id} type="text" inputMode="numeric" autoComplete="off" placeholder="dd/mm/aaaa" value={texto}
          aria-invalid={erro ? true : undefined} aria-describedby={`${erro ? `${id}-erro ` : ""}${id}-ajuda`}
          onChange={(e) => {
            const novo = aoDigitar(e.target.value, texto, /Paste|Replacement|Drop/.test((e.nativeEvent as InputEvent).inputType ?? ""));
            setConferir(novo.length >= 10);
            aoMudarData(novo);
          }}
          onBlur={() => setConferir(true)} />
        {erro && <small id={`${id}-erro`} role="alert" className={classes.erro}>{erro}</small>}
        <small id={`${id}-ajuda`}>
          Serve para calcular a idade na festa. Só usamos para lembrar o próximo aniversário se você autorizar depois, na área “Minha festa”.{" "}
          <a href="/privacidade#tratamento-de-dados" target="_blank" rel="noopener">Aviso de privacidade</a>
        </small>
      </div>
    )}
    <div className={classes.campo}>
      {calculada ? <>
        <span>Idade na festa</span>
        <strong role="status" className={classes.idade}>{textoIdadeDaFesta(calculada)}</strong>
        {guardada && <small>Se a idade estiver errada, avise o buffet.</small>}
      </> : <>
        <label htmlFor={`${id}-idade`}>{rotuloIdade}</label>
        <input id={`${id}-idade`} type="number" min="0" max="120" step="1" value={idade}
          aria-describedby={guardada ? undefined : `${id}-idade-ajuda`}
          onChange={(e) => {
            const numeros = e.target.value.replace(/\D/g, "").slice(0, 3);
            aoMudarIdade(numeros ? Math.min(120, Number(numeros)) : "");
          }} />
        {!guardada && <small id={`${id}-idade-ajuda`}>Com a data de nascimento, calculamos a idade.</small>}
      </>}
    </div>
  </>;
}
