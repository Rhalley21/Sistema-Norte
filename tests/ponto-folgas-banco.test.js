// =========================================================================
// Folgas e feriados do ponto (sql/49-ponto-folgas-feriados.sql) num Postgres de verdade: só o Administrador e o RH
// gravam a área "pontoEscala"; o líder e o colaborador são recusados (e a recusa fica registrada). As outras áreas
// continuam com as mesmas regras do sql/45.
// =========================================================================
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { criarBancoReal, ID } = require('./helpers/banco-real.js');

let bancoP;
const banco = () => (bancoP ||= criarBancoReal({ com45: true, com46: true, com47: true, com48: true, com49: true }));
const sql49 = fs.readFileSync(path.join(__dirname, '..', 'sql', '49-ponto-folgas-feriados.sql'), 'utf8');
const ESCALA = {
  feriados: [{ id: 'f1', data: '2026-12-25', nome: 'Natal' }],
  folgas: [{ id: 'g1', perfilId: 'p1', data: '2026-12-26' }],
};

async function salvar(b, quem, areas) {
  const v = (await b.ver(`select versao from dados_sistema where empresa_id = '${ID.empresaA}'`))[0].versao;
  const r = await b.como(quem).q('select salvar_dados_areas($1::jsonb, $2) as r', [JSON.stringify(areas), v]);
  assert.equal(r.ok, true, r.erro);
  return r.rows[0].r;
}
const escalaGravada = async (b) =>
  (await b.ver(`select payload -> 'pontoEscala' as e from dados_sistema where empresa_id = '${ID.empresaA}'`))[0].e;

test('a migração 49 se registra e pode rodar de novo', async () => {
  const b = await banco();
  await b.db.exec(sql49);
  const n = await b.ver(
    "select count(*)::int as n from migrations_aplicadas where arquivo = '49-ponto-folgas-feriados.sql'"
  );
  assert.equal(n[0].n, 1);
});

test('o Administrador e o RH gravam as folgas e os feriados', async () => {
  const b = await banco();
  for (const quem of [ID.ownerA, ID.rhA]) {
    await b.dentro(async () => {
      const r = await salvar(b, quem, { pontoEscala: ESCALA });
      assert.equal(r.conflito, false);
      assert.deepEqual(r.rejeitadas, []);
      assert.deepEqual(await escalaGravada(b), ESCALA);
    });
  }
});

test('o líder e o colaborador NÃO conseguem se dar folga nem criar feriado (recusado e registrado)', async () => {
  const b = await banco();
  for (const quem of [ID.liderA, ID.colabA]) {
    await b.dentro(async () => {
      const r = await salvar(b, quem, { pontoEscala: ESCALA, feedbackContinuo: [{ id: 'x' }] });
      assert.deepEqual(r.rejeitadas, ['pontoEscala'], `${quem}: a área tinha de ser recusada`);
      assert.equal(await escalaGravada(b), null, 'nada gravado na área');
      const log = await b.ver(
        `select count(*)::int as n from seguranca_log where perfil_id = '${quem}' and evento = 'area_rejeitada' and detalhes -> 'areas' ? 'pontoEscala'`
      );
      assert.equal(log[0].n, 1, 'a tentativa fica registrada');
      const fb = await b.ver(
        `select payload -> 'feedbackContinuo' as f from dados_sistema where empresa_id = '${ID.empresaA}'`
      );
      assert.deepEqual(fb[0].f, [{ id: 'x' }], 'o que o papel pode gravar continua gravando');
    });
  }
});

test('a 49 não abre nada além: o RH continua sem gravar "empresa" e a função continua protegida', async () => {
  const b = await banco();
  await b.dentro(async () => {
    const r = await salvar(b, ID.rhA, { empresa: { nome: 'Outra' } });
    assert.deepEqual(r.rejeitadas, ['empresa']);
  });
  await b.dentro(async () => {
    const anon = await b.como('', 'anon').q("select salvar_dados_areas('{}'::jsonb, 0)");
    assert.equal(anon.ok, false, 'visitante sem login não executa');
  });
  const fn = /create or replace function salvar_dados_areas[\s\S]*?\$fn\$;/.exec(sql49)[0];
  assert.ok(/security definer/.test(fn) && /set search_path = public/.test(fn));
});
