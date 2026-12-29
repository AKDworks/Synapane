import { useEffect, useState, type ReactNode } from 'react';
import * as I from '../icons';
import { api, type NightFinish, type NightPrograms, type NightRequest, type NightState } from '../api';
import { Modal } from './Overlays';
import { Segmented } from './SettingsModal';

const FINISH: { value: NightFinish; label: string }[] = [
  { value: 'none', label: 'Ничего' },
  { value: 'sleep', label: 'Сон' },
  { value: 'shutdown', label: 'Выключить' },
];

const size = (mb: number) => (mb >= 1000 ? `${(mb / 1024).toFixed(1).replace('.', ',')} ГБ` : `${Math.round(mb)} МБ`);
const clock = (ms: number) => new Date(ms).toLocaleTimeString('ru', { hour: '2-digit', minute: '2-digit' });

function ProgramIcon({ icon }: { icon: string | null }) {
  return <span className="night-icon">{icon ? <img src={icon} alt="" /> : <I.AppWindow size={18} />}</span>;
}

function Check({ on, half }: { on: boolean; half?: boolean }) {
  return <span className={'night-check' + (on || half ? ' on' : '')}>{on ? <I.Check size={12} /> : half && <span className="night-half" />}</span>;
}

function Finish({ value, onChange }: { value: NightFinish; onChange: (v: NightFinish) => void }) {
  return (
    <div className="night-finish">
      <span>Когда закончит</span>
      <Segmented value={value} options={FINISH} onChange={onChange} />
    </div>
  );
}

function Notice({ text, children }: { text: string; children?: ReactNode }) {
  return (
    <div className="night-notice">
      <I.Warning size={18} />
      <span>{text}</span>
      {children}
    </div>
  );
}

/** Выбор программ перед включением. */
function Setup({ night, asks, onAuto, onStart, onClose }: { night: NightState; asks: boolean; onAuto: () => void; onStart: (close: string[], finish: NightFinish) => void; onClose: () => void }) {
  const [found, setFound] = useState<NightPrograms | null>(null);
  const [error, setError] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const [finish, setFinish] = useState(night.finish);
  useEffect(() => {
    let gone = false;
    api.nightPrograms().then(
      (r) => {
        if (gone) return;
        setFound(r);
        setPicked(r.list.filter((x) => x.picked).map((x) => x.id));
      },
      (e) => !gone && setError((e as Error).message),
    );
    return () => void (gone = true);
  }, []);
  const list = found?.list ?? [];
  const all = list.length > 0 && picked.length === list.length;
  const flip = (id: string) => setPicked((a) => (a.includes(id) ? a.filter((x) => x !== id) : [...a, id]));
  return (
    <>
      {!found ? (
        <div className="night-wait">{error || <span className="spinner" role="status" aria-label="Ищу программы" />}</div>
      ) : (
        list.length > 0 && (
          <div className="night-list">
            <button className="night-row night-head" role="checkbox" aria-checked={all ? true : picked.length ? 'mixed' : false} onClick={() => setPicked(all ? [] : list.map((x) => x.id))}>
              <Check on={all} half={picked.length > 0} />
              <span className="night-name">Закрыть программы</span>
              <span className="night-size">Память</span>
              <span className="night-size">Видеопамять</span>
            </button>
            <div className="night-rows">
              {list.map((x) => (
                <button key={x.id} className="night-row" role="checkbox" aria-checked={picked.includes(x.id)} onClick={() => flip(x.id)}>
                  <Check on={picked.includes(x.id)} />
                  <ProgramIcon icon={x.icon} />
                  <span className="night-name">{x.name}</span>
                  <span className="night-size">{size(x.mb)}</span>
                  <span className="night-size">{x.gpuMb ? size(x.gpuMb) : ''}</span>
                </button>
              ))}
            </div>
          </div>
        )
      )}
      {asks && (
        <Notice text="В режиме «Спрашивать» каждое действие ждёт вас. Ночью без ответа оно пропускается.">
          <button className="btn small" onClick={onAuto}>
            Включить «Авто»
          </button>
        </Notice>
      )}
      {found?.battery && <Notice text="Компьютер работает от батареи. Подключите зарядку." />}
      <Finish value={finish} onChange={setFinish} />
      <div className="modal-actions">
        <button className="btn" onClick={onClose}>
          Отмена
        </button>
        <button className="btn primary" disabled={!found && !error} onClick={() => onStart(picked, finish)}>
          {picked.length ? `Закрыть ${picked.length} и включить` : 'Включить'}
        </button>
      </div>
    </>
  );
}

