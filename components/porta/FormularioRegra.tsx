'use client';
import type { LimiteTipo, Regra } from '@/lib/porta/domain';
import { idadeEscrita } from '@/lib/porta/textos';
import ui from './porta.module.css';

const IDADES = [59, 71, 83];
const LIMITES: [LimiteTipo, string][] = [['TERCO_CONTRATADOS', 'Um terço dos contratados'], ['TERCO_PAGANTES', 'Um terço dos que pagam'], ['FIXO', 'Número fixo'], ['SEM_LIMITE', 'Sem limite']];
const OUTRAS = [['aniversariantePaga', 'Aniversariante'], ['familiaPaga', 'Pais e irmãos'], ['babaPaga', 'Babá']] as const;

/** Regra pronta para enviar: o número só acompanha o limite fixo, e "toda criança paga" não tem limite a escolher. */
export const regraCompleta = (r: Regra) => r.limiteTipo !== 'FIXO' || (r.limiteFixo !== null && Number.isInteger(r.limiteFixo) && r.limiteFixo >= 0 && r.limiteFixo <= 500);

/** "Quem não paga": o mesmo formulário em Configurações (próximas festas) e na porta (esta festa). */
export default function FormularioRegra({ regra, aoMudar, bloqueado = false, idadeTravada = false }: { regra: Regra; aoMudar: (r: Regra) => void; bloqueado?: boolean; idadeTravada?: boolean }) {
  const mudar = (parte: Partial<Regra>) => aoMudar({ ...regra, ...parte });
  const meses = regra.criancaGratisMeses, idades = meses === null || IDADES.includes(meses) ? IDADES : [...IDADES, meses].sort((a, b) => a - b);
  return <>
    <fieldset className={ui.grupo} disabled={bloqueado}><legend>Crianças</legend><div className={ui.campos}>
      <label>Criança não paga até<select value={meses ?? 'TODA'} disabled={idadeTravada} aria-describedby={idadeTravada ? 'idade-travada' : undefined}
        onChange={e => mudar(e.target.value === 'TODA' ? { criancaGratisMeses: null, limiteTipo: regra.limiteTipo === 'FIXO' && !regraCompleta(regra) ? 'TERCO_CONTRATADOS' : regra.limiteTipo } : { criancaGratisMeses: Number(e.target.value) })}>
        {idades.map(m => <option key={m} value={m}>{idadeEscrita(m)}</option>)}<option value="TODA">Toda criança paga</option></select></label>
      {meses !== null && <label>Limite de crianças que não pagam<select value={regra.limiteTipo} onChange={e => mudar({ limiteTipo: e.target.value as LimiteTipo, limiteFixo: e.target.value === 'FIXO' ? 15 : null })}>
        {LIMITES.map(([id, nome]) => <option key={id} value={id}>{nome}</option>)}</select></label>}
      {meses !== null && regra.limiteTipo === 'FIXO' && <label>Quantas crianças<input type="number" inputMode="numeric" min={0} max={500} step={1} required value={regra.limiteFixo ?? ''}
        aria-invalid={!regraCompleta(regra) || undefined} onChange={e => mudar({ limiteFixo: e.target.value === '' ? null : Number(e.target.value) })} /><small>De 0 a 500.</small></label>}
    </div>{idadeTravada && <p id="idade-travada" className={ui.aviso}>A idade não muda mais: já há crianças marcadas nesta festa. Para mudar, desfaça essas marcações e marque de novo.</p>}</fieldset>
    <fieldset className={ui.grupo} disabled={bloqueado}><legend>Outras pessoas</legend><div className={ui.campos}>
      {OUTRAS.map(([campo, nome]) => <label key={campo}>{nome}<select value={regra[campo] ? 'SIM' : 'NAO'} onChange={e => mudar({ [campo]: e.target.value === 'SIM' })}><option value="NAO">Não conta</option><option value="SIM">Conta como pagante</option></select></label>)}
    </div></fieldset>
    <p className={ui.aviso}>Confira com o seu contrato. O que estiver escrito nele vale para a festa assinada.</p>
  </>;
}
