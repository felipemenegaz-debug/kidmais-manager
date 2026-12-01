# Rascunho: artigo "Assistentes externos", próxima versão (NÃO PUBLICADO)

Estado: **aguarda aprovação de Felipe**. O artigo `conhecimento/assistentes-externos.md` tem hash aprovado e não foi tocado.
Depois de aprovado: aplicar ao artigo, subir a versão no manifesto e atualizar o hash em `lib/conhecimento/conhecimento.test.ts`.
O artigo precisa acompanhar a tela: os dois rótulos citados hoje deixam de existir.

## Trechos a trocar

Passo 2 de "Como conectar", de:
> No ChatGPT ou Claude, abra a área de aplicativos ou conectores e adicione um conector MCP personalizado com esse endereço. Os nomes dos menus podem variar.

para:
> Escolha o cartão do seu assistente em **Assistentes conectados** e siga o guia: ele mostra o caminho conferido e o link das instruções oficiais. Os nomes dos menus podem mudar.

Passo 4, de:
> Escolha as permissões que deseja conceder: documentação, agenda ou resumo de contas a receber. Para começar apenas pela ajuda, marque somente documentação.

para:
> Escolha as permissões que deseja conceder. Só **Consultar ajuda e documentação** vem marcada; agenda e recebíveis só entram se você marcar.

Passo 6, de:
> **Autorizada · nenhuma consulta recebida ainda** significa que a autorização foi concluída, mas ainda falta uma consulta.

para:
> **Autorizado, aguardando primeira consulta** significa que a autorização foi concluída, mas ainda falta uma consulta.

"Como conferir que funcionou", de:
> a situação passa a **Autorizada · consulta recebida**.

para:
> a situação passa a mostrar **Última consulta bem-sucedida**, com data e horário.

Nova seção, antes de "Como desconectar":

> ## Se uma consulta falhar
>
> Em **Assistentes conectados**, cada conexão mostra o que o iA.Fest comprovou. Ficar sem uso não desconecta. **Precisa reconectar** sempre vem com a causa. Se faltar permissão, reconecte marcando as permissões que quer manter e as que quer adicionar, porque a nova autorização substitui a anterior; se o assistente não encontrar as ferramentas, habilite o conector na conversa ou abra uma conversa nova. Não é preciso apagar o conector antes de tentar isso.
