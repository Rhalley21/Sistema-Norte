/* =========================================================
   CENTRAL DE AJUDA / SUPORTE ESTRUTURADO
   -----------------------------------------------------------
   Três camadas, da mais barata pra mais cara:
   1) FAQ + sugestões automáticas enquanto a pessoa escreve o chamado
      (sem IA, sem custo — funções puras testadas);
   2) Assistente de IA (Edge Function "assistente-ajuda"): responde dúvida
      de uso com base numa base de conhecimento do sistema; se não souber,
      sugere abrir um chamado já preenchido com a conversa;
   3) Chamado pra equipe: qualquer usuário abre pra própria empresa; todo
      mundo da empresa vê os chamados dela (aberto → em andamento →
      resolvido). Ao abrir, a pessoa recebe na hora um e-mail de "recebemos
      seu chamado" com o protocolo. O Super Admin responde pelo painel.
   ========================================================= */

/* ---------- Interruptor do ASSISTENTE DE IA ----------
   DESLIGADO: a Central de Ajuda fica só com o FAQ e os chamados respondidos pela equipe — sem
   nenhum custo de API e sem que texto de cliente saia do sistema. O chat e a resposta automática
   nos chamados ficam escondidos (o código continua aqui, pronto pra religar).
   Para religar: (1) trocar false por true aqui; (2) nas Edge Functions assistente-ajuda e
   chamado-automatico, criar os secrets ANTHROPIC_API_KEY e ASSISTENTE_AJUDA_ATIVO=true.
   Passo a passo: docs/ASSISTENTE-IA.md */
const ASSISTENTE_IA_VISIVEL = false;

/* ---------- FAQ (a mesma verdade da base do assistente) ----------
   p = pergunta, r = resposta, k = palavras-chave (sem acento) pras sugestões. */
