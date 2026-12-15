import type { CANAIS_CAMPANHA_UI } from './campanhas-ui.ts';

/**
 * Guia de "Canais de aquisição": para cada lugar de divulgação, o que copiar, onde colar e o que o iA.Fest consegue
 * provar. Só textos e regras fixas (sem servidor): a tela monta, lib/marketing/canais.ts traz o estado real.
 */
type Canal = (typeof CANAIS_CAMPANHA_UI)[number];
export type Destino = 'SITE' | 'WHATSAPP';
export type GuiaDestino = { oQueCopiar: string; passos: string[]; oQueAparece: string; usaLink: boolean };
export type GuiaCanal = { id: string; rotulo: string; resumo: string; canais: readonly Canal[]; destinos: Partial<Record<Destino, GuiaDestino>> };

const APARECE_LINK = 'O pedido enviado pelo formulário do site chega ligado à campanha. A conversa iniciada pelo botão de WhatsApp do site mostra a campanha no Atendimento, e a negociação que o Wall-e abrir a partir dela já nasce ligada à campanha.';

export const GUIA_CANAIS: readonly GuiaCanal[] = [
  { id: 'google-ads', rotulo: 'Google Ads', resumo: 'Anúncios na busca e nos parceiros do Google.', canais: ['GOOGLE'], destinos: {
    SITE: { usaLink: true, oQueCopiar: 'O link da campanha do iA.Fest.', passos: [
      'No Google Ads, abra o anúncio e cole o link no campo URL final.',
      'Em Configurações da conta, deixe a codificação automática ligada: é ela que acrescenta o identificador do clique.',
      'Salve e use o teste desta página com o endereço que você colou.'],
      oQueAparece: `${APARECE_LINK} Quem clicar no anúncio sem o link da campanha e chamar no WhatsApp pelo botão do site aparece com a origem Google, sem campanha.` } } },
  { id: 'meta-ads', rotulo: 'Anúncios no Facebook e Instagram', resumo: 'Anúncios criados no Gerenciador de Anúncios da Meta.', canais: ['INSTAGRAM', 'FACEBOOK'], destinos: {
    WHATSAPP: { usaLink: false, oQueCopiar: 'Nada: não há link para colar.', passos: [
      'Conecte o WhatsApp do buffet ao iA.Fest em Configurações → Meta.',
      'No Gerenciador de Anúncios, escolha WhatsApp como destino e selecione esse mesmo número.',
      'Publique o anúncio. A Meta informa, em cada conversa, qual anúncio trouxe a pessoa.'],
      oQueAparece: 'A conversa mostra no Atendimento que veio de anúncio da Meta, com o número do anúncio, e a negociação que o Wall-e abrir a partir dela já nasce com essa origem. A Meta não informa aqui se a pessoa estava no Facebook ou no Instagram, e o número do anúncio não é uma campanha do iA.Fest.' },
    SITE: { usaLink: true, oQueCopiar: 'O link da campanha do iA.Fest.', passos: [
      'No anúncio, escolha Site como destino e cole o link no campo URL do site.',
      'Não é preciso preencher parâmetros de URL: o link já leva a campanha.',
      'Salve e use o teste desta página com o endereço que você colou.'], oQueAparece: APARECE_LINK } } },
  { id: 'instagram', rotulo: 'Instagram: bio, stories e directs', resumo: 'Divulgação sem pagar anúncio.', canais: ['INSTAGRAM'], destinos: {
    SITE: { usaLink: true, oQueCopiar: 'O link da campanha do iA.Fest.', passos: [
      'No Instagram, abra Editar perfil → Links e cole o link da campanha.',
      'Nos stories, use a figurinha de link com o mesmo endereço.',
      'Para separar bio de stories, crie uma campanha para cada um.'], oQueAparece: APARECE_LINK } } },
  { id: 'google-perfil', rotulo: 'Perfil da Empresa no Google', resumo: 'A ficha do buffet no Google e no Maps.', canais: ['GOOGLE'], destinos: {
    SITE: { usaLink: true, oQueCopiar: 'O link de uma campanha só para o perfil.', passos: [
      'Crie uma campanha do canal Google chamada, por exemplo, Perfil no Google.',
      'No Perfil da Empresa, abra Editar perfil → Contato → Site e cole o link.',
      'Não use essa campanha nos anúncios pagos: assim os números não se misturam.'], oQueAparece: APARECE_LINK } } },
  { id: 'whatsapp', rotulo: 'WhatsApp: status e listas', resumo: 'Mensagens que o próprio buffet divulga.', canais: ['WHATSAPP'], destinos: {
    SITE: { usaLink: true, oQueCopiar: 'O link da campanha do iA.Fest.', passos: [
      'Cole o link no status ou na mensagem que você envia.',
      'A pessoa abre o site e pede o orçamento por lá ou pelo botão de WhatsApp do site.'],
      oQueAparece: `${APARECE_LINK} Quem responder direto à sua mensagem, sem abrir o link, chega sem origem comprovada.` } } },
  { id: 'impresso', rotulo: 'Panfleto, banner e fachada', resumo: 'Material impresso com QR code.', canais: ['OFFLINE'], destinos: {
    SITE: { usaLink: true, oQueCopiar: 'O QR code da campanha (ou o link, para a gráfica).', passos: [
      'Baixe o QR code da campanha e coloque no material.',
      'Antes de imprimir, aponte a câmera do celular para conferir se o site abre.',
      'Use uma campanha para cada material que você quer comparar.'], oQueAparece: APARECE_LINK } } },
  { id: 'indicacao', rotulo: 'Indicação e parceiros', resumo: 'Escolas, fornecedores e famílias que indicam.', canais: ['INDICACAO'], destinos: {
    SITE: { usaLink: true, oQueCopiar: 'O link da campanha do iA.Fest.', passos: [
      'Crie uma campanha para cada parceiro que você quer acompanhar.',
      'Envie o link ao parceiro e peça que ele divulgue exatamente esse endereço.'], oQueAparece: APARECE_LINK } } },
  { id: 'email', rotulo: 'E-mail', resumo: 'Mensagens de e-mail enviadas pelo buffet.', canais: ['EMAIL'], destinos: {
    SITE: { usaLink: true, oQueCopiar: 'O link da campanha do iA.Fest.', passos: ['Cole o link no botão ou no texto do e-mail.'], oQueAparece: APARECE_LINK } } },
];

export const ROTULO_DESTINO: Record<Destino, string> = { SITE: 'Para o site', WHATSAPP: 'Direto para o WhatsApp' };
