module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  roots: ['<rootDir>/tests'],
  transform: {
    '^.+\\.tsx?$': ['ts-jest', { tsconfig: 'tsconfig.test.json' }],
  },
  collectCoverageFrom: [
    'src/**/*.ts',
    '!src/**/*.d.ts',
    '!src/index.ts',
    '!src/logger.ts',
  ],
  coverageThreshold: {
    global: {
      statements: 82,
      branches: 74,
      functions: 80,
      lines: 84,
    },
    './src/game/': {
      statements: 88,
      branches: 80,
      functions: 90,
      lines: 88,
    },
    './src/puzzle/': {
      statements: 90,
      branches: 75,
      functions: 90,
      lines: 90,
    },
    './src/socket/': {
      statements: 80,
      branches: 68,
      functions: 78,
      lines: 82,
    },
  },
  // Предотвращает зависание воркера из-за открытых хендлов (Redis, таймеры)
  forceExit: true,
};