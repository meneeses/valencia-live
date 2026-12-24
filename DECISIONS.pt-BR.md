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

## 9. Por que existe uma função no servidor, e só uma?

A maioria das fontes aceita chamadas do navegador (CORS), então o navegador fala direto com elas e não há custo. A Renfe e a AEMET não aceitam. Para elas existe `api/live.ts`, sem estado e sem chave.

O risco de um proxy é virar um proxy aberto, que qualquer um usa para chamar qualquer endereço (SSRF). Por isso quem chama só escolhe um nome entre cinco; a URL está fixa em `UPSTREAMS`. A função também filtra os trens da região, tem timeout, recusa outros métodos e responde com `s-maxage` e `stale-while-revalidate`, para a CDN dividir a mesma resposta entre todos. Os testes estão em `tests/api/live.test.ts`.

Sem a função o site continua funcionando: os trens passam para o horário oficial, com a etiqueta "timetable".

## 10. Por que não usar o Google Maps para os ônibus e trens?

A API pede uma conta com faturamento, e não encontrei nada que mostre que ela entrega a posição dos veículos; ela serve para rotas e horários. As próprias operadoras publicam posições sem chave: a EMT no servidor de mapas da prefeitura e a Renfe no mapa dela e em GTFS-Realtime. O metro não publica posição, só horário.

## 11. Como o ônibus anda pela rua, e não em linha reta?

A posição chega como um ponto solto. `snap` (`src/domain/track.ts`) procura o ponto mais próximo no traçado da linha, e a partir daí o veículo é só um número: quantos metros já andou no traçado. Ida e volta passam pela mesma rua, a poucos metros uma da outra, então há dois candidatos. `BusFleet` (`src/domain/fleet.ts`) guarda os dois e decide quando vê para que lado o ônibus andou.

Outro problema: a EMT muda o id de cada ônibus a cada resposta. O pareamento é feito por linha, trajeto, distância e tempo; um salto impossível para um ônibus vira outro ônibus.

## 12. O que acontece entre uma posição e a próxima?

`distanceAt` (`src/domain/transit.ts`) continua na última velocidade conhecida por no máximo 25 segundos e nunca passa da próxima parada. Depois o veículo espera. Com quatro minutos de silêncio ele some. É uma previsão curta, e o cartão mostra a idade da posição para ninguém achar que é exata.

## 13. Qual é a pegadinha dos horários em GTFS?

O dia de serviço não acaba à meia-noite: o trem das 00:30 aparece como 24:30 do dia anterior. `runsAt` (`src/domain/timetable.ts`) olha também o serviço de ontem. Feriados vêm no calendário. O fuso é sempre o de Madri, não o do visitante. E o calendário acaba: depois do último dia a fonte falha com o motivo `outdated`, em vez de mostrar trens errados.

## 14. Como cabe a região inteira sem pesar?

Há dois níveis. O arquivo base tem o contorno de tudo (cerca de 400 KB), com as cidades como blocos baixos unidos. Perto da câmera entram quadrados de 2 km com detalhe (`chooseChunks`, em `src/scene/chunks.ts`), e os que ficam longe saem da memória. As fachadas não são arquivos: o shader desenha janelas, varandas e lojas (`src/scene/buildings.ts`).

Um bug que vale contar: as janelas tremiam. O shader calculava a posição ao longo da parede a partir da direção dela, e um erro mínimo na direção, multiplicado por quilômetros de distância da origem, virava metros. A solução foi gravar em cada vértice quantos metros ele está do começo do contorno (`measureWalls`, em `region-model.ts`).

## 15. Por que os rios aparecem secos?

Porque quase sempre estão secos. O Palancia em Sagunto, a Rambla del Poio entre Catarroja e Massanassa, o Carraixet e quase todo o novo canal do Turia só levam água depois de chuva forte. Desenhar um rio cheio seria errado e, ao lado dos povoados atingidos pela enchente de outubro de 2024, de mau gosto.

A regra está em `scripts/region-build.mjs` (`isDry`): se o OpenStreetMap marca o leito como intermitente, ele vira cascalho com juncos. Em alguns trechos só a linha central tem a marca; aí o leito herda da linha, menos quando está quase no nível do mar, onde a foz tem água parada. Fica água no Turia rio acima, nos canais e nas fozes.

Conferi com o plano hidrológico da Confederación Hidrográfica del Júcar (anexo 7, link no README), que classifica o Palancia de Sagunto ao mar e o Carraixet como ocasionais ou episódicos. Do Poio há artigos que o tratam como efêmero. Do novo canal do Turia só tenho a marca do mapa.

## 16. Como as ruas sobem o morro?

