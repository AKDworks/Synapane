import { NetMesh, NetOriginal, NetRings } from './NetworkMarks';
import { LOGO_MARK } from '../config';

/* Логотип Synapane. Какой вариант знака — задаётся в src/config.ts (LOGO_MARK). */
const MARKS = { rings: NetRings, original: NetOriginal, mesh: NetMesh };

interface Props {
  size?: number;
  /** На цветной плашке, как значок приложения. Без плашки — знак цветом акцента. */
  tile?: boolean;
}

export function Logo({ size = 28, tile = false }: Props) {
  const Mark = MARKS[LOGO_MARK];
  if (tile) {
    return (
      <span className="logo-tile" style={{ width: size, height: size, borderRadius: size * 0.24 }}>
        <Mark size={size * 0.86} color="#fff" />
      </span>
    );
  }
  return (
    <span className="logo-mark">
      <Mark size={size} tight />
    </span>
  );
}
