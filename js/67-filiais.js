// =========================================================================
// FILIAIS (v0.142.0)
// -------------------------------------------------------------------------
// Tela Pessoas → Filiais (Administrador e RH): cria a filial (nome, cidade), escolhe o RESPONSÁVEL (uma conta da
// empresa), define quem trabalha em cada filial (colaboradores[].filialId) e o PIN do tablet da filial (só o
// Administrador). A tabela "filiais" fica no banco principal (sql/52); o PIN, numa tabela que só o servidor lê.
//
// O responsável da filial faz o ponto completo SÓ das pessoas da filial dele: tablet da filial (com o PIN da filial),
// cadastro de rostos, justificativas, motoristas em rota e espelho de ponto. O servidor (função "ponto" e
// filial_salvar_rotas) confere tudo de novo: ele não vê nem mexe em ninguém de fora da filial.
// =========================================================================

let _filiais = [];
let _filiaisFaltaSql = false;
let _filialPinStatus = {}; // filialId -> { temPin, definidoEm }

async function carregarFiliais() {
  try {
    const { data, error } = await sb
      .from('filiais')
      .select('id, nome, cidade, responsavel_perfil_id, ativa')
      .eq('empresa_id', empresaIdAtual)
      .order('nome');
    _filiaisFaltaSql = !!error;
    _filiais = error ? [] : data || [];
  } catch (e) {
    _filiais = [];
    _filiaisFaltaSql = true;
  }
}
const ehGestorDoPonto = () => ['owner', 'rh'].includes(meuPapelReal);
function minhaFilial() {
  return _filiais.find((f) => f.ativa && f.responsavel_perfil_id === meuPerfilId) || null;
}
// Responsável de filial que NÃO é Administrador/RH (esses já veem a empresa toda).
function souResponsavelFilial() {
  return !ehGestorDoPonto() && !!minhaFilial();
}
const nomeFilial = (id) => (_filiais.find((f) => f.id === id) || {}).nome || '';
// De qual filial (ativa) a pessoa é. null = matriz (sem filial, ou a filial dela foi desativada).
function filialAtivaDaPessoa(colab) {
  const id = colab && colab.filialId;
  return id && _filiais.some((f) => f.id === id && f.ativa) ? id : null;
}
// A pessoa entra nas telas do ponto de quem está usando? Administrador/RH: todos; responsável: só a filial dele.
function noMeuEscopoDoPonto(colab) {
  if (ehGestorDoPonto()) return true;
  const f = minhaFilial();
  return !!f && !!colab && colab.filialId === f.id;
}