O relevo é uma grade de 100 m. Se eu só levantasse os vértices das ruas, um triângulo grande atravessaria o morro. `drape` (`src/scene/drape.ts`) corta cada triângulo nas dobras da grade, então o chão coincide com o relevo em todos os pontos. `heightAt` é a mesma função para trilhos, trens, placas e câmera, e o teste compara as duas coisas.

Os prédios são desenhados antes do chão. Assim a placa de vídeo descarta o chão escondido atrás deles, e as vistas baixas da cidade voltaram a 60 quadros por segundo.

## 17. Como a câmera segue um veículo sem perdê-lo atrás de um prédio?

A câmera fica atrás dele, a uma distância que depende do comprimento do veículo. O shader dos prédios e das árvores descarta os pixels dentro de um cone entre a câmera e o veículo (`GIVE_WAY`, em `src/scene/materials.ts`). Se o usuário mexe no zoom, a aproximação automática para, mas o seguimento continua.

## 18. Como o planejador e o guia funcionam?

`plan` (`src/domain/journey.ts`) busca em rodadas: na primeira, aonde chego com um veículo; na segunda, com dois; até três. Tudo roda no aparelho, em milissegundos, então ninguém fica sabendo para onde a pessoa vai. "Chegar às" usa a mesma busca ao contrário: sair mais tarde nunca faz chegar mais cedo, então dá para achar a última saída possível por busca binária (`arrivingBy`).

As caminhadas usam ruas de verdade: `Streets` (`src/domain/streets.ts`) é um grafo com Dijkstra, montado com quadrados de 4 km baixados só em volta da origem e do destino. Nas estações subterrâneas o caminho termina na boca do metrô, não no meio da plataforma.

O guia (`src/domain/guide.ts`) é uma função pura: recebe a hora e a posição e diz o passo atual. Três regras evitam os erros comuns: nunca volta um passo, mesmo que o GPS pule; sem GPS (túnel do metrô) segue pelo horário e avisa isso; e quem pega um ônibus antes do previsto é reconhecido, porque está em cima da linha e mais longe da parada do que quando saiu.

## 19. Por que a tela inicial só faz uma pergunta?

A primeira versão mostrava uns 25 controles de uma vez e três caminhos para a mesma coisa. Agora há uma pergunta, "¿A dónde vas?", cinco atalhos, e o resto fica a um toque. O amarelo é só do próximo passo. As fontes da pesquisa estão no README.

## 20. O que o site tem que o Google Maps não tem?

"La terreta" (`src/domain/terreta.ts`): as festas do ano, as falles, fontes, banheiros, refúgios da guerra e uma palavra valenciana por dia. As datas são calculadas pelas regras (Páscoa, último domingo, dias fixos), então servem para qualquer ano sem servidor nem manutenção.

Uma decisão de privacidade: os dados abertos das falles trazem o nome da fallera maior e do presidente, inclusive crianças. É público, mas não preciso disso, então o script de build descarta.

## 21. O que você mudaria ou o que é fraco aqui?

- Se a fonte principal trava em vez de cair, a reserva demora até uns 20 segundos para entrar, porque antes há três timeouts de 6 segundos. A saída seria uma chamada paralela depois de um ou dois segundos ("hedged request"), com mais carga sobre serviços gratuitos.
- A cena 3D e os componentes não têm teste automatizado. O que tem teste é a lógica: resiliência, adaptadores, domínio e o arquivo da cidade.
- O mapa em vivo da Renfe e a camada da EMT são públicos, mas não achei termos de reutilização para eles, nem para o horário da Metrovalencia (os links estão no README). Podem mudar sem aviso; por isso há reserva para os trens. Para a posição dos ônibus não há: sem ela, a linha aberta mostra só o que o horário espera.
- Só uma parte dos ônibus informa a posição. A tela mostra quantos.
- O estado do tráfego vem sem horário. A tela diz isso, mas não dá para saber se o dado parou de atualizar.

## Vale saber também

- **Desempenho da cena:** um quadrado de 2 km é um único desenho, menos quadrados quando a câmera sobe, árvores e bicicletas com instancing, sombra recalculada só quando algo muda, resolução que se adapta à velocidade da máquina (`src/scene/city-scene.ts`).
- **Posição do sol:** cálculo em `src/domain/sun.ts`, comparado com valores conhecidos em `tests/domain/sun.test.ts`.
- **Dados que ficaram de fora:** a contagem de veículos por rua não mudou nenhuma vez em meia hora de medição, então uso os contadores individuais, que trazem horário (`src/sources/flow-city.ts`).

## Horários com nome próprio

O horário aponta para cada parada pela posição dela em `tracks.json`. Com a renovação semanal, um aparelho com metade antiga e metade nova mostraria paradas erradas sem dar erro. Por isso os horários saíram de `public/` e são publicados com um nome por versão: ou as duas partes combinam, ou o arquivo não existe e o app diz que falhou.
