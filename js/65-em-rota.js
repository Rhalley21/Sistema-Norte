// =========================================================================
// MOTORISTAS EM ROTA (v0.140.0)
// -------------------------------------------------------------------------
// O motorista bate o ponto normalmente (tablet ou celular). Quando ele está viajando e não tem como bater, o RH (ou o
// Administrador) marca aqui o período "em rota". Nesses dias não conta falta e o dia vale as horas da jornada dele
// (regra em js/61: jornadaDoDia devolve emRota). Se ele bater o ponto num dia em rota, valem as batidas.
// Dados: state.pontoEscala.rotas = [{id, perfilId, inicio, fim, obs}] (área que só Administrador e RH gravam, sql/49).
// Quem é motorista: colaborador.motorista = true (marcado aqui mesmo).
// =========================================================================

const ROTA_MAX_DIAS = 62;

function motoristasDoPonto() {
  return (state.colaboradores || [])
    .filter((c) => c.motorista && !c.inativo && !c.anonimizado && c.perfilId)
    .filter((c) => typeof noMeuEscopoDoPonto !== 'function' || noMeuEscopoDoPonto(c)) // responsável de filial: só a filial
    .sort((a, b) => (a.nome || '').localeCompare(b.nome || '', 'pt-BR'));
}
function diasEntre(inicio, fim) {
  return Math.round((Date.parse(`${fim}T12:00:00Z`) - Date.parse(`${inicio}T12:00:00Z`)) / 86400000) + 1;
}

function pageEmRota() {
  const e = escalaPonto();
  const hoje = hojeLocalISO();
  const motoristas = motoristasDoPonto();
  const responsavel = typeof souResponsavelFilial === 'function' && souResponsavelFilial();
  const outros = (state.colaboradores || [])
    .filter((c) => !c.motorista && !c.inativo && !c.anonimizado && c.perfilId)
    .sort((a, b) => (a.nome || '').localeCompare(b.nome || '', 'pt-BR'));
  const nomeDe = (perfilId) => state.colaboradores.find((c) => c.perfilId === perfilId)?.nome || 'Pessoa removida';
  const emRotaHoje = new Set(e.rotas.filter((r) => r.inicio <= hoje && hoje <= r.fim).map((r) => r.perfilId));
  const doEscopo = new Set(motoristasDoPonto().map((c) => c.perfilId));
  const rotas = e.rotas
    .filter((r) => r.fim >= hoje.slice(0, 7) + '-01' && (!responsavel || doEscopo.has(r.perfilId)))
    .sort((a, b) => a.inicio.localeCompare(b.inicio));
  return `
    ${cabecalhoTela({ grupo: 'Ponto', titulo: 'Motoristas em rota', frase: 'O motorista bate o ponto normalmente. Quando estiver viajando, marque aqui: o dia não conta falta e vale as horas da jornada.' })}
    <div class="grid2" style="align-items:start;">
      <div class="card">
        <h3>Marcar em rota</h3>
        ${
          motoristas.length
            ? `<div class="field"><label for="rota_pessoa">Motorista</label><select id="rota_pessoa">${motoristas
                .map((c) => `<option value="${c.perfilId}">${escaparHtml(c.nome)}</option>`)
                .join('')}</select></div>
              <div class="grid2">
                <div class="field"><label for="rota_inicio">De</label><input id="rota_inicio" type="date" value="${hoje}" /></div>
                <div class="field"><label for="rota_fim">Até</label><input id="rota_fim" type="date" value="${hoje}" /></div>
              </div>
              <div class="field"><label for="rota_obs">Destino ou observação <small>(opcional)</small></label><input id="rota_obs" type="text" maxlength="80" placeholder="Ex.: Entrega em Campinas" /></div>
              <button class="btn btn-primary" onclick="adicionarRota()">Marcar em rota</button>`
            : `<p class="small-muted">${responsavel ? 'Nenhum motorista na sua filial. Peça ao RH para marcar quem é motorista.' : 'Primeiro marque quem é motorista, no quadro ao lado.'}</p>`
        }
        <ul class="lista-escala">${
          rotas.length
            ? rotas
                .map(
                  (
                    r
                  ) => `<li><span><b>${escaparHtml(nomeDe(r.perfilId))}</b> · ${r.inicio === r.fim ? dataBR(r.inicio) : `${dataBR(r.inicio)} a ${dataBR(r.fim)}`}${
                    r.obs ? ` · <span class="small-muted">${escaparHtml(r.obs)}</span>` : ''
                  }${r.inicio <= hoje && hoje <= r.fim ? ' · <b class="rota-hoje">em rota hoje</b>' : ''}</span>
                    <button class="btn btn-ghost btn-sm" aria-label="Remover a rota de ${escaparHtml(nomeDe(r.perfilId))}" onclick="removerRota('${r.id}')">Remover</button></li>`
                )
                .join('')
            : '<li class="small-muted">Nenhuma rota marcada a partir deste mês.</li>'
        }</ul>
      </div>
      <div class="card">
        <h3>Motoristas <small>${motoristas.length} · ${emRotaHoje.size} em rota hoje</small></h3>
        <ul class="lista-escala">${
          motoristas.length
            ? motoristas
                .map(
                  (
                    c
                  ) => `<li><span><b>${escaparHtml(c.nome)}</b>${emRotaHoje.has(c.perfilId) ? ' · <b class="rota-hoje">em rota hoje</b>' : ' · <span class="small-muted">bate o ponto</span>'}</span>
                    ${responsavel ? '' : `<button class="btn btn-ghost btn-sm" onclick="alternarMotorista('${c.id}', false)">Não é motorista</button>`}</li>`
                )
                .join('')
            : '<li class="small-muted">Ninguém marcado como motorista.</li>'
        }</ul>
        ${
          outros.length && !responsavel
            ? `<div style="display:flex;gap:8px;align-items:flex-end;flex-wrap:wrap;margin-top:12px;">
                <div class="field" style="margin:0;flex:1;min-width:200px;"><label for="rota_novo_motorista">Marcar como motorista</label><select id="rota_novo_motorista">${outros
                  .map((c) => `<option value="${c.id}">${escaparHtml(c.nome)}</option>`)
                  .join('')}</select></div>
                <button class="btn btn-ghost" onclick="alternarMotorista(document.getElementById('rota_novo_motorista').value, true)">Marcar</button>
              </div>`
            : ''
        }
      </div>
    </div>`;
}

