let _movimentarColabId = null;

let _previewImportacao = null;

function renderImportacaoLote() {
  return `
    <div class="card">
      <h3>Importar colaboradores em lote <small>Planilha Excel/CSV — útil para cadastrar vários de uma vez</small></h3>
      <p class="page-desc">Colunas esperadas: <b>Nome, Cargo, Unidade, Setor, Gestor, Admissão</b> (data no formato AAAA-MM-DD, opcional). Cargo/Unidade/Setor/Gestor precisam ter o <b>nome exatamente igual</b> ao já cadastrado no sistema.</p>
      <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">
        <button class="btn btn-ghost btn-sm" onclick="baixarModeloImportacao()">Baixar modelo de planilha</button>
        <input type="file" id="arquivo_importacao" accept=".xlsx,.xls,.csv" onchange="processarArquivoImportacao(this)">
      </div>
      ${_previewImportacao ? renderPreviewImportacao() : ''}
    </div>
  `;
}

async function baixarModeloImportacao() {
  await garantirXLSX();

  // Nomes REAIS da empresa, pra o modelo já vir com o que existe — evita o
  // erro de "não encontrado" por grafia diferente.
  const unidades = state.estrutura.filter((n) => n.tipo === 'unidade');
  const setores = state.estrutura.filter((n) => ['setor', 'equipe', 'departamento'].includes(n.tipo));
  const cargos = state.cargos.filter((c) => c.desenho?.aprovado && !c.descontinuado);
  const gestores = _perfisEmpresa.filter((pf) => ['lider', 'owner', 'rh'].includes(pf.papel));

  // Linha de exemplo usando os primeiros valores reais que existirem (ou um
  // placeholder claro, caso a empresa ainda não tenha cadastrado aquele item).
  const exemplo = [
    'Ex: Maria Silva',
    cargos[0]?.nome || '(cadastre um cargo publicado primeiro)',
    unidades[0]?.nome || '(cadastre uma unidade primeiro)',
    setores[0]?.nome || '(cadastre um setor primeiro)',
    gestores[0]?.nome || '(cadastre um gestor primeiro)',
    '2026-01-15',
  ];

  const wb = XLSX.utils.book_new();

  // Aba principal: onde você preenche.
  const cabecalho = ['Nome', 'Cargo', 'Unidade', 'Setor', 'Gestor', 'Admissão'];
  const wsPrincipal = XLSX.utils.aoa_to_sheet([cabecalho, exemplo]);
  wsPrincipal['!cols'] = larguraColunas([cabecalho, exemplo]);
  XLSX.utils.book_append_sheet(wb, wsPrincipal, 'Colaboradores');

  // Abas de consulta: os nomes VÁLIDOS que existem na empresa. Copie daqui
  // pra aba principal, exatamente como está, pra não dar "não encontrado".
  const linhasRef = [
    ['COPIE OS NOMES EXATAMENTE COMO ESTÃO AQUI'],
    [],
    ['CARGOS (publicados)', 'UNIDADES', 'SETORES', 'GESTORES'],
    ...Array.from({ length: Math.max(cargos.length, unidades.length, setores.length, gestores.length, 1) }).map(
      (_, i) => [cargos[i]?.nome || '', unidades[i]?.nome || '', setores[i]?.nome || '', gestores[i]?.nome || '']
    ),
  ];
  const wsRef = XLSX.utils.aoa_to_sheet(linhasRef);
  wsRef['!cols'] = larguraColunas(linhasRef);
  XLSX.utils.book_append_sheet(wb, wsRef, 'Nomes válidos');

  XLSX.writeFile(wb, 'modelo-importacao-colaboradores.xlsx');
}

async function processarArquivoImportacao(inputEl) {
  const arquivo = inputEl.files[0];
  if (!arquivo) return;
  await garantirXLSX();
  const leitor = new FileReader();
  leitor.onload = (e) => {
    const dados = new Uint8Array(e.target.result);
    const workbook = XLSX.read(dados, { type: 'array' });
    const primeiraAba = workbook.Sheets[workbook.SheetNames[0]];
    const linhas = XLSX.utils.sheet_to_json(primeiraAba, { defval: '' });
    _previewImportacao = linhas.map((linha) => validarLinhaImportacao(linha));
    render();
  };
  leitor.readAsArrayBuffer(arquivo);
}