const FAQ_CENTRAL = [
  {
    p: 'Esqueci minha senha, como recuperar?',
    r: 'Na tela de login, clique em "Esqueci minha senha" e siga o link enviado por e-mail.',
    k: ['senha', 'esqueci', 'recuperar', 'redefinir', 'trocar'],
  },
  {
    p: 'Meu login foi bloqueado, o que fazer?',
    r: 'Depois de 5 tentativas de login erradas, o login fica bloqueado por 15 minutos. Aguarde e tente de novo, ou use "Esqueci minha senha".',
    k: ['bloqueado', 'bloqueio', 'tentativas', 'login', 'entrar', 'acessar', 'travado'],
  },
  {
    p: 'Como convido uma pessoa para o sistema?',
    r: 'Em Usuários & Acesso (Administrador e RH), em "Convidar nova pessoa", escolha o papel e clique em "Gerar convite". Passe o código à pessoa: ela cria a conta na aba "Cadastrar" da tela de login, marcando que tem um código de convite.',
    k: ['convidar', 'convite', 'convido', 'codigo', 'cadastrar', 'acesso', 'usuario', 'pessoa'],
  },
  {
    p: 'Como dar acesso a quem não tem e-mail?',
    r: 'Na tela Colaboradores, abra o menu "⋯" na linha do colaborador e escolha "Criar acesso sem e-mail". O sistema cria um login e uma senha provisória, e a pessoa precisa trocar a senha no primeiro acesso.',
    k: ['email', 'sem', 'matricula', 'celular', 'provisoria', 'acesso', 'colaborador', 'login'],
  },
  {
    p: 'Como cadastro vários colaboradores de uma vez?',
    r: 'Na tela Colaboradores, use "Importar colaboradores em lote": envie uma planilha Excel ou CSV com as colunas Nome, Cargo, Unidade, Setor, Gestor e Admissão (opcional, AAAA-MM-DD). Há um botão para baixar o modelo.',
    k: ['importar', 'planilha', 'excel', 'csv', 'lote', 'varios', 'cadastrar', 'colaboradores', 'cadastro'],
  },
  {
    p: 'Atingi o limite de colaboradores do meu plano',
    r: 'O limite depende do plano: Essencial até 10, Gestão até 30 e Estratégico até 60. Para aumentar, veja a tela Pagamento ("Solicitar este plano") ou abra um chamado.',
    k: ['limite', 'plano', 'colaboradores', 'maximo', 'vagas', 'atingi', 'aumentar'],
  },
  {
    p: 'Como abro um ciclo de avaliação?',
    r: 'Em Ciclos de Avaliação, escolha o colaborador, defina o prazo final (quem está com a avaliação pendente recebe lembrete por e-mail em D-5, D-2 e D-0) e o modelo: Assíncrono (Colaborador → Líder → RH, pesos 25/50/25) ou Ao Vivo (sessão presencial, nota combinada pelos três).',
    k: ['ciclo', 'avaliacao', 'abrir', 'modelo', 'assincrono', 'vivo', 'prazo', 'avaliar'],
  },
  {
    p: 'O que significam Iniciar, Desenvolver e Alavancar?',
    r: 'São as três faixas em que cada indicador é classificado na avaliação: Iniciar (menor desempenho), Desenvolver (intermediário) e Alavancar (maior desempenho). Aparecem no Diagnóstico & PDI.',
    k: ['iniciar', 'desenvolver', 'alavancar', 'classificacao', 'diagnostico', 'pdi', 'nota'],
  },
  {
    p: 'Como funciona o banco de horas?',
    r: 'O saldo é calculado automaticamente a partir das batidas de ponto, comparando com a jornada do colaborador, com tolerância em minutos (atraso na entrada e hora extra na saída). Dias com justificativa aprovada são abonados. Veja o card de banco de horas na tela Ponto.',
    k: ['banco', 'horas', 'saldo', 'atraso', 'extra', 'tolerancia', 'jornada'],
  },
  {
    p: 'Não aparece o menu Ponto para mim',
    r: 'O módulo Ponto é ligado por empresa pelo Instituto INETRIS. Se o menu não aparece, o módulo não está ativo na sua empresa: abra um chamado pedindo a ativação.',
    k: ['ponto', 'menu', 'aparece', 'modulo', 'ativar', 'ativacao', 'habilitar'],
  },
  {
    p: 'Como bato o ponto?',
    r: 'No menu Ponto. Dependendo da configuração da empresa, o sistema pede para ler o QR do local e/ou tirar uma selfie. O Administrador exibe o QR em "Totem de ponto".',
    k: ['bater', 'ponto', 'qr', 'selfie', 'totem', 'registrar', 'entrada', 'saida'],
  },
  {
    p: 'Como justifico uma falta ou um atraso?',
    r: 'No menu Ponto, no card "Justificativas e abonos", você pode justificar falta, atraso/saída antecipada, ajuste de ponto ou atestado. A justificativa passa por aprovação; depois de aprovada, o dia é abonado.',
    k: ['justificar', 'justificativa', 'falta', 'atraso', 'atestado', 'abono', 'abonar', 'ajuste'],
  },
  {
    p: 'Onde vejo os candidatos que autorizaram o banco de talentos?',
    r: 'No menu R&S — Banco de talentos (Administrador e RH). Lá você busca por nome, cidade ou experiência, filtra por formação e disponibilidade, abre o currículo e pode remover alguém a qualquer momento. Cada pessoa fica por até 24 meses e depois sai sozinha.',
    k: ['banco', 'talentos', 'candidatos', 'autorizaram', 'curriculos', 'curriculo', 'futuras', 'vagas'],
  },
  {
    p: 'O que significa "Respondido (IA)" no meu chamado?',
    r: 'Nosso assistente de inteligência artificial respondeu o seu chamado. Se resolveu, clique em "Resolveu"; se não, clique em "Ainda preciso de ajuda" e a nossa equipe assume. Sem retorno em 3 dias, o chamado é encerrado sozinho — e você pode abrir outro quando quiser. Assuntos de cobrança, cancelamento e dados pessoais sempre vão direto para a equipe.',
    k: ['respondido', 'chamado', 'automatica', 'automatico', 'resposta', 'encerrado', 'assistente', 'status'],
    soComIA: true, // só aparece quando o assistente de IA está ligado
  },
  {
    p: 'Quais são as etapas do processo seletivo e como escolho as de cada vaga?',
    r: 'O funil do R&S tem: triagem dos currículos, teste DISC e GALT, vídeo de apresentação, verificação nas redes sociais, checagem de informações do currículo, entrevista de fit cultural, teste lógico, prova teórica, prova prática, entrevista final e escolha do candidato — além de nova candidatura, proposta e aprovado, que valem para toda vaga. Ao criar a vaga (ou depois, em "Etapas do processo desta vaga") você marca as que ela usa.',
    k: ['etapas', 'processo', 'seletivo', 'vaga', 'funil', 'escolher', 'marcar', 'triagem', 'entrevista', 'prova'],
  },
  {
    p: 'O candidato recebe e-mail em todas as etapas do processo seletivo?',
    r: 'Quase todas. As etapas de verificação interna (redes sociais e checagem do currículo) não mandam e-mail ao candidato. Todo e-mail de etapa traz o passo a passo de como fazer aquela etapa, seguido das orientações e links que você configurou. Nas etapas em que você configurou orientações e links (em R&S — Processo seletivo), o e-mail traz essas orientações.',
    k: ['candidato', 'recebe', 'email', 'mail', 'etapas', 'redes', 'sociais', 'checagem', 'prova', 'avisa'],
  },
  {
    p: 'Onde vejo e ajusto as etapas do processo seletivo?',
    r: 'No menu R&S — Processo seletivo (Administrador e RH). Lá cada vaga é um quadro de 4 fases. O passo a passo (as etapas na ordem e quantos candidatos estão em cada uma) fica em "Como funciona", e as orientações e links que o candidato recebe ficam na última seção. Para mudar as etapas de uma vaga, abra o quadro dela e use "Configurar esta vaga".',
    k: ['processo', 'seletivo', 'etapas', 'ver', 'ajustar', 'menu', 'vaga', 'candidatos', 'funil'],
  },
  {
    p: 'Como coloco o link do teste DISC (ou outras orientações) para o candidato?',
    r: 'Em R&S, no menu R&S — Processo seletivo, na área "Orientações e links das etapas". Para cada etapa você escreve as orientações e cola até 3 links (só endereços que começam com https://). Isso vai no e-mail do candidato quando ele entra na etapa. Se o teste é feito em um site externo, confira a política de privacidade desse site antes de indicar.',
    k: ['link', 'teste', 'disc', 'orientacoes', 'candidato', 'etapa', 'configurar', 'email', 'instrucoes'],
  },
  {
    p: 'A prova prática é igual para todas as vagas?',
    r: 'Não. A prova prática é criada em cada vaga: no quadro da vaga, abra "Configurar esta vaga" e, nele, "Orientações e prova prática desta vaga" e escreva o enunciado (a tarefa e como entregar), o prazo de entrega, links de apoio e os critérios de avaliação (estes só você vê). O candidato recebe o enunciado da vaga em que está quando entra na etapa.',
    k: ['prova', 'pratica', 'vaga', 'enunciado', 'criar', 'criterios', 'prazo', 'candidato', 'igual', 'todas'],
  },
  {
    p: 'Como o candidato envia o vídeo de apresentação?',
    r: 'Ao mover o candidato para a etapa "Vídeo de apresentação", o sistema envia a ele um link por e-mail (ou gera um link para você copiar). Pelo link, sem login, ele grava o vídeo pela própria página ou escolhe um arquivo, de no máximo 2 minutos, e envia. Na ficha do candidato (clique no nome dele no quadro da vaga) você vê a situação e o botão "Assistir".',
    k: ['video', 'apresentacao', 'candidato', 'enviar', 'envia', 'gravar', 'link', 'etapa', 'minutos'],
  },
  {
    p: 'Por quanto tempo ficam guardados os vídeos dos candidatos?',
    r: 'Por até 6 meses a partir do envio; depois a rotina diária apaga o arquivo sozinha. Você pode excluir antes, a qualquer momento (por exemplo, a pedido do candidato), na ficha do candidato, no painel do vídeo. Só o Administrador e o RH assistem, e cada vez que alguém assiste fica na Auditoria.',
    k: ['video', 'videos', 'guardados', 'tempo', 'meses', 'apagar', 'excluir', 'candidato', 'assistir', 'auditoria'],
  },
  {
    p: 'Qual a diferença entre Recrutamento e Processo seletivo?',
    r: 'O Recrutamento é o cadastro das pessoas: guarda os dados de cada uma (nome, contato, currículo) e mostra em que situação ela está. O Processo seletivo é onde a vaga acontece: você cria a vaga, divulga o link e move os candidatos pelas etapas até a contratação. Quem se candidata pelo link da vaga entra direto no processo daquela vaga e também aparece no Recrutamento.',
    k: ['diferenca', 'recrutamento', 'processo', 'seletivo', 'cadastro', 'pessoas', 'vaga', 'candidato', 'menu'],
  },
  {
    p: 'Como levo uma pessoa do cadastro para uma vaga?',
    r: 'Em R&S — Recrutamento, ache a pessoa, escolha a vaga em "Levar para a vaga…" e clique em Levar. Só aparecem vagas aprovadas e abertas. Quem já está em um processo não pode ser levada para outro até concluir ou ser reprovada.',
    k: ['levar', 'pessoa', 'cadastro', 'vaga', 'colocar', 'candidato', 'recrutamento', 'processo', 'seletivo'],
  },
  {
    p: 'Como movo um candidato para a próxima etapa?',
    r: 'Em R&S — Processo seletivo, o quadro da vaga mostra cada candidato em um cartão. Clique em "Avançar" para levá-lo à próxima etapa daquela vaga (as etapas que a vaga não usa são puladas) ou em "Reprovar". Clique no nome para abrir a ficha, com os dados, o histórico e a ação da etapa em que ele está.',
    k: ['mover', 'avancar', 'candidato', 'proxima', 'etapa', 'quadro', 'ficha', 'reprovar', 'vaga'],
  },
  {
    p: 'Como crio uma vaga mais rápido?',
    r: 'Em R&S — Processo seletivo, clique em "+ Nova vaga". Preencha só o essencial (cargo, quantidade e prazo) e escolha um modelo de processo (Completo, Enxuto ou Operacional). O perfil, a remuneração e os requisitos ficam em "Mais detalhes", e as etapas podem ser ajustadas em "Ajustar as etapas deste processo".',
    k: ['criar', 'vaga', 'nova', 'rapido', 'modelo', 'processo', 'requisicao', 'etapas', 'detalhes'],
  },
  {
    p: 'O que o candidato recebe no e-mail quando eu mudo a etapa dele?',
    r: 'Um e-mail com o aviso da etapa, o passo a passo de como fazer (padrão do sistema) e, logo abaixo, as orientações e links que você configurou para a vaga ou para a empresa. Para conferir antes, abra Orientações e links das etapas (ou Configurar esta vaga) e clique em "Ver o e-mail que o candidato recebe". Se a etapa depender de link (DISC/GALT, teste lógico ou prova teórica) e você ainda não configurou, o sistema avisa antes de mover.',
    k: ['email', 'candidato', 'recebe', 'etapa', 'como', 'fazer', 'passo', 'orientacoes', 'links', 'previa', 'mudar'],
  },
  {
    p: 'Como o candidato envia o resultado do teste ou da prova?',
    r: 'Ao mover o candidato para uma etapa com teste ou entrega (DISC/GALT, teste lógico, prova teórica ou prova prática), o e-mail dele traz o link do teste (se você configurou) e o botão "Enviar meu resultado". Por ele, sem login, o candidato anexa até 3 arquivos (PDF, PNG, JPG ou WEBP, de até 5 MB) e/ou escreve um texto, e envia uma única vez.',
    k: ['candidato', 'envia', 'enviar', 'resultado', 'teste', 'prova', 'arquivo', 'anexar', 'botao', 'disc'],
  },
  {
    p: 'Onde vejo o resultado que o candidato enviou, e por quanto tempo fica guardado?',
    r: 'Na ficha do candidato (clique no nome dele no quadro da vaga), no painel "Resultados enviados pelo candidato", clique em "Ver resultado": o texto e os arquivos abrem por links temporários de 10 minutos, e cada abertura fica na Auditoria. Os resultados ficam guardados por até 6 meses, e você pode excluir antes (por exemplo, a pedido do candidato).',
    k: ['ver', 'resultado', 'candidato', 'enviou', 'guardado', 'tempo', 'meses', 'ficha', 'excluir', 'arquivos'],
  },
  {
    p: 'Como cadastro várias pessoas de uma vez, a partir de uma planilha?',
    r: 'Em R&S — Recrutamento, clique em "Importar planilha". Baixe o modelo, preencha (nome é obrigatório; e-mail, telefone, origem e currículo são opcionais), salve como CSV e escolha o arquivo. O sistema mostra uma prévia do que será importado e do que será pulado (repetidas, já cadastradas e linhas com erro). Só depois de você confirmar as pessoas são criadas, como "só cadastradas". O limite é de 500 linhas por arquivo.',
    k: ['importar', 'planilha', 'excel', 'csv', 'varias', 'pessoas', 'cadastrar', 'lote', 'recrutamento'],
  },
  {
    p: 'O que são os "Primeiros passos" no painel e como faço para sumirem?',
    r: 'É a lista que o Administrador vê enquanto configura a empresa: dados da empresa, estrutura, cultura, um cargo publicado, mais uma pessoa convidada, colaboradores e o primeiro ciclo de avaliação. O sistema marca sozinho o que você já fez e destaca o próximo passo. O cartão some quando os passos obrigatórios acabam, ou você pode clicar em "Ocultar". Abrir a primeira vaga no recrutamento aparece como passo opcional.',
    k: ['primeiros', 'passos', 'onboarding', 'comecar', 'configurar', 'ocultar', 'lista', 'painel', 'inicio'],
  },
  {
    p: 'O que é o cartão "Recrutamento: o que fazer hoje" no painel?',
    r: 'Aparece para o Administrador e o RH que usam o recrutamento. Mostra o que está esperando você: vagas para aprovar, candidatos para triar, vídeos e resultados recebidos, vagas sem a prova prática definida e aprovados para contratar. Clique em um item para ir direto à vaga. Quando não há nada a fazer, o cartão some.',
    k: ['recrutamento', 'hoje', 'fazer', 'pendencias', 'painel', 'vagas', 'candidatos', 'aprovar', 'triar'],
  },
  {
    p: 'Dá para usar o sistema só com o teclado ou com leitor de tela?',
    r: 'Sim, em boa parte. Tab percorre os campos e botões (o primeiro é "Pular para o conteúdo"), Enter e Espaço acionam os botões e os itens clicáveis, e há um anel de foco visível. Os campos têm nome para leitores de tela. A acessibilidade foi conferida por testes automáticos, mas ainda não por um usuário de leitor de tela: se algo atrapalhar você, abra um chamado dizendo em qual tela.',
    k: ['acessibilidade', 'teclado', 'leitor', 'tela', 'cego', 'tab', 'foco', 'contraste', 'deficiencia'],
  },
  {
    p: 'Duas pessoas podem usar o sistema ao mesmo tempo sem apagar o trabalho uma da outra?',
    r: 'Sim. Quando alguém salva enquanto você trabalha, o sistema combina as duas alterações em vez de sobrescrever: o que cada pessoa mexeu fica, item por item (por exemplo, dois RHs movendo candidatos diferentes). Aparece o aviso "Suas alterações foram combinadas com as que outra pessoa fez ao mesmo tempo" e o botão Atualizar ganha um pontinho; clique nele para ver tudo. Se as duas pessoas mudarem exatamente o mesmo campo ao mesmo tempo, vale a alteração de quem salvou por último e você é avisado.',
    k: [
      'simultaneo',
      'pessoas',
      'conflito',
      'sobrescrever',
      'apagar',
      'combinadas',
      'atualizar',
      'usuarios',
      'salvar',
      'tempo',
    ],
  },
  {
    p: 'Posso chamar um candidato pelo WhatsApp?',
    r: 'Sim. Na ficha do candidato, clique em "WhatsApp": o sistema abre o WhatsApp com uma mensagem pronta (primeiro contato, entrevista marcada ou lembrete), que você pode editar antes de enviar. O sistema não envia nada sozinho: quem aperta enviar é você. O botão só funciona se o telefone do candidato estiver completo, com DDD. Prefira um número da empresa. O sistema guarda só quando o WhatsApp foi aberto, para a equipe não chamar a mesma pessoa duas vezes; o conteúdo da mensagem não fica guardado.',
    k: ['whatsapp', 'zap', 'mensagem', 'telefone', 'contato', 'candidato'],
  },
  {
    p: 'Como divulgo a vaga em outros lugares?',
    r: 'Depois de publicar a vaga, o cartão dela mostra o link público e a linha "Divulgar", com botões para WhatsApp, LinkedIn, e-mail e "Copiar texto do anúncio". O texto usa só o que já aparece na página da vaga: se a vaga for confidencial, ele não revela o cargo nem a empresa. A prévia do link no WhatsApp e no LinkedIn ainda mostra o título genérico da página.',
    k: [
      'divulgar',
      'divulgo',
      'divulgacao',
      'vaga',
      'lugares',
      'compartilhar',
      'linkedin',
      'anuncio',
      'link',
      'publicar',
    ],
  },
  {
    p: 'Como agendo uma entrevista e aviso o candidato?',
    r: 'Abra a ficha do candidato numa etapa de entrevista e use "Agendar entrevista": data, hora, formato (online, presencial ou telefone), link ou local. O candidato recebe um e-mail com a data por extenso e botões para pôr no Google Agenda ou no Outlook. Em R&S — Agenda (menu Pessoas) você vê as entrevistas de hoje e dos próximos 30 dias, as que já passaram e esperam resultado, e quem está sem data. O sistema avisa se o mesmo candidato ou entrevistador já tem outra entrevista no horário.',
    k: ['agenda', 'entrevista', 'entrevistas', 'agendar', 'calendario', 'lembrete', 'remarcar', 'horario'],
  },
  {
    p: 'Posso mover ou reprovar vários candidatos de uma vez?',
    r: 'Sim. No quadro da vaga, clique em "Selecionar vários", marque os candidatos (ou "Selecionar todos desta fase") e escolha Avançar, Mover para uma etapa ou Reprovar. Um painel mostra quantos vão para onde e quantos recebem e-mail, e só age depois de você confirmar. Cada candidato é tratado como se fosse movido um por um, com o e-mail e o link pessoal da etapa. Se algum e-mail não sair, o resumo final mostra quem foi. O limite é de 50 candidatos por vez.',
    k: ['lote', 'varios', 'reprovar', 'avancar', 'selecionar', 'candidatos', 'mover', 'massa'],
  },
  {
    p: 'Onde vejo o funil, o tempo de cada etapa e onde os candidatos ficam parados?',
    r: 'Em R&S — Relatórios (menu Pessoas, para Administrador e RH). Você escolhe uma vaga ou todas e o período, e vê o funil (quantos chegaram a cada etapa), o tempo médio em cada etapa, os candidatos parados há mais de 7 dias (com um botão para abrir a ficha), de onde vêm os candidatos e em que etapa e por qual motivo eles saem. O botão "Exportar para planilha" baixa tudo em CSV. Os números vêm do histórico de movimentações; candidatos antigos podem ter lacunas.',
    k: [
      'relatorio',
      'relatorios',
      'funil',
      'tempo',
      'etapa',
      'parados',
      'gargalo',
      'origem',
      'recrutamento',
      'exportar',
    ],
  },
  {
    p: 'Meu ponto é em papel, posso usar o sistema?',
    r: 'Sim. Em Folha de Ponto (papel) (Administrador e RH) você fotografa a folha ou a lista de presença do dia, o sistema lê os horários, você confere e corrige, e só então confirma. A leitura pode errar, por isso a conferência é obrigatória.',
    k: ['papel', 'folha', 'foto', 'fotografar', 'manual', 'lista', 'presenca', 'ponto'],
  },
  {
    p: 'Meu teste grátis acabou e o acesso foi bloqueado',
    r: 'Ao fim dos 7 dias o acesso é bloqueado, mas nada é apagado. Depois que o pagamento é confirmado, nossa equipe libera o acesso e tudo que você cadastrou continua lá. Abra um chamado para agilizar.',
    k: ['teste', 'gratis', 'expirou', 'acabou', 'bloqueado', 'acesso', 'pagamento', 'liberar', 'dias'],
  },
  {
    p: 'Como mudo de plano?',
    r: 'Na tela Pagamento (só Administrador), escolha o plano desejado e clique em "Solicitar este plano". Nossa equipe confirma a mudança com você.',
    k: ['plano', 'mudar', 'trocar', 'upgrade', 'pagamento', 'assinatura', 'mensalidade'],
  },
  {
    p: 'As respostas da NR1 são anônimas?',
    r: 'Sim. As respostas são anônimas e os resultados só aparecem agregados, quando o grupo tem um número mínimo de respondentes. O conteúdo deve ser validado por um profissional de Segurança e Saúde no Trabalho (SST).',
    k: ['nr1', 'anonima', 'anonimo', 'anonimato', 'riscos', 'psicossociais', 'pesquisa'],
  },
  {
    p: 'Como exporto um relatório?',
    r: 'Em Relatórios (Administrador e RH), escolha o tipo de relatório e use "Exportar PDF".',
    k: ['relatorio', 'relatorios', 'exportar', 'pdf', 'baixar', 'imprimir'],
  },
  {
    p: 'Quero ver, corrigir ou apagar meus dados (LGPD)',
    r: 'Use o botão "Solicitar meus dados (LGPD)" aqui na Central de Ajuda: ele abre um chamado já formatado com acesso, correção, exclusão ou portabilidade.',
    k: ['lgpd', 'dados', 'excluir', 'apagar', 'privacidade', 'exclusao', 'corrigir', 'portabilidade'],
  },
];

