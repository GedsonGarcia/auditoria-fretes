/**
 * Textos de ajuda (ícone "?") dos campos, colunas e indicadores do portal.
 *
 * A chave é o rótulo como aparece na tela (sem diferenciar maiúsculas, acentos, "*" ou espaços).
 * Um rótulo que muda de sentido conforme a tela tem também uma chave com escopo, "escopo:rótulo"
 * (ex.: "ctes:transportadora"), que vale antes da chave geral.
 */
export const HELP: Record<string, string> = {
  /* ------------------------------ gerais ------------------------------ */
  transportadora: "Transportadora que emitiu o documento.",
  filial: "Filial Rede ANCORA tomadora do frete.",
  "filial rede ancora": "Filial Rede ANCORA tomadora do frete.",
  emissao: "Data de emissão do documento.",
  status: "Situação atual do registro.",

  /* ----------------------------- faturas ----------------------------- */
  "invoices:nº da fatura": "Número impresso na fatura da transportadora. Aceita parte do número.",
  "invoices:periodo inicial": "Primeiro dia de emissão da fatura (não a dos CT-es).",
  "invoices:periodo final": "Último dia de emissão da fatura.",
  "invoices:ppv":
    "Frete total sobre o valor da mercadoria, comparado com o PPV cadastrado em Configurações (por filial e UF de destino, vigente na emissão). A fatura é avaliada pelo total: pode ter CT-e acima e, no total, ficar dentro.",
  "invoices:transportadora": "Quem emitiu a fatura.",
  "invoices:filial": "Filial Rede ANCORA cobrada na fatura.",
  "invoices:situacao dos ct-es":
    "Corretas: todos os CT-es batem com a tabela. Com alerta: algum CT-e diverge, não foi auditado ou ainda não foi importado.",
  "faturas registradas": "Faturas importadas que atendem aos filtros.",
  "faturas corretas": "Faturas em que todos os CT-es foram localizados e bateram com a tabela.",
  "com alertas": "Faturas com CT-e divergente, não importado ou sem auditoria.",
  "valor total importado": "Soma do valor total das faturas no filtro.",
  "nº fatura": "Número da fatura da transportadora.",
  "transportadora / cnpj":
    "Transportadora que emitiu a fatura ou a tabela, identificada pelo CNPJ.",
  "ct-es localizados":
    "CT-es da fatura encontrados entre os XMLs importados / CT-es informados na fatura.",
  "valor da fatura":
    "Valor total informado na importação ou, sem ele, a soma dos CT-es localizados.",
  "valor auditado": "Soma do frete calculado pela tabela para os CT-es da fatura.",
  "valor divergente": "Diferença entre o cobrado e o calculado, só dos CT-es com divergência.",
  resultado: "Situação da fatura depois da auditoria dos CT-es.",
  "valor importado": "Valor total da fatura na importação (ou a soma dos CT-es localizados).",

  /* ------------------------------ CT-es ------------------------------ */
  "emissao inicial":
    "Primeiro dia de emissão dos CT-es. Mudar o período faz nova busca; os outros filtros agem sobre o que já foi carregado.",
  "emissao final": "Último dia de emissão dos CT-es.",
  "vinculo com fatura": "Todos, só os CT-es que já estão em fatura ou só os que ainda não estão.",
  "fatura especifica": "Mostra só os CT-es de uma fatura importada (ou os sem fatura).",
  "buscar ct-e / nf / destinatario":
    "Nº do CT-e (um ou vários, separados por vírgula), chave de 44 dígitos, número da NF, CNPJ ou nome do destinatário.",
  "ct-es no filtro": "CT-es importados que atendem aos filtros.",
  "com fatura": "CT-es ligados a uma fatura importada.",
  "sem fatura": "CT-es que ainda não aparecem em nenhuma fatura importada: aguardam conciliação.",
  "com alerta": "CT-es cobrados acima ou abaixo da tabela.",
  "ct-e / chave": "Número e série do CT-e; abaixo, a chave de acesso de 44 dígitos.",
  "valor mercadoria":
    "Soma das NF-es transportadas. É a base do GRIS, do Ad valorem e do Frete valor.",
  "frete no ct-e": "Valor total da prestação cobrado pela transportadora, como está no XML.",
  "frete auditado (tabela)":
    "Valor calculado pelo portal com a tabela vigente na data de emissão do CT-e.",
  "fatura associada": "Fatura importada em que o CT-e aparece.",
  alertas: "Resultado da auditoria: diferença para a tabela ou CT-e sem auditoria.",
  destinatario: "Quem recebeu a mercadoria.",
  "peso base do frete (kg)": "Maior entre o peso real e o peso cubado (volume × fator de cubagem).",
  volumes: "Quantidade de volumes declarada no CT-e.",
  "nº das nf-es": "Notas fiscais transportadas no CT-e.",

  /* ----------------------------- tabelas ----------------------------- */
  "razao social": "Nome jurídico da transportadora, como no CNPJ.",
  cnpj: "CNPJ da transportadora. É ele, e não o nome, que liga CT-es e faturas à transportadora.",
  "nome de exibicao": "Nome curto usado nas telas e nos relatórios.",
  cadastro: "Data em que a transportadora foi cadastrada no portal.",
  "tables:status": "Inativa: não aparece para novas tabelas, mas o histórico continua.",
  "carrier:status": "Inativa: não aparece para novas tabelas, mas o histórico continua.",
  praca: "Agrupamento de cidades com valores próprios na tabela (guia 4).",
  vigencia: "Período de emissão dos CT-es em que a tabela vale.",
  "filial / origem": "Filial Rede ANCORA de origem da tabela.",
  destino: "UF ou região atendida pela tabela.",
  "minimo mercadoria": "Valor mínimo de mercadoria por embarque combinado na tabela.",
  "frete minimo": "Menor frete cobrado por CT-e. Se o calculado ficar abaixo, vale este.",
  versao:
    "Número da versão da tabela. Cada edição salva gera uma nova; as antigas ficam no histórico.",
  situacao:
    "Vigente: vale hoje. Futura: começa depois de hoje. Vencida: a vigência terminou. Sem valores: falta preencher a tabela (ou uma praça), e os CT-es dela ficam sem auditoria.",

  /* ------------------------ formulário de tabela ------------------------ */
  "rule:transportadora / cnpj":
    "Quem cobra o frete. Trocar a transportadora ao editar oferece salvar como nova tabela.",
  "filial / uf de origem": "Filial Rede ANCORA de onde a carga sai (ou chega, nas coletas).",
  "uf / regiao de destino": "UFs atendidas, separadas por vírgula, ou TODAS. Ex.: ES, MG.",
  "rule:praca":
    "Praça atendida pela tabela. Para valores diferentes por praça, adicione as praças em Componentes comerciais.",
  "modalidade / condicao":
    "Fracionado, dedicado ou redespacho. Identifica a tabela; não muda o cálculo.",
  "valor minimo de mercadoria por embarque":
    "Regra comercial de valor mínimo da mercadoria por embarque. Não é o frete mínimo nem piso legal.",
  "observacoes da tabela comercial": "Anotações sobre a negociação. Não entram no cálculo.",
  "vigencia inicial": "Primeiro dia de emissão de CT-e em que a tabela vale.",
  "vigencia final": "Último dia de validade. Em branco, vale sem data de término.",
  "rule:status": "Situação da tabela no cadastro.",
  responsavel: "Quem fez a alteração.",
  "registro da alteracao": "Data e hora em que a versão foi salva.",
  resumo: "Anotação da versão ou situação dela.",
  "peso ate (kg)": "Limite de peso da faixa. Um CT-e cai na primeira faixa que comporta o peso.",
  "valor do frete (r$)":
    "Frete da faixa. Acima da última faixa vale o Frete peso (gatilho) por kg.",

  // Taxas da tabela comercial (nomes como aparecem nos cartões).
  "frete valor (% sobre $ nf)":
    "Percentual sobre o valor da mercadoria (NF). Ex.: 0,30 para 0,30%.",
  "frete peso (gatilho)": "R$ por kg acima da última faixa de peso. Sem faixas, vale R$/kg × peso.",
  "gris (% sobre $ nf)": "Gerenciamento de risco: % sobre o valor da NF.",
  "gris minimo": "Menor GRIS cobrado por CT-e.",
  "ad valorem (% sobre $ nf)": "Seguro da carga: % sobre o valor da NF.",
  "adv minimo": "Menor Ad valorem cobrado por CT-e.",
  pedagio: "R$ por fração de 100 kg; cada fração conta inteira (130 kg = 2 frações).",
  "despacho (ou coleta)": "Valor fixo por CT-e.",
  "fator de cubagem":
    "Quilos por m³ para o peso cubado (ex.: 300). O peso cobrado é o maior entre o real e o cubado.",
  tde: "Dificuldade de entrega: valor fixo por CT-e para destinatários da lista TDE (guia 6). Com valor e %, vale o maior.",
  "tde (%)": "TDE em % sobre o frete base (peso + valor). Ex.: 20 para 20%.",
  "tde minimo": "Menor TDE cobrada quando há valor ou percentual.",
  tda: "Difícil acesso: valor fixo por CT-e para localidades da lista TDA (guia 5). Com valor e %, vale o maior.",
  "tda (%)": "TDA em % sobre o frete base (peso + valor). Ex.: 20 para 20%.",
  "tda minimo": "Menor TDA cobrada quando há valor ou percentual.",
  "sec/cat": "Valor fixo por CT-e, como consta na tabela da transportadora.",
  tas: "Valor fixo por CT-e, como consta na tabela da transportadora.",
  trt: "Restrição de trânsito: % sobre o frete peso, para localidades da lista TRT (guia 7).",
  "trt minimo": "Menor TRT cobrada por CT-e.",
  "emex (r$/100kg)": "Emergência excepcional: R$ por fração de 100 kg.",
  "emex (%)": "EMEX em % sobre o frete peso (alternativa ao valor por 100 kg).",
  "emex minimo": "Menor EMEX cobrada por CT-e.",
  "trf (%)": "Percentual sobre o frete base.",
  "trf (r$)": "Alternativa em valor fixo por CT-e.",
  "adicional de frete (tac)":
    "Taxa emergencial ou temporária, calculada por último: em %, sobre o frete sem imposto (frete + taxas); em R$, fixo por CT-e. O ICMS incide sobre o frete já com a TAC.",

  /* --------------------------- transportadora --------------------------- */
  "carrier:cnpj":
    "CNPJ da transportadora (14 dígitos). Filiais da mesma transportadora têm CNPJs diferentes com a mesma raiz.",

  /* ------------------------- histórico de importação ------------------------- */
  "upload:fatura": "Número da fatura importada.",
  "upload:emissao": "Data de emissão da fatura (ou da importação, se não informada).",
  "upload:status": "Situação da fatura depois da auditoria dos CT-es.",

  /* ---------------------------- Visão Geral ---------------------------- */
  "na base": "CT-es importados (XML autorizado) com emissão no período e nos filtros escolhidos.",
  auditados: "CT-es comparados com a tabela de frete vigente na data de emissão.",
  "sem auditoria":
    "CT-es que não puderam ser auditados: sem tabela vigente para a rota ou faltando dado (peso, valor da NF, praça).",
  "em faturas": "CT-es já ligados a uma fatura importada.",
  "alertas de auditoria":
    "Divergências de valor e auditorias pendentes encontradas pelas regras. Detalhe na Central de Alertas.",
  "valor faturado": "Soma das faturas importadas com emissão no período.",
  criticidade:
    "Alta: cobrado acima da tabela. Média: CT-e sem auditoria (falta tabela ou dado). Baixa: cobrado abaixo da tabela.",
  ocorrencia: "O que a auditoria encontrou no CT-e.",
  documento: "CT-e em que a ocorrência foi encontrada.",
  "valor / referencia": "Diferença em R$ entre o frete cobrado e o calculado pela tabela.",
  periodo: "Datas de emissão dos CT-es considerados em todos os números da página.",

  /* ------------------------- Central de Alertas ------------------------- */
  "tipo de ocorrencia":
    "Diferença de frete: cobrado diferente da tabela. Auditoria pendente: CT-e sem tabela vigente ou com dado faltando.",
  "alerts:status":
    "Pendente: ninguém analisou. Em análise: contestado ou em conferência. Resolvido: tratado (sai da lista padrão).",
  tipo: "Diferença de frete ou auditoria pendente.",
  "ct-e": "Número do CT-e. Clique para abrir a auditoria dele.",
  descricao: "Detalhe do que foi encontrado.",
  "valor envolvido": "Diferença em R$ entre o frete cobrado e o calculado pela tabela.",

  /* ---------------------------- Configurações ---------------------------- */
  nome: "Como a pessoa aparece no histórico de alterações.",
  "e-mail":
    "E-mail corporativo. O acesso só é liberado quando a pessoa entra com este e-mail verificado.",
  equipe: "Área da pessoa, para relatórios e histórico.",
  "perfil de acesso":
    "Administrador: tudo, inclusive usuários. Transportes: cadastros, tabelas e importações. Consulta: só leitura.",
  "settings:situacao":
    "Ativo: pode entrar ou ser usado. Inativo: bloqueado, sem apagar o histórico.",
  "nome completo": "Como a pessoa aparece no histórico de alterações.",
  "settings:e-mail":
    "E-mail corporativo. O acesso só é liberado quando a pessoa entra com este e-mail verificado; ela cria a senha em Primeiro acesso.",
  "codigo da filial": "Código interno da filial na Rede ANCORA.",
  codigo: "Código interno da filial na Rede ANCORA.",
  "nome da filial": "Nome que aparece nos filtros e relatórios.",
  "settings:cnpj":
    "CNPJ da filial (ou da transportadora). É por ele que os CT-es são ligados à filial tomadora.",
  municipio: "Cidade da filial.",
  uf: "Estado da filial, com 2 letras.",
  "municipio / uf": "Cidade e estado da filial.",
  endereco: "Endereço da filial.",
  "ultima alteracao": "Data do cadastro ou da última alteração.",
};

/** Normaliza o rótulo: minúsculas, sem acentos, sem "*" e com espaços simples. */
export function helpKey(label: string): string {
  return label
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\*/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

/** Texto de ajuda do rótulo, primeiro no escopo da tela e depois no geral; "" quando não há. */
export function helpFor(label: string, scope?: string): string {
  const key = helpKey(label);
  if (!key) return "";
  return (scope && HELP[`${scope}:${key}`]) || HELP[key] || "";
}
