const SMALL_WORDS = new Set(['a', 'al', 'de', 'del', 'el', 'en', 'esquina', 'hacia', 'i', 'la', 'las', 'los', 'y', 'con', 'cap', 'per', 'des']);

/** "PLAÇA DEL AJUNTAMENT" -> "Plaça del Ajuntament". Names already in mixed case are kept. */
export function tidyName(raw: string): string {
  const name = raw.replace(/_/g, ' ').replace(/\s+/g, ' ').trim();
  const letters = name.replace(/[^\p{L}]/gu, '');
  const upper = letters.replace(/[^\p{Lu}]/gu, '');
  if (upper.length < letters.length * 0.7) return name;
  let first = true;
  return name.toLocaleLowerCase('es').replace(/[\p{L}·’']+/gu, (word) => {
    const keep = !first && SMALL_WORDS.has(word);
    first = false;
    return keep ? word : word.charAt(0).toLocaleUpperCase('es') + word.slice(1);
  });
}