const FAQ_PALAVRAS_COMUNS = [
  'como',
  'para',
  'que',
  'uma',
  'com',
  'nao',
  'meu',
  'minha',
  'esta',
  'isso',
  'mais',
  'muito',
  'tem',
  'posso',
  'quero',
  'fazer',
  'sistema',
  'onde',
  'qual',
  'quais',
  'por',
  'dos',
  'das',
  'nos',
  'nas',
  'um',
  'uns',
  'ele',
  'ela',
  'esse',
  'essa',
  'aqui',
  'ola',
  'preciso',
  'ajuda',
];

function faqNormalizar(texto) {
  return String(texto || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ');
}

// Sugere perguntas do FAQ parecidas com o que a pessoa está escrevendo.
// Palavra-chave igual vale 2 pontos; parecida (começa igual, 4+ letras) vale
// 1. Só sugere com pelo menos 2 pontos e, entre as candidatas, só as que
// chegam a pelo menos metade da pontuação da melhor — melhor não sugerir
// nada do que sugerir uma resposta que não tem a ver.
// O FAQ que o cliente vê: sem as perguntas que só fazem sentido com o assistente de IA ligado.
function faqExibido() {
  return FAQ_CENTRAL.filter((f) => ASSISTENTE_IA_VISIVEL || !f.soComIA);
}

function faqSugestoes(texto, faq = faqExibido(), maximo = 3) {
  const tokens = [
    ...new Set(
      faqNormalizar(texto)
        .split(/\s+/)
        .filter((t) => t.length >= 3 && !FAQ_PALAVRAS_COMUNS.includes(t))
    ),
  ];
  if (!tokens.length) return [];
  const pontuadas = faq
    .map((item) => {
      let pontos = 0;
      item.k.forEach((kw) => {
        const k = faqNormalizar(kw).trim();
        if (tokens.includes(k)) pontos += 2;
        else if (tokens.some((t) => t.length >= 4 && k.length >= 4 && (t.startsWith(k) || k.startsWith(t))))
          pontos += 1;
      });
      return { item, pontos };
    })
    .filter((x) => x.pontos >= 2)
    .sort((a, b) => b.pontos - a.pontos);
  if (!pontuadas.length) return [];
  const corte = Math.max(2, pontuadas[0].pontos / 2);
  return pontuadas
    .filter((x) => x.pontos >= corte)
    .slice(0, maximo)
    .map((x) => x.item);
}

/* ---------- Chamados ---------- */

let _chamadosEmpresa = [];
let _chamadosCarregados = false;
let _novoChamadoAberto = false;

async function carregarChamadosEmpresa() {
  const { data, error } = await sb
    .from('chamados_suporte')
    .select(
      'id, assunto, mensagem, status, resposta, criado_em, atualizado_em, respondido_por_ia, feedback_cliente, fechado_automaticamente'
    )
    .eq('empresa_id', empresaIdAtual)
    .order('criado_em', { ascending: false });
  if (!error) _chamadosEmpresa = data || [];
  _chamadosCarregados = true;
  render();
}

function abrirNovoChamado() {
  _novoChamadoAberto = true;
  render();
}

// Abre o formulário já preenchido (LGPD, conversa com o assistente...).
function abrirChamadoComTexto(assunto, mensagem) {
  _novoChamadoAberto = true;
  render();
  setTimeout(() => {
    const campoAssunto = document.getElementById('cha_assunto');
    const campoMensagem = document.getElementById('cha_mensagem');
    if (campoAssunto) campoAssunto.value = assunto;
    if (campoMensagem) campoMensagem.value = mensagem;
    if (campoMensagem) campoMensagem.focus();
    campoAssunto?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, 50);
}

// Atalho pros direitos da LGPD (acesso, correção, exclusão, portabilidade).
function abrirSolicitacaoLGPD() {
  abrirChamadoComTexto(
    'Solicitação de direitos da LGPD',
    'Solicito, nos termos da LGPD (art. 18), o seguinte sobre meus dados pessoais no sistema:\n\n[ ] Acesso aos meus dados\n[ ] Correção de dados incorretos\n[ ] Exclusão dos meus dados\n[ ] Portabilidade dos meus dados\n\nDetalhe aqui o que precisa:\n'
  );
}

// Sugestões do FAQ enquanto a pessoa escreve o chamado — sem refazer a tela
// (senão o cursor sai do campo a cada letra).
function ajudaAtualizarSugestoes() {
  const caixa = document.getElementById('cha_sugestoes');
  if (!caixa) return;
  const texto = `${document.getElementById('cha_assunto')?.value || ''} ${document.getElementById('cha_mensagem')?.value || ''}`;
  const sugestoes = faqSugestoes(texto);
  caixa.innerHTML = sugestoes.length
    ? `<div style="padding:10px 12px;background:var(--gold-soft);border-radius:10px;margin-bottom:12px;">
        <div style="font-size:13px;font-weight:600;margin-bottom:6px;">Talvez isto já resolva:</div>
        ${sugestoes.map((s) => `<details style="margin-bottom:4px;"><summary style="cursor:pointer;font-size:13px;">${escaparHtml(s.p)}</summary><p class="small-muted" style="margin:4px 0 6px;">${escaparHtml(s.r)}</p></details>`).join('')}
      </div>`
    : '';
}

async function enviarChamadoSuporte() {
  const assunto = document.getElementById('cha_assunto').value.trim();
  const mensagem = document.getElementById('cha_mensagem').value.trim();
  if (!assunto || !mensagem) {
    showToast('Preencha o assunto e a mensagem.');
    return;
  }
  const meuPerfil = (_perfisEmpresa || []).find((p) => p.id === meuPerfilId);
  const nome = meuPerfil?.nome || 'Usuário';
  const emailPessoa = meuPerfil?.email || sessaoAtual?.user?.email || '';
  const { data: criado, error } = await sb
    .from('chamados_suporte')
    .insert({
      empresa_id: empresaIdAtual,
      criado_por: meuPerfilId,
      nome_solicitante: nome,
      email: emailPessoa,
      assunto,
      mensagem,
    })
    .select('id')
    .single();
  if (error) {
    console.error('Falha ao abrir chamado', error);
    showToast('Não foi possível abrir o chamado. Verifique se a migration 34 foi aplicada.');
    return;
  }
  const protocolo = String(criado?.id || '')
    .slice(0, 8)
    .toUpperCase();

  // Aviso pra equipe do INETRIS.
  sb.functions
    .invoke('enviar-email', {
      body: {
        destinatario: 'inetris25@gmail.com',
        assunto: `Novo chamado de suporte #${protocolo} — ${state.empresa?.nomeFantasia || 'Empresa'}: ${assunto}`,
        corpoHtml: `<p><b>${escaparHtml(nome)}</b> (${escaparHtml(emailPessoa)}) abriu o chamado <b>#${protocolo}</b>:</p><p><b>${escaparHtml(assunto)}</b></p><p>${escaparHtml(mensagem)}</p>`,
      },
    })
    .catch(() => {});

  // Resposta automática pra quem abriu: confirma o recebimento e dá o protocolo.
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailPessoa)) {
    sb.functions
      .invoke('enviar-email', {
        body: {
          destinatario: emailPessoa,
          assunto: `Recebemos seu chamado #${protocolo}: ${assunto}`,
          corpoHtml: `<p>Olá, ${escaparHtml(nome)}!</p>
            <p>Recebemos o seu chamado <b>"${escaparHtml(assunto)}"</b> e nossa equipe vai responder em breve — por e-mail e também na Central de Ajuda do sistema.</p>
            <p>Protocolo: <b>#${protocolo}</b></p>
            ${ASSISTENTE_IA_VISIVEL ? '<p>Enquanto isso, o assistente da Central de Ajuda pode resolver dúvidas rápidas de uso do sistema.</p>' : '<p>Enquanto isso, veja as perguntas frequentes na Central de Ajuda — elas resolvem as dúvidas mais comuns de uso do sistema.</p>'}
            <p>Instituto INETRIS</p>`,
        },
      })
      .catch(() => {});
  }
  _novoChamadoAberto = false;
  showToast(
    ASSISTENTE_IA_VISIVEL
      ? `Chamado #${protocolo} aberto! Estamos analisando — a resposta chega aqui e por e-mail.`
      : `Chamado #${protocolo} aberto! Nossa equipe responde em breve — por e-mail e aqui na Central de Ajuda.`
  );
  await carregarChamadosEmpresa();
  // Assistente de IA desligado: o chamado segue direto pra equipe.
  if (!ASSISTENTE_IA_VISIVEL) return;
  // A IA tenta responder na hora; se não for assunto pra ela, a equipe é quem responde.
  const resultado = await processarChamadoAutomatico(criado?.id);
  if (resultado === 'ia') showToast('Respondemos o seu chamado automaticamente — veja abaixo e diga se resolveu.');
  else if (resultado === 'humano') showToast('Seu chamado foi encaminhado para a nossa equipe, que responde em breve.');
  await carregarChamadosEmpresa();
}

