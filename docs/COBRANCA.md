# Cobrança pelo InfinitePay: link por empresa e confirmação automática

O teste grátis **continua sem cartão**. No fim dos 7 dias (e depois, todo mês) a empresa recebe o **link de pagamento dela**, criado pelo InfinitePay (Checkout Integrado). Quando o pagamento acontece, o InfinitePay avisa o sistema, o sistema **confere o pagamento no próprio InfinitePay** e só então confirma: **ninguém precisa conferir à mão**.

Decisões tomadas: **sem fidelidade**; o primeiro pagamento é **só a mensalidade** (a implantação é combinada por WhatsApp, fora do sistema); o **INETRIS absorve a taxa do cartão à vista** (o cliente paga exatamente o valor do plano); **Pix só nas mensalidades** (o primeiro pagamento é só cartão).

| Plano | Colaboradores | Mensalidade e primeiro pagamento |
|---|---|---|
| Essencial | até 10 | **R$ 297,00** |
| Gestão | 11 a 30 | **R$ 597,00** |
| Estratégico | 31 a 60 | **R$ 997,00** |

Acima de 60 colaboradores não há plano de tabela (proposta personalizada).

## O caminho do cliente

1. **Escolhe o plano** na tela Pagamento. O sistema sugere pelo número de colaboradores, mostra o valor e a data, e guarda o texto exato que a pessoa viu (o aceite).
2. **3 dias antes do fim do teste** chega o e-mail com o link (e o link aparece também na tela Pagamento). O link é **só dessa empresa**, para **esse** pagamento, com validade de 120 dias e de uso único.
3. A pessoa paga na página do InfinitePay. **Primeiro pagamento: cartão. Mensalidades: cartão ou Pix.**
4. O InfinitePay devolve a pessoa para a página **pagamento-retorno.html**, que mostra "Pagamento confirmado!" e o botão para entrar. Ao mesmo tempo o InfinitePay avisa o sistema. Os dois caminhos fazem a **mesma conferência**, e um não atrapalha o outro.
5. A assinatura fica ativa, o vencimento sobe um mês, a equipe recebe um e-mail com a transação, e o Administrador recebe o comprovante.

## Como você sabe que pagou DE VERDADE

O aviso do InfinitePay **não tem assinatura**: qualquer um poderia mandar um aviso falso. Por isso o sistema **nunca confirma só pelo aviso**. Ele pergunta ao InfinitePay (na verificação de pagamento, com a InfiniteTag, o código do pedido, a transação e a fatura) e só confirma se **tudo** bater:

- o pagamento está **aprovado** no InfinitePay;
- o valor da cobrança é **exatamente** o valor que o sistema pediu (o valor pago pode ser maior se o cliente parcelou e pagou os juros);
- a forma de pagamento é **permitida** (Pix no primeiro pagamento não vale);
- o código do pedido é de uma cobrança **aberta**, e a transação **nunca foi usada** em outra.

Um aviso falso, repetido, de valor errado ou de outra empresa é **recusado, registrado e avisado a você por e-mail**, e nada muda na assinatura. Além disso:

- **No Super Admin**, a linha da empresa mostra o **último pagamento**: valor, forma, data e o fim do número da transação (compare com o painel do InfinitePay).
- **Todo pagamento confirmado gera um e-mail para a equipe** (`EMAIL_EQUIPE`), com empresa, valor, forma, transação e comprovante.
- **Todo mês**, rode o relatório `relatorios/pagamentos-do-mes` (arquivo `relatorio-pagamentos-sem-aspas.sql`): lista o que entrou no mês passado, para o financeiro conferir com o extrato do InfinitePay em poucos minutos.
- O botão **Confirmar pagamento** do Super Admin continua existindo, como **último recurso** (por exemplo, se o InfinitePay estiver fora do ar).

**O que o sistema NÃO decide sozinho** (avisa você e espera): **estorno ou cancelamento** informado pelo InfinitePay, pagamento em assinatura **cancelada**, pagamento de **valor de outro plano**, pagamento **duplicado**, valor ou forma **divergente**. A documentação do InfinitePay não diz como a verificação responde depois de um estorno, então essa decisão fica com uma pessoa.

