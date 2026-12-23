/** The sign with the number of a line, in its official colour. */
export const Plate = ({ name, color }: { name: string; color: string }) => (
  <span className="plate small" style={{ borderColor: color }}>{name}</span>
);