function _corStatusChamado(status) {
  if (status === 'resolvido') return 'pill-alavancar';
  if (status === 'em_andamento' || status === 'respondido_ia') return 'pill-desenvolver';
  return 'pill-neutral';
}
function _labelStatusChamado(status) {
  if (status === 'resolvido') return 'Resolvido';
  if (status === 'em_andamento') return 'Em andamento';
  if (status === 'respondido_ia') return 'Respondido (IA)';
  return 'Aberto';
}

// Bloco da resposta de um chamado: o que foi respondido, por quem (IA ou equipe), e — se foi a
// IA e o cliente ainda não disse nada — os dois botões que decidem o próximo passo.
function chamadoRespostaHtml(c) {
  if (!c.resposta) return '';
  const porIa = !!c.respondido_por_ia;
  const rotulo = porIa ? 'Resposta automática (IA)' : 'Resposta do suporte';
  const botoes =
    c.status === 'respondido_ia'
      ? `<div style="margin-top:8px;display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
          <span class="small-muted">Isso resolveu?</span>
          <button class="btn btn-sm btn-primary" onclick="chamadoFeedback('${c.id}', true)">Resolveu</button>
          <button class="btn btn-sm btn-ghost" onclick="chamadoFeedback('${c.id}', false)">Ainda preciso de ajuda</button>
        </div>`
      : '';
  const nota =
    porIa && c.feedback_cliente === 'nao_resolveu' && c.status !== 'resolvido'
      ? '<div class="small-muted" style="margin-top:6px;">Você pediu atendimento humano — nossa equipe vai assumir este chamado.</div>'
      : porIa && c.fechado_automaticamente
        ? '<div class="small-muted" style="margin-top:6px;">Encerrado automaticamente por falta de retorno. Se ainda precisar, abra um novo chamado.</div>'
        : '';
  return `<div style="margin-top:6px;padding:8px 10px;background:var(--surface-2);border-radius:8px;font-size:13px;"><b>${rotulo}:</b> <span style="white-space:pre-wrap;">${escaparHtml(c.resposta)}</span>${botoes}${nota}</div>`;
}