/** «42 с» до сна или выключения. */
function Countdown({ at, finish }: { at: number; finish: NightFinish }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(t);
  }, []);
  return (
    <p className="confirm-text">
      Компьютер {finish === 'sleep' ? 'уснёт' : 'выключится'} через {Math.max(0, Math.ceil((at - now) / 1000))} с.
    </p>
  );
}

export function NightModal({
  night,
  asks,
  onAuto,
  onDo,
  onClose,
}: {
  night: NightState;
  /** Агент спрашивает разрешение на каждое действие. */
  asks: boolean;
  onAuto: () => void;
  onDo: (q: NightRequest) => void;
  onClose: () => void;
}) {
  const close = () => {
    if (night.doneAt) onDo({ do: 'seen' });
    onClose();
  };
  if (night.actAt)
    return (
      <Modal title="Работа закончена" onClose={onClose}>
        <Countdown at={night.actAt} finish={night.finish} />
        <div className="modal-actions">
          <button className="btn primary" autoFocus onClick={() => onDo({ do: 'stop' })}>
            {night.finish === 'sleep' ? 'Не усыплять' : 'Не выключать'}
          </button>
        </div>
      </Modal>
    );
  if (night.closing)
    return (
      <Modal title="Ночной режим" onClose={onClose}>
        <div className="night-wait">
          <span className="spinner" />
          {night.closing.total ? `Закрываю программы: ${night.closing.done} из ${night.closing.total}` : 'Включаю'}
        </div>
      </Modal>
    );
  if (night.on)
    return (
      <Modal title="Ночной режим" onClose={onClose}>
        <dl className="night-facts">
          <dt>Включён</dt>
          <dd>{night.since && `в ${clock(night.since)}, компьютер не уснёт`}</dd>
          {night.closed.length > 0 && night.freedMb > 0 && (
            <>
              <dt>Освобождено</dt>
              <dd>
                {size(night.freedMb)} памяти{night.freedGpuMb > 0 && `, ${size(night.freedGpuMb)} видеопамяти`}
              </dd>
            </>
          )}
          {night.stayed.length > 0 && (
            <>
              <dt>Не закрылись</dt>
              <dd>{night.stayed.join(', ')}</dd>
            </>
          )}
        </dl>
        <Finish value={night.finish} onChange={(finish) => onDo({ do: 'finish', finish })} />
        <div className="modal-actions">
          <button className="btn" onClick={() => onDo({ do: 'stop' })}>
            Выключить режим
          </button>
        </div>
      </Modal>
    );
  if (night.doneAt || night.closed.length)
    return (
      <Modal title="Ночной режим" onClose={close}>
        {night.doneAt && <p className="confirm-text">Работа закончена в {clock(night.doneAt)}.</p>}
        {night.closed.length > 0 && (
          <div className="night-closed">
            {night.closed.map((c) => (
              <span key={c.name}>
                <ProgramIcon icon={c.icon} />
                {c.name}
              </span>
            ))}
          </div>
        )}
        <div className="modal-actions">
          {night.closed.length > 0 ? (
            <>
              <button className="btn" onClick={() => (onDo({ do: 'forget' }), onClose())}>
                Не возвращать
              </button>
              <button className="btn primary" onClick={() => (onDo({ do: 'restore' }), onClose())}>
                Вернуть программы
              </button>
            </>
          ) : (
            <button className="btn primary" onClick={close}>
              Хорошо
            </button>
          )}
        </div>
      </Modal>
    );
  return (
    <Modal title="Ночной режим" onClose={onClose}>
      <Setup night={night} asks={asks} onAuto={onAuto} onStart={(ids, finish) => onDo({ do: 'start', close: ids, finish })} onClose={onClose} />
    </Modal>
  );
}
