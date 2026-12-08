# Ponto: sábado com horário, folgas e feriados (v0.137.0)

## Para subir

1. No Supabase do sistema principal (projeto `mgkmvrgfmuexgxkuslur`), rode `sql/49-ponto-folgas-feriados.sql`.
2. Suba o site (versão 0.137.0) e espere o CI ficar verde.
3. Publique de novo a função `ponto` (o banco de horas passou a considerar sábado, folgas e feriados).

Sem o SQL 49, a tela Folgas e feriados avisa que nada foi salvo. Nada mais para de funcionar.

## Como usar

- **Sábado com horário**: Colaboradores → Jornada. Marque o sábado e preencha entrada e saída. Dia desmarcado é descanso.
- **Feriados**: Pessoas → Folgas e feriados → "Adicionar os feriados nacionais". Os feriados do estado e da cidade, e Carnaval e Corpus Christi se a empresa der folga, entram à mão.
- **Folga de uma pessoa**: na mesma tela, escolha a pessoa e a data.

Em folga, feriado ou dia de descanso não conta atraso, e o que a pessoa trabalhar vira hora extra.
Só o Administrador e o RH lançam folgas e feriados.

Quem já estava cadastrado continua com o horário único (todos os dias iguais) até alguém salvar a jornada na tabela nova.
Vale conferir as jornadas de quem trabalha no sábado.