// O cliente diz se a resposta automática resolveu. Passa pela função (o cliente não altera chamados direto).
async function chamadoFeedback(chamadoId, resolveu) {
  const { data, error } = await sb.functions.invoke('chamado-automatico', {
    body: { action: 'feedback', chamadoId, resolveu },
  });
  if (error || !data || data.error) {
    showToast(await mensagemDeErroFuncao(error, data, 'Não foi possível registrar agora. Tente de novo.'));
    return;
  }
  showToast(resolveu ? 'Que bom! Chamado encerrado.' : 'Certo — nossa equipe foi avisada e vai assumir o seu chamado.');
  await carregarChamadosEmpresa();
}

// Logo depois de abrir o chamado, a IA tenta responder (quando é dúvida de uso). Se não for o caso, ou se
// a função não estiver disponível, o chamado simplesmente segue pra equipe — nada se perde.
async function processarChamadoAutomatico(chamadoId) {
  try {
    const { data, error } = await sb.functions.invoke('chamado-automatico', {
      body: { action: 'processar', chamadoId },
    });
    if (error || !data || data.error) return null;
    return data.resultado;
  } catch (e) {
    return null;
  }
}

/* ---------- Assistente de IA ---------- */

let _assistenteMsgs = []; // [{ role: 'user'|'assistant', content, sugerirChamado? }] — só em memória, não é salvo
let _assistenteEnviando = false;
let _assistenteErro = '';
let _assistenteRascunho = '';

