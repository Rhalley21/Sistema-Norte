// =========================================================================
// FOLGAS E FERIADOS (v0.137.0)
// -------------------------------------------------------------------------
// Tela do Administrador e do RH. Os dados ficam em state.pontoEscala, uma área que SÓ eles gravam (sql/49): o
// colaborador não consegue se dar folga. Feriado vale para todo mundo; folga, para uma pessoa num dia. A regra de cada
// dia está em js/61-jornada-dia.js (e, igual, no servidor, para o banco de horas).
// =========================================================================

function escalaPonto() {
  if (!state.pontoEscala || typeof state.pontoEscala !== 'object') state.pontoEscala = { feriados: [], folgas: [] };
  state.pontoEscala.feriados = state.pontoEscala.feriados || [];
  state.pontoEscala.folgas = state.pontoEscala.folgas || [];
  state.pontoEscala.rotas = state.pontoEscala.rotas || []; // motoristas em rota (js/65)
  return state.pontoEscala;
}
const dataValidaISO = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d || '') && !Number.isNaN(Date.parse(`${d}T12:00:00Z`));
const dataBR = (d) => String(d).split('-').reverse().join('/');

function pageFolgasFeriados() {
  const e = escalaPonto();
  const hoje = hojeLocalISO();
  const ano = Number(hoje.slice(0, 4));
  const feriados = e.feriados.slice().sort((a, b) => a.data.localeCompare(b.data));
  const proximosFeriados = feriados.filter((f) => f.data >= `${ano}-01-01`);
  const folgas = e.folgas
    .filter((f) => f.data >= hoje.slice(0, 7) + '-01') // do começo do mês em diante
    .sort((a, b) => a.data.localeCompare(b.data));
  const pessoas = state.colaboradores.filter((c) => !c.inativo && !c.anonimizado && c.perfilId);
  const nomeDe = (perfilId) => state.colaboradores.find((c) => c.perfilId === perfilId)?.nome || 'Pessoa removida';
  const faltamNacionais = [ano, ano + 1].map((a) => ({
    a,
    faltam: feriadosNacionais(a).filter((n) => !e.feriados.some((f) => f.data === n.data)).length,
  }));
  return `
    ${cabecalhoTela({ grupo: 'Ponto', titulo: 'Folgas e feriados', frase: 'Nesses dias não conta atraso, e o que a pessoa trabalhar vira hora extra.' })}
    <div class="grid2" style="align-items:start;">
      <div class="card">
        <h3>Feriados da empresa <small>Valem para todo mundo</small></h3>
        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:14px;">
          ${faltamNacionais
            .filter((x) => x.faltam > 0)
            .map(
              (x) =>
                `<button class="btn btn-ghost btn-sm" onclick="adicionarFeriadosNacionais(${x.a})">Adicionar os feriados nacionais de ${x.a} (${x.faltam})</button>`
            )
            .join('')}
        </div>
        <div class="grid2">
          <div class="field"><label for="fer_data">Data</label><input id="fer_data" type="date" /></div>
          <div class="field"><label for="fer_nome">Nome</label><input id="fer_nome" type="text" maxlength="60" placeholder="Ex.: Aniversário da cidade" /></div>
        </div>
        <button class="btn btn-primary btn-sm" onclick="adicionarFeriado()">Adicionar feriado</button>
        <ul class="lista-escala">${
          proximosFeriados.length
            ? proximosFeriados
                .map(
                  (
                    f
                  ) => `<li><span><b>${dataBR(f.data)}</b> · ${DIAS_SEMANA[diaDaSemanaISO(f.data)]} · ${escaparHtml(f.nome || 'Feriado')}</span>
                    <button class="btn btn-ghost btn-sm" aria-label="Remover o feriado de ${dataBR(f.data)}" onclick="removerFeriado('${f.id}')">Remover</button></li>`
                )
                .join('')
            : '<li class="small-muted">Nenhum feriado cadastrado.</li>'
        }</ul>
        <p class="small-muted" style="margin:10px 0 0;">Carnaval e Corpus Christi são ponto facultativo: acrescente à mão se a empresa der folga, junto com os feriados do estado e da cidade.</p>
      </div>
      <div class="card">
        <h3>Folgas <small>Para uma pessoa, num dia</small></h3>
        ${
          pessoas.length
            ? `<div class="grid2">
                <div class="field"><label for="fol_pessoa">Pessoa</label><select id="fol_pessoa">${pessoas
                  .map((c) => `<option value="${c.perfilId}">${escaparHtml(c.nome)}</option>`)
                  .join('')}</select></div>
                <div class="field"><label for="fol_data">Data</label><input id="fol_data" type="date" /></div>
              </div>
              <div class="field"><label for="fol_motivo">Motivo <small>(opcional)</small></label><input id="fol_motivo" type="text" maxlength="80" placeholder="Ex.: Compensação do sábado" /></div>
              <button class="btn btn-primary btn-sm" onclick="adicionarFolga()">Lançar folga</button>`
            : '<p class="small-muted">Cadastre as pessoas e crie o acesso delas para lançar folgas.</p>'
        }
        <ul class="lista-escala">${
          folgas.length
            ? folgas
                .map(
                  (
                    f
                  ) => `<li><span><b>${dataBR(f.data)}</b> · ${escaparHtml(nomeDe(f.perfilId))}${f.motivo ? ` · <span class="small-muted">${escaparHtml(f.motivo)}</span>` : ''}</span>
                    <button class="btn btn-ghost btn-sm" aria-label="Remover a folga de ${dataBR(f.data)}" onclick="removerFolga('${f.id}')">Remover</button></li>`
                )
                .join('')
            : '<li class="small-muted">Nenhuma folga lançada a partir deste mês.</li>'
        }</ul>
      </div>
    </div>`;
}

