import { useRef, useState } from 'react';
import { cepNaTela, cepSoNumeros, completarPeloCep, consultarCep, type AchadoPeloCep } from '@/lib/equipe-app/cep';
import { UFS, type Endereco } from '@/lib/equipe-app/endereco-texto';
import e from './AppEquipe.module.css';
import { Campo } from './pecas';

/** Endereço da pessoa, no cadastro e no perfil. O CEP completo busca rua, bairro, cidade e estado; tudo continua editável. Com `opcional`, só é exigido depois que ela começa a preencher. */
export function CamposEndereco({ valor, mudar, opcional = false }: { valor: Endereco; mudar: (v: Endereco | ((atual: Endereco) => Endereco)) => void; opcional?: boolean }) {
  const exige = !opcional || Object.values(valor).some(v => v.trim());
  const campo = (k: keyof Endereco) => ({ id: 'end-' + k, value: valor[k], required: exige && k !== 'complemento', onChange: (ev: React.ChangeEvent<HTMLInputElement>) => mudar({ ...valor, [k]: ev.target.value }) });
  const [aviso, setAviso] = useState(''), vez = useRef(0), anterior = useRef<AchadoPeloCep | null>(null);
  async function mudarCep(texto: string) {
    const cep = cepSoNumeros(texto), pedido = { ...valor, cep: cepNaTela(texto) };
    mudar(pedido);
    if (cep === cepSoNumeros(valor.cep)) return;
    const minha = ++vez.current;
    if (cep.length < 8) return setAviso('');
    setAviso('Buscando o endereço…');
    try {
      const achado = await consultarCep(cep);
      if (minha !== vez.current) return;
      if (!achado) return setAviso('CEP não encontrado. Confira o número ou preencha o endereço.');
      const antes = anterior.current;
      anterior.current = achado;
      mudar(atual => completarPeloCep(atual, pedido, achado, antes));
      setAviso(achado.logradouro ? 'Endereço encontrado. Confira e coloque o número.' : 'Cidade encontrada. Complete a rua, o número e o bairro.');
    } catch { if (minha === vez.current) setAviso('Não deu para buscar o CEP agora. Preencha o endereço.'); }
  }
  return <>
    <Campo nome="CEP" inputMode="numeric" autoComplete="postal-code" maxLength={10} {...campo('cep')} value={cepNaTela(valor.cep)} onChange={ev => void mudarCep(ev.target.value)} />
    <p className={e.nota} role="status">{aviso || 'Com o CEP, a gente preenche o resto para você conferir.'}</p>
    <Campo nome="Rua ou quadra" autoComplete="address-line1" maxLength={160} {...campo('logradouro')} />
    <Campo nome="Número (sem número, escreva S/N)" maxLength={20} autoComplete="off" {...campo('numero')} />
    <Campo nome="Complemento (opcional)" autoComplete="address-line2" maxLength={80} {...campo('complemento')} />
    <Campo nome="Bairro" autoComplete="address-level3" maxLength={80} {...campo('bairro')} />
    <Campo nome="Cidade" autoComplete="address-level2" maxLength={80} {...campo('cidade')} />
    <div className={e.campo}><label htmlFor="end-uf">Estado</label><select id="end-uf" required={exige} autoComplete="address-level1" value={valor.uf} onChange={ev => mudar({ ...valor, uf: ev.target.value })}>
      <option value="">Escolha</option>{UFS.map(u => <option key={u}>{u}</option>)}</select></div>
  </>;
}
