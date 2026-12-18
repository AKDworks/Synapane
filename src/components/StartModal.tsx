import { useEffect, useState } from 'react';
import { quantOf } from '../api/logic';
import type { SetupInfo } from '../api';
import { Logo } from './Logo';
import { Choice, gb } from './SetupWizard';
import { ModelLogo, familyOf } from './ModelLogo';
import { cachedModels, refreshModels } from './Pages';

/**
 * Экран запуска Synapane (на месте экрана загрузки): с какой моделью работать или пока без неё
 * (посмотреть чаты, не нагружая видеокарту). Без модели она загрузится сама при первом сообщении.
 */
export function StartScreen({ onStart, onSkip }: { onStart: (path: string, current: boolean) => void; onSkip: () => void }) {
  const [info, setInfo] = useState<SetupInfo | null>(cachedModels());
  const [pick, setPick] = useState<string | null>(info?.model ?? null);
  useEffect(() => {
    refreshModels().then(
      (s) => {
        setInfo(s);
        setPick((p) => p ?? s.model ?? s.models[0]?.path ?? null);
      },
      () => {},
    );
  }, []);
  const isCurrent = (path: string) => path.toLowerCase() === info?.model?.toLowerCase();

  // Пока список не пришёл — только фон: экран появится целиком, без прыжков
  if (!info) return <div key="wait" className="loading-screen" />;

  return (
    <div key="list" className="loading-screen">
      <div className="loading-logo">
        <Logo size={88} tile />
      </div>
      <h1>С какой моделью работать?</h1>
      <div className="start-card">
        <div className="setup-choices start-models" role="radiogroup">
          {info.models.map((m) => {
            const q = quantOf(m.path);
            return (
              <Choice
                key={m.path}
                icon={<ModelLogo family={familyOf(m.name)} />}
                title={m.name}
                desc={`${gb(m.sizeMb)} ГБ${q ? ` · ${q}` : ''}`}
                active={pick === m.path}
                onClick={() => setPick(m.path)}
              />
            );
          })}
        </div>
        <div className="modal-actions">
          <button className="btn start-skip" onClick={onSkip}>
            Без модели
          </button>
          <button className="btn primary" disabled={!pick} autoFocus onClick={() => pick && onStart(pick, isCurrent(pick))}>
            Запустить
          </button>
        </div>
      </div>
    </div>
  );
}