## O ciclo mensal (automático)

Depois do primeiro pagamento confirmado, a assinatura tem um **vencimento todo mês, no mesmo dia**. A rotina diária cuida de tudo:

| Quando | O que acontece |
|---|---|
| **3 dias antes** | E-mail ao Administrador com o link (cartão ou Pix). |
| **No dia** | A assinatura passa a "Aguardando pagamento" e sai o aviso "vence hoje". |
| **1 a 6 dias depois** | "Em atraso". No 3º dia sai o aviso com a **data da suspensão**. |
| **7 dias depois** | **Suspensão automática**: o acesso é pausado (os dados ficam guardados) e sai o aviso. Se o e-mail falhar, é reenviado nos dias seguintes (até 14 dias). |

- Quando o pagamento é confirmado, o vencimento sobe **um mês no mesmo dia** (mesmo se a pessoa pagou atrasada) e, se a empresa estava suspensa **pela cobrança**, o acesso volta na hora. Uma suspensão feita à mão por outro motivo **não** é desfeita.
- **Pagamento adiantado** é aceito (dentro dos 3 dias antes do vencimento).
- **Quem cancela depois de pagar** mantém o acesso até o fim do período pago; no dia seguinte ao vencimento o acesso é encerrado sozinho (dados guardados).
- Nenhum aviso sai em dobro, e quem já pagou ou cancelou não recebe cobrança.

## O que continua manual ou fora do sistema

- **Débito automático no cartão**: o InfinitePay tem (Gestão de Cobranças), mas **só pelo painel, sem API nem aviso automático**, então não dá para ligar ao sistema. Cada mês o cliente paga por link (cartão ou Pix).
- **Estorno**: feito por você no app ou na Conta Web do InfinitePay (não existe estorno por API). O sistema registra e avisa, mas **não desfaz a assinatura sozinho**.
- **Nota fiscal**: o InfinitePay **ainda não emite NFS-e** (nota de serviço, sem data). Combine com o contador uma outra forma.
- **Implantação** e **devoluções**: por fora do sistema.
- **Ambiente de testes**: o InfinitePay **não tem**. A API só funciona em produção, por isso o teste real é uma compra de R$ 1,00 (abaixo).
- **Termos de Uso**: ainda citam "condição de fidelidade" e não descrevem esta cobrança. É texto jurídico e **não foi alterado**: precisa do seu advogado, junto com o texto do aceite (`textoDoAceite`, em `supabase/functions/cobranca/index.ts`).
- **Página de planos**: ainda mostra a implantação (R$ 590, R$ 990 e R$ 1.490). Se ela passa a ser só combinada por WhatsApp, revise esse texto.
- **Taxas do InfinitePay no link** (plano Bronze): 4,2% à vista, 6,09% em 2x, 7,01% em 3x, até 16,66% em 12x. Pix não tem taxa. Como o INETRIS absorve a taxa à vista, em cada R$ 297 pagos no cartão ficam cerca de R$ 284,50.

## Para ligar (nesta ordem)

1. **No InfinitePay**: crie uma **chave de API** (Conta Web ou app versão 2.314.0+). Ela começa com `inchk_` e **aparece uma única vez**: guarde. **Nunca envie a chave por e-mail ou chat.** Anote também a sua **InfiniteTag**.
2. **Site**: suba a versão 0.131.0 ou mais nova (inclui a página `pagamento-retorno.html`) e espere o CI ficar verde.
3. **Supabase, SQL Editor**: rode `46-cobranca-sem-aspas.sql`, depois `47-cobrancas-infinitepay-sem-aspas.sql` e, por fim, `links-pagamento-sem-aspas.sql` (os links fixos servem de **plano B** se o InfinitePay falhar).
4. **Edge Functions**: atualize `cobranca` e `rotinas-agendadas`. Em **as duas**, o **Verify JWT fica DESLIGADO** (a `cobranca` agora recebe o aviso do InfinitePay, que não faz login). Confira de novo depois de colar o código, porque colar pode religar.
5. **Secrets** (Edge Functions, Secrets, na função `cobranca`):
   - `COBRANCA_ATIVA` = `true`
   - `INFINITEPAY_API_KEY` = a chave `inchk_...`
   - `INFINITEPAY_HANDLE` = a sua InfiniteTag
   - opcional: `INFINITEPAY_PARCELAS_ABSORVIDAS` (padrão `1`: o INETRIS absorve a taxa à vista; `0` = o cliente paga toda a taxa)
   - já existentes e usados: `URL_SITE` (endereço do site, com a barra no fim) e `EMAIL_EQUIPE`.
