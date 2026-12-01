import type { EnviadorLinkContrato } from './envio.service.ts';

/** Flag do envio (desligada por padrão). Desligar bloqueia novos envios; a revogação continua valendo. */
export const envioLigado = () => process.env.CONTRATO_LINK_ENVIO === 'true';

/** Provedor real do envio: depende do template aprovado na Meta e de autorização para envio real (gate). */
export function enviadorConfigurado(): EnviadorLinkContrato | null { return null; }

/** A tela só oferece "Enviar link" quando o envio está de fato disponível. */
export const envioDisponivel = () => envioLigado() && enviadorConfigurado() !== null;