function pageFiliais() {
  if (_filiaisFaltaSql)
    return `${cabecalhoTela({ grupo: 'Ponto', titulo: 'Filiais', frase: '' })}<div class="notice info">Falta rodar o SQL 52 no banco principal para usar as filiais.</div>`;
  const usuarios = (_perfisEmpresa || [])
    .filter((p) => !p.desativado)
    .sort((a, b) => (a.nome || '').localeCompare(b.nome || '', 'pt-BR'));
  const pessoas = (state.colaboradores || [])
    .filter((c) => !c.inativo && !c.anonimizado)
    .sort((a, b) => (a.nome || '').localeCompare(b.nome || '', 'pt-BR'));
  const ativas = _filiais.filter((f) => f.ativa);
  const contar = (id) => pessoas.filter((c) => c.filialId === id).length;
  return `
    ${cabecalhoTela({ grupo: 'Ponto', titulo: 'Filiais', frase: 'Cada filial tem um responsável, que faz o ponto só das pessoas dela, com o tablet e o PIN da própria filial.' })}
    <div class="card">
      <h3>Nova filial</h3>
      <div class="grid3" style="align-items:end;">
        <div class="field" style="margin:0;"><label for="fil_nome">Nome</label><input id="fil_nome" type="text" maxlength="80" placeholder="Ex.: Filial Campinas" /></div>
        <div class="field" style="margin:0;"><label for="fil_cidade">Cidade <small>(opcional)</small></label><input id="fil_cidade" type="text" maxlength="80" /></div>
        <div class="field" style="margin:0;"><label for="fil_resp">Responsável</label><select id="fil_resp"><option value="">Escolher depois</option>${usuarios
          .map((u) => `<option value="${u.id}">${escaparHtml(u.nome || u.email || 'Usuário')}</option>`)
          .join('')}</select></div>
      </div>
      <button class="btn btn-primary" style="margin-top:12px;" onclick="criarFilial()">Criar filial</button>
    </div>
    ${
      _filiais.length
        ? _filiais
            .map((f) => {
              const st = _filialPinStatus[f.id];
              return `
      <div class="card ${f.ativa ? '' : 'filial-inativa'}">
        <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px;flex-wrap:wrap;">
          <h3 style="margin:0;">${escaparHtml(f.nome)}${f.cidade ? ` <small>${escaparHtml(f.cidade)}</small>` : ''} <small>· ${contar(f.id)} pessoa${contar(f.id) === 1 ? '' : 's'}${f.ativa ? '' : ' · desativada'}</small></h3>
          <button class="btn btn-ghost btn-sm" onclick="alternarFilialAtiva('${f.id}')">${f.ativa ? 'Desativar' : 'Reativar'}</button>
        </div>
        <div class="grid2" style="margin-top:10px;align-items:end;">
          <div class="field" style="margin:0;"><label for="fil_resp_${f.id}">Responsável</label>
            <select id="fil_resp_${f.id}" onchange="trocarResponsavelFilial('${f.id}', this.value)"><option value="">Sem responsável</option>${usuarios
              .map(
                (u) =>
                  `<option value="${u.id}" ${u.id === f.responsavel_perfil_id ? 'selected' : ''}>${escaparHtml(u.nome || u.email || 'Usuário')}</option>`
              )
              .join('')}</select></div>
          ${
            meuPapelReal === 'owner'
              ? `<div style="display:flex;gap:8px;align-items:flex-end;flex-wrap:wrap;">
                  <div class="field" style="margin:0;"><label for="fil_pin_${f.id}">PIN do tablet${st ? (st.temPin ? ' <small>(já criado)</small>' : ' <small>(ainda não tem)</small>') : ''}</label><input id="fil_pin_${f.id}" type="password" inputmode="numeric" maxlength="8" autocomplete="new-password" placeholder="4 a 8 números" /></div>
                  <div class="field" style="margin:0;"><label for="fil_pin2_${f.id}">Repita</label><input id="fil_pin2_${f.id}" type="password" inputmode="numeric" maxlength="8" autocomplete="new-password" /></div>
                  <button class="btn btn-ghost" onclick="salvarPinFilial('${f.id}')">${st && st.temPin ? 'Trocar PIN' : 'Criar PIN'}</button>
                </div>`
              : '<p class="small-muted" style="margin:0;">O PIN do tablet da filial é criado pelo Administrador.</p>'
          }
        </div>
      </div>`;
            })
            .join('')
        : '<div class="empty">Nenhuma filial ainda.</div>'
    }
    ${
      ativas.length && pessoas.length
        ? `<div class="card">
        <h3>Quem trabalha em cada filial <small>quem fica em "Matriz" é do RH da matriz</small></h3>
        <table class="tabela-filiais"><thead><tr><th>Pessoa</th><th>Filial</th></tr></thead><tbody>${pessoas
          .map(
            (c) =>
              `<tr><td>${escaparHtml(c.nome)}${c.perfilId ? '' : ' <small class="small-muted">(sem acesso)</small>'}</td><td><select aria-label="Filial de ${escaparHtml(c.nome)}" onchange="atribuirFilial('${c.id}', this.value)"><option value="">Matriz</option>${ativas
                .map(
                  (f) =>
                    `<option value="${f.id}" ${c.filialId === f.id ? 'selected' : ''}>${escaparHtml(f.nome)}</option>`
                )
                .join('')}</select></td></tr>`
          )
          .join('')}</tbody></table>
      </div>`
        : ''
    }`;
}

