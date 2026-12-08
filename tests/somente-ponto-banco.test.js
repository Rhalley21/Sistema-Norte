// =========================================================================
// Empresa "Somente ponto" (sql/48-somente-ponto.sql) num Postgres de verdade: só o Super Admin liga e desliga; a própria
// empresa (Administrador, RH, líder, colaborador) não consegue, nem para "liberar o sistema completo" por conta própria.
// =========================================================================
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { criarBancoReal, ID } = require('./helpers/banco-real.js');

let bancoP;
const banco = () => (bancoP ||= criarBancoReal({ com45: true, com46: true, com47: true, com48: true }));
const sql48 = fs.readFileSync(path.join(__dirname, '..', 'sql', '48-somente-ponto.sql'), 'utf8');
const flag = async (b, empresa) =>
  (await b.ver(`select somente_ponto, ponto_habilitado from empresas where id = '${empresa}'`))[0];

test('a migração 48 cria a chave desligada para todas as empresas, se registra e pode rodar de novo', async () => {
  const b = await banco();
  const todas = await b.ver('select somente_ponto from empresas');
  assert.ok(todas.length >= 2 && todas.every((e) => e.somente_ponto === false), 'nasce desligada');
  await b.db.exec(sql48);
  assert.equal(
    (await b.ver("select count(*)::int as n from migrations_aplicadas where arquivo = '48-somente-ponto.sql'"))[0].n,
    1
  );
});

test('só o Super Admin liga e desliga; ninguém da empresa consegue mudar a chave (nem para ganhar o sistema completo)', async () => {
  const b = await banco();
  await b.dentro(async () => {
    const ok = await b
      .como(ID.superAdmin)
      .q(`update empresas set ponto_habilitado = true, somente_ponto = true where id = '${ID.empresaA}'`);
    assert.equal(ok.ok, true, 'o Super Admin liga');
    assert.deepEqual(await flag(b, ID.empresaA), { somente_ponto: true, ponto_habilitado: true });
    for (const quem of [ID.ownerA, ID.rhA, ID.liderA, ID.colabA]) {
      const r = await b.como(quem).q(`update empresas set somente_ponto = false where id = '${ID.empresaA}'`);
      assert.equal(r.permitiu, false, `${quem} desligou a chave`);
    }
    assert.equal((await flag(b, ID.empresaA)).somente_ponto, true, 'continua ligada');
    const nome = await b
      .como(ID.ownerA)
      .q(`update empresas set nome_fantasia = 'Loja Nova' where id = '${ID.empresaA}'`);
    assert.equal(nome.ok, true, 'o Administrador continua editando o cadastro básico');
    const outra = await b.como(ID.ownerB).q(`update empresas set somente_ponto = true where id = '${ID.empresaB}'`);
    assert.equal(outra.permitiu, false, 'nem para ligar na própria empresa');
    assert.equal(
      (await b.como(ID.superAdmin).q(`update empresas set somente_ponto = false where id = '${ID.empresaA}'`)).ok,
      true,
      'o Super Admin desliga'
    );
  });
});

test('"Somente ponto" exige o ponto ligado (o banco recusa a combinação sem sentido)', async () => {
  const b = await banco();
  await b.dentro(async () => {
    await b.db.exec('savepoint s');
    await assert.rejects(
      b.db.exec(`update empresas set ponto_habilitado = false, somente_ponto = true where id = '${ID.empresaA}'`),
      /empresas_somente_ponto_exige_ponto|check/i
    );
    await b.db.exec('rollback to savepoint s');
    await b.db.exec(`update empresas set ponto_habilitado = true, somente_ponto = true where id = '${ID.empresaA}'`);
    await b.db.exec('savepoint t');
    await assert.rejects(
      b.db.exec(`update empresas set ponto_habilitado = false where id = '${ID.empresaA}'`),
      /check/i,
      'não dá para desligar o ponto de quem é somente ponto'
    );
    await b.db.exec('rollback to savepoint t');
  });
});

test('a versão SEM ASPAS (a que se cola no Supabase) roda igual', async () => {
  const sem = execFileSync('python3', ['scripts/sql-sem-aspas.py', 'sql/48-somente-ponto.sql'], {
    cwd: path.join(__dirname, '..'),
    encoding: 'utf8',
  });
  assert.ok(!/["'‘’“”]/.test(sem.replace(/^--.*$/gm, '')), 'sobrou aspa');
  const b = await criarBancoReal({ com45: true, com46: true, com47: true, com48: false });
  await b.db.exec(sem);
  assert.equal((await b.ver(`select somente_ponto from empresas where id = '${ID.empresaA}'`))[0].somente_ponto, false);
  await b.dentro(async () => {
    assert.equal(
      (await b.como(ID.ownerA).q(`update empresas set somente_ponto = true where id = '${ID.empresaA}'`)).permitiu,
      false
    );
  });
});
