# Empresa "Somente ponto"

Para a empresa que contratou só o controle de ponto. O Super Admin liga uma chave e a empresa passa a ver apenas o que serve para o ponto. Nada é apagado: ligar e desligar só muda o que aparece.

## O que a empresa vê

- **Menu**: Cadastro da empresa, Usuários, Colaboradores, Ponto, Totem de ponto, Conferência de ponto, Folha de ponto (papel), Configurações, Pagamento, Auditoria e Central de Ajuda. Cargos, avaliação, NR1, recrutamento, clima e o restante somem; qualquer link antigo para essas telas volta ao painel.
- **Colaboradores**: cadastro simples, com nome, **função escrita à mão** (opcional), admissão, o usuário que vai bater o ponto e a jornada. Não pede estrutura, cultura, cargo nem desenho de cargo (isso só existe para o ciclo de avaliação). O limite de colaboradores do plano continua valendo.
- **Painel do Administrador e do RH**: os primeiros passos do ponto (cadastrar as pessoas, criar o acesso de cada uma, conferir as jornadas), atalhos para o totem, a conferência e a folha de papel, e o resumo dos últimos 30 dias.
- **Líder e colaborador**: já abrem na tela de bater ponto.

## Como ligar (empresa que já está cadastrada)

1. Rode no SQL Editor do Supabase o arquivo `48-somente-ponto-sem-aspas.sql` (uma vez só; pode rodar de novo sem problema).
2. Suba o site (versão 0.136.0) e espere o CI ficar verde.
3. Entre como Super Admin, em **Super Admin — Empresas**, e clique em **Somente ponto** na linha da empresa. A chave liga o ponto junto.
4. Marque a empresa como **pagante** (o valor é combinado à parte).
5. Vale no **próximo login** de cada pessoa da empresa.

Para voltar ao sistema completo, clique em **Liberar sistema completo** na mesma linha.

## Segurança

- Só o Super Admin muda a chave. A própria empresa não consegue, nem para "liberar" o sistema completo por conta própria: o banco recusa (gatilho de proteção de empresas, sql/45).
- "Somente ponto" exige o ponto ligado: o banco recusa a combinação contrária.
- A chave é lida num pedido à parte na entrada: se o SQL 48 ainda não tiver sido rodado, ninguém fica sem entrar (a empresa só continua com o sistema completo).

## Se um dia a empresa passar para o sistema completo

As pessoas cadastradas no modo somente ponto não têm cargo, unidade, setor nem gestor. Para entrarem num ciclo de avaliação, use **Movimentar** em cada uma depois de criar a estrutura e os cargos.