function adicionarFeriado() {
  const data = document.getElementById('fer_data')?.value || '';
  const nome = (document.getElementById('fer_nome')?.value || '').trim().slice(0, 60);
  if (!dataValidaISO(data)) return showToast('Escolha a data do feriado.');
  if (!nome) return showToast('Dê um nome ao feriado.');
  const e = escalaPonto();
  if (e.feriados.some((f) => f.data === data)) return showToast(`Já existe um feriado em ${dataBR(data)}.`);
  e.feriados.push({ id: uid(), data, nome, ...novoCarimbo() });
  registrarAuditoria('ponto.feriado_adicionado', { data, nome });
  showToast(`Feriado de ${dataBR(data)} adicionado.`);
  render();
}

function adicionarFeriadosNacionais(ano) {
  const e = escalaPonto();
  const novos = feriadosNacionais(ano).filter((n) => !e.feriados.some((f) => f.data === n.data));
  novos.forEach((n) => e.feriados.push({ id: uid(), data: n.data, nome: n.nome, nacional: true, ...novoCarimbo() }));
  if (novos.length) registrarAuditoria('ponto.feriados_nacionais', { ano, quantidade: novos.length });
  showToast(
    novos.length
      ? `${novos.length} feriados nacionais de ${ano} adicionados.`
      : `Os feriados nacionais de ${ano} já estavam cadastrados.`
  );
  render();
}

function removerFeriado(id) {
  const e = escalaPonto();
  const f = e.feriados.find((x) => x.id === id);
  if (!f || !confirm(`Remover o feriado de ${dataBR(f.data)} (${f.nome})?`)) return;
  e.feriados = e.feriados.filter((x) => x.id !== id);
  registrarAuditoria('ponto.feriado_removido', { data: f.data, nome: f.nome });
  render();
}

function adicionarFolga() {
  const perfilId = document.getElementById('fol_pessoa')?.value || '';
  const data = document.getElementById('fol_data')?.value || '';
  const motivo = (document.getElementById('fol_motivo')?.value || '').trim().slice(0, 80);
  const pessoa = state.colaboradores.find((c) => c.perfilId === perfilId && !c.inativo);
  if (!pessoa) return showToast('Escolha a pessoa.');
  if (!dataValidaISO(data)) return showToast('Escolha a data da folga.');
  const e = escalaPonto();
  if (e.folgas.some((f) => f.perfilId === perfilId && f.data === data))
    return showToast(`${pessoa.nome} já tem folga em ${dataBR(data)}.`);
  e.folgas.push({ id: uid(), perfilId, data, motivo, ...novoCarimbo() });
  registrarAuditoria('ponto.folga_lancada', { perfilId, data, motivo });
  showToast(`Folga de ${pessoa.nome} em ${dataBR(data)} lançada.`);
  render();
}