async function criarFilial() {
  const nome = (document.getElementById('fil_nome')?.value || '').trim().slice(0, 80);
  const cidade = (document.getElementById('fil_cidade')?.value || '').trim().slice(0, 80);
  const responsavel = document.getElementById('fil_resp')?.value || null;
  if (!nome) return showToast('Dê um nome à filial.');
  if (_filiais.some((f) => f.nome.toLowerCase() === nome.toLowerCase()))
    return showToast('Já existe uma filial com esse nome.');
  const { data, error } = await sb
    .from('filiais')
    .insert({ empresa_id: empresaIdAtual, nome, cidade: cidade || null, responsavel_perfil_id: responsavel || null })
    .select('id, nome, cidade, responsavel_perfil_id, ativa')
    .single();
  if (error || !data) return showToast('Não foi possível criar a filial.');
  _filiais.push(data);
  _filiais.sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
  registrarAuditoria('filial.criada', { filialId: data.id, nome });
  showToast(`Filial ${nome} criada.${meuPapelReal === 'owner' ? ' Crie o PIN do tablet dela.' : ''}`);
  render();
}
async function trocarResponsavelFilial(filialId, perfilId) {
  const { error } = await sb
    .from('filiais')
    .update({ responsavel_perfil_id: perfilId || null })
    .eq('id', filialId);
  if (error) {
    showToast('Não foi possível trocar o responsável.');
    return render();
  }
  const f = _filiais.find((x) => x.id === filialId);
  if (f) f.responsavel_perfil_id = perfilId || null;
  registrarAuditoria('filial.responsavel', { filialId, perfilId: perfilId || null });
  showToast('Responsável atualizado.');
  render();
}
async function alternarFilialAtiva(filialId) {
  const f = _filiais.find((x) => x.id === filialId);
  if (!f) return;
  if (
    f.ativa &&
    !confirm(
      `Desativar a filial ${f.nome}? O responsável deixa de ter acesso ao ponto dela. As pessoas continuam cadastradas.`
    )
  )
    return;
  const { error } = await sb.from('filiais').update({ ativa: !f.ativa }).eq('id', filialId);
  if (error) return showToast('Não foi possível mudar a filial.');
  f.ativa = !f.ativa;
  registrarAuditoria(f.ativa ? 'filial.reativada' : 'filial.desativada', { filialId });
  render();
}
function atribuirFilial(colabId, filialId) {
  const c = (state.colaboradores || []).find((x) => x.id === colabId);
  if (!c) return;
  c.filialId = filialId || null;
  registrarAuditoria('filial.pessoa', { colaboradorId: c.id, filialId: c.filialId });
  showToast(filialId ? `${c.nome} agora é da filial ${nomeFilial(filialId)}.` : `${c.nome} agora é da matriz.`);
  render();
}
async function salvarPinFilial(filialId) {
  const r = await definirPinTablet(
    document.getElementById(`fil_pin_${filialId}`)?.value || '',
    document.getElementById(`fil_pin2_${filialId}`)?.value || '',
    filialId
  );
  if (r.erro) return showToast(r.erro);
  _filialPinStatus[filialId] = { temPin: true };
  showToast(`PIN do tablet da filial ${nomeFilial(filialId)} salvo.`);
  render();
}

// Espelho de ponto como tela própria (para o responsável da filial; o RH também tem na Conferência de Ponto).
function pageEspelhoPonto() {
  return `${cabecalhoTela({ grupo: 'Ponto', titulo: 'Espelho de ponto', frase: souResponsavelFilial() ? `Só as pessoas da filial ${escaparHtml(minhaFilial().nome)}.` : 'Uma página por pessoa, para imprimir no fim do mês.' })}${renderCardEspelhoPonto()}`;
}
