import React from 'react';
import { styles } from './gameStyles';

export type BotDifficulty = 'easy' | 'medium' | 'hard';

interface LobbyScreenProps {
  nick: string;
  isPrivate: boolean;
  onPrivateChange: (value: boolean) => void;
  onCreateRoom: (maxWins: number) => void;
  onOpenJoin: () => void;
  onOpenRooms: () => void;
  onOpenProfile: () => void;
  onOpenLeaderboard: () => void;
  onOpenSettings: () => void;
  onOpenRules: () => void;
  onOpenPuzzles: () => void;
  onOpenBot: (difficulty: BotDifficulty) => void;
}

const LobbyScreen: React.FC<LobbyScreenProps> = ({
  nick,
  isPrivate,
  onPrivateChange,
  onCreateRoom,
  onOpenJoin,
  onOpenRooms,
  onOpenProfile,
  onOpenLeaderboard,
  onOpenSettings,
  onOpenRules,
  onOpenPuzzles,
  onOpenBot,
}) => {
  return (
    <div style={styles.lobbyContainer}>
      <div style={styles.lobbyCard}>
        <h1 style={styles.title}>Окийя</h1>
        <p style={styles.subtitle}>изящная дуэльная игра</p>
        {nick && (
          <p style={styles.playerName}>
            Вы: <strong style={styles.playerNameStrong}>{nick}</strong>
          </p>
        )}

        {/* ═══════════════════════════════════════════════ */}
        {/* 🎮 СЕКЦИЯ: ИГРАТЬ С ДРУГОМ                    */}
        {/* ═══════════════════════════════════════════════ */}
        <div style={styles.lobbySection}>
          <div style={styles.sectionHeader}>
            <span style={styles.sectionIcon}>🎮</span>
            <span style={styles.sectionTitle}>Играть с другом</span>
          </div>

          <div style={styles.buttonGroup}>
            <button onClick={() => onCreateRoom(1)} style={styles.primaryBtn}>Одна игра</button>
            <button onClick={() => onCreateRoom(3)} style={styles.primaryBtn}>До 3 побед</button>
            <button onClick={() => onCreateRoom(5)} style={styles.primaryBtn}>До 5 побед</button>
          </div>

          <label style={{
            ...styles.privateCard,
            borderColor: isPrivate ? 'rgba(232,165,192,0.6)' : 'var(--border)',
            background: isPrivate ? 'rgba(232,165,192,0.08)' : 'rgba(255,255,255,0.03)',
          }}>
            <input
              type="checkbox"
              checked={isPrivate}
              onChange={(e) => onPrivateChange(e.target.checked)}
              style={styles.hiddenCheckbox}
            />
            <span style={styles.privateCardIcon}>{isPrivate ? '🔒' : '🔓'}</span>
            <div style={styles.privateCardText}>
              <span style={styles.privateCardTitle}>Приватная комната</span>
              <span style={styles.privateCardHint}>Только по коду — не видна в списке</span>
            </div>
            <span style={{
              ...styles.privateToggleDot,
              background: isPrivate ? 'var(--accent)' : 'transparent',
              borderColor: isPrivate ? 'var(--accent)' : 'var(--border)',
            }}>
              {isPrivate && <span style={styles.privateToggleDotInner} />}
            </span>
          </label>

          <div style={styles.joinRow}>
            <button onClick={onOpenJoin} style={styles.joinBtn}>
              🚪 Войти по коду
            </button>
            <button onClick={onOpenRooms} style={styles.joinBtn}>
              📋 Открытые комнаты
            </button>
          </div>
        </div>

        <div style={styles.sectionDivider} />

        {/* ═══════════════════════════════════════════════ */}
        {/* 🎯 СЕКЦИЯ: ТРЕНИРОВАТЬСЯ                      */}
        {/* ═══════════════════════════════════════════════ */}
        <div style={styles.lobbySection}>
          <div style={styles.sectionHeader}>
            <span style={styles.sectionIcon}>🎯</span>
            <span style={styles.sectionTitle}>Тренироваться</span>
          </div>

          <div style={styles.trainingCard}>
            <div style={styles.trainingCardMain}>
              <span style={styles.trainingEmoji}>🎯</span>
              <div style={styles.trainingCardText}>
                <span style={styles.trainingCardTitle}>Пазлы</span>
                <span style={styles.trainingCardDesc}>Тренируй тактику</span>
              </div>
            </div>
            <button onClick={onOpenPuzzles} style={styles.trainingActionBtn}>
              Открыть
            </button>
          </div>

          <div style={styles.trainingCard}>
            <div style={styles.trainingCardMain}>
              <span style={styles.trainingEmoji}>🤖</span>
              <div style={styles.trainingCardText}>
                <span style={styles.trainingCardTitle}>Игра с ботом</span>
                <span style={styles.trainingCardDesc}>Выбери сложность</span>
              </div>
            </div>
            <div style={styles.botRow}>
              <button
                onClick={() => onOpenBot('easy')}
                style={{ ...styles.botDiffBtn, color: '#2ecc71', borderColor: 'rgba(46,204,113,0.4)' }}
                title="Лёгкий"
                aria-label="Игра с ботом: лёгкая сложность"
              >
                🟢
              </button>
              <button
                onClick={() => onOpenBot('medium')}
                style={{ ...styles.botDiffBtn, color: 'var(--accent)', borderColor: 'rgba(232,165,192,0.4)' }}
                title="Средний"
                aria-label="Игра с ботом: средняя сложность"
              >
                🟡
              </button>
              <button
                onClick={() => onOpenBot('hard')}
                style={{ ...styles.botDiffBtn, color: '#e74c3c', borderColor: 'rgba(231,76,60,0.4)' }}
                title="Сложный"
                aria-label="Игра с ботом: сложная сложность"
              >
                🔴
              </button>
            </div>
          </div>
        </div>

        <div style={styles.sectionDivider} />

        {/* ═══════════════════════════════════════════════ */}
        {/* FOOTER                                         */}
        {/* ═══════════════════════════════════════════════ */}
        <div style={styles.lobbyFooter}>
          <button onClick={onOpenProfile} className="flat-btn" style={styles.textBtn} title="Просмотр статистики">👤 Профиль</button>
          <button onClick={onOpenLeaderboard} className="flat-btn" style={styles.textBtn} title="Таблица лидеров">🏆 Лидеры</button>
          <button onClick={onOpenSettings} className="flat-btn" style={styles.textBtn} title="Настройки игры">⚙️ Настройки</button>
          <button onClick={onOpenRules} className="flat-btn" style={styles.textBtn} title="Правила игры">📖 Правила</button>
        </div>
      </div>
    </div>
  );
};

export default LobbyScreen;
