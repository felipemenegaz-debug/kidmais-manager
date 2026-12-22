import type { ResultadoNome } from '@/lib/integracoes/meta/nomes';
import estilos from './RevisaoNomeWhatsapp.module.css';

const rotulos = {
  APPROVED: 'Aprovado', REJECTED: 'Rejeitado', PENDING: 'Em análise', DEFERRED: 'Decisão adiada',
};
const motivos: Record<string, string> = {
  NAME_ENDCLIENT_NOTRELATED: 'O vínculo entre o nome solicitado e a empresa não ficou claro.',
  NAME_FORMAT_UNACCEPTABLE: 'A formatação do nome não foi aceita.',
  NAME_EMPLOYEE_ISSUE: 'O nome contém uma identificação pessoal ou de funcionário.',
};
const dataBR = new Intl.DateTimeFormat('pt-BR', {
  dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Sao_Paulo',
});

export function RevisaoNomeWhatsapp({ resultado }: { resultado: ResultadoNome }) {
  const { nome, decisao, motivo, data, final } = resultado;
  return <div className={estilos.item}>
    <div className={estilos.linha}>
      <strong>{nome}</strong>
      <span className={estilos.selo} data-decisao={decisao}>{rotulos[decisao]}</span>
    </div>
    <small>Final {final} · <time dateTime={data}>{dataBR.format(new Date(data))}</time> (Brasília)</small>
    {decisao === 'REJECTED' && <p>{motivo
      ? <>Motivo da Meta: {Object.hasOwn(motivos, motivo) ? motivos[motivo] : motivo}</>
      : 'A Meta não informou o motivo da rejeição.'}</p>}
  </div>;
}
