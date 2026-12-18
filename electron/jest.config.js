/** @type {import('ts-jest').JestConfigWithTsJest} */
module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  roots: ['<rootDir>/src'],
  testMatch: ['**/*.spec.ts', '**/*.test.ts'],
  testPathIgnorePatterns: ['/node_modules/'],
  moduleFileExtensions: ['ts', 'tsx', 'js', 'jsx', 'json'],
  // electron 模块在测试环境中不可用，需 mock
  moduleNameMapper: {
    '^electron$': '<rootDir>/src/main/updater/__mocks__/electron-mock.ts'
  },
  // 统一 tsconfig，支持服务端 DTO 装饰器与所有单测
  transform: {
    '^.+\\.tsx?$': ['ts-jest', { tsconfig: 'tsconfig.jest.json' }]
  },
  // 忽略 node_modules 中的 .js 转换
  transformIgnorePatterns: ['/node_modules/'],
  silent: false,
  testTimeout: 10000
}
