import { UFS, type Endereco } from '@/lib/equipe-app/endereco-texto';
import e from './AppEquipe.module.css';
import { Campo } from './pecas';

/** Endereço da pessoa, no cadastro e no perfil. Com `opcional`, só é exigido depois que ela começa a preencher. */
export function CamposEndereco({ valor, mudar, opcional = false }: { valor: Endereco; mudar: (v: Endereco) => void; opcional?: boolean }) {
  const exige = !opcional || Object.values(valor).some(v => v.trim());
  const campo = (k: keyof Endereco) => ({ id: 'end-' + k, value: valor[k], required: exige && k !== 'complemento', onChange: (ev: React.ChangeEvent<HTMLInputElement>) => mudar({ ...valor, [k]: ev.target.value }) });
  return <>
    <Campo nome="CEP" inputMode="numeric" autoComplete="postal-code" maxLength={10} {...campo('cep')} />
    <Campo nome="Rua ou quadra" autoComplete="address-line1" maxLength={160} {...campo('logradouro')} />
    <Campo nome="Número (sem número, escreva S/N)" maxLength={20} autoComplete="off" {...campo('numero')} />
    <Campo nome="Complemento (opcional)" autoComplete="address-line2" maxLength={80} {...campo('complemento')} />
    <Campo nome="Bairro" autoComplete="address-level3" maxLength={80} {...campo('bairro')} />
    <Campo nome="Cidade" autoComplete="address-level2" maxLength={80} {...campo('cidade')} />
    <div className={e.campo}><label htmlFor="end-uf">Estado</label><select id="end-uf" required={exige} autoComplete="address-level1" value={valor.uf} onChange={ev => mudar({ ...valor, uf: ev.target.value })}>
      <option value="">Escolha</option>{UFS.map(u => <option key={u}>{u}</option>)}</select></div>
  </>;
}