// Quando a função responde com erro (limite, falta de configuração...), o
// texto útil vem no corpo da resposta, não em error.message.
async function ajudaMensagemDeErro(error, data) {
  if (data && data.error) return data.error;
  try {
    if (error && error.context && typeof error.context.json === 'function') {
      const corpo = await error.context.json();
      if (corpo && corpo.error) return corpo.error;
    }
  } catch (e) {
    // sem corpo legível — segue com a mensagem padrão
  }
  return 'Não consegui responder agora. Tente de novo ou abra um chamado.';
}

function assistenteTecla(evento) {
  if (evento.key === 'Enter' && !evento.shiftKey) {
    evento.preventDefault();
    enviarPerguntaAssistente();
  }
}

function limparAssistente() {
  _assistenteMsgs = [];
  _assistenteErro = '';
  _assistenteRascunho = '';
  render();
}

async function enviarPerguntaAssistente() {
  if (_assistenteEnviando) return;
  const campo = document.getElementById('ass_input');
  const pergunta = String((campo ? campo.value : _assistenteRascunho) || '')
    .trim()
    .slice(0, 1200);
  if (!pergunta) return;

  _assistenteMsgs.push({ role: 'user', content: pergunta });
  _assistenteRascunho = '';
  _assistenteErro = '';
  _assistenteEnviando = true;
  render();
  assistenteRolarParaOFim(false);

  try {
    const historico = _assistenteMsgs.slice(-10).map((m) => ({ role: m.role, content: m.content }));
    const { data, error } = await sb.functions.invoke('assistente-ajuda', { body: { mensagens: historico } });
    if (error || !data || data.error) {
      _assistenteErro = await ajudaMensagemDeErro(error, data);
      return;
    }
    _assistenteMsgs.push({ role: 'assistant', content: data.resposta, sugerirChamado: !!data.sugerirChamado });
  } finally {
    _assistenteEnviando = false;
    render();
    assistenteRolarParaOFim(true);
  }
}