function validarLinhaImportacao(linha) {
  const nome = String(linha['Nome'] || '').trim();
  const cargoNome = String(linha['Cargo'] || '').trim();
  const unidadeNome = String(linha['Unidade'] || '').trim();
  const setorNome = String(linha['Setor'] || '').trim();
  const gestorNome = String(linha['Gestor'] || '').trim();
  const admissao = String(linha['Admissão'] || linha['Admissao'] || '').trim();

  // Comparação tolerante: ignora acentos, maiúsculas e espaços extras — a
  // causa mais comum de "não encontrado" é só uma diferença de grafia.
  const norm = (s) =>
    String(s || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .trim()
      .replace(/\s+/g, ' ')
      .toLowerCase();

  const cargo = state.cargos.find((c) => norm(c.nome) === norm(cargoNome) && c.desenho.aprovado && !c.descontinuado);
  const unidade = state.estrutura.find((n) => n.tipo === 'unidade' && norm(n.nome) === norm(unidadeNome));
  const setor = state.estrutura.find(
    (n) => ['setor', 'equipe', 'departamento'].includes(n.tipo) && norm(n.nome) === norm(setorNome)
  );
  const gestor = _perfisEmpresa.find(
    (pf) => ['lider', 'owner', 'rh'].includes(pf.papel) && norm(pf.nome) === norm(gestorNome)
  );

  const erros = [];
  if (!nome) erros.push('nome vazio');
  if (!cargo) erros.push(`cargo "${cargoNome}" não encontrado ou sem Desenho publicado`);
  if (!unidade) erros.push(`unidade "${unidadeNome}" não encontrada`);
  if (!setor) erros.push(`setor "${setorNome}" não encontrado`);
  if (!gestor) erros.push(`gestor "${gestorNome}" não encontrado`);

  return { nome, cargo, unidade, setor, gestor, admissao, erros };
}

function renderPreviewImportacao() {
  const validas = _previewImportacao.filter((l) => l.erros.length === 0);
  const invalidas = _previewImportacao.filter((l) => l.erros.length > 0);
  return `
    <div style="margin-top:14px;">
      <div class="notice ${invalidas.length ? '' : 'info'}">${validas.length} linha(s) prontas para importar${invalidas.length ? `, ${invalidas.length} com erro (não serão importadas)` : ''}.</div>

      <div class="import-preview-list">
        ${_previewImportacao
          .map(
            (l) => `
          <div class="import-preview-row ${l.erros.length ? 'com-erro' : ''}">
            <div class="import-preview-status">${l.erros.length ? '<span class="pill pill-iniciar">Erro</span>' : '<span class="pill pill-alavancar">OK</span>'}</div>
            <div class="import-preview-info">
              <div class="import-preview-nome">${l.nome || '<span class="small-muted">(sem nome)</span>'}</div>
              <div class="import-preview-campos">
                <span><b>Cargo:</b> ${l.cargo ? l.cargo.nome : '<span style="color:var(--iniciar-texto);">—</span>'}</span>
                <span><b>Unidade:</b> ${l.unidade ? l.unidade.nome : '<span style="color:var(--iniciar-texto);">—</span>'}</span>
                <span><b>Setor:</b> ${l.setor ? l.setor.nome : '<span style="color:var(--iniciar-texto);">—</span>'}</span>
                <span><b>Gestor:</b> ${l.gestor ? l.gestor.nome : '<span style="color:var(--iniciar-texto);">—</span>'}</span>
              </div>
              ${l.erros.length ? `<div class="import-preview-erro">${l.erros.join(' · ')}</div>` : ''}
            </div>
          </div>
        `
          )
          .join('')}
      </div>

      <div style="display:flex;gap:8px;margin-top:14px;">
        <button class="btn btn-primary" onclick="confirmarImportacaoLote()" ${validas.length ? '' : 'disabled'}>Confirmar importação (${validas.length})</button>
        <button class="btn btn-ghost" onclick="_previewImportacao=null; render();">Cancelar</button>
      </div>
    </div>
  `;
}

function confirmarImportacaoLote() {
  const validas = _previewImportacao.filter((l) => l.erros.length === 0);
  // Respeita o teto do plano também na importação em lote: só importa até
  // preencher o limite; o excedente é barrado com aviso.
  const { plano, limite } = limiteColaboradoresDaEmpresa();
  const ativos = state.colaboradores.filter((c) => !c.inativo).length;
  const vagas = Math.max(0, limite - ativos);
  if (validas.length > vagas) {
    showToast(
      `O plano ${plano} permite ${limite} colaboradores. Importando ${vagas} de ${validas.length} — faça upgrade para cadastrar o restante.`
    );
  }
  const aImportar = validas.slice(0, vagas);
  aImportar.forEach((l) => {
    state.colaboradores.push({
      id: uid(),
      nome: l.nome,
      cargoId: l.cargo.id,
      unidadeId: l.unidade.id,
      setorId: l.setor.id,
      gestorPerfilId: l.gestor.id,
      versaoCargoVinculada: l.cargo.desenho.versao,
      perfilId: null,
      admissao: l.admissao || '',
      movimentacoes: [
        {
          id: uid(),
          data: hojeLocalISO(),
          tipo: 'Cadastro inicial',
          detalhes: `Cadastrado via importação em lote no cargo "${l.cargo.nome}" (v${l.cargo.desenho.versao})`,
        },
      ],
      ...novoCarimbo(),
    });
  });
  registrarAuditoria('colaboradores.importados_em_lote', { quantidade: aImportar.length });
  emitirEvento('colaboradores.importados_em_lote', { quantidade: aImportar.length });
  showToast(`${aImportar.length} colaborador(es) importado(s) com sucesso.`);
  _previewImportacao = null;
  render();
}

function pageColaboradoresGestor() {
  const minhaEquipeCompleta = state.colaboradores.filter((p) => p.gestorPerfilId === meuPerfilId && !p.anonimizado);
  const minhaEquipe = _termoBuscaGlobal
    ? minhaEquipeCompleta.filter((p) => p.nome.toLowerCase().includes(_termoBuscaGlobal.toLowerCase()))
    : minhaEquipeCompleta;
  const cargosAprovados = state.cargos.filter((c) => c.desenho.aprovado && !c.descontinuado);
  const unidades = state.estrutura.filter((n) => n.tipo === 'unidade');
  const setores = state.estrutura.filter((n) => n.tipo === 'setor' || n.tipo === 'equipe' || n.tipo === 'departamento');
  const contasGestor = _perfisEmpresa.filter((pf) => pf.papel === 'lider' || pf.papel === 'owner' || pf.papel === 'rh');
  const nomeEstrutura = (id) => state.estrutura.find((n) => n.id === id)?.nome || '—';

  return `
    ${cabecalhoTela({
      grupo: 'Pessoas',
      titulo: 'Minha Equipe',
      frase: 'As pessoas que têm você como gestor direto. Cadastrar e desligar continua com o RH.',
    })}
    <div class="card">
      <h3>Colaboradores da minha equipe</h3>
      ${
        _termoBuscaGlobal
          ? `<div class="notice info" style="display:flex;justify-content:space-between;align-items:center;">
        <span>Filtrando por "<b>${escaparHtml(_termoBuscaGlobal)}</b>"</span>
        <button class="btn btn-sm" onclick="_termoBuscaGlobal='';render();">Limpar busca ×</button>
      </div>`
          : ''
      }
      ${
        minhaEquipe.length
          ? `<table class="tabela-responsiva"><thead><tr><th>Nome</th><th>Cargo</th><th>Unidade</th><th>Setor</th><th><span class="sr-only">Ações</span></th></tr></thead><tbody>
        ${minhaEquipe
          .map((p) => {
            const cargo = state.cargos.find((c) => c.id === p.cargoId);
            const emMovimento = _movimentarColabId === p.id;
            return `
          <tr>
            <td class="col-principal celula-pessoa"><b>${escaparHtml(p.nome)}</b></td>
            <td class="small-muted" data-rotulo="Cargo">${cargo ? escaparHtml(cargo.nome) : '—'}</td>
            <td class="small-muted" data-rotulo="Unidade">${escaparHtml(nomeEstrutura(p.unidadeId))}</td>
            <td class="small-muted" data-rotulo="Setor">${escaparHtml(nomeEstrutura(p.setorId))}</td>
            <td class="col-acoes"><div class="acoes-linha">
              <button class="btn btn-ghost btn-sm" onclick="_checkinColabId = _checkinColabId==='${p.id}'?null:'${p.id}'; render();">Check-in (${state.feedbackContinuo.filter((f) => f.colaboradorId === p.id).length})</button>
              ${menuAcoes(
                [
                  {
                    rotulo: emMovimento ? 'Cancelar movimentação' : 'Promover / Movimentar',
                    onclick: `_movimentarColabId='${emMovimento ? '' : p.id}'; render();`,
                  },
                  {
                    rotulo: 'Jornada de trabalho',
                    onclick: `_editarJornadaColabId = _editarJornadaColabId==='${p.id}'?null:'${p.id}'; render();`,
                  },
                  p.movimentacoes?.length && {
                    rotulo: `Histórico (${p.movimentacoes.length})`,
                    onclick: `_verHistoricoColabId = _verHistoricoColabId==='${p.id}'?null:'${p.id}'; render();`,
                  },
                ],
                `Ações para ${p.nome}`
              )}
            </div></td>
          </tr>
          ${emMovimento ? renderFormMovimentacao(p, cargosAprovados, unidades, setores, contasGestor) : ''}
          ${_editarJornadaColabId === p.id ? renderFormJornada(p) : ''}
          ${_verHistoricoColabId === p.id ? renderHistoricoMovimentacao(p) : ''}
          ${_checkinColabId === p.id ? renderPainelCheckin(p) : ''}
          `;
          })
          .join('')}
      </tbody></table>`
          : `<div class="empty">${_termoBuscaGlobal ? 'Nenhum colaborador da sua equipe encontrado com esse nome.' : 'Nenhum colaborador vinculado a você como gestor direto ainda.'}</div>`
      }
    </div>
  `;
}

function pageColaboradores() {
  if (meuPapelReal === 'lider') return pageColaboradoresGestor();

  const cargosAprovados = state.cargos.filter((c) => c.desenho.aprovado && !c.descontinuado);
  const unidades = state.estrutura.filter((n) => n.tipo === 'unidade');
  const setores = state.estrutura.filter((n) => n.tipo === 'setor' || n.tipo === 'equipe' || n.tipo === 'departamento');
  // BUG CORRIGIDO: antes, só contas com papel de sistema "colaborador"
  // podiam ser vinculadas a um registro de colaborador — o que impedia
  // Líder, RH e Administrador de terem seu próprio ciclo de avaliação
  // (eles não tinham como ganhar um cargo/unidade/setor/gestor). Agora
  // qualquer conta pode ser vinculada, contanto que ainda não esteja
  // vinculada a outro colaborador — o papel de sistema continua sendo o
  // que decide o que a pessoa PODE FAZER no sistema; ser avaliada é
  // sobre a pessoa, não sobre esse papel.
  const perfisJaVinculados = new Set(state.colaboradores.filter((p) => p.perfilId).map((p) => p.perfilId));
  const contasColaborador = _perfisEmpresa.filter((pf) => !perfisJaVinculados.has(pf.id));
  const contasGestor = _perfisEmpresa.filter((pf) => pf.papel === 'lider' || pf.papel === 'owner' || pf.papel === 'rh');
  const nomePerfil = (id) => _perfisEmpresa.find((pf) => pf.id === id)?.nome || '—';
  const nomeEstrutura = (id) => state.estrutura.find((n) => n.id === id)?.nome || '—';

  const podeCadastrar = cargosAprovados.length && unidades.length && setores.length && contasGestor.length;

  // BUG DE DADOS DETECTADO (não é mais possível criar esse estado, mas
  // colaboradores desligados ANTES da correção que fez "Desligar" também
  // remover o login ficaram com o cadastro inativo e o login ainda ativo).
  // Detecta esses casos automaticamente e oferece corrigir com 1 clique.
  const dessincronizados = state.colaboradores.filter((p) => {
    if (!p.inativo || !p.perfilId) return false;
    const perfil = _perfisEmpresa.find((pf) => pf.id === p.perfilId);
    return perfil && !perfil.desativado;
  });

  return `
    ${cabecalhoTela({
      grupo: 'Pessoas',
      titulo: 'Colaboradores',
      frase:
        'Quem trabalha na empresa, com cargo, setor e gestor. Com esses dados completos, a pessoa pode entrar num ciclo de avaliação.',
      acoes: podeCadastrar
        ? `<button class="btn btn-primary" onclick="document.getElementById('cadastrar-colaborador').scrollIntoView({behavior:'smooth',block:'start'});setTimeout(()=>document.getElementById('p_nome')?.focus(),350);">Cadastrar colaborador</button>`
        : '',
    })}

    ${(() => {
      const { plano, limite } = limiteColaboradoresDaEmpresa();
      const ativos = state.colaboradores.filter((c) => !c.inativo).length;
      const restam = limite - ativos;
      const pct = Math.min(100, Math.round((ativos / Math.max(1, limite)) * 100));
      return `<div class="aviso-plano${restam <= 0 ? ' cheio' : ''}">
        <span>Plano <b>${plano}</b>: ${ativos} de ${limite} colaboradores ativos${restam <= 0 ? '. Limite atingido: para cadastrar mais, mude de plano em Pagamento.' : restam <= 2 ? `. ${restam === 1 ? 'Resta 1 vaga' : `Restam ${restam} vagas`} no plano.` : '.'}</span>
        <span class="medidor" aria-hidden="true"><span style="width:${pct}%"></span></span>
      </div>`;
    })()}

    ${
      dessincronizados.length
        ? `
    <div class="card" style="border-left:3px solid var(--iniciar);">
      <h3>⚠ ${dessincronizados.length} colaborador(es) desligado(s) com login ainda ativo</h3>
      <p class="page-desc">Foram desligados antes de uma correção do sistema — o cadastro está inativo, mas a conta ainda consegue entrar. Corrige com um clique:</p>
      ${dessincronizados
        .map(
          (p) => `
        <div class="pendencia-item"><span><b>${escaparHtml(p.nome)}</b></span><button class="btn btn-sm" onclick="sincronizarAcessoDesligado('${p.id}')">Desativar login agora</button></div>
      `
        )
        .join('')}
    </div>
    `
        : ''
    }

    <div class="card" id="cadastrar-colaborador">
      <h3>Cadastrar colaborador</h3>
      ${
        podeCadastrar
          ? `
      <div class="grid2">
        <div class="field"><label>Nome completo</label><input id="p_nome"></div>
        <div class="field"><label>Cargo</label>
          <select id="p_cargo">${cargosAprovados.map((c) => `<option value="${c.id}">${escaparHtml(c.nome)} (v${c.desenho.versao})</option>`).join('')}</select>
        </div>
        <div class="field"><label>Unidade</label>
          <select id="p_unidade">${unidades.map((n) => `<option value="${n.id}">${escaparHtml(n.nome)}</option>`).join('')}</select>
        </div>
        <div class="field"><label>Setor / equipe</label>
          <select id="p_setor">${setores.map((n) => `<option value="${n.id}">${escaparHtml(n.nome)} (${NIVEL_LABEL[n.tipo]})</option>`).join('')}</select>
        </div>
        <div class="field"><label>Gestor direto <small>(precisa ter acesso ao sistema)</small></label>
          <select id="p_gestor_perfil">${contasGestor.map((pf) => `<option value="${pf.id}">${pf.nome || '(sem nome)'} — ${PAPEL_LABEL_UI[pf.papel]}</option>`).join('')}</select>
        </div>
        <div class="field"><label>Acesso desta pessoa ao sistema <small>(opcional; ligue aqui também gestores e RH que serão avaliados)</small></label>
          <select id="p_perfil">
            <option value="">— sem conta vinculada —</option>
            ${contasColaborador.map((pf) => `<option value="${pf.id}">${pf.nome || '(sem nome)'} — ${PAPEL_LABEL_UI[pf.papel]}</option>`).join('')}
          </select>
        </div>
        <div class="field"><label>Data de admissão</label><input id="p_admissao" type="date"></div>
        <div class="field"><label>Entrada prevista <small>(jornada — HH:MM)</small></label><input id="p_jornada_entrada" type="text" inputmode="numeric" placeholder="08:00" value="08:00"></div>
        <div class="field"><label>Saída prevista <small>(HH:MM)</small></label><input id="p_jornada_saida" type="text" inputmode="numeric" placeholder="17:00" value="17:00"></div>
        <div class="field"><label>Início do almoço <small>(HH:MM — vazio se não houver)</small></label><input id="p_jornada_almoco_inicio" type="text" inputmode="numeric" placeholder="12:00" value="12:00"></div>
        <div class="field"><label>Fim do almoço <small>(HH:MM)</small></label><input id="p_jornada_almoco_fim" type="text" inputmode="numeric" placeholder="13:00" value="13:00"></div>
        <div class="field"><label>Tolerância <small>(minutos sem contar como atraso)</small></label><input id="p_jornada_tolerancia" type="number" min="0" value="10"></div>
      </div>
      <button class="btn btn-primary" onclick="addColaborador()">Cadastrar colaborador</button>
      `
          : `
      <div class="empty">
        Para cadastrar colaboradores, falta: ${[
          !cargosAprovados.length && '<b>publicar um cargo</b> (Cargos)',
          !unidades.length && '<b>criar uma unidade</b> (Estrutura)',
          !setores.length && '<b>criar um setor ou equipe</b> (Estrutura)',
          !contasGestor.length && '<b>convidar um gestor ou alguém do RH</b> (Usuários)',
        ]
          .filter(Boolean)
          .join(', ')}.
      </div>`
      }
    </div>

    ${podeCadastrar ? renderImportacaoLote() : ''}

    <div class="card">
      <div class="card-topo"><h3>Colaboradores cadastrados<span class="contagem">${state.colaboradores.filter((c) => !c.inativo).length} ativos</span></h3></div>
      ${
        _termoBuscaGlobal
          ? `<div class="notice info" style="display:flex;justify-content:space-between;align-items:center;">
        <span>Filtrando por "<b>${escaparHtml(_termoBuscaGlobal)}</b>"</span>
        <button class="btn btn-sm" onclick="_termoBuscaGlobal='';render();">Limpar busca ×</button>
      </div>`
          : ''
      }
      ${
        state.colaboradores.length
          ? (() => {
              const listaFiltrada = _termoBuscaGlobal
                ? state.colaboradores.filter((p) => p.nome.toLowerCase().includes(_termoBuscaGlobal.toLowerCase()))
                : state.colaboradores;
              if (!listaFiltrada.length) return '<div class="empty">Nenhum colaborador encontrado com esse nome.</div>';
              return `<table class="tabela-responsiva"><thead><tr><th>Nome</th><th>Cargo</th><th>Unidade · Setor</th><th>Gestor direto</th><th>Situação</th><th><span class="sr-only">Ações</span></th></tr></thead><tbody>
        ${listaFiltrada
          .map((p) => {
            const cargo = state.cargos.find((c) => c.id === p.cargoId);
            const emMovimento = _movimentarColabId === p.id;
            return `
          <tr style="${p.inativo ? 'opacity:.6;' : ''}">
            <td class="col-principal celula-pessoa"><b>${escaparHtml(p.nome)}</b></td>
            <td class="small-muted" data-rotulo="Cargo">${cargo ? escaparHtml(cargo.nome) + (p.versaoCargoVinculada ? '' : ' <span style="color:var(--iniciar-texto);">(cargo mudou: use Movimentar)</span>') : '—'}</td>
            <td class="small-muted" data-rotulo="Unidade · Setor">${escaparHtml(nomeEstrutura(p.unidadeId))} · ${escaparHtml(nomeEstrutura(p.setorId))}</td>
            <td class="small-muted" data-rotulo="Gestor direto">${p.gestorPerfilId ? escaparHtml(nomePerfil(p.gestorPerfilId)) : '—'}</td>
            <td data-rotulo="Situação">${p.anonimizado ? '<span class="pill pill-neutral">Anonimizado</span>' : p.inativo ? '<span class="pill pill-iniciar">Desligado</span>' : '<span class="pill pill-alavancar">Ativo</span>'}</td>
            <td class="col-acoes">
              ${
                !p.anonimizado
                  ? `<div class="acoes-linha">${menuAcoes(
                      [
                        {
                          rotulo: emMovimento ? 'Cancelar movimentação' : 'Movimentar (cargo, setor, gestor)',
                          onclick: `_movimentarColabId='${emMovimento ? '' : p.id}'; render();`,
                        },
                        {
                          rotulo: 'Jornada de trabalho',
                          onclick: `_editarJornadaColabId = _editarJornadaColabId==='${p.id}'?null:'${p.id}'; render();`,
                        },
                        !p.perfilId && {
                          rotulo: 'Criar acesso sem e-mail',
                          onclick: `_criarAcessoColabId = _criarAcessoColabId==='${p.id}'?null:'${p.id}'; render();`,
                        },
                        p.movimentacoes?.length && {
                          rotulo: `Histórico (${p.movimentacoes.length})`,
                          onclick: `_verHistoricoColabId = _verHistoricoColabId==='${p.id}'?null:'${p.id}'; render();`,
                        },
                        !p.inativo && { rotulo: 'Desligar', onclick: `desligarColaborador('${p.id}')`, perigo: true },
                        p.inativo && { rotulo: 'Religar', onclick: `religarColaborador('${p.id}')`, sucesso: true },
                        p.inativo && {
                          rotulo: 'Anonimizar (LGPD)',
                          onclick: `confirmarAnonimizacao('${p.id}')`,
                          perigo: true,
                        },
                      ],
                      `Ações para ${p.nome}`
                    )}</div>`
                  : '<span class="small-muted">Dados pessoais removidos</span>'
              }
            </td>
          </tr>
          ${emMovimento ? renderFormMovimentacao(p, cargosAprovados, unidades, setores, contasGestor) : ''}
          ${_editarJornadaColabId === p.id ? renderFormJornada(p) : ''}
          ${_criarAcessoColabId === p.id ? renderFormAcessoSemEmail(p) : ''}
          ${_verHistoricoColabId === p.id ? renderHistoricoMovimentacao(p) : ''}
          `;
          })
          .join('')}
      </tbody></table>`;
            })()
          : '<div class="empty">Nenhum colaborador cadastrado.</div>'
      }
    </div>
  `;
}

function addColaborador() {
  // Bloqueio por plano: cada plano tem um teto de colaboradores (Essencial 10,
  // Gestão 30, Estratégico 60). Sem plano definido, usa Essencial. Conta só os
  // ativos. Ver PLANOS_NORTE em js/31-page-pagamento.js.
  const { plano, limite } = limiteColaboradoresDaEmpresa();
  const ativos = state.colaboradores.filter((c) => !c.inativo).length;
  if (ativos >= limite) {
    showToast(
      `Limite do plano ${plano} atingido (${limite} colaboradores). Faça upgrade do plano para cadastrar mais — fale com o Instituto INETRIS.`
    );
    return;
  }

  const nome = document.getElementById('p_nome').value.trim();
  if (!nome) {
    showToast('Informe o nome do colaborador.');
    return;
  }
  const cargoId = document.getElementById('p_cargo').value;
  const unidadeId = document.getElementById('p_unidade').value;
  const setorId = document.getElementById('p_setor').value;
  const gestorPerfilId = document.getElementById('p_gestor_perfil').value;
  const perfilVinculado = document.getElementById('p_perfil').value || null;
  if (!cargoId || !unidadeId || !setorId || !gestorPerfilId) {
    showToast(
      'Preencha cargo, unidade, setor e gestor direto: sem eles a pessoa não pode entrar num ciclo de avaliação.'
    );
    return;
  }
  // BUG DE INTEGRIDADE EVITADO: agora que Líder/RH/Administrador também
  // podem ter seu próprio registro de colaborador (pra serem avaliados),
  // existe o risco de alguém escolher a própria conta como gestor direto
  // de si mesmo — o que faria a mesma pessoa preencher tanto a etapa
  // "Colaborador" quanto a etapa "Líder" (50% do peso) do próprio ciclo,
  // anulando na prática a avaliação por 3 pessoas (RN003).
  if (perfilVinculado && perfilVinculado === gestorPerfilId) {
    showToast(
      'Uma pessoa não pode ser cadastrada como gestora de si mesma — escolha outra pessoa para o gestor direto.'
    );
    return;
  }
  const cargo = state.cargos.find((c) => c.id === cargoId);
  const unidade = state.estrutura.find((n) => n.id === unidadeId);
  const setor = state.estrutura.find((n) => n.id === setorId);
  const gestor = _perfisEmpresa.find((pf) => pf.id === gestorPerfilId);
  const hoje = hojeLocalISO();
  state.colaboradores.push({
    id: uid(),
    nome,
    cargoId,
    unidadeId,
    setorId,
    gestorPerfilId,
    versaoCargoVinculada: cargo.desenho.versao,
    perfilId: perfilVinculado,
    admissao: document.getElementById('p_admissao').value,
    jornada: {
      entrada: normalizarHora(document.getElementById('p_jornada_entrada').value) || '08:00',
      saida: normalizarHora(document.getElementById('p_jornada_saida').value) || '17:00',
      almocoInicio: normalizarHora(document.getElementById('p_jornada_almoco_inicio').value),
      almocoFim: normalizarHora(document.getElementById('p_jornada_almoco_fim').value),
      toleranciaMin: parseInt(document.getElementById('p_jornada_tolerancia').value, 10) || 0,
    },
    movimentacoes: [
      {
        id: uid(),
        data: hoje,
        tipo: 'Cadastro inicial',
        detalhes: `Cadastrado no cargo "${cargo.nome}" (v${cargo.desenho.versao})`,
      },
    ],
    // Documento 03, Cap. 6 — abre a vigência inicial de cada vínculo desde já.
    historicoVinculos: [
      {
        id: uid(),
        campo: 'cargo',
        valorAnteriorId: null,
        valorAnteriorNome: null,
        novoValorId: cargoId,
        novoValorNome: cargo.nome,
        vigenteDe: hoje,
        vigenteAte: null,
      },
      {
        id: uid(),
        campo: 'unidade',
        valorAnteriorId: null,
        valorAnteriorNome: null,
        novoValorId: unidadeId,
        novoValorNome: unidade?.nome,
        vigenteDe: hoje,
        vigenteAte: null,
      },
      {
        id: uid(),
        campo: 'setor',
        valorAnteriorId: null,
        valorAnteriorNome: null,
        novoValorId: setorId,
        novoValorNome: setor?.nome,
        vigenteDe: hoje,
        vigenteAte: null,
      },
      {
        id: uid(),
        campo: 'gestor',
        valorAnteriorId: null,
        valorAnteriorNome: null,
        novoValorId: gestorPerfilId,
        novoValorNome: gestor?.nome,
        vigenteDe: hoje,
        vigenteAte: null,
      },
    ],
    ...novoCarimbo(),
  });
  showToast('Colaborador cadastrado com todos os vínculos obrigatórios. Já pode participar de um ciclo de avaliação.');
  render();
}

let _verHistoricoColabId = null;
let _checkinColabId = null;
let _editarJornadaColabId = null;
let _criarAcessoColabId = null;

// Jornada padrão pra colaboradores cadastrados antes de existir esse campo —
// nunca sobrescreve o que já foi definido, só serve de valor inicial no editor.
const JORNADA_PADRAO = {
  entrada: '08:00',
  saida: '17:00',
  almocoInicio: '12:00',
  almocoFim: '13:00',
  toleranciaMin: 10,
};

// Aceita o que a pessoa digitar e devolve no formato HH:MM. Entende
// "8" -> 08:00, "830" -> 08:30, "1300" -> 13:00, "8:5" -> 08:05, "8h30" ->
// 08:30. Se estiver vazio ou não der pra entender, devolve '' (sem horário).
function normalizarHora(texto) {
  if (!texto) return '';
  const s = String(texto).trim().toLowerCase().replace('h', ':');
  let h;
  let m;
  if (s.includes(':')) {
    const [hp, mp] = s.split(':');
    h = parseInt(hp, 10);
    m = parseInt(mp || '0', 10);
  } else {
    const digitos = s.replace(/\D/g, '');
    if (digitos.length <= 2) {
      h = parseInt(digitos, 10);
      m = 0;
    } else {
      h = parseInt(digitos.slice(0, digitos.length - 2), 10);
      m = parseInt(digitos.slice(-2), 10);
    }
  }
  if (isNaN(h) || isNaN(m) || h < 0 || h > 23 || m < 0 || m > 59) return '';
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

// Estado do resultado (login + senha provisória) pra mostrar uma vez só,
// com aviso de copiar agora — depois de fechar não tem como recuperar.
let _resultadoAcessoSemEmail = null; // { colabId, login, senhaProvisoria }

function renderFormAcessoSemEmail(p) {
  if (_resultadoAcessoSemEmail && _resultadoAcessoSemEmail.colabId === p.id) {
    const r = _resultadoAcessoSemEmail;
    return `
    <tr>
      <td colspan="7">
        <div class="card" style="background:var(--surface-2);margin:0;border:2px solid var(--gold);">
          <h3 style="font-size:14px;">Acesso criado para ${escaparHtml(p.nome)}</h3>
          <div class="notice info">⚠️ Anote agora — a senha não será mostrada de novo. Entregue estas duas informações à pessoa.</div>
          <table style="margin-top:10px;"><tr><td class="small-muted">Login</td><td style="font-family:var(--mono);font-weight:600;">${escaparHtml(r.login)}</td></tr>
          <tr><td class="small-muted">Senha provisória</td><td style="font-family:var(--mono);font-weight:600;">${escaparHtml(r.senhaProvisoria)}</td></tr></table>
          <p class="small-muted" style="margin-top:8px;">No primeiro login, o sistema vai pedir para a pessoa criar a própria senha.</p>
          <button class="btn btn-primary" style="margin-top:8px;" onclick="_resultadoAcessoSemEmail=null;_criarAcessoColabId=null;render();">Concluído</button>
        </div>
      </td>
    </tr>`;
  }
  return `
    <tr>
      <td colspan="7">
        <div class="card" style="background:var(--surface-2);margin:0;">
          <h3 style="font-size:14px;">Criar acesso sem e-mail para ${escaparHtml(p.nome)} <small>Para quem não tem e-mail ou celular corporativo</small></h3>
          <div class="grid2">
            <div class="field"><label>Login (matrícula) <small>letras e números, sem espaço</small></label><input id="acesso_login_${p.id}" type="text" placeholder="ex: 00123 ou joaosilva"></div>
            <div class="field"><label>Papel de acesso</label>
              <select id="acesso_papel_${p.id}">
                <option value="colaborador" selected>Colaborador</option>
                <option value="lider">Líder / Gestor</option>
                <option value="rh">RH</option>
              </select>
            </div>
          </div>
          <button class="btn btn-primary" onclick="criarAcessoSemEmail('${p.id}')">Gerar acesso</button>
          <button class="btn btn-ghost" onclick="_criarAcessoColabId=null;render();">Cancelar</button>
        </div>
      </td>
    </tr>`;
}

async function criarAcessoSemEmail(colabId) {
  const p = state.colaboradores.find((c) => c.id === colabId);
  if (!p) return;
  const login = document.getElementById(`acesso_login_${colabId}`).value.trim();
  const papel = document.getElementById(`acesso_papel_${colabId}`).value;
  if (!login) {
    showToast('Digite o login (matrícula).');
    return;
  }
  const { data, error } = await sb.functions.invoke('acesso-sem-email', {
    body: { login, nome: p.nome, papel },
  });
  if (error || data?.error) {
    showToast((data && data.error) || 'Não foi possível criar o acesso.');
    return;
  }
  // Vincula o colaborador ao novo perfil e salva.
  p.perfilId = data.perfilId;
  await salvarEstado();
  _resultadoAcessoSemEmail = { colabId, login: data.login, senhaProvisoria: data.senhaProvisoria };
  render();
}

// Jornada por dia da semana (v0.137.0): cada dia com "trabalha", entrada, saída e almoço. Quem tinha o horário único
// aparece com segunda a sexta nesse horário e o fim de semana de descanso; nada muda até alguém salvar.
const ORDEM_DIAS_FORM = [1, 2, 3, 4, 5, 6, 0];
function semanaParaFormulario(j) {
  if (j.semana) return j.semana;
  return semanaPadrao(j, null);
}
function renderFormJornada(p) {
  const j = p.jornada || JORNADA_PADRAO;
  const semana = semanaParaFormulario(j);
  const linhas = ORDEM_DIAS_FORM.map((d) => {
    const dd = semana[String(d)];
    const id = (campo) => `jor_${campo}_${d}_${p.id}`;
    return `<tr>
        <td><label style="display:flex;gap:8px;align-items:center;margin:0;"><input type="checkbox" id="${id('trab')}" ${dd ? 'checked' : ''}> ${DIAS_SEMANA[d]}</label></td>
        <td data-rotulo="Entrada"><input id="${id('ent')}" type="text" inputmode="numeric" placeholder="08:00" value="${escaparHtml(dd?.entrada || '')}" aria-label="${DIAS_SEMANA[d]}: entrada"></td>
        <td data-rotulo="Saída"><input id="${id('sai')}" type="text" inputmode="numeric" placeholder="17:00" value="${escaparHtml(dd?.saida || '')}" aria-label="${DIAS_SEMANA[d]}: saída"></td>
        <td data-rotulo="Almoço, início"><input id="${id('ai')}" type="text" inputmode="numeric" placeholder="Sem almoço" value="${escaparHtml(dd?.almocoInicio || '')}" aria-label="${DIAS_SEMANA[d]}: início do almoço"></td>
        <td data-rotulo="Almoço, fim"><input id="${id('af')}" type="text" inputmode="numeric" placeholder="Sem almoço" value="${escaparHtml(dd?.almocoFim || '')}" aria-label="${DIAS_SEMANA[d]}: fim do almoço"></td>
      </tr>`;
  }).join('');
  return `
    <tr>
      <td colspan="7">
        <div class="card" style="background:var(--surface-2);margin:0;">
          <h3 style="font-size:14px;">Jornada de ${escaparHtml(p.nome)} <small>O ponto compara as batidas com o horário de cada dia. Dia desmarcado é folga.</small></h3>
          <table class="tabela-jornada">
            <thead><tr><th>Dia <small>(desmarcado = folga)</small></th><th>Entrada</th><th>Saída</th><th>Almoço, início</th><th>Almoço, fim</th></tr></thead>
            <tbody>${linhas}</tbody>
          </table>
          <div style="display:flex;gap:12px;flex-wrap:wrap;align-items:flex-end;margin-top:12px;">
            <div class="field" style="margin:0;max-width:180px;"><label for="jor_tol_${p.id}">Tolerância (min)</label><input id="jor_tol_${p.id}" type="number" min="0" max="60" value="${Number(j.toleranciaMin) || 0}"></div>
            <button class="btn btn-ghost" onclick="copiarSegundaParaDiasUteis('${p.id}')">Copiar segunda para terça a sexta</button>
            <button class="btn btn-primary" onclick="salvarJornada('${p.id}')">Salvar jornada</button>
          </div>
          ${typeof renderFolgasDaPessoa === 'function' ? renderFolgasDaPessoa(p) : ''}
        </div>
      </td>
    </tr>`;
}

function copiarSegundaParaDiasUteis(colaboradorId) {
  const v = (campo, d) => document.getElementById(`jor_${campo}_${d}_${colaboradorId}`);
  for (const d of [2, 3, 4, 5]) {
    for (const campo of ['ent', 'sai', 'ai', 'af'])
      if (v(campo, d) && v(campo, 1)) v(campo, d).value = v(campo, 1).value;
    if (v('trab', d) && v('trab', 1)) v('trab', d).checked = v('trab', 1).checked;
  }
}

// Lê e confere a semana do formulário. Devolve { semana } ou { erro }.
function lerSemanaDoFormulario(colaboradorId) {
  const el = (campo, d) => document.getElementById(`jor_${campo}_${d}_${colaboradorId}`);
  const semana = {};
  for (const d of ORDEM_DIAS_FORM) {
    if (!el('trab', d)?.checked) {
      semana[String(d)] = null;
      continue;
    }
    const entrada = normalizarHora(el('ent', d)?.value || '');
    const saida = normalizarHora(el('sai', d)?.value || '');
    const almocoInicio = normalizarHora(el('ai', d)?.value || '');
    const almocoFim = normalizarHora(el('af', d)?.value || '');
    if (!entrada || !saida) return { erro: `${DIAS_SEMANA[d]}: informe a entrada e a saída (ou desmarque o dia).` };
    if (saida <= entrada) return { erro: `${DIAS_SEMANA[d]}: a saída tem de ser depois da entrada.` };
    if ((almocoInicio && !almocoFim) || (!almocoInicio && almocoFim))
      return { erro: `${DIAS_SEMANA[d]}: preencha o início e o fim do almoço, ou deixe os dois em branco.` };
    if (almocoInicio && (almocoFim <= almocoInicio || almocoInicio < entrada || almocoFim > saida))
      return { erro: `${DIAS_SEMANA[d]}: o almoço tem de ficar dentro do horário de trabalho.` };
    semana[String(d)] = { entrada, saida, almocoInicio, almocoFim };
  }
  if (!Object.values(semana).some(Boolean)) return { erro: 'Marque pelo menos um dia de trabalho.' };
  return { semana };
}

function salvarJornada(colaboradorId) {
  const p = state.colaboradores.find((c) => c.id === colaboradorId);
  if (!p) return;
  const lido = lerSemanaDoFormulario(colaboradorId);
  if (lido.erro) {
    showToast(lido.erro);
    return;
  }
  // entrada/saída/almoço "de cima" = o primeiro dia de trabalho da semana (quem ainda lê o horário único continua certo)
  const primeiro = ORDEM_DIAS_FORM.map((d) => lido.semana[String(d)]).find(Boolean);
  p.jornada = {
    entrada: primeiro.entrada,
    saida: primeiro.saida,
    almocoInicio: primeiro.almocoInicio,
    almocoFim: primeiro.almocoFim,
    toleranciaMin: Math.min(
      60,
      Math.max(0, parseInt(document.getElementById(`jor_tol_${colaboradorId}`)?.value, 10) || 0)
    ),
    semana: lido.semana,
  };
  registrarAuditoria('colaborador.jornada_atualizada', { colaboradorId, jornada: p.jornada });
  _editarJornadaColabId = null;
  showToast('Jornada atualizada.');
  render();
}

/* ---------- Feedback contínuo (check-ins 1:1 fora do ciclo formal) ----------
   Registro informal, NÃO pontuado — não afeta a média 25/50/25 (RN003) de
   nenhum ciclo. É só um histórico de conversas entre Gestor e Colaborador
   ao longo do tempo, complementar ao ciclo anual formal. */
function renderPainelCheckin(p) {
  const historico = state.feedbackContinuo
    .filter((f) => f.colaboradorId === p.id)
    .slice()
    .sort((a, b) => b.criadoEm.localeCompare(a.criadoEm));
  return `
    <tr><td colspan="5">
      <div class="card" style="margin:8px 0;">
        <h3 style="font-size:14px;">Check-ins com ${escaparHtml(p.nome)} <small>Registro informal — não pontua, não afeta a avaliação formal (RN003)</small></h3>
        <div class="field"><label>Novo check-in</label><textarea id="checkin_texto_${p.id}" placeholder="Ex: conversamos sobre a prioridade do projeto X essa semana, combinamos..."></textarea></div>
        <button class="btn btn-primary btn-sm" onclick="registrarFeedbackContinuo('${p.id}')">Registrar</button>
        ${
          historico.length
            ? `
          <div style="margin-top:14px;">
            ${historico
              .map(
                (f) => `
              <div style="padding:10px 0;border-top:1px solid var(--line);">
                <div class="small-muted" style="font-size:11px;">${new Date(f.criadoEm).toLocaleString('pt-BR')} — ${nomePorPerfilId ? nomePorPerfilId(f.autorPerfilId) : 'Gestor'}</div>
                <div style="font-size:13px;margin-top:4px;">${escaparHtml(f.texto)}</div>
              </div>
            `
              )
              .join('')}
          </div>
        `
            : '<p class="small-muted" style="margin-top:10px;">Nenhum check-in registrado ainda.</p>'
        }
      </div>
    </td></tr>`;
}
function registrarFeedbackContinuo(colaboradorId) {
  const textarea = document.getElementById(`checkin_texto_${colaboradorId}`);
  const texto = textarea.value.trim();
  if (!texto) {
    showToast('Escreva algo antes de registrar o check-in.');
    return;
  }
  state.feedbackContinuo.push({
    id: uid(),
    colaboradorId,
    autorPerfilId: meuPerfilId,
    texto,
    criadoEm: new Date().toISOString(),
  });
  registrarAuditoria('feedback_continuo.registrado', { colaboradorId });
  showToast('Check-in registrado.');
  render();
}

function renderFormMovimentacao(p, cargosAprovados, unidades, setores, contasGestor) {
  return `
    <tr>
      <td colspan="6">
        <div class="card" style="background:var(--surface-2);margin:0;">
          <h3 style="font-size:14px;">Movimentar ${escaparHtml(p.nome)} <small>Toda mudança fica registrada no histórico — nada é sobrescrito silenciosamente</small></h3>
          <div class="grid2">
            <div class="field"><label>Tipo de movimentação</label>
              <select id="mv_tipo_${p.id}">
                <option>Promoção</option>
                <option>Mudança de setor</option>
                <option>Troca de gestor</option>
                <option>Mudança de unidade</option>
                <option>Outra</option>
              </select>
            </div>
            <div class="field"><label>Novo cargo</label>
              <select id="mv_cargo_${p.id}">${cargosAprovados.map((c) => `<option value="${c.id}" ${c.id === p.cargoId ? 'selected' : ''}>${escaparHtml(c.nome)} (v${c.desenho.versao})</option>`).join('')}</select>
            </div>
            <div class="field"><label>Nova unidade</label>
              <select id="mv_unidade_${p.id}">${unidades.map((n) => `<option value="${n.id}" ${n.id === p.unidadeId ? 'selected' : ''}>${escaparHtml(n.nome)}</option>`).join('')}</select>
            </div>
            <div class="field"><label>Novo setor</label>
              <select id="mv_setor_${p.id}">${setores.map((n) => `<option value="${n.id}" ${n.id === p.setorId ? 'selected' : ''}>${escaparHtml(n.nome)}</option>`).join('')}</select>
            </div>
            <div class="field"><label>Novo gestor direto</label>
              <select id="mv_gestor_${p.id}">${contasGestor.map((pf) => `<option value="${pf.id}" ${pf.id === p.gestorPerfilId ? 'selected' : ''}>${pf.nome || '(sem nome)'}</option>`).join('')}</select>
            </div>
            <div class="field"><label>Motivo <small>(opcional)</small></label><input id="mv_motivo_${p.id}" placeholder="Ex: promovido após ciclo de avaliação"></div>
          </div>
          <button class="btn btn-primary" onclick="confirmarMovimentacao('${p.id}')">Confirmar movimentação</button>
        </div>
      </td>
    </tr>`;
}

function renderHistoricoMovimentacao(p) {
  const CAMPO_LABEL = { cargo: 'Cargo', unidade: 'Unidade', setor: 'Setor', gestor: 'Gestor direto' };
  return `
    <tr><td colspan="6">
      <div class="card" style="margin:0;">
        <h3 style="font-size:14px;">Histórico de movimentações — ${escaparHtml(p.nome)}</h3>
        <table>
          <thead><tr><th>Data</th><th>Tipo</th><th>Detalhes</th></tr></thead>
          <tbody>
            ${p.movimentacoes
              .slice()
              .reverse()
              .map(
                (m) => `
              <tr><td class="small-muted">${m.data}</td><td><span class="tag">${m.tipo}</span></td><td class="small-muted">${escaparHtml(m.detalhes)}</td></tr>
            `
              )
              .join('')}
          </tbody>
        </table>
      </div>
      ${
        p.historicoVinculos?.length
          ? `
      <div class="card" style="margin:12px 0 0;">
        <h3 style="font-size:14px;">Vigência de vínculos <small>Documento 03, Cap. 6 — quem era o quê, e quando (nunca sobrescrito)</small></h3>
        <table>
          <thead><tr><th>Campo</th><th>De</th><th>Para</th><th>Vigente de</th><th>Vigente até</th></tr></thead>
          <tbody>
            ${p.historicoVinculos
              .slice()
              .reverse()
              .map(
                (v) => `
              <tr>
                <td><span class="tag">${CAMPO_LABEL[v.campo]}</span></td>
                <td class="small-muted">${v.valorAnteriorNome || '—'}</td>
                <td class="small-muted">${v.novoValorNome || '—'}</td>
                <td class="small-muted">${v.vigenteDe}</td>
                <td>${v.vigenteAte ? `<span class="small-muted">${v.vigenteAte}</span>` : '<span class="pill pill-alavancar">vigente</span>'}</td>
              </tr>
            `
              )
              .join('')}
          </tbody>
        </table>
      </div>`
          : ''
      }
    </td></tr>`;
}

// Documento 03, Cap. 6 — histórico de vínculo com vigência: cada mudança de
// cargo/unidade/setor/gestor fecha a vigência anterior (vigenteAte) e abre uma
// nova (vigenteDe), sem apagar nada — permite reconstruir "quem era o quê, quando".
function registrarVinculoHistorico(p, campo, valorAnteriorId, valorAnteriorNome, novoValorId, novoValorNome) {
  p.historicoVinculos = p.historicoVinculos || [];
  const hoje = hojeLocalISO();
  const vigenteAnterior = p.historicoVinculos.find((v) => v.campo === campo && v.vigenteAte === null);
  if (vigenteAnterior) vigenteAnterior.vigenteAte = hoje;
  p.historicoVinculos.push({
    id: uid(),
    campo,
    valorAnteriorId,
    valorAnteriorNome,
    novoValorId,
    novoValorNome,
    vigenteDe: hoje,
    vigenteAte: null,
  });
}

function confirmarMovimentacao(colabId) {
  const p = state.colaboradores.find((c) => c.id === colabId);
  const cargoIdAntigo = p.cargoId;
  const novoCargoId = document.getElementById(`mv_cargo_${colabId}`).value;
  const novaUnidadeId = document.getElementById(`mv_unidade_${colabId}`).value;
  const novoSetorId = document.getElementById(`mv_setor_${colabId}`).value;
  const novoGestorId = document.getElementById(`mv_gestor_${colabId}`).value;
  const tipo = document.getElementById(`mv_tipo_${colabId}`).value;
  const motivo = document.getElementById(`mv_motivo_${colabId}`).value.trim();

  if (p.perfilId && p.perfilId === novoGestorId) {
    showToast(
      'Uma pessoa não pode ser movida para ser gestora de si mesma — escolha outra pessoa para o gestor direto.'
    );
    return;
  }

  const mudancas = [];
  const alteracoesEstruturadas = [];
  if (novoCargoId !== p.cargoId) {
    const cargoAntigo = state.cargos.find((c) => c.id === p.cargoId);
    const cargoNovo = state.cargos.find((c) => c.id === novoCargoId);
    mudancas.push(
      `Cargo: "${cargoAntigo ? cargoAntigo.nome : '—'}" → "${cargoNovo.nome}" (v${cargoNovo.desenho.versao})`
    );
    alteracoesEstruturadas.push({ campo: 'cargo_id', valorAnterior: p.cargoId, novoValor: novoCargoId });
    registrarVinculoHistorico(p, 'cargo', p.cargoId, cargoAntigo?.nome, novoCargoId, cargoNovo.nome);
    p.cargoId = novoCargoId;
    p.versaoCargoVinculada = cargoNovo.desenho.versao;
  }
  if (novaUnidadeId !== p.unidadeId) {
    const unidadeAntiga = state.estrutura.find((n) => n.id === p.unidadeId);
    const unidadeNova = state.estrutura.find((n) => n.id === novaUnidadeId);
    mudancas.push(`Unidade: "${unidadeAntiga?.nome || '—'}" → "${unidadeNova?.nome}"`);
    alteracoesEstruturadas.push({ campo: 'unidade_id', valorAnterior: p.unidadeId, novoValor: novaUnidadeId });
    registrarVinculoHistorico(p, 'unidade', p.unidadeId, unidadeAntiga?.nome, novaUnidadeId, unidadeNova?.nome);
    p.unidadeId = novaUnidadeId;
  }
  if (novoSetorId !== p.setorId) {
    const setorAntigo = state.estrutura.find((n) => n.id === p.setorId);
    const setorNovo = state.estrutura.find((n) => n.id === novoSetorId);
    mudancas.push(`Setor: "${setorAntigo?.nome || '—'}" → "${setorNovo?.nome}"`);
    alteracoesEstruturadas.push({ campo: 'setor_id', valorAnterior: p.setorId, novoValor: novoSetorId });
    registrarVinculoHistorico(p, 'setor', p.setorId, setorAntigo?.nome, novoSetorId, setorNovo?.nome);
    p.setorId = novoSetorId;
  }
  if (novoGestorId !== p.gestorPerfilId) {
    const gestorAntigo = _perfisEmpresa.find((pf) => pf.id === p.gestorPerfilId);
    const gestorNovo = _perfisEmpresa.find((pf) => pf.id === novoGestorId);
    mudancas.push(`Gestor direto: "${gestorAntigo?.nome || '—'}" → "${gestorNovo?.nome}"`);
    alteracoesEstruturadas.push({
      campo: 'gestor_perfil_id',
      valorAnterior: p.gestorPerfilId,
      novoValor: novoGestorId,
    });
    registrarVinculoHistorico(p, 'gestor', p.gestorPerfilId, gestorAntigo?.nome, novoGestorId, gestorNovo?.nome);
    // Nota de transição (regra interna, sem RN correspondente no PRD): se há um ciclo em andamento, o gestor anterior pode registrar uma
    // nota de transição não vinculante (não entra no cálculo da média ponderada).
    const cicloEmAndamento = state.ciclos.find(
      (c) => c.colaboradorId === p.id && (c.estado === 'Aberto' || c.estado === 'Em Consolidação')
    );
    if (cicloEmAndamento) {
      cicloEmAndamento.gestorAnteriorTransicao = p.gestorPerfilId;
    }
    p.gestorPerfilId = novoGestorId;
  }

  // Autocorreção: se o vínculo de versão do cargo estava faltando (dado
  // antigo, de antes do cadastro completo), sincroniza com a versão atual.
  const cargoAtual = state.cargos.find((c) => c.id === p.cargoId);
  if (cargoAtual && p.versaoCargoVinculada !== cargoAtual.desenho.versao) {
    mudancas.push(`Vínculo de versão do cargo corrigido para v${cargoAtual.desenho.versao}`);
    p.versaoCargoVinculada = cargoAtual.desenho.versao;
  }

  if (mudancas.length === 0) {
    showToast('Nenhuma mudança foi feita.');
    return;
  }
  atualizarCarimbo(p);

  p.movimentacoes = p.movimentacoes || [];
  p.movimentacoes.push({
    id: uid(),
    data: hojeLocalISO(),
    tipo,
    detalhes: mudancas.join(' · ') + (motivo ? ` — Motivo: ${motivo}` : ''),
  });

  registrarAuditoria('colaborador.movimentado', {
    colaboradorId: p.id,
    nome: p.nome,
    tipo,
    mudancas,
    alteracoes: alteracoesEstruturadas,
  });
  _movimentarColabId = null;

  // RN016 (UC008) — promoção dispara agendamento automático de um
  // ciclo extraordinário 3 meses depois, independente do ciclo anual em curso.
  if (tipo === 'Promoção' && novoCargoId !== cargoIdAntigo) {
    agendarCicloExtraordinarioPromocao(p);
  }

  showToast('Movimentação registrada no histórico. Nenhum dado anterior foi perdido.');
  render();
}

function agendarCicloExtraordinarioPromocao(p) {
  const data = new Date();
  data.setMonth(data.getMonth() + 3);
  const prazo = dataLocalISO(data);
  p.proximaAvaliacaoObrigatoria = prazo;

  const jaTemCicloAberto = state.ciclos.some((c) => c.colaboradorId === p.id && c.estado !== 'Encerrado');
  if (!jaTemCicloAberto && p.unidadeId && p.setorId && p.gestorPerfilId) {
    const cargo = state.cargos.find((c) => c.id === p.cargoId);
    const ciclo = {
      id: uid(),
      colaboradorId: p.id,
      cargoId: p.cargoId,
      estado: 'Aberto',
      etapa: 'colaborador',
      tipoAvaliacao: 'assincrono', // ciclo automático (RN016) sempre no modelo padrão — Ao Vivo é sempre escolha manual, feita na hora de abrir
      dataAbertura: hojeLocalISO(),
      prazoLimite: prazo,
      extraordinario: true,
      motivoExtraordinario: 'Promoção — avaliação obrigatória em 3 meses (RN016)',
      ausencias: [],
      notas: { colaborador: {}, gestor: {}, rh: {}, consolidado: {} },
      indicadoresSnapshot: todosIndicadores(cargo),
      diagnostico: null,
      pdiDesenvolvimento: null,
      pdiMentalidade: null,
      ...novoCarimbo(),
    };
    state.ciclos.push(ciclo);
    emitirEvento('ciclo.extraordinario_agendado', { colaboradorId: p.id, motivo: 'promocao', prazo });
    showToast(`Promoção registrada. Ciclo extraordinário agendado automaticamente para ${prazo} (regra dos 3 meses).`);
  } else {
    showToast(
      `Promoção registrada. Próxima avaliação obrigatória: ${prazo} (o colaborador já tem um ciclo em andamento).`
    );
  }
}

/* ---------- RNF011 (LGPD) — desligamento e anonimização ----------
   O histórico de avaliações nunca pode ser fisicamente apagado (RN025),
   mas a LGPD prevê direito de exclusão. Solução: anonimizar os dados
   pessoais identificáveis (nome) de um colaborador já desligado,
   preservando o histórico estatístico/estrutural (ciclos, diagnósticos,
   indicadores) para fins de auditoria e comparação histórica. */
async function sincronizarAcessoDesligado(colabId) {
  const p = state.colaboradores.find((c) => c.id === colabId);
  if (!p?.perfilId) return;
  const { error } = await sb.from('perfis').update({ desativado: true }).eq('id', p.perfilId);
  if (error) {
    showToast('Não foi possível desativar o login — tente em Usuários & Acesso.');
    return;
  }
  registrarAuditoria('colaborador.acesso_sincronizado', { colaboradorId: colabId });
  showToast(`Login de ${p.nome} desativado.`);
  await carregarUsuarios();
  render();
}
async function desligarColaborador(colabId) {
  const p = state.colaboradores.find((c) => c.id === colabId);
  if (
    !confirm(
      `Desligar ${p.nome}? Isso também remove o acesso de login dela ao sistema imediatamente — só volta a funcionar se você usar "Religar" depois.`
    )
  )
    return;
  p.inativo = true;
  atualizarCarimbo(p);
  p.movimentacoes = p.movimentacoes || [];
  p.movimentacoes.push({
    id: uid(),
    data: hojeLocalISO(),
    tipo: 'Desligamento',
    detalhes: 'Colaborador marcado como desligado (inativo) — acesso de login também removido.',
  });
  registrarAuditoria('colaborador.desligado', { colaboradorId: colabId });
  if (typeof apagarRostoDoPonto === 'function') apagarRostoDoPonto(p.perfilId); // rosto é dado biométrico: não fica guardado
  // BUG CORRIGIDO: desligar um colaborador aqui não desativava o acesso de
  // login dele (perfis.desativado) — a pessoa continuava conseguindo entrar
  // no sistema normalmente mesmo depois de desligada. Agora, se o
  // colaborador tinha uma conta de login vinculada, ela é desativada junto.
  if (p.perfilId) {
    const { error } = await sb.from('perfis').update({ desativado: true }).eq('id', p.perfilId);
    if (error) {
      showToast(
        'Colaborador desligado, mas não foi possível desativar o login dela — desative manualmente em Usuários & Acesso.'
      );
      render();
      return;
    }
  }
  showToast(
    p.perfilId
      ? 'Colaborador desligado e acesso de login removido. Para excluir dados (LGPD), use "Anonimizar".'
      : 'Colaborador marcado como desligado. Para solicitações de exclusão de dados (LGPD), use "Anonimizar".'
  );
  render();
}
async function religarColaborador(colabId) {
  const p = state.colaboradores.find((c) => c.id === colabId);
  if (
    !confirm(
      `Religar ${p.nome} à empresa? Isso reativa o cadastro dela como colaborador e, se ela tinha login, reativa o acesso também.`
    )
  )
    return;
  p.inativo = false;
  atualizarCarimbo(p);
  p.movimentacoes = p.movimentacoes || [];
  p.movimentacoes.push({
    id: uid(),
    data: hojeLocalISO(),
    tipo: 'Religação',
    detalhes: 'Colaborador religado à empresa — acesso de login reativado (se havia um vinculado).',
  });
  registrarAuditoria('colaborador.religado', { colaboradorId: colabId });
  if (p.perfilId) {
    const { error } = await sb.from('perfis').update({ desativado: false }).eq('id', p.perfilId);
    if (error) {
      showToast(
        'Colaborador religado, mas não foi possível reativar o login dela — reative manualmente em Usuários & Acesso.'
      );
      render();
      return;
    }
  }
  showToast('Colaborador religado à empresa. Acesso de login reativado, se havia um vinculado.');
  render();
}
function confirmarAnonimizacao(colabId) {
  const p = state.colaboradores.find((c) => c.id === colabId);
  const confirmado = confirm(
    `Isso vai remover permanentemente o nome e outros dados pessoais identificáveis de "${p.nome}", mantendo apenas o histórico estatístico (diagnósticos, indicadores, ciclos) para fins de comparação histórica. Esta ação não pode ser desfeita. Confirmar anonimização?`
  );
  if (!confirmado) return;
  anonimizarColaborador(colabId);
}
function anonimizarColaborador(colabId) {
  const p = state.colaboradores.find((c) => c.id === colabId);
  const codigo = colabId.slice(0, 6).toUpperCase();
  p.nome = `Colaborador Anônimo #${codigo}`;
  p.anonimizado = true;
  p.anonimizadoEm = hojeLocalISO();
  if (typeof apagarRostoDoPonto === 'function') apagarRostoDoPonto(p.perfilId); // apaga o rosto do ponto antes de perder o vínculo
  p.perfilId = null; // remove qualquer vínculo restante com uma conta de login pessoal
  atualizarCarimbo(p);
  registrarAuditoria('colaborador.anonimizado', { colaboradorId: colabId });
  emitirEvento('lgpd.dados_anonimizados', { colaboradorId: colabId });
  showToast('Dados pessoais removidos. O histórico estatístico do cargo/ciclo foi preservado.');
  render();
}
