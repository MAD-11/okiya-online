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
      statements: 75,
      branches: 65,
      functions: 75,
      lines: 78,
    },
    './src/game/': {
      statements: 85,
      branches: 68,
      functions: 85,
      lines: 85,
    },
    './src/puzzle/': {
      statements: 80,
      branches: 65,
      functions: 80,
      lines: 80,
    },
    './src/socket/': {
      statements: 65,
      branches: 50,
      functions: 65,
      lines: 65,
    },
  },
  // Предотвращает зависание воркера из-за открытых хендлов (Redis, таймеры)
  forceExit: true,
};