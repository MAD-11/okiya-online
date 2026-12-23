import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Socket } from 'socket.io-client';
import { LeaderboardEntry } from '../types/game';

type Mode = 'rating' | 'puzzles';

interface LeaderboardProps {
  onClose: () => void;
  socket: Socket | null;
  playerId: string;
}

const medalFor = (rank: number): string => {
  if (rank === 1) return '🥇';
  if (rank === 2) return '🥈';
  if (rank === 3) return '🥉';
  return `#${rank}`;
};

const Leaderboard: React.FC<LeaderboardProps> = ({ onClose, socket, playerId }) => {
  const [mode, setMode] = useState<Mode>('rating');
  const [entries, setEntries] = useState<LeaderboardEntry[]>([]);
  const [me, setMe] = useState<LeaderboardEntry | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const requestSeqRef = useRef(0);

  const load = useCallback(() => {
    const seq = ++requestSeqRef.current;
    if (!socket) {
      setLoading(false);
      setError('Нет соединения с сервером');
      return;
    }
    setLoading(true);
    setError(null);
    socket.emit(
      'leaderboard:get',
      { mode, playerId, limit: 10 },
      (res: any) => {
        if (seq !== requestSeqRef.current) return;
        setLoading(false);
        if (res?.error) {
          setError(res.error);
          return;
        }
        setEntries(Array.isArray(res?.entries) ? res.entries : []);
        setMe(res?.me || null);
      },
    );
  }, [socket, mode, playerId]);

  useEffect(() => {
    load();
    return () => { requestSeqRef.current += 1; };
  }, [load]);

  const meInTop = !!me && entries.some(entry => entry.playerId === me.playerId);

  const renderEntry = (entry: LeaderboardEntry) => {
    const isMe = entry.playerId === playerId;
    return (
      <div
        key={entry.playerId}
        style={{
          ...styles.row,
          ...(isMe ? styles.rowMe : null),
        }}
      >
        <span style={{ ...styles.rank, color: entry.rank <= 3 ? 'var(--accent)' : 'var(--secondary-text)' }}>
          {medalFor(entry.rank)}
        </span>
        <span style={styles.nick}>{entry.nick}</span>
        {mode === 'rating' ? (
          <span style={styles.value}>{entry.rating}</span>
        ) : (
          <span style={styles.value}>{entry.puzzlesSolved}</span>
        )}
      </div>
    );
  };

  return (
    <div style={styles.container}>
      <h3 style={styles.title}>🏆 Таблица лидеров</h3>

      <div style={styles.tabs} role="tablist" aria-label="Режим таблицы лидеров">
        <button
          role="tab"
          aria-selected={mode === 'rating'}
          onClick={() => setMode('rating')}
          style={{ ...styles.tab, ...(mode === 'rating' ? styles.tabActive : null) }}
        >
          Рейтинг ELO
        </button>
        <button
          role="tab"
          aria-selected={mode === 'puzzles'}
          onClick={() => setMode('puzzles')}
          style={{ ...styles.tab, ...(mode === 'puzzles' ? styles.tabActive : null) }}
        >
          Пазлы
        </button>
      </div>

      {loading ? (
        <p style={styles.info}>Загрузка...</p>
      ) : error ? (
        <div style={styles.errorBox} role="alert">
          <p style={styles.errorText}>⚠️ {error}</p>
          <button onClick={load} style={styles.retryBtn}>Попробовать снова</button>
        </div>
      ) : entries.length === 0 ? (
        <p style={styles.info}>Пока нет результатов — сыграйте первую партию!</p>
      ) : (
        <>
          <div style={styles.list} role="list">
            {entries.map(renderEntry)}
          </div>
          {me && (
            <div style={styles.meSection}>
              <span style={styles.meLabel}>Ваше место</span>
              <div style={{ ...styles.row, ...styles.rowMe }}>
                <span style={{ ...styles.rank, color: 'var(--accent)' }}>{medalFor(me.rank)}</span>
                <span style={styles.nick}>{meInTop ? me.nick : `${me.nick} (вы)`}</span>
                {mode === 'rating' ? (
                  <span style={styles.value}>{me.rating}</span>
                ) : (
                  <span style={styles.value}>{me.puzzlesSolved}</span>
                )}
              </div>
            </div>
          )}
        </>
      )}

      <button onClick={onClose} style={styles.closeBtn}>Закрыть</button>
    </div>
  );
};

