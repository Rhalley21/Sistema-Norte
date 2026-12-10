# Tablet de ponto com conferência de rosto (v0.138.0)

## Para subir (nesta ordem)

1. **Banco de ponto** (projeto `vpfesgdeykpaomewqqsm`): rode `sql-ponto-db/07-rosto-tablet.sql`.
2. **Banco principal** (projeto `mgkmvrgfmuexgxkuslur`): rode `sql/50-ponto-tablet.sql`.
3. Publique de novo a função `ponto`.
4. Suba o site (versão 0.138.0) e espere o CI ficar verde.

## Primeira vez no tablet

1. No tablet, entre no sistema com a conta do Administrador (ou do RH).
2. Abra Pessoas → Tablet de ponto. Na primeira vez, o Administrador cria o PIN da empresa (vale para todos os tablets; dá para trocar em Configurações). Nos outros tablets, é só digitar esse PIN e tocar em "Ativar modo tablet".
3. Toque em "Cadastrar rostos", digite o PIN e cadastre cada pessoa, com ela na frente do tablet. Ela lê e aceita o termo; o tablet tira 3 fotos.
4. Em Configurações, ligue "Bater ponto só no tablet" quando todo mundo estiver cadastrado.
5. Fixe a tela do navegador (Android: "Fixar app"; iPad: "Acesso Guiado").

## No dia a dia

- A pessoa toca no nome e olha para a câmera. Aparece "Entrada registrada às 08:02".
- Se o rosto não for o cadastrado, aparece o erro e a batida NÃO entra.
- Se depois de 3 tentativas não der (ou a câmera não ler o rosto), o RH toca em "RH confirmar", digita o PIN do tablet e a batida entra como confirmada pelo RH.

## Cuidados

- O rosto é dado biométrico (dado sensível na LGPD). O termo aceito fica registrado com data e versão. Passe o termo com o advogado.
- O reconhecimento não garante 100% contra alguém mostrando a foto de um colega. A foto de cada batida fica guardada para conferência.
- Luz boa na entrada ajuda muito: evite o tablet de costas para uma janela.