function assistenteRolarParaOFim(focar) {
  setTimeout(() => {
    const caixa = document.getElementById('ass_chat');
    if (caixa) caixa.scrollTop = caixa.scrollHeight;
    const campo = document.getElementById('ass_input');
    if (focar && campo) campo.focus();
  }, 30);
}

// Leva a conversa pra um chamado: o assunto vem da 1ª pergunta e a mensagem
// já traz o que foi conversado, pra equipe não precisar perguntar tudo de novo.
function abrirChamadoDaConversa() {
  const primeira = (_assistenteMsgs.find((m) => m.role === 'user') || {}).content || '';
  const assunto = `Dúvida: ${primeira.replace(/\s+/g, ' ').slice(0, 80)}`;
  const transcricao = _assistenteMsgs
    .slice(-8)
    .map((m) => `${m.role === 'user' ? 'Eu' : 'Assistente'}: ${m.content}`)
    .join('\n\n');
  abrirChamadoComTexto(
    assunto,
    `Conversei com o assistente da Central de Ajuda e preciso de ajuda da equipe.\n\n--- Conversa ---\n${transcricao.slice(-1800)}\n\n--- O que ainda preciso ---\n`
  );
}

function renderAssistente() {
  const mensagens = _assistenteMsgs
    .map((m) => {
      const eu = m.role === 'user';
      return `<div style="display:flex;justify-content:${eu ? 'flex-end' : 'flex-start'};margin-bottom:10px;">
        <div style="max-width:85%;padding:9px 12px;border-radius:12px;white-space:pre-wrap;font-size:14px;${eu ? 'background:var(--gold);color:#fff;' : 'background:var(--surface-2);'}">${escaparHtml(m.content)}${
          !eu && m.sugerirChamado
            ? `<div style="margin-top:8px;"><button class="btn btn-sm btn-primary" onclick="abrirChamadoDaConversa()">Abrir chamado com esta conversa</button></div>`
            : ''
        }</div>
      </div>`;
    })
    .join('');
  return `
    <div class="card">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;">
        <h3 style="margin:0;">Assistente de ajuda <small>pergunte como fazer algo no sistema</small></h3>
        ${_assistenteMsgs.length ? `<button class="btn btn-ghost btn-sm" onclick="limparAssistente()">Nova conversa</button>` : ''}
      </div>
      <div id="ass_chat" style="margin-top:12px;max-height:360px;overflow-y:auto;${_assistenteMsgs.length || _assistenteEnviando ? 'padding:4px 2px;' : ''}">
        ${_assistenteMsgs.length ? mensagens : '<p class="small-muted" style="margin:0;">Ex.: "como convido um colaborador?", "como funciona o banco de horas?", "como abro um ciclo de avaliação?"</p>'}
        ${_assistenteEnviando ? '<div class="small-muted" style="margin:4px 0 8px;">Digitando…</div>' : ''}
      </div>
      ${_assistenteErro ? `<div style="color:var(--iniciar-texto);font-size:13px;margin-top:8px;">${escaparHtml(_assistenteErro)} <a href="#" onclick="abrirNovoChamado();return false;">Abrir chamado</a></div>` : ''}
      <div style="display:flex;gap:8px;align-items:flex-end;margin-top:12px;">
        <textarea id="ass_input" rows="2" maxlength="1200" style="flex:1;" placeholder="Escreva sua dúvida e tecle Enter" ${_assistenteEnviando ? 'disabled' : ''} oninput="_assistenteRascunho=this.value" onkeydown="assistenteTecla(event)">${escaparHtml(_assistenteRascunho)}</textarea>
        <button class="btn btn-primary" onclick="enviarPerguntaAssistente()" ${_assistenteEnviando ? 'disabled' : ''}>Enviar</button>
      </div>
      <p class="small-muted" style="margin:10px 0 0;font-size:12px;">Este assistente é uma inteligência artificial e pode errar — em caso de dúvida, abra um chamado. Ele não vê os dados da sua empresa. Não envie senhas, CPF ou dados de saúde. As perguntas são enviadas à Anthropic apenas para gerar a resposta e a conversa não fica salva no sistema.</p>
    </div>`;
}

