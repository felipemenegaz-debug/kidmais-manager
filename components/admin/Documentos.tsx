import AbaDocumento from './modelo-contrato/AbaDocumento';
import ImportacaoTabelaPrecos from './ImportacaoTabelaPrecos';
import ModeloContrato from './ModeloContrato';
import ImportacaoContrato from './importacao/ImportacaoContrato';
import css from './documentos.module.css';

/**
 * Documentos (pedido de Felipe, 07/12/2026; antes "Importar documentos", 23/10/2026): no topo, o contrato jurídico do
 * buffet, que pode ser criado do zero, importado de um PDF e editado ali; abaixo, um botão para importar cada tipo de
 * documento. Cada importador é a tela que já existia (mesmos serviços e permissões): "Contrato antigo de uma festa" é
 * o mesmo fluxo de Contratos › Importar contrato antigo. Os endereços antigos redirecionam para cá.
 */
export type Documento = 'contrato' | 'tabela' | 'festa';

export const ROTA_DOCUMENTOS = '/admin/configuracoes/documentos';

export const IMPORTACOES: ReadonlyArray<{ documento: Documento; rotulo: string; descricao: string; href: string }> = [
  { documento: 'tabela', rotulo: 'Tabela de preços', descricao: 'PDF com pacotes, preços e adicionais', href: `${ROTA_DOCUMENTOS}?documento=tabela` },
  { documento: 'contrato', rotulo: 'Contrato do buffet', descricao: 'PDF do contrato que o buffet já usa', href: `${ROTA_DOCUMENTOS}#importar-contrato` },
  { documento: 'festa', rotulo: 'Contrato antigo de uma festa', descricao: 'Um ou vários, de festas já fechadas', href: `${ROTA_DOCUMENTOS}?documento=festa` },
];

/** Sem `documento` (ou outro valor): a página Documentos com o contrato do buffet. */
export function documentoDaUrl(valor: string | string[] | undefined): Documento {
  return valor === 'tabela' || valor === 'festa' ? valor : 'contrato';
}

function ImportarDocumentos() {
  return <section className={css.importar} aria-labelledby="importar-documentos-titulo" data-importar-documentos>
    <h2 id="importar-documentos-titulo">Importar documentos</h2>
    <p>A IA lê o PDF e você revisa antes de valer.</p>
    <div className={css.lista}>
      {IMPORTACOES.map((i) => <AbaDocumento key={i.documento} href={i.href} className={css.botao}>
        <strong>{i.rotulo}</strong><span>{i.descricao}</span>
      </AbaDocumento>)}
    </div>
  </section>;
}

export default function Documentos({ documento }: { documento: Documento }) {
  if (documento === 'contrato') return <ModeloContrato rodape={<ImportarDocumentos />} />;
  return <>
    <nav className={css.voltar} aria-label="Documentos">
      <AbaDocumento href={ROTA_DOCUMENTOS}>← Documentos</AbaDocumento>
    </nav>
    {documento === 'festa' ? <ImportacaoContrato /> : <ImportacaoTabelaPrecos />}
  </>;
}
