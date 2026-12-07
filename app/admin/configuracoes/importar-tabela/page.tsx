import { redirect } from 'next/navigation';

/** A importação da tabela de preços fica na área Documentos (07/12/2026). */
export default function Page() { redirect('/admin/configuracoes/documentos?documento=tabela'); }
