import { useRef, useState } from 'react';
import { cepAoDigitar, cepNaTela, cepSoNumeros, completarPeloCep, consultarCep, reporVazios, semEndereco, type AchadoPeloCep } from '@/lib/equipe-app/cep';
import { UFS, type Endereco } from '@/lib/equipe-app/endereco-texto';
import e from './AppEquipe.module.css';
import { Campo } from './pecas';

/** Endereço da pessoa, no cadastro e no perfil. O CEP completo busca rua, bairro, cidade e estado; tudo continua editável. Com `opcional`, só é exigido depois que ela começa a preencher. */
export function CamposEndereco({ valor, mudar, opcional = false }: { valor: Endereco; mudar: (v: Endereco | ((atual: Endereco) => Endereco)) => void; opcional?: boolean }) {
  const exige = !opcional || Object.values(valor).some(v => v.trim());
  // O endereço pertence a um CEP: `dono` é o que preencheu a tela (salvo ou da busca) e `mexidos`, o que a pessoa escreveu com o CEP `pedido`.
  const mexidos = useRef(new Set<keyof Endereco>()), pedido = useRef(cepSoNumeros(valor.cep)), vez = useRef(0);
  const dono = useRef<AchadoPeloCep | null>(valor.cep ? { ...valor, cep: cepSoNumeros(valor.cep) } : null), achados = useRef(new Map<string, AchadoPeloCep>());
  const trocar = (k: keyof Endereco, v: string) => { mexidos.current.add(k); mudar({ ...valor, [k]: v }); };
  const campo = (k: keyof Endereco) => ({ id: 'end-' + k, value: valor[k], required: exige && k !== 'complemento' });
  const [aviso, setAviso] = useState('');
  const cepTela = cepNaTela(valor.cep).length === 9 ? cepNaTela(valor.cep) : valor.cep;
  async function mudarCep(texto: string) {
    const cepNovo = cepAoDigitar(texto, cepTela), cep = cepSoNumeros(cepNovo);
    if (cep === cepSoNumeros(valor.cep)) return mudar({ ...valor, cep: cepNovo });
    const minha = ++vez.current, preencher = (achado: AchadoPeloCep) => {
      const ficam = new Set(mexidos.current);
      dono.current = achado; achados.current.set(cep, achado);
      mudar(atual => completarPeloCep(atual, ficam, achado));
      setAviso(achado.logradouro ? 'Endereço encontrado. Confira e coloque o número.' : 'Cidade encontrada. Complete a rua, o número e o bairro.');
    };
    if (cep.length !== 8) { mudar({ ...valor, cep: cepNovo }); return setAviso(cep.length > 8 ? 'O CEP tem 8 números. Confira.' : ''); }
    if (cep === dono.current?.cep) { mudar({ ...reporVazios(valor, dono.current), cep: cepNovo }); return setAviso('Confira o endereço e o número.'); }
    const outro = !!pedido.current && cep !== pedido.current;
    mudar({ ...(outro ? semEndereco(valor) : valor), cep: cepNovo });
    if (dono.current) achados.current.set(dono.current.cep, dono.current);
    if (cep !== pedido.current) mexidos.current.clear();
    pedido.current = cep; dono.current = null;
    const guardado = achados.current.get(cep);
    if (guardado) return preencher(guardado);
    setAviso('Buscando o endereço…');
    try {
      const achado = await consultarCep(cep);
      if (minha !== vez.current) return;
      if (achado) preencher(achado); else setAviso('CEP não encontrado. Confira o número ou preencha o endereço.');
    } catch { if (minha === vez.current) setAviso('Não deu para buscar o CEP agora. Confira ou preencha o endereço.'); }
  }
  return <>
    <Campo nome="CEP" inputMode="numeric" autoComplete="postal-code" pattern="\d{5}-?\d{3}" title="O CEP tem 8 números" {...campo('cep')} value={cepTela} onChange={ev => void mudarCep(ev.target.value)} onBlur={() => { if (cepTela !== cepNaTela(cepTela)) mudar({ ...valor, cep: cepNaTela(cepTela) }); }} />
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
