"use client";

import { useEffect, useId, useState } from "react";
import familia from "../area-familia/AreaFamilia.module.css";

type Envios = { envios: Array<{ enviadoEm: string; aceiteSequencia: number }> };

const TETO = 10_485_760;
const FRASE_RECEBIDO = "Comprovante recebido. O buffet confere no extrato e confirma o sinal.";

async function lerEnvios(url: string): Promise<Envios | null> {
  const resposta = await fetch(url, { credentials: "same-origin", cache: "no-store" }).catch(() => null);
  if (!resposta?.ok) return null;
  const json = await resposta.json().catch(() => null) as { ok?: boolean; data?: Envios } | null;
  return json?.ok && json.data ? json.data : null;
}

/**
 * Envio do comprovante do Pix do sinal (plano r3.1, 145). Com a chave PRE_RESERVA_COMPROVANTE desligada a rota
 * responde 404 e este bloco não aparece. A família não vê estado por arquivo: a confirmação aparece no próprio pedido.
 */
export function EnviarComprovante({ url, aceiteSequencia, desabilitado, aoRecusarOferta, prazo, aoEnviar }: {
  url: string;
  aceiteSequencia: number;
  desabilitado: boolean;
  aoRecusarOferta?: () => void;
  /** Texto do prazo informativo (§5.2), já calculado no servidor. */
  prazo?: string | null;
  /** Comprovante aceito pelo servidor (202). Usado só para a medição do funil; nunca recebe o arquivo. */
  aoEnviar?: () => void;
}) {
  const [ligado, setLigado] = useState(false);
  const [envios, setEnvios] = useState(0);
  const [arquivo, setArquivo] = useState<File | null>(null);
  // Uma chave por arquivo escolhido: repetir o mesmo envio depois de uma falha de rede não grava duas vezes.
  const [chave, setChave] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const [mensagem, setMensagem] = useState("");
  const [erro, setErro] = useState("");
  const campo = useId();

  function aplicar(dados: Envios | null) {
    setLigado(dados !== null);
    setEnvios(dados ? dados.envios.filter(e => e.aceiteSequencia === aceiteSequencia).length : 0);
  }

  useEffect(() => {
    let vivo = true;
    void lerEnvios(url).then(dados => {
      if (!vivo) return;
      setLigado(dados !== null);
      setEnvios(dados ? dados.envios.filter(e => e.aceiteSequencia === aceiteSequencia).length : 0);
    });
    return () => { vivo = false; };
  }, [url, aceiteSequencia]);

  async function enviar() {
    if (!arquivo || ocupado) return;
    setErro("");
    setMensagem("");
    if (arquivo.size > TETO) { setErro("O arquivo passa de 10 MB. Envie uma foto ou PDF menor."); return; }
    setOcupado(true);
    try {
      const formulario = new FormData();
      formulario.append("arquivo", arquivo);
      formulario.append("aceiteSequencia", String(aceiteSequencia));
      formulario.append("chaveIdempotencia", chave);
      const resposta = await fetch(url, {
        method: "POST", credentials: "same-origin", cache: "no-store",
        // Com no-referrer, o navegador pode enviar Origin: null e o servidor recusa o POST.
        referrerPolicy: "same-origin", body: formulario,
      }).catch(() => null);
      const json = await resposta?.json().catch(() => null) as { ok?: boolean; codigo?: string; erro?: string } | null;
      if (resposta?.status === 202 && json?.ok) {
        setMensagem(FRASE_RECEBIDO);
        aoEnviar?.();
        setArquivo(null);
        setChave("");
        // Recontagem que falha não esconde o recibo: o envio já foi gravado.
        const dados = await lerEnvios(url);
        if (dados) aplicar(dados);
        return;
      }
      if (!resposta) { setErro("Sem conexão. Tente enviar de novo: o mesmo arquivo não é gravado duas vezes."); return; }
      setErro(json?.erro ?? "Não foi possível enviar o comprovante agora.");
      if (json?.codigo === "ACEITE_DESATUALIZADO" || json?.codigo === "SINAL_JA_CONFERIDO" || json?.codigo === "PEDIDO_FECHADO")
        aoRecusarOferta?.();
    } finally {
      setOcupado(false);
    }
  }

  if (!ligado) return null;
  return (
    <div data-bloco="enviar-comprovante" style={{ minWidth: 0 }}>
      {prazo && <p className={familia.texto} data-bloco="prazo-do-sinal">{prazo}</p>}
      <label htmlFor={campo} className={familia.texto}>Já pagou? Envie o comprovante do Pix (PDF, JPG ou PNG, até 10 MB).</label>
      {/* O campo de arquivo nativo tem largura fixa: sem o limite, alarga o cartão no celular (375 px). */}
      <input id={campo} type="file" accept="application/pdf,image/jpeg,image/png" disabled={desabilitado || ocupado}
        style={{ maxWidth: "100%", width: "100%" }}
        onChange={(evento) => {
          const escolhido = evento.target.files?.[0] ?? null;
          setArquivo(escolhido);
          setChave(escolhido ? crypto.randomUUID() : "");
          setErro("");
          setMensagem("");
        }} />
      <button type="button" className={familia.botao} disabled={!arquivo || desabilitado || ocupado} onClick={() => void enviar()}>
        {ocupado ? "Enviando…" : "Enviar comprovante"}
      </button>
      {envios > 0 && !mensagem && <p className={familia.texto}>Você já enviou {envios === 1 ? "1 comprovante" : `${envios} comprovantes`} para esta oferta.</p>}
      {mensagem && <p className={familia.texto} role="status">{mensagem}</p>}
      {erro && <p className={familia.erro} role="alert">{erro}</p>}
    </div>
  );
}