function removerFolga(id) {
  const e = escalaPonto();
  const f = e.folgas.find((x) => x.id === id);
  if (!f || !confirm(`Remover a folga de ${dataBR(f.data)}?`)) return;
  e.folgas = e.folgas.filter((x) => x.id !== id);
  registrarAuditoria('ponto.folga_removida', { perfilId: f.perfilId, data: f.data });
  render();
}

// ---------- Folgas avulsas DENTRO do cadastro da pessoa (Colaboradores → Jornada) ----------
// Os dias de folga da semana ficam na própria jornada (dia desmarcado). Aqui ficam as folgas de um dia específico
// (ex.: compensação), só desta pessoa. Mesmos dados da tela Folgas e feriados (state.pontoEscala.folgas).
function renderFolgasDaPessoa(p) {
  if (!pontoHabilitado || !['owner', 'rh'].includes(meuPapelReal)) return '';
  if (!p.perfilId)
    return '<p class="small-muted" style="margin:12px 0 0;">Folgas avulsas: crie o acesso desta pessoa ao ponto para lançar folgas de um dia específico.</p>';
  const hoje = hojeLocalISO();
  const minhas = escalaPonto()
    .folgas.filter((f) => f.perfilId === p.perfilId && f.data >= hoje.slice(0, 7) + '-01')
    .sort((a, b) => a.data.localeCompare(b.data));
  return `
    <div style="margin-top:16px;padding-top:12px;border-top:1px solid var(--line);">
      <h4 style="margin:0 0 8px;font-size:13px;">Folgas avulsas de ${escaparHtml(p.nome)} <small class="small-muted">(um dia específico, além das folgas da semana)</small></h4>
      <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:flex-end;">
        <div class="field" style="margin:0;"><label for="folp_data_${p.id}">Data</label><input id="folp_data_${p.id}" type="date" /></div>
        <div class="field" style="margin:0;min-width:220px;"><label for="folp_motivo_${p.id}">Motivo <small>(opcional)</small></label><input id="folp_motivo_${p.id}" type="text" maxlength="80" placeholder="Ex.: Compensação do sábado" /></div>
        <button class="btn btn-ghost" onclick="adicionarFolgaDaPessoa('${p.id}')">Lançar folga</button>
      </div>
      <ul class="lista-escala">${
        minhas.length
          ? minhas
              .map(
                (
                  f
                ) => `<li><span><b>${dataBR(f.data)}</b> · ${DIAS_SEMANA[diaDaSemanaISO(f.data)]}${f.motivo ? ` · <span class="small-muted">${escaparHtml(f.motivo)}</span>` : ''}</span>
                  <button class="btn btn-ghost btn-sm" aria-label="Remover a folga de ${dataBR(f.data)}" onclick="removerFolga('${f.id}')">Remover</button></li>`
              )
              .join('')
          : '<li class="small-muted">Nenhuma folga avulsa lançada a partir deste mês.</li>'
      }</ul>
    </div>`;
}

function adicionarFolgaDaPessoa(colabId) {
  const pessoa = state.colaboradores.find((c) => c.id === colabId && !c.inativo);
  if (!pessoa || !pessoa.perfilId) return showToast('Crie o acesso desta pessoa antes de lançar folgas.');
  const data = document.getElementById(`folp_data_${colabId}`)?.value || '';
  const motivo = (document.getElementById(`folp_motivo_${colabId}`)?.value || '').trim().slice(0, 80);
  if (!dataValidaISO(data)) return showToast('Escolha a data da folga.');
  const e = escalaPonto();
  if (e.folgas.some((f) => f.perfilId === pessoa.perfilId && f.data === data))
    return showToast(`${pessoa.nome} já tem folga em ${dataBR(data)}.`);
  e.folgas.push({ id: uid(), perfilId: pessoa.perfilId, data, motivo, ...novoCarimbo() });
  registrarAuditoria('ponto.folga_lancada', { perfilId: pessoa.perfilId, data, motivo });
  showToast(`Folga de ${pessoa.nome} em ${dataBR(data)} lançada.`);
  render();
}
