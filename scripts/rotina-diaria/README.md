# Rotina única da Auditoria de Fretes

Uma execução faz as três tarefas, nesta ordem:

1. **XMLs de CT-e:** baixa (se configurado) e importa no portal os que ele ainda não tem.
2. **Faturas:** baixa do e-mail (se configurado) e importa as que estão prontas, com as mesmas
   conferências do botão "Importar faturas da pasta". As que faltam CT-es ou têm problema ficam na
   pasta, aparecem no relatório e são tentadas de novo na próxima execução.
3. **Datas de embarque:** busca no Databricks a data de embarque das notas dos CT-es dos últimos
   45 dias e regrava no portal só os CT-es que mudaram.

Se uma tarefa falhar, as outras continuam. A importação manual no portal não muda.

**Databricks:** só leitura, pela CLI `databricks` já conectada no computador; a rotina recusa
qualquer consulta que não seja `SELECT`. O portal não recebe credencial do Databricks.
**Portal:** a rotina entra com uma conta própria e grava pelas mesmas funções do banco que a tela
usa. Não publica versão do site e não usa créditos do Lovable.

## Instalação (uma vez)

1. Instale o **Node.js 22 ou mais novo** (<https://nodejs.org>).
2. Copie esta pasta para o computador. Só `rotina.mjs`, `config.json` e `embarques.sql` são usados.
3. Crie a conta da rotina: no portal, em **Configurações**, autorize um e-mail com o perfil
   **Transportes**; depois faça o **Primeiro acesso** com ele, confirme o e-mail e entre uma vez.
4. Guarde a senha dessa conta na variável de ambiente `ROTINA_PORTAL_SENHA` do Windows
   (Iniciar › "Editar as variáveis de ambiente para sua conta"). Não a escreva em arquivo.
5. Copie `config.exemplo.json` para `config.json` e preencha as pastas.
6. Faça a consulta de embarques (abaixo).
7. Confira com `--simular` e só depois agende.

### Programas que baixam os arquivos

`baixarXmls` e `baixarFaturas` recebem o programa que já faz cada download hoje:

```json
"baixarXmls": { "comando": "python", "argumentos": ["C:\\rotinas\\baixar_xmls.py"] }
```

Com `null`, a rotina só lê a pasta. Use `null` quando quem baixa é o próprio Claude, numa tarefa
agendada: ele baixa primeiro e roda a rotina em seguida.

A pasta das faturas tem uma subpasta por fatura, com os XMLs e o `fatura.json` (o formato que o
botão do portal já lê). O script `scripts/baixar-faturas` grava em outro formato (CSV por
transportadora) e não serve para esta pasta.

### Consulta de embarques

```bat
node rotina.mjs descobrir-embarques
```

Lista as tabelas do Databricks com chave de nota e coluna que parece data de embarque ou coleta.
Escolhida a tabela, copie `embarques.exemplo.sql` para `embarques.sql` e troque os nomes. Antes de
usar, confira algumas notas cuja data de coleta você conhece.

## Uso

| Comando | O que faz |
| --- | --- |
| `node rotina.mjs --simular` | Mostra o que faria. Não baixa nem grava no portal. |
| `node rotina.mjs` | Executa as três tarefas. |
| `node rotina.mjs --so embarques` | Só uma tarefa (`xmls`, `faturas`, `embarques`; separe por vírgula). |
| `node rotina.mjs --so embarques --dias 180` | Busca embarques de um período maior (use na primeira vez). |

Na simulação, os XMLs da tarefa 1 não entram no portal; por isso uma fatura que depende deles
aparece como "aguardando CT-es".

A pasta `dados` guarda o relatório de cada execução, as datas de embarque encontradas
(`embarques.json`) e a lista de XMLs já lidos (`xmls-lidos.json`; apague para reler todos).

## O que o portal faz com a data

Para CT-es da mesma transportadora, emitidos no mesmo dia, do mesmo remetente para o mesmo
destinatário:

| Embarque das notas | Resultado |
| --- | --- |
| No mesmo dia | Alerta de possível agrupamento, como hoje, com a data da coleta. |
| Em dias diferentes | Sem alerta. O CT-e mostra a informação "Notas coletadas em dias diferentes". |
| Falta alguma data | O alerta continua e pede para conferir a coleta. |

Com três ou mais CT-es, o alerta fica só entre os coletados no mesmo dia. Se um deles não tiver
data e os outros saíram em dias diferentes, ele recebe a informação "Coleta não confirmada".

## Para quem mantém

O código está em `src/rotina` e reaproveita as regras do portal. Depois de mudar algo lá ou nas
regras de importação, rode `bun run rotina:gerar` e copie o novo `rotina.mjs` para o computador.
As datas ficam em `imported_ctes.icms.nf_embarques`, como já se fez com o CEP, para não depender de
mudança no banco.