6. **Site**: `cobrancaAtiva: true` no `ambiente.js` (já vem ligado).

Sem `INFINITEPAY_API_KEY` e `INFINITEPAY_HANDLE`, o sistema usa os **links fixos** (como antes), e a confirmação volta a ser manual. **Para desligar tudo**: `COBRANCA_ATIVA` = `false`.

## Teste real com R$ 1,00 (antes de divulgar)

O InfinitePay não tem ambiente de testes: o teste é uma compra de verdade de **R$ 1,00**, que você estorna depois. Use uma empresa de teste sua.

1. Crie a conta pelo teste grátis, abra **Pagamento** e escolha um plano.
2. No SQL Editor, troque o valor **só dessa empresa** para R$ 1,00:
   `update assinaturas set mensalidade_centavos = 100, primeira_cobranca_centavos = 100, primeira_cobranca_em = current_date where empresa_id = 'ID-DA-EMPRESA';`
3. Recarregue a tela Pagamento: aparece **Pagar R$ 1,00 agora**. Clique: a página do **InfinitePay** deve abrir com **R$ 1,00** e **só cartão**.
4. Pague com o seu cartão. Você deve voltar para a página **"Pagamento confirmado!"**. Confira:
   - o **e-mail à equipe** ("Pagamento confirmado: ...") com a transação;
   - no **Super Admin**, a linha da empresa com o último pagamento e a transação (compare com o painel do InfinitePay);
   - a assinatura **Ativa** e o vencimento **um mês** à frente.
5. Teste a **mensalidade e o Pix**: `update assinaturas set proxima_cobranca_em = current_date + 1 where empresa_id = 'ID-DA-EMPRESA';`, recarregue, e pague R$ 1,00 por **Pix**.
6. **Estorne** os pagamentos no app do InfinitePay: deve chegar o e-mail **"ATENÇÃO: O InfinitePay informou um ESTORNO"** (e a assinatura **não** muda sozinha).
7. **Volte os valores**: `update assinaturas set mensalidade_centavos = 29700, primeira_cobranca_centavos = 29700 where empresa_id = 'ID-DA-EMPRESA';` (ou o valor do plano escolhido).
8. Se algo não bater, **copie a mensagem e me mande**; nada foi cobrado de nenhum cliente real.

## Segurança e privacidade

- Número de cartão **nunca** passa pelo sistema: a pessoa paga na página do InfinitePay. **Nenhum dado pessoal do cliente** vai no pedido do link.
- A **chave de API** só existe nos segredos do Supabase: é enviada **apenas** ao criar o link, nunca na verificação, e **nunca** aparece em resposta, e-mail, banco ou log.
- O código do pedido (`ins-...`) é aleatório e impossível de adivinhar; avisos de pedidos desconhecidos são ignorados **sem gastar nenhuma consulta** ao InfinitePay. Há limite de avisos por endereço.
- A assinatura, as cobranças e os eventos **só o servidor grava**. O Administrador e o Super Admin só leem. A mesma transação **nunca** confirma duas cobranças.
- Testes: `tests/cobranca-infinitepay.test.js` (integração), `tests/cobrancas-banco.test.js` (Postgres de verdade), `tests/cobranca-edge.test.js`, `tests/cobranca-mensalidade.test.js`, `tests/cobranca-rotinas-link.test.js`, `tests/pagamento-retorno.test.js` e `tests/cobranca-cliente.test.js`.
