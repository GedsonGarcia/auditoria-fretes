# Baixar faturas do Outlook

Script em Python para o computador (Windows) que:

1. lê os e-mails do **Outlook instalado no computador** (Caixa de Entrada e subpastas);
2. separa os e-mails de fatura: assunto, nome do anexo ou link com **fat**, **fatura**,
   **faturas** ou **faturamento**;
3. salva os anexos (CSV, Excel, PDF e o conteúdo de arquivos ZIP) e baixa os arquivos dos
   links;
4. converte as faturas em PDF para **CSV no modelo de importação do portal** de auditoria de
   fretes da Rede ANCORA;
5. guarda tudo numa pasta por transportadora (CNPJ) e grava um relatório.

O script **só lê** o Outlook: não envia, não move, não apaga e não marca e-mails como lidos.
Não há senha nem credencial no script.

## Instalação (uma vez)

1. Instale o **Python 3.11 ou mais novo** (<https://www.python.org/downloads/>). Na
   instalação, marque **"Add python.exe to PATH"**.
2. Abra o **Prompt de Comando** na pasta `scripts\baixar-faturas` e rode:

   ```bat
   pip install -r requirements.txt
   ```

3. O Outlook precisa estar configurado com a caixa de e-mail das faturas.

## Como usar

```bat
python baixar_faturas.py
```

Na primeira vez, o script lê os e-mails dos **últimos 30 dias**. Nas próximas, só o que
chegou desde a última execução (com 2 dias de folga) e ignora os e-mails que já tratou.

As faturas vão para:

```
C:\Users\Ana de Transporte\Rede ANCORA\Logística Nacional - Documentos\Logística Nacional\Transportes\XML CT-e\FATURAS
```

Recomendado na primeira vez: rode com `--simular --verbose` para ver o que seria feito sem
gravar nada.

### Opções

| Opção | O que faz |
| --- | --- |
| `--simular` | Mostra o que seria feito, sem gravar nenhum arquivo (os links são baixados só na memória). |
| `--verbose` ou `-v` | Mostra mais detalhes (pastas lidas, erros completos). |
| `--desde dd/mm/aaaa` | Lê os e-mails recebidos a partir dessa data (os já baixados continuam sendo ignorados). |
| `--pasta "Caixa de Entrada/Faturas"` | Lê outra pasta do Outlook (e as subpastas dela). Para outra caixa: `--pasta "faturas@empresa.com.br/Caixa de Entrada"`. |
| `--sem-subpastas` | Não lê as subpastas. |
| `--destino "D:\Faturas"` | Salva em outra pasta. |
| `--cnpj-ancora 07543210,12345678` | CNPJs (ou raízes de 8 dígitos) **adicionais** da Rede ANCORA. As 12 empresas da Rede ANCORA (AL, DF/GO, ES, GO, MG, MS, MT, PE, PR, RJ, SC) já estão no script (`CNPJS_REDE_ANCORA` em `fatura_pdf.py`). |
| `--timeout 60` | Tempo máximo, em segundos, para baixar cada link. |
| `--sem-filtro-outlook` | Não usa o filtro de data do Outlook (mais lento). Use se algum e-mail recente não for encontrado. |

### Arquivo de configuração (opcional)

Para não repetir opções, crie um `config.json` ao lado do script (ou em
`FATURAS\_controle\config.json`):

```json
{
  "cnpj_ancora": [],
  "destino": "C:\\Users\\Ana de Transporte\\...\\FATURAS"
}
```

Os CNPJs das 12 empresas da Rede ANCORA já vêm no script e nunca são tomados como
transportadora (vale a raiz de 8 dígitos, então qualquer filial dessas empresas também fica de
fora). Use `cnpj_ancora` só se surgir uma empresa nova da Rede ANCORA.

## Como os arquivos são organizados

```
FATURAS\
  12345678000195 - RAPIDO VELOSTER TRANSPORTES LTDA\
    2026-12-05_fatura_457.pdf        <- PDF original
    2026-12-05_fatura_457.csv        <- CSV para importar no portal
    2026-12-06_FAT_458.xlsx
  _SEM_CNPJ\                         <- transportadora não identificada (ver relatório)
  _controle\
    processados.json                 <- o que já foi baixado (não apague)
    relatorio_2026-12-22.csv         <- relatório do dia
```

- Uma pasta por transportadora: **CNPJ (14 dígitos) + nome**. Se já existir uma pasta
  começando com o CNPJ, ela é reaproveitada, mesmo com outro nome.
- O CNPJ vem, nesta ordem: do PDF da fatura (preferindo o emitente das chaves de CT-e e o
  CNPJ rotulado como emitente/prestador/transportadora/cedente), da coluna "CNPJ" da
  planilha, do nome do arquivo ou do texto/assinatura do e-mail. CNPJs da Rede ANCORA e os
  rotulados como tomador/sacado/destinatário são deixados de lado.
- O nome do arquivo é o original com a data de recebimento na frente (`aaaa-mm-dd_`). Nada é
  sobrescrito (vira `_2`, `_3`...) e arquivos idênticos já baixados são ignorados.

## CSV para o portal

Cada fatura em PDF ganha um CSV ao lado, pronto para **Importar faturas** no portal:

```
CNPJ Transportadora;Número da Fatura;Número CT-e;Data de Emissão;Data de Vencimento;Valor Total
12.345.678/0001-95;2026/0457;733421;05/12/2026;04/01/2027;4234,32
```

- Uma linha por CT-e (número do CT-e ou chave de 44 dígitos); separador `;`; UTF-8 (abre
  com acentos no Excel); datas `dd/mm/aaaa`; valores com vírgula.
- Veja o exemplo em `exemplo_fatura.csv`.
- Se algo não foi encontrado (por exemplo, os CT-es), o CSV sai com o nome terminado em
  **`_CONFERIR.csv`** e com as colunas que faltam em branco: complete antes de importar
  (o portal recusa linha sem CT-e).
- **Atenção ao Excel:** se abrir o CSV no Excel e salvar, as chaves de 44 dígitos viram
  notação científica (3,5E+43). Para corrigir algo, prefira o Bloco de Notas ou importe a
  coluna como texto.

## Relatório

A cada execução, o script acrescenta linhas em `_controle\relatorio_aaaa-mm-dd.csv` e
mostra um resumo no final. Colunas: data do e-mail, remetente, assunto, arquivo, origem
(anexo, link ou zip), CNPJ, pasta e situação:

| Situação | Significado |
| --- | --- |
| `baixado` | Arquivo (CSV/Excel) salvo na pasta da transportadora. |
| `convertido` | PDF salvo e convertido para o CSV do portal, com CNPJ, número e CT-es. |
| `conferir` | Faltou algo: CNPJ, número da fatura, CT-es, PDF digitalizado (sem texto) ou transportadora não identificada (`_SEM_CNPJ`). O detalhe diz o quê. |
| `baixar manualmente` | O link pede login, responde "acesso negado" (401/403) ou abre uma página sem arquivo. Abra o link no navegador e salve na pasta da transportadora. |
| `erro` | Falha ao ler o anexo ou baixar o link. O e-mail é tentado de novo nas próximas execuções (até 5 vezes). |

## Agendar todo dia (Agendador de Tarefas do Windows)

1. Abra o **Agendador de Tarefas** → **Criar Tarefa Básica...**
2. Nome: `Baixar faturas`; Disparador: **Diariamente**, por exemplo às 08:10.
3. Ação: **Iniciar um programa**.
   - Programa/script: `C:\Users\Ana de Transporte\AppData\Local\Programs\Python\Python312\python.exe`
     (confira o caminho com `where python` no Prompt de Comando)
   - Adicionar argumentos: `baixar_faturas.py`
   - Iniciar em: a pasta onde está o script, por exemplo
     `C:\Users\Ana de Transporte\scripts\baixar-faturas`
4. Nas propriedades da tarefa, deixe **"Executar somente quando o usuário estiver
   conectado"**: o Outlook precisa estar na mesma sessão do usuário.

Pelo Prompt de Comando, o mesmo agendamento:

```bat
schtasks /Create /SC DAILY /ST 08:10 /TN "Baixar faturas" /TR "cmd /c cd /d \"C:\Users\Ana de Transporte\scripts\baixar-faturas\" && python baixar_faturas.py >> baixar_faturas.log 2>&1"
```

## Limitações

- **Links com login** (portais de transportadoras) não são acessados: aparecem como
  `baixar manualmente`.
- **PDF digitalizado** (imagem, sem texto) não é lido sem OCR: o PDF é salvo e aparece como
  `conferir`.
- A leitura do PDF é por regras (rótulos como "Fatura nº", "Vencimento", "Valor total",
  colunas "CT-e"/"Chave"). Layouts muito diferentes podem precisar de conferência; confira os
  itens `conferir` no relatório.
- Um PDF com **várias faturas** é tratado como uma só (o primeiro número encontrado).
- Arquivos `.xls` (Excel antigo) são salvos, mas o CNPJ só é lido do nome do arquivo ou do
  e-mail; o portal importa `.xlsx` e `.csv`.
- O Outlook precisa estar aberto ou poder ser aberto na sessão do usuário. Se aparecer um
  aviso de segurança do Outlook sobre acesso programático, permita o acesso.

## Testes (para quem mantém o script)

```bat
pip install -r requirements-dev.txt
python -m pytest -q
```

Os testes geram uma fatura em PDF na hora e não precisam do Outlook (rodam também no Linux).
