# Guia de estudo

As perguntas que um entrevistador faria sobre este código, com a resposta e o arquivo onde ela está. Vale abrir cada arquivo enquanto lê: os da pasta `src/resilience/` são curtos.

## 1. Me explica o caminho de um dado, da API até a tela.

`poll` (`src/resilience/poller.ts`) chama `feed.refresh()`. O `Feed` (`feed.ts`) percorre as fontes em ordem de preferência. Cada `Source` (`source.ts`) executa o adaptador dentro de retry, breaker e timeout. O adaptador (por exemplo `src/sources/bikes-jcdecaux.ts`) sabe a URL, o schema e como converter para o modelo de `src/domain/model.ts`. O resultado vai para o `localStorage` e para quem assinou o feed: o painel em React e a cena 3D.

O adaptador não sabe nada sobre falhas, e a camada de resiliência não sabe nada sobre Valência. Por isso dá para testar cada lado sozinho.

## 2. Por que o circuit breaker fica dentro do retry, e não fora?

Se ficasse fora, três tentativas que falharam contariam como uma falha só. Dentro, ele conta tentativas reais. Além disso, se ele abre no meio do laço, a próxima tentativa recebe `breaker-open`, que não é repetível, e o laço termina. Veja `Source.read` em `source.ts` e o `#recordFailure` em `breaker.ts`.

## 3. Como o breaker volta a fechar?

Aberto, ele recusa chamadas por 10 segundos. Depois fica meio aberto e deixa passar uma única chamada de teste. Se ela funciona, fecha; se falha, abre de novo com o dobro da espera, até 60 segundos. O estado é calculado a partir do relógio quando alguém pergunta, então não há timer para vazar (`get state` em `breaker.ts`). Os números estão em `POLICY`, em `src/sources/catalog.ts`.

Quem dispara a chamada de teste é o poller: `Feed.nextRefreshIn` agenda a próxima atualização para o momento em que o breaker da fonte preferida libera.

## 4. Quais erros merecem nova tentativa?

Rede, timeout e erros de servidor, porque podem ser passageiros. Um schema diferente ou um dado velho demais não melhora em 600 ms, então não há retry e o breaker abre na primeira. A classificação está em `src/resilience/errors.ts`. O `Retry-After` do servidor é respeitado; se pedir mais do que 5 segundos, desistimos e deixamos para o próximo ciclo (`retry.ts`).

## 5. Para que serve o jitter?

Sem ele, todas as abas que falharam juntas voltariam juntas e derrubariam o servidor outra vez. Usei "equal jitter": metade da espera é fixa, para garantir descanso, e metade é aleatória, para espalhar os clientes. Função `backoffDelay`, em `retry.ts`. O gerador aleatório é um parâmetro, para o teste ser determinístico.

## 6. O botão que desliga a fonte é só um efeito visual?

Não. `Outages.wrap` (`outage.ts`) substitui o `fetch` daquela fonte. Timeout, retry e breaker não têm como distinguir isso de uma queda real. São três modos: a conexão cai, a resposta nunca chega, ou chega um JSON que não bate com o schema. Religar só tira o defeito; a recuperação é do breaker.

## 7. O que o usuário vê quando tudo cai?

O último dado bom, marcado como `held`, com a idade. Na primeira visita sem nenhuma fonte, aparece uma cópia salva no projeto, com a data escrita e o aviso de que não é ao vivo. O tipo `Origin`, em `feed.ts`, obriga a interface a tratar os três casos. O aviso é montado em `warningFor`, em `src/ui/App.tsx`.

## 8. Por que validar a resposta se já existe TypeScript?

O TypeScript só existe na compilação. A API pode mudar amanhã e o tipo continuaria dizendo que está tudo certo. O `valibot` confere o JSON na entrada (`http.ts`), e uma mudança vira um erro `schema` com o caminho do campo, em vez de um `undefined` no meio da cena. Os testes de mudança de schema estão em `tests/sources/adapters.test.ts`.

## 9. Por que não há backend? Quando você colocaria um?

Todas as fontes aceitam chamadas do navegador e nenhuma pede chave. Sem servidor não há custo nem mais uma peça para cair. A desvantagem é que cada visitante faz as próprias chamadas e tem o próprio breaker. Eu colocaria um proxy se uma fonte exigisse chave, se o volume chegasse perto dos limites (CityBikes: 300 por hora por endereço) ou para dividir cache e breaker entre todos.

## 10. O que você mudaria ou o que é fraco aqui?

- Se a fonte principal trava em vez de cair, a reserva demora até uns 20 segundos para entrar, porque antes há três timeouts de 6 segundos. A saída seria uma chamada paralela depois de um ou dois segundos ("hedged request"), com mais carga sobre serviços gratuitos.
- A cena 3D e os componentes não têm teste automatizado. O que tem teste é a lógica: resiliência, adaptadores, domínio e o arquivo da cidade.
- O estado do tráfego vem sem horário. A tela diz isso, mas não dá para saber se o dado parou de atualizar.

## Vale saber também

- **Desempenho da cena:** prédios em blocos grandes de geometria, árvores e bicicletas com instancing, sombra recalculada só quando a luz ou as colunas de bicicletas mudam, resolução que se adapta à velocidade da máquina (`src/scene/city-scene.ts`).
- **Posição do sol:** cálculo em `src/domain/sun.ts`, comparado com valores conhecidos em `tests/domain/sun.test.ts`.
- **Dados que ficaram de fora:** a contagem de veículos por rua não mudou nenhuma vez em meia hora de medição, então uso os contadores individuais, que trazem horário (`src/sources/flow-city.ts`).
