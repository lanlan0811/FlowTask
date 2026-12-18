/** @type {import('ts-jest').JestConfigWithTsJest} */
module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  roots: ['<rootDir>/src'],
  testMatch: ['**/*.spec.ts', '**/*.test.ts'],
  // 后端目录内含独立 assert 脚本（非 Jest 用例），不纳入 Jest 发现范围
  testPathIgnorePatterns: ['/node_modules/', '<rootDir>/src/server/'],
  moduleFileExtensions: ['ts', 'tsx', 'js', 'jsx', 'json'],
  // electron 模块在测试环境中不可用，需 mock
  moduleNameMapper: {
    '^electron$': '<rootDir>/src/main/updater/__mocks__/electron-mock.ts'
  },
  // 使用独立的 tsconfig，仅编译 updater 目录
  transform: {
    '^.+\\.tsx?$': ['ts-jest', { tsconfig: 'tsconfig.jest.json' }]
  },
  // 忽略 node_modules 中的 .js 转换
  transformIgnorePatterns: ['/node_modules/'],
  silent: false,
  testTimeout: 10000
}