/* ---------- Tela ---------- */

function pageCentralAjuda() {
  if (!_chamadosCarregados) carregarChamadosEmpresa();

  return `
    <div class="page-head">
      <div class="eyebrow">Suporte</div>
      <h1>Central de Ajuda</h1>
      <p class="page-desc">${ASSISTENTE_IA_VISIVEL ? 'Tire dúvidas com o assistente, veja as perguntas frequentes ou abra um chamado diretamente com o Instituto INETRIS.' : 'Veja as perguntas frequentes ou abra um chamado diretamente com o Instituto INETRIS.'}</p>
      <p class="small-muted">Documentos: <a href="termos.html" target="_blank" rel="noopener">Termos de Uso</a> · <a href="privacidade.html" target="_blank" rel="noopener">Política de Privacidade</a></p>
    </div>

    ${ASSISTENTE_IA_VISIVEL ? renderAssistente() : ''}

    <div class="card">
      <h3>Perguntas frequentes</h3>
      ${faqExibido()
        .map(
          (f) =>
            `<details style="margin-bottom:8px;"><summary style="cursor:pointer;font-weight:600;padding:8px 0;">${escaparHtml(f.p)}</summary><p class="small-muted" style="padding:4px 0 8px;">${escaparHtml(f.r)}</p></details>`
        )
        .join('')}
      <details><summary style="cursor:pointer;font-weight:600;padding:8px 0;">Não encontrei minha dúvida aqui, e agora?</summary><p class="small-muted" style="padding:4px 0 8px;">${ASSISTENTE_IA_VISIVEL ? 'Pergunte ao assistente acima ou abra um chamado abaixo' : 'Abra um chamado abaixo'} — nossa equipe responde diretamente por aqui e por e-mail.</p></details>
    </div>

    <div class="card">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;">
        <h3 style="margin:0;">Meus chamados</h3>
        <button class="btn btn-ghost btn-sm" onclick="abrirSolicitacaoLGPD()">Solicitar meus dados (LGPD)</button>
        <button class="btn btn-primary btn-sm" onclick="abrirNovoChamado()">Abrir novo chamado</button>
      </div>
      ${
        _novoChamadoAberto
          ? `
        <div class="card" style="background:var(--surface-2);margin-top:12px;">
          <div class="field"><label>Assunto</label><input id="cha_assunto" type="text" placeholder="Resuma o problema em poucas palavras" oninput="ajudaAtualizarSugestoes()"></div>
          <div id="cha_sugestoes"></div>
          <div class="field"><label>Mensagem</label><textarea id="cha_mensagem" rows="4" placeholder="Descreva o que está acontecendo, com o máximo de detalhe possível" oninput="ajudaAtualizarSugestoes()"></textarea></div>
          <button class="btn btn-primary btn-sm" onclick="enviarChamadoSuporte()">Enviar chamado</button>
          <button class="btn btn-ghost btn-sm" onclick="_novoChamadoAberto=false;render();">Cancelar</button>
        </div>`
          : ''
      }
      ${
        _chamadosEmpresa.length
          ? `<table style="margin-top:14px;"><thead><tr><th>Assunto</th><th>Status</th><th>Aberto em</th></tr></thead><tbody>
            ${_chamadosEmpresa
              .map(
                (c) => `<tr>
              <td><b>${escaparHtml(c.assunto)}</b><div class="small-muted" style="margin-top:2px;">${escaparHtml(c.mensagem)}</div>${chamadoRespostaHtml(c)}</td>
              <td><span class="pill ${_corStatusChamado(c.status)}">${_labelStatusChamado(c.status)}</span></td>
              <td class="small-muted">${new Date(c.criado_em).toLocaleDateString('pt-BR')}</td>
            </tr>`
              )
              .join('')}
          </tbody></table>`
          : '<div class="empty" style="margin-top:10px;">Nenhum chamado aberto ainda.</div>'
      }
    </div>
  `;
}
