// =========================================================================
// Cobranças do InfinitePay, o banco (sql/47-cobrancas-infinitepay.sql), num Postgres de verdade: quem lê, que NINGUÉM escreve pela
// API, e as regras que o próprio banco impõe (um pedido por ciclo, uma transação só confirma uma cobrança, paga só com a prova).
// =========================================================================
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { criarBancoReal, ID } = require('./helpers/banco-real.js');

let bancoP;
const banco = () => (bancoP ||= criarBancoReal({ com45: true, com46: true, com47: true }));
const sql47 = fs.readFileSync(path.join(__dirname, '..', 'sql', '47-cobrancas-infinitepay.sql'), 'utf8');
const UUID_A = 'ins-11111111-1111-4111-8111-111111111111';
const UUID_B = 'ins-22222222-2222-4222-8222-222222222222';
const UUID_C = 'ins-33333333-3333-4333-8333-333333333333';

const nova = (empresa, extra = {}) => {
  const v = { ciclo: 'mensalidade', venc: '2026-12-10', valor: 29700, order: UUID_A, ...extra };
  return `insert into cobrancas (empresa_id, ciclo, vencimento, valor_centavos, order_nsu${v.extraCols || ''}) values ('${empresa}', '${v.ciclo}', '${v.venc}', ${v.valor}, '${v.order}'${v.extraVals || ''})`;
};
const rejeita = async (b, sql, parte) => {
  await b.db.exec('savepoint s');
  try {
    await b.db.exec(sql);
    assert.fail(`o banco deveria ter recusado: ${sql.slice(0, 90)}`);
  } catch (e) {
    if (e.code === 'ERR_ASSERTION') throw e;
    assert.match(String(e.message), parte, `erro inesperado: ${e.message}`);
  } finally {
    await b.db.exec('rollback to savepoint s');
  }
};

test('a migração 47 se registra, liga a segurança por linha e pode rodar de novo sem erro', async () => {
  const b = await banco();
  assert.equal(
    (
      await b.ver("select count(*)::int as n from migrations_aplicadas where arquivo = '47-cobrancas-infinitepay.sql'")
    )[0].n,
    1
  );
  await b.db.exec(sql47);
  assert.equal(
    (
      await b.ver("select count(*)::int as n from migrations_aplicadas where arquivo = '47-cobrancas-infinitepay.sql'")
    )[0].n,
    1
  );
  assert.deepEqual(
    (await b.ver("select relrowsecurity from pg_class where relname = 'cobrancas'")).map((r) => r.relrowsecurity),
    [true]
  );
});

test('quem LÊ as cobranças: o Administrador da própria empresa e o Super Admin; RH, líder, colaborador, desativado, outra empresa e visitante não', async () => {
  const b = await banco();
  await b.dentro(async () => {
    await b.db.exec(`${nova(ID.empresaA)}; ${nova(ID.empresaB, { order: UUID_B })};`);
    const empresas = async (quem) =>
      (await b.como(quem).q('select empresa_id from cobrancas order by empresa_id')).rows.map((r) => r.empresa_id);
    assert.deepEqual(await empresas(ID.ownerA), [ID.empresaA]);
    assert.deepEqual(await empresas(ID.ownerB), [ID.empresaB]);
    assert.deepEqual(await empresas(ID.superAdmin), [ID.empresaA, ID.empresaB]);
    for (const quem of [ID.rhA, ID.rh2A, ID.liderA, ID.colabA, ID.desativadoA, ID.colabB])
      assert.deepEqual(await empresas(quem), [], quem);
    assert.equal((await b.como(null, 'anon').q('select * from cobrancas')).ok, false);
  });
});

test('NINGUÉM escreve pela API, nem o dono da empresa nem o Super Admin: não cria cobrança, não marca como paga, não apaga a prova', async () => {
  const b = await banco();
  await b.dentro(async () => {
    await b.db.exec(nova(ID.empresaA));
    for (const quem of [ID.ownerA, ID.rhA, ID.colabA, ID.superAdmin]) {
      for (const t of [
        nova(ID.empresaA, { venc: '2027-01-10', order: UUID_C }),
        `update cobrancas set status = 'cancelada' where empresa_id = '${ID.empresaA}'`,
        `update cobrancas set valor_centavos = 100 where empresa_id = '${ID.empresaA}'`,
        `update cobrancas set link_url = 'https://golpe.com/a' where empresa_id = '${ID.empresaA}'`,
        `delete from cobrancas where empresa_id = '${ID.empresaA}'`,
      ]) {
        assert.equal((await b.como(quem).q(t)).permitiu, false, `${quem}: ${t.slice(0, 60)}`);
      }
    }
    const [c] = await b.ver(
      `select status, valor_centavos, link_url from cobrancas where empresa_id = '${ID.empresaA}'`
    );
    assert.deepEqual([c.status, c.valor_centavos, c.link_url], ['aberta', 29700, null]);
  });
});

