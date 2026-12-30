import { flagLigada, type Ambiente } from '../config/ler.ts';

/** Visita e degustação marcadas pelo cliente. Exige a 189; ausente desliga (as rotas respondem 404). */
export const visitasLigadas = (env: Ambiente = process.env) => flagLigada('VISITAS_ENABLED', env);
