import type { ReactNode } from 'react';
import { AGENDAR_DEMONSTRACAO, CADASTRO_FECHADO, type ConfiguracaoSite } from '@/lib/site/configuracao';
import { cx } from './estilos';
import { atributosEvento, type LocalEvento } from '@/lib/analytics/umami';

type PlanoEvento = 'essencial' | 'profissional' | 'premium';

export type ContatoSite = Pick<ConfiguracaoSite, 'contato' | 'fundador'> & Partial<Pick<ConfiguracaoSite, 'emailHref' | 'fundadorEmail' | 'demonstracao' | 'demonstracaoEmail'>>;
/** Cadastro aberto: teste grátis. Fechado: "Agendar demonstração" pelo WhatsApp comercial (ou e-mail); sem canal, só o aviso. */
export function Cadastro({ aberto, children, destaque = true, contato, local, plano }: { aberto: boolean; children?: ReactNode; destaque?: boolean; contato?: ContatoSite; local?: LocalEvento; plano?: PlanoEvento }) {
    if (aberto) return <a className={cx('btn', destaque ? 'btn-primary' : '')} href="/cadastro" {...atributosEvento('cadastro-abrir', { local, plano })}>{children ?? <>Começar teste grátis <span aria-hidden="true">↗</span></>}</a>;
    if (contato?.demonstracao) return <a className={cx('btn', destaque ? 'btn-primary' : '')} href={contato.demonstracao} target="_blank" rel="noopener noreferrer" data-agendar-demonstracao {...atributosEvento('demonstracao-abrir', { local, plano, canal: 'whatsapp' })}>{AGENDAR_DEMONSTRACAO}</a>;
    if (contato?.demonstracaoEmail) return <a className={cx('btn', destaque ? 'btn-primary' : '')} href={contato.demonstracaoEmail} data-agendar-demonstracao data-contato-email {...atributosEvento('demonstracao-abrir', { local, plano, canal: 'email' })}>{AGENDAR_DEMONSTRACAO}</a>;
    return <p className={cx('closed')} data-cadastro-fechado>{CADASTRO_FECHADO}</p>;
}
/** WhatsApp quando configurado; sem ele, e-mail de atendimento (o botão flutuante é só do WhatsApp). */
export function Contato({ config, fundador = false, flutuante = false, local }: { config: ContatoSite; fundador?: boolean; flutuante?: boolean; local?: LocalEvento }) {
    const whatsapp = fundador ? config.fundador : config.contato;
    const evento = { local: local ?? (flutuante ? 'flutuante' : fundador ? 'fundador' : 'contato'), assunto: fundador ? 'fundador' : 'equipe' } as const;
    if (whatsapp) return <a className={cx('btn', flutuante ? 'btn-lilac wa-float' : '')} href={whatsapp} target="_blank" rel="noopener noreferrer" {...atributosEvento('whatsapp-clique', evento)}>{fundador ? 'Quero ser fundador' : 'Falar com a equipe'}</a>;
    const email = flutuante ? null : fundador ? config.fundadorEmail : config.emailHref;
    return email ? <a className={cx('btn')} href={email} data-contato-email {...atributosEvento('email-clique', evento)}>{fundador ? 'Quero ser fundador' : 'Falar com a equipe por e-mail'}</a> : null;
}
/** Barra fixa no celular: teste grátis (só com o cadastro aberto) e contato (só com canal configurado). */
export function BarraCelular({ aberto, config }: { aberto: boolean; config: ContatoSite }) {
    const contato = config.contato ?? config.emailHref ?? null;
    if (!aberto && !contato) return null;
    return <div className={cx('barraCelular')} role="group" aria-label="Ações rápidas">
        {aberto && <a className={cx('btn', 'btn-primary')} href="/cadastro" {...atributosEvento('cadastro-abrir', { local: 'barra-celular' })}>Teste grátis</a>}
        {contato && <a className={cx('btn')} href={contato} {...(config.contato ? { target: '_blank', rel: 'noopener noreferrer' } : {})} {...atributosEvento(config.contato ? 'whatsapp-clique' : 'email-clique', { local: 'barra-celular', assunto: 'equipe' })}>Falar com a equipe</a>}
    </div>;
}
