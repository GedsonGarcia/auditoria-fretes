-- Copie para embarques.sql e troque TABELA, COLUNA_CHAVE e COLUNA_DATA pela tabela real
-- (rode "node rotina.mjs descobrir-embarques" para ver as candidatas).
-- Precisa devolver chave_nfe (44 dígitos) e data_embarque (só a data, no dia de Brasília).
-- :chaves chega preenchido pela rotina, com as chaves das notas separadas por vírgula.
-- Se COLUNA_DATA for data e hora gravada em UTC, use:
--   CAST(from_utc_timestamp(COLUNA_DATA, 'America/Sao_Paulo') AS DATE)
SELECT COLUNA_CHAVE AS chave_nfe,
       MIN(CAST(COLUNA_DATA AS DATE)) AS data_embarque
FROM prd_ancora.TABELA
WHERE COLUNA_CHAVE IN (SELECT explode(split(:chaves, ',')))
  AND COLUNA_DATA IS NOT NULL
GROUP BY COLUNA_CHAVE