test('o banco impõe: um pedido por ciclo e valor, código do pedido único e no formato, valor positivo, método e ciclo válidos, link https sem espaço', async () => {
  const b = await banco();
  await b.dentro(async () => {
    await b.db.exec(nova(ID.empresaA));
    await rejeita(b, nova(ID.empresaA, { order: UUID_B }), /cobrancas_unica_por_ciclo|unique/i); // mesmo ciclo, vencimento e valor
    await b.db.exec(nova(ID.empresaA, { order: UUID_B, valor: 59700 })); // valor diferente (trocou de plano): pode
    await rejeita(b, nova(ID.empresaB, { order: UUID_A }), /unique|duplicate/i); // o código do pedido nunca repete
    await rejeita(b, nova(ID.empresaB, { order: 'PED-001' }), /check/i); // formato do código
    await rejeita(b, nova(ID.empresaB, { order: UUID_C, valor: 0 }), /check/i);
    await rejeita(b, nova(ID.empresaB, { order: UUID_C, ciclo: 'anual' }), /check/i);
    await rejeita(b, nova(ID.empresaB, { order: UUID_C, extraCols: ', metodos', extraVals: ", 'boleto'" }), /check/i);
    await rejeita(
      b,
      nova(ID.empresaB, { order: UUID_C, extraCols: ', link_url', extraVals: ", 'http://inseguro.com/a'" }),
      /check/i
    );
    await rejeita(
      b,
      nova(ID.empresaB, { order: UUID_C, extraCols: ', link_url', extraVals: ", 'https://x.com/a b'" }),
      /check/i
    );
    await b.db.exec(
      nova(ID.empresaB, {
        order: UUID_C,
        extraCols: ', link_url, metodos',
        extraVals: ", 'https://checkout.infinitepay.com.br/inetris?lenc=abc', 'cartao_pix'",
      })
    );
  });
});

test('"paga" só existe com a prova (data e transação), a transação do InfinitePay só confirma UMA cobrança, e só cartão ou Pix', async () => {
  const b = await banco();
  await b.dentro(async () => {
    await b.db.exec(`${nova(ID.empresaA)}; ${nova(ID.empresaB, { order: UUID_B })};`);
    await rejeita(
      b,
      `update cobrancas set status = 'paga' where empresa_id = '${ID.empresaA}'`,
      /cobrancas_paga_coerente|check/i
    );
    await rejeita(
      b,
      `update cobrancas set transaction_nsu = 'x', paga_em = now() where empresa_id = '${ID.empresaA}'`,
      /cobrancas_paga_coerente|check/i
    ); // prova sem estar paga
    await b.db.exec(
      `update cobrancas set status = 'paga', paga_em = now(), transaction_nsu = 'T-1', capture_method = 'pix', valor_pago_centavos = 29700, origem_confirmacao = 'aviso' where empresa_id = '${ID.empresaA}'`
    );
    await rejeita(
      b,
      `update cobrancas set status = 'paga', paga_em = now(), transaction_nsu = 'T-1' where empresa_id = '${ID.empresaB}'`,
      /unique|duplicate/i
    ); // a mesma transação em outra cobrança
    await rejeita(b, `update cobrancas set capture_method = 'boleto' where empresa_id = '${ID.empresaA}'`, /check/i);
    await rejeita(
      b,
      `update cobrancas set receipt_url = 'javascript:alert(1)' where empresa_id = '${ID.empresaA}'`,
      /check/i
    );
    await rejeita(b, `update cobrancas set valor_pago_centavos = 0 where empresa_id = '${ID.empresaA}'`, /check/i);
    await rejeita(
      b,
      `update cobrancas set origem_confirmacao = 'manual' where empresa_id = '${ID.empresaA}'`,
      /check/i
    );
  });
});

test('apagar a empresa leva junto as cobranças', async () => {
  const b = await banco();
  await b.dentro(async () => {
    await b.db.exec(nova(ID.empresaB, { order: UUID_B }));
    await b.db.exec('set session_replication_role = replica;');
    await b.db.exec(`delete from empresas where id = '${ID.empresaB}'`);
    await b.db.exec('set session_replication_role = origin;');
    await b.db.exec(`delete from cobrancas where empresa_id = '${ID.empresaB}'`);
    assert.equal((await b.ver(`select count(*)::int as n from cobrancas where empresa_id = '${ID.empresaB}'`))[0].n, 0);
  });
});

