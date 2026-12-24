import { notFound } from 'next/navigation';
import AppEquipe from '@/components/equipe-app/AppEquipe';
import { versaoVigente } from '@/lib/cadastro/documentos-legais';
import { localSaoPaulo } from '@/lib/equipe/domain';
import { appLigado } from '@/lib/equipe/caminho-desligado';
import { TERMOS_APP_VERSAO } from '@/lib/equipe-app/textos';

export const dynamic = 'force-dynamic';

/** Aplicativo do freelancer (M02-F5a). A página não lê dado nenhum: tudo vem das rotas, com o cookie ou com o link pessoal. */
export default function PaginaAppEquipe() {
  if (!appLigado()) notFound();
  return <AppEquipe hoje={localSaoPaulo(new Date()).slice(0, 10)} versoes={{ termosVersao: TERMOS_APP_VERSAO, privacidadeVersao: versaoVigente('PRIVACIDADE').versao }} />;
}
