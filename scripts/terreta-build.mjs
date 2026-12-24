// What makes the city Valencian, from the open data of the Ajuntament (CC BY 4.0):
//   public/terreta.json   falles, public fountains, public toilets and the air-raid shelters of the war
// Run it again after each Falles. The names of the falleres and the presidents are in the data and stay out:
// they are private people, and some of them are children.
import { writeFileSync } from 'node:fs';
import { project } from './region-config.mjs';

const BASE = 'https://geoportal.valencia.es/server/rest/services/OPENDATA';
const LAYERS = { falles: 'Turismo/MapServer/215', fonts: 'MedioAmbiente/MapServer/158', banys: 'MedioAmbiente/MapServer/167', refugis: 'Turismo/MapServer/229' };

const clean = (text) => (text ?? '').replace(/\p{Cc}/gu, '').replace(/\s+/g, ' ').replace(/^[\s"“”.]+|[\s"“”]+$/g, '').trim();
/** Street names come in capitals: CARRETERA EN CORTS, 86. */
const calm = (text) => clean(text).toLowerCase().replace(/(^|[\s(/.-])(\p{L})/gu, (_, before, letter) => before + letter.toUpperCase()).replace(/ (De|Del|La|Las|Los|El|Els|Les|I|Y)(?= )/g, (word) => word.toLowerCase());

async function read(layer) {
  const response = await fetch(`${BASE}/${layer}/query?where=1=1&outFields=*&outSR=4326&f=geojson`);
  const { features, properties } = await response.json();
  if (!features?.length || properties?.exceededTransferLimit) throw new Error(`${layer}: not everything arrived`);
  return features.filter(({ geometry }) => geometry).map(({ properties: about, geometry }) => {
    const ring = geometry.type === 'Point' ? [geometry.coordinates] : geometry.type === 'Polygon' ? geometry.coordinates[0] : geometry.coordinates[0][0];
    const middle = [0, 1].map((i) => ring.reduce((sum, point) => sum + point[i], 0) / ring.length);
    const [x, z] = project(...middle);
    return { about, at: [Math.round(x), Math.round(z)] };
    // A few records have no real position and land in the sea off Africa.
  }).filter(({ at }) => Math.hypot(...at) < 25_000);
}

const [falles, fonts, banys, refugis] = await Promise.all(Object.values(LAYERS).map(read));
/** The picture of each monument carries the year it was made for. */
const year = Math.max(...falles.map(({ about }) => Number(/\/(20\d\d)_/.exec(about.boceto ?? '')?.[1] ?? 0)));
const byName = (a, b) => (a[0] < b[0] ? -1 : 1);
const file = {
  year,
  falles: falles.map(({ about, at }) => [clean(about.nombre), ...at, about.anyo_fundacion || 0, clean(about.lema), clean(about.artista)]).filter(([name]) => name).sort(byName),
  fonts: fonts.map(({ about, at }) => [calm(about.calle), ...at]).sort(byName),
  banys: banys.map(({ about, at }) => [calm(about.jardin), ...at]).sort(byName),
  refugis: refugis.map(({ about, at }) => [calm(clean(about.denominaci).replace(/^refugio( antia[eé]reo)?[\s)]*(de la |del |de |en )?/i, '')) || calm(about.barrio), ...at]).sort(byName),
};
const text = JSON.stringify(file);
writeFileSync('public/terreta.json', text);
console.log(year, Object.keys(LAYERS).map((name) => `${name} ${file[name].length}`).join(', '), `${Math.round(text.length / 1024)} KB`);
for (const name of Object.keys(LAYERS)) console.log(file[name].filter((_, i, all) => i % Math.ceil(all.length / 7) === 0));