test('a versão SEM ASPAS da migração 47 (a que se cola no Supabase) cria a mesma tabela com a mesma proteção', async () => {
  const sem = execFileSync('python3', ['scripts/sql-sem-aspas.py', 'sql/47-cobrancas-infinitepay.sql'], {
    cwd: path.join(__dirname, '..'),
    encoding: 'utf8',
  });
  assert.ok(!/["'‘’“”]/.test(sem), 'sobrou aspa na versão sem aspas');
  const b = await criarBancoReal({ com45: true, com46: true, com47: false });
  await b.db.exec(sem);
  assert.deepEqual(
    (await b.ver("select relrowsecurity from pg_class where relname = 'cobrancas'")).map((r) => r.relrowsecurity),
    [true]
  );
  await b.dentro(async () => {
    await b.db.exec(nova(ID.empresaA));
    assert.equal((await b.como(ID.ownerA).q('select * from cobrancas')).rows.length, 1);
    assert.equal((await b.como(ID.rhA).q('select * from cobrancas')).rows.length, 0);
    assert.equal(
      (await b.como(ID.ownerA).q(`update cobrancas set valor_centavos = 1 where empresa_id = '${ID.empresaA}'`))
        .permitiu,
      false
    );
    await rejeita(b, nova(ID.empresaB, { order: 'PED-1' }), /check/i);
  });
});

test('o relatório mensal (para o contador) lista só os pagamentos CONFIRMADOS do mês passado, com valor, forma, data de Brasília e a transação; a versão sem aspas roda igual', async () => {
  const b = await banco();
  const rel = fs.readFileSync(path.join(__dirname, '..', 'sql', 'relatorios', 'pagamentos-do-mes.sql'), 'utf8');
  const semAspas = execFileSync('python3', ['scripts/sql-sem-aspas.py', 'sql/relatorios/pagamentos-do-mes.sql'], {
    cwd: path.join(__dirname, '..'),
    encoding: 'utf8',
  });
  assert.ok(!/["'‘’“”]/.test(semAspas.replace(/^--.*$/gm, '')), 'sobrou aspa na versão sem aspas');
  await b.dentro(async () => {
    const mesPassado = (dia, hora) =>
      `(date_trunc('month', now() at time zone 'America/Sao_Paulo') - make_interval(months => 1) + make_interval(days => ${dia - 1}, hours => ${hora})) at time zone 'America/Sao_Paulo'`;
    const paga = (empresa, order, venc, valor, pago, quando, metodo, tx) =>
      b.db.exec(
        `insert into cobrancas (empresa_id, ciclo, vencimento, valor_centavos, order_nsu, status, paga_em, transaction_nsu, capture_method, valor_pago_centavos, origem_confirmacao) values ('${empresa}', 'mensalidade', '${venc}', ${valor}, '${order}', 'paga', ${quando}, '${tx}', '${metodo}', ${pago}, 'aviso')`
      );
    await paga(ID.empresaA, UUID_A, '2026-10-10', 29700, 29700, mesPassado(15, 14), 'pix', 'T-PIX-1');
    await paga(ID.empresaB, UUID_B, '2026-10-12', 59700, 62150, mesPassado(3, 9), 'credit_card', 'T-CARTAO-2');
    await paga(ID.empresaA, UUID_C, '2026-11-10', 29700, 29700, 'now()', 'pix', 'T-ESTE-MES-3'); // deste mês: fora do relatório
    await b.db.exec(
      `insert into cobrancas (empresa_id, ciclo, vencimento, valor_centavos, order_nsu) values ('${ID.empresaB}', 'mensalidade', '2026-09-10', 59700, 'ins-44444444-4444-4444-8444-444444444444')`
    ); // aberta: fora
    for (const sql of [rel, semAspas]) {
      const r = await b.db.query(sql);
      assert.deepEqual(
        r.rows.map((x) => [x.pagamento, x.forma, x.transacao_infinitepay, x.confirmado_por]),
        [
          ['mensalidade', 'Cartao', 'T-CARTAO-2', 'aviso'],
          ['mensalidade', 'Pix', 'T-PIX-1', 'aviso'],
        ],
        'ordenado por data, só os pagos do mês passado'
      );
      assert.deepEqual(
        r.rows.map((x) => [Number(x.valor_da_cobranca), Number(x.valor_pago)]),
        [
          [597, 621.5],
          [297, 297],
        ]
      );
      assert.match(r.rows[0].pago_em, /^\d{2}\/\d{2}\/\d{4} 09:00$/, 'a hora é a de Brasília');
      assert.match(r.rows[1].pago_em, /^\d{2}\/\d{2}\/\d{4} 14:00$/);
    }
  });
});