const styles: Record<string, React.CSSProperties> = {
  container: {
    padding: '28px',
    background: 'var(--modal-bg)',
    color: 'var(--text)',
    fontFamily: '"Inter", sans-serif',
    borderRadius: '24px',
    maxHeight: '80vh',
    overflowY: 'auto',
    backdropFilter: 'blur(20px)',
    WebkitBackdropFilter: 'blur(20px)',
  },
  title: {
    fontSize: '22px',
    fontWeight: 600,
    margin: '0 0 18px',
    textAlign: 'center',
    letterSpacing: '0.5px',
  },
  tabs: {
    display: 'flex',
    gap: '8px',
    padding: '4px',
    marginBottom: '16px',
    background: 'var(--card-bg)',
    border: '1px solid var(--border)',
    borderRadius: '14px',
  },
  tab: {
    flex: 1,
    padding: '10px 12px',
    minHeight: '44px',
    borderRadius: '10px',
    border: 'none',
    background: 'transparent',
    color: 'var(--secondary-text)',
    cursor: 'pointer',
    fontSize: '13px',
    fontWeight: 600,
    transition: 'all 0.15s',
  },
  tabActive: {
    background: 'var(--btn-bg)',
    color: 'var(--btn-text)',
  },
  list: {
    display: 'flex',
    flexDirection: 'column',
    gap: '8px',
  },
  row: {
    display: 'flex',
    alignItems: 'center',
    gap: '12px',
    padding: '10px 14px',
    borderRadius: '12px',
    background: 'var(--card-bg)',
    border: '1px solid var(--border)',
    fontSize: '13px',
  },
  rowMe: {
    borderColor: 'rgba(232, 165, 192, 0.55)',
    background: 'rgba(232, 165, 192, 0.1)',
  },
  rank: {
    minWidth: '32px',
    fontSize: '14px',
    fontWeight: 700,
    textAlign: 'center',
  },
  nick: {
    flex: 1,
    minWidth: 0,
    fontWeight: 600,
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  },
  value: {
    fontWeight: 700,
    fontSize: '15px',
    color: 'var(--accent)',
  },
  info: {
    textAlign: 'center',
    color: 'var(--secondary-text)',
    padding: '20px',
    fontStyle: 'italic',
  },
  errorBox: {
    textAlign: 'center',
    padding: '16px',
  },
  errorText: {
    color: 'var(--timer-low)',
    marginBottom: '12px',
    fontSize: '13px',
  },
  retryBtn: {
    padding: '10px 20px',
    minHeight: '44px',
    borderRadius: '12px',
    border: '1px solid var(--border)',
    background: 'rgba(255,255,255,0.03)',
    color: 'var(--text)',
    cursor: 'pointer',
    fontSize: '13px',
  },
  meSection: {
    marginTop: '16px',
    paddingTop: '14px',
    borderTop: '1px solid var(--border)',
    display: 'flex',
    flexDirection: 'column',
    gap: '8px',
  },
  meLabel: {
    fontSize: '11px',
    color: 'var(--secondary-text)',
    textTransform: 'uppercase',
    letterSpacing: '1px',
    fontWeight: 600,
  },
  closeBtn: {
    display: 'block',
    margin: '20px auto 0',
    padding: '12px 32px',
    minHeight: '44px',
    borderRadius: '12px',
    border: 'none',
    background: 'var(--btn-bg)',
    color: 'var(--btn-text)',
    fontWeight: 600,
    cursor: 'pointer',
    fontSize: '14px',
    boxShadow: '0 4px 20px rgba(232,165,192,0.3)',
  },
};

export default Leaderboard;
