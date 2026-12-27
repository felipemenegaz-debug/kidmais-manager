import { useRef, useState } from 'react';
import { cepNaTela, cepSoNumeros, completarPeloCep, consultarCep, type AchadoPeloCep } from '@/lib/equipe-app/cep';
import { UFS, type Endereco } from '@/lib/equipe-app/endereco-texto';
import e from './AppEquipe.module.css';
import { Campo } from './pecas';

/** Endereço da pessoa, no cadastro e no perfil. O CEP completo busca rua, bairro, cidade e estado; tudo continua editável. Com `opcional`, só é exigido depois que ela começa a preencher. */
export function CamposEndereco({ valor, mudar, opcional = false }: { valor: Endereco; mudar: (v: Endereco | ((atual: Endereco) => Endereco)) => void; opcional?: boolean }) {
  const exige = !opcional || Object.values(valor).some(v => v.trim());
  // Campos em que a pessoa mexeu desde o último endereço preenchido: um CEP novo não troca o que ela escreveu no meio do caminho.
  const mexidos = useRef(new Set<keyof Endereco>()), preencheu = useRef(false);
  const trocar = (k: keyof Endereco, v: string) => { mexidos.current.add(k); mudar({ ...valor, [k]: v }); };
  const campo = (k: keyof Endereco) => ({ id: 'end-' + k, value: valor[k], required: exige && k !== 'complemento' });
  const [aviso, setAviso] = useState(''), vez = useRef(0), anterior = useRef<AchadoPeloCep | null>(null);
  async function mudarCep(texto: string) {
    const cep = cepSoNumeros(texto);
    mudar({ ...valor, cep: cepNaTela(texto) });
    if (cep === cepSoNumeros(valor.cep)) return;
    const minha = ++vez.current;
    if (cep.length < 8) return setAviso('');
    if (cep === anterior.current?.cep) return setAviso('Confira o endereço e o número.');
    if (preencheu.current) { mexidos.current.clear(); preencheu.current = false; }
    setAviso('Buscando o endereço…');
    try {
      const achado = await consultarCep(cep);
      if (minha !== vez.current) return;
      if (!achado) return setAviso('CEP não encontrado. Confira o número ou preencha o endereço.');
      const antes = anterior.current, ficam = new Set(mexidos.current);
      anterior.current = achado; preencheu.current = true;
      mudar(atual => completarPeloCep(atual, ficam, achado, antes));
      setAviso(achado.logradouro ? 'Endereço encontrado. Confira e coloque o número.' : 'Cidade encontrada. Complete a rua, o número e o bairro.');
    } catch { if (minha === vez.current) setAviso('Não deu para buscar o CEP agora. Preencha o endereço.'); }
  }
  return <>
    <Campo nome="CEP" inputMode="numeric" autoComplete="postal-code" maxLength={10} {...campo('cep')} value={cepNaTela(valor.cep)} onChange={ev => void mudarCep(ev.target.value)} />
    <p className={e.nota} role="status">{aviso || 'Com o CEP, a gente preenche o resto para você conferir.'}</p>
    <Campo nome="Rua ou quadra" autoComplete="address-line1" maxLength={160} {...campo('logradouro')} onChange={ev => trocar('logradouro', ev.target.value)} />
    <Campo nome="Número (sem número, escreva S/N)" maxLength={20} autoComplete="off" {...campo('numero')} onChange={ev => trocar('numero', ev.target.value)} />
    <Campo nome="Complemento (opcional)" autoComplete="address-line2" maxLength={80} {...campo('complemento')} onChange={ev => trocar('complemento', ev.target.value)} />
    <Campo nome="Bairro" autoComplete="address-level3" maxLength={80} {...campo('bairro')} onChange={ev => trocar('bairro', ev.target.value)} />
    <Campo nome="Cidade" autoComplete="address-level2" maxLength={80} {...campo('cidade')} onChange={ev => trocar('cidade', ev.target.value)} />
    <div className={e.campo}><label htmlFor="end-uf">Estado</label><select id="end-uf" required={exige} autoComplete="address-level1" value={valor.uf} onChange={ev => trocar('uf', ev.target.value)}>
      <option value="">Escolha</option>{UFS.map(u => <option key={u}>{u}</option>)}</select></div>
  </>;
}