function alternarMotorista(colabId, valor) {
  const c = (state.colaboradores || []).find((x) => x.id === colabId);
  if (!c) return;
  c.motorista = !!valor;
  registrarAuditoria(valor ? 'ponto.motorista_marcado' : 'ponto.motorista_desmarcado', { colaboradorId: c.id });
  showToast(
    valor ? `${c.nome} agora é motorista.` : `${c.nome} não é mais motorista. As rotas já lançadas continuam valendo.`
  );
  render();
}

function adicionarRota() {
  const perfilId = document.getElementById('rota_pessoa')?.value || '';
  const inicio = document.getElementById('rota_inicio')?.value || '';
  const fim = document.getElementById('rota_fim')?.value || inicio;
  const obs = (document.getElementById('rota_obs')?.value || '').trim().slice(0, 80);
  const motorista = motoristasDoPonto().find((c) => c.perfilId === perfilId);
  if (!motorista) return showToast('Escolha o motorista.');
  if (!dataValidaISO(inicio) || !dataValidaISO(fim)) return showToast('Escolha as datas de início e fim.');
  if (fim < inicio) return showToast('A data "Até" não pode ser antes da data "De".');
  if (diasEntre(inicio, fim) > ROTA_MAX_DIAS)
    return showToast(`Uma rota pode ter no máximo ${ROTA_MAX_DIAS} dias. Lance em partes.`);
  const e = escalaPonto();
  const choca = e.rotas.find((r) => r.perfilId === perfilId && r.inicio <= fim && inicio <= r.fim);
  if (choca) return showToast(`${motorista.nome} já está em rota de ${dataBR(choca.inicio)} a ${dataBR(choca.fim)}.`);
  const nova = { id: uid(), perfilId, inicio, fim, obs, ...novoCarimbo() };
  if (typeof souResponsavelFilial === 'function' && souResponsavelFilial())
    return salvarRotasDaFilial([...rotasDaMinhaFilial(), nova], `${motorista.nome} em rota.`);
  e.rotas.push(nova);
  registrarAuditoria('ponto.rota_marcada', { perfilId, inicio, fim, obs });
  showToast(
    `${motorista.nome} em rota ${inicio === fim ? `em ${dataBR(inicio)}` : `de ${dataBR(inicio)} a ${dataBR(fim)}`}.`
  );
  render();
}

function removerRota(id) {
  const e = escalaPonto();
  const r = e.rotas.find((x) => x.id === id);
  if (
    !r ||
    !confirm(
      `Remover a rota de ${dataBR(r.inicio)}${r.fim !== r.inicio ? ` a ${dataBR(r.fim)}` : ''}? Os dias sem batida voltam a contar falta.`
    )
  )
    return;
  if (typeof souResponsavelFilial === 'function' && souResponsavelFilial())
    return salvarRotasDaFilial(
      rotasDaMinhaFilial().filter((x) => x.id !== id),
      'Rota removida.'
    );
  e.rotas = e.rotas.filter((x) => x.id !== id);
  registrarAuditoria('ponto.rota_removida', { perfilId: r.perfilId, inicio: r.inicio, fim: r.fim });
  render();
}

// Responsável de filial: as rotas da filial dele são gravadas pelo banco (filial_salvar_rotas, sql/52), que confere
// que todas as pessoas são da filial. Ele não grava o resto das folgas e feriados.
function rotasDaMinhaFilial() {
  const membros = new Set(motoristasDoPonto().map((c) => c.perfilId));
  (state.colaboradores || []).forEach(
    (c) => typeof noMeuEscopoDoPonto === 'function' && noMeuEscopoDoPonto(c) && c.perfilId && membros.add(c.perfilId)
  );
  return escalaPonto().rotas.filter((r) => membros.has(r.perfilId));
}
async function salvarRotasDaFilial(rotas, mensagem) {
  const { error } = await sb.rpc('filial_salvar_rotas', { p_rotas: rotas });
  if (error) return showToast('Não foi possível salvar a rota. Confira se você é o responsável desta filial.');
  const membros = new Set(
    rotasDaMinhaFilial()
      .map((r) => r.perfilId)
      .concat(rotas.map((r) => r.perfilId))
  );
  const e = escalaPonto();
  e.rotas = e.rotas.filter((r) => !membros.has(r.perfilId)).concat(rotas);
  registrarAuditoria('ponto.rotas_da_filial', { filialId: minhaFilial()?.id, quantidade: rotas.length });
  showToast(mensagem);
  render();
}
