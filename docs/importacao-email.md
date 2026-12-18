# Importação automática por e-mail

A rotina diária (tarefa agendada do Claude no computador do analista) lê a pasta **Faturas** do
Outlook e envia ao portal, **um e-mail por chamada**, o que encontrou nos anexos. O portal importa e
devolve o resultado; a rotina move o e-mail para **Faturas/Importadas** (`ok`) ou
**Faturas/Com erro** (`parcial` ou `erro`). O registro de cada e-mail aparece em
**Configurações › Importações automáticas** (administradores e Transportes).

## Endpoint

`POST https://<site publicado>/api/automacao/importar-email`

- Cabeçalho `Authorization: Bearer <token>`: o valor do secret `EMAIL_IMPORT_TOKEN` (comparado em
  tempo constante).
- Cabeçalho `Content-Type: application/json`.

### Corpo

```json
{
  "message_id": "<identificador único do e-mail, o Message-ID>",
  "subject": "Fatura 123 - Transportadora",
  "sender": "faturamento@transportadora.com.br",
  "received_at": "2026-12-17T09:30:00-03:00",
  "xmls": [{ "file_name": "35261199999999000199570010000012341000012345.xml", "content": "<?xml ...>" }],
  "sheets": [{ "file_name": "fatura.xlsx", "content_base64": "UEsDB..." }],
  "invoices": [
    {
      "file_name": "fatura-123.pdf",
      "carrier_cnpj": "99.999.999/0001-99",
      "number": "123",
      "issued_on": "2026-12-01",
      "due_on": "2026-12-30",
      "declared_total": 950.5,
      "ctes": ["1001", "1002"]
    }
  ]
}
```

- `xmls`: XMLs autorizados de CT-e (`cteProc`, `cStat` 100), em texto. XML de NF-e ou de evento é
  ignorado; os demais recusados aparecem nas mensagens.
- `sheets`: planilhas `.xlsx` ou `.csv` no formato da importação manual (CNPJ da transportadora,
  Número da fatura, Número do CT-e; emissão, vencimento e valor opcionais). `.xls` não é aceito
  (salve como `.xlsx`).
- `invoices`: faturas lidas dos PDFs. Datas em `aaaa-mm-dd` ou `dd/mm/aaaa`; CT-es pelo número ou
  pela chave de 44 dígitos.

### Ordem e regras

1. XMLs primeiro (mesma leitura e mesma função `audit_import_ctes` da tela; só os campos da
   auditoria, por 6 meses).
2. Planilhas, cada uma de uma vez (ou entra a planilha inteira, ou nada dela).
3. Faturas dos PDFs, cada uma sozinha.

CT-e citado e ainda não importado não bloqueia a fatura: ela entra com o CT-e pendente, ou
"Aguardando importação de CT-es" se nenhum chegou. Fatura já importada (mesma transportadora e
número) não é gravada de novo. As gravações ficam com a origem **Rotina de e-mail**.

### Resposta

`200` com:

```json
{
  "status": "ok | parcial | erro",
  "ctes": { "inseridos": 0, "atualizados": 0, "ignorados": 0 },
  "faturas": [{ "numero": "123", "transportadora": "Exemplo", "situacao": "completa | com CT-e pendente | aguardando importação de CT-es | erro", "mensagem": "..." }],
  "mensagens": []
}
```

- `ok`: nada falhou. `parcial`: algo entrou e algo falhou. `erro`: nada entrou.
- O mesmo `message_id` enviado de novo devolve o resultado anterior, sem reimportar (cabeçalho
  `x-importacao-repetida: sim`).

Outros códigos (corpo no mesmo formato, `status: "erro"`):

| Código | Quando |
| ------ | ------ |
| 400 | Corpo não é JSON ou falta campo obrigatório (as mensagens dizem qual) |
| 401 | Token ausente ou errado |
| 409 | O mesmo e-mail está sendo importado agora (tente em alguns minutos) |
| 413 | Chamada acima de 25 MB |
| 500 | Falha inesperada: nada fica registrado como importado; pode reenviar |
| 503 | Secret `EMAIL_IMPORT_TOKEN` não criado, ou migração do banco não aplicada |

Em `409`, `500` e `503` a rotina deve deixar o e-mail na pasta Faturas para a próxima execução.

### Limites por chamada

| Item | Limite |
| ---- | ------ |
| Corpo inteiro | 25 MB |
| XMLs | 500, até 1.000.000 caracteres cada |
| Planilhas | 20, até 7.000.000 caracteres em base64 cada (planilha de cerca de 5 MB, o limite da tela) |
| Faturas de PDF | 100, até 5.000 CT-es cada |
| Planilha | até 2.000 faturas e 10.000 CT-es (mesmo limite da tela) |
| `message_id` / assunto / remetente | 998 / 1.000 / 320 caracteres |

E-mail maior que isso: divida os anexos em mais de uma chamada, com `message_id` diferentes
(por exemplo, `<id>#1` e `<id>#2`).

### Reprocessar um e-mail com erro

Como o mesmo `message_id` devolve o resultado anterior, depois de corrigir a causa (por exemplo,
cadastrar a transportadora) importe os anexos pela tela **Importar Faturas** ou reenvie o e-mail
para a pasta (um novo e-mail tem outro `message_id`).
