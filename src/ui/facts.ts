import type { Lang } from './i18n.ts';

/** One thing worth knowing about each landmark, by the name it has in domain/places.ts. */
const FACTS: Record<string, Record<Lang, string>> = {
  'Ciutat de les Arts i les Ciències': { en: 'Built on the old bed of the Turia by Santiago Calatrava and Félix Candela.', es: 'Levantada en el antiguo cauce del Turia por Santiago Calatrava y Félix Candela.', va: 'Alçada en l’antic llit del Túria per Santiago Calatrava i Félix Candela.' },
  'L’Oceanogràfic': { en: 'Félix Candela’s last work: a concrete roof only a few centimetres thick, shaped like a water lily.', es: 'La última obra de Félix Candela: una cubierta de hormigón de pocos centímetros, con forma de nenúfar.', va: 'L’última obra de Félix Candela: una coberta de formigó de pocs centímetres, amb forma de nenúfar.' },
  'El Micalet': { en: 'The bell tower of the cathedral. 207 steps lead to the top.', es: 'El campanario de la catedral. Se sube por 207 escalones.', va: 'El campanar de la catedral. S’hi puja per 207 escalons.' },
  'Mercat Central': { en: 'A market hall of iron, glass and tiles, open since 1928.', es: 'Un mercado de hierro, vidrio y azulejos, abierto desde 1928.', va: 'Un mercat de ferro, vidre i taulells, obert des de 1928.' },
  'Estació del Nord': { en: 'Opened in 1917. Look for the oranges on its front.', es: 'Inaugurada en 1917. Busca las naranjas de su fachada.', va: 'Inaugurada en 1917. Busca les taronges de la seua façana.' },
  'Plaça de Bous': { en: 'Four storeys of brick arches from the 1850s, next to the station.', es: 'Cuatro pisos de arcos de ladrillo de la década de 1850, junto a la estación.', va: 'Quatre pisos d’arcs de rajola de la dècada de 1850, al costat de l’estació.' },
  'Torres de Serrans': { en: 'A gate in the medieval wall, finished in 1398.', es: 'Una puerta de la muralla medieval, terminada en 1398.', va: 'Una porta de la muralla medieval, acabada en 1398.' },
  'Torres de Quart': { en: 'The marks on its walls are from French cannon, in 1808.', es: 'Las marcas de sus muros son de los cañones franceses de 1808.', va: 'Les marques dels seus murs són dels canons francesos de 1808.' },
  'Palau de les Arts': { en: 'The opera house, open since 2005.', es: 'El teatro de la ópera, abierto desde 2005.', va: 'El teatre de l’òpera, obert des de 2005.' },
  'L’Hemisfèric': { en: 'A cinema and planetarium shaped like an eye. The pool in front completes it.', es: 'Un cine y planetario con forma de ojo. El estanque de delante lo completa.', va: 'Un cine i planetari amb forma d’ull. L’estany de davant el completa.' },
  'Museu de les Ciències': { en: 'The science museum, open since 2000.', es: 'El museo de la ciencia, abierto desde 2000.', va: 'El museu de la ciència, obert des de 2000.' },
  'L’Àgora': { en: 'Home of the CaixaForum since 2022.', es: 'Sede del CaixaForum desde 2022.', va: 'Seu del CaixaForum des de 2022.' },
  'Pont de l’Assut de l’Or': { en: 'Its mast stands about 125 metres tall. People call it the ham slicer.', es: 'Su mástil mide unos 125 metros. Lo llaman el Jamonero.', va: 'El seu màstil medix uns 125 metres. Popularment és el «Jamonero».' },
  'Veles e Vents': { en: 'Four white decks built for the America’s Cup of 2007.', es: 'Cuatro terrazas blancas construidas para la Copa América de 2007.', va: 'Quatre terrasses blanques construïdes per a la Copa Amèrica de 2007.' },
  'Camp de Mestalla': { en: 'Home of Valencia CF since 1923.', es: 'La casa del Valencia CF desde 1923.', va: 'La casa del València CF des de 1923.' },
  'Jardí del Túria': { en: 'The river was moved out of town after the flood of 1957. This is where it ran.', es: 'El río se desvió tras la riada de 1957. Por aquí pasaba.', va: 'El riu es va desviar després de la riuada de 1957. Per ací passava.' },
  'Platja de la Malva-rosa': { en: 'The beach that Joaquín Sorolla painted.', es: 'La playa que pintó Joaquín Sorolla.', va: 'La platja que va pintar Joaquín Sorolla.' },
  'Castell de Sagunt': { en: 'Almost a kilometre of walls on a hill, with a Roman theatre below.', es: 'Casi un kilómetro de murallas sobre un cerro, con un teatro romano debajo.', va: 'Quasi un quilòmetre de muralles sobre un tossal, amb un teatre romà davall.' },
};

export const factAbout = (name: string, lang: Lang): string | null => FACTS[name]?.[lang] ?? null;

/** Where to begin, in this order. */
export const WORTH_SEEING = Object.keys(FACTS);
