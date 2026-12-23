import React, { useEffect, useRef, useState } from 'react';

interface TimerProps {
  turnStartedAt: number;
  turnDuration: number;
  /** Время сервера на момент получения состояния — компенсирует разницу часов. */
  serverNow?: number;
  /** Часы стоят, пока соперник не в сети. */
  paused?: boolean;
  pausedRemainingMs?: number;
}

const Timer: React.FC<TimerProps> = ({
  turnStartedAt,
  turnDuration,
  serverNow,
  paused = false,
  pausedRemainingMs,
}) => {
  const [remaining, setRemaining] = useState(0);
  const clockOffsetRef = useRef(0);

  useEffect(() => {
    if (typeof serverNow === 'number' && Number.isFinite(serverNow)) {
      clockOffsetRef.current = serverNow - Date.now();
    } else {
      clockOffsetRef.current = 0;
    }
  }, [serverNow]);

  useEffect(() => {
    if (paused) {
      const frozen = typeof pausedRemainingMs === 'number' && Number.isFinite(pausedRemainingMs)
        ? pausedRemainingMs
        : Math.max(0, turnDuration - ((serverNow ?? Date.now()) - turnStartedAt));
      setRemaining(Math.max(0, Math.min(turnDuration, frozen)));
      return;
    }
    const update = () => {
      const nowOnServer = Date.now() + clockOffsetRef.current;
      const elapsed = nowOnServer - turnStartedAt;
      setRemaining(Math.max(0, Math.min(turnDuration, turnDuration - elapsed)));
    };
    update();
    const interval = setInterval(update, 200);
    return () => clearInterval(interval);
  }, [turnStartedAt, turnDuration, serverNow, paused, pausedRemainingMs]);

  const seconds = Math.ceil(remaining / 1000);
  const isLow = remaining < 10000;

  return (
    <div style={{
      fontSize: 20,
      fontWeight: 500,
      color: isLow ? 'var(--timer-low)' : 'var(--text)',
      fontFamily: '"Inter", sans-serif',
      textAlign: 'center',
      marginTop: 4,
    }}>
      {seconds}s
    </div>
  );
};

export default Timer;
