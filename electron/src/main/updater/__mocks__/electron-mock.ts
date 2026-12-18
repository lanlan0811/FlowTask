/**
 * Electron 模块的最小 mock，仅用于 Jest 测试环境
 * 仅 mock 测试中实际使用到的 API
 */
module.exports = {
  net: {
    request: () => {
      throw new Error('net.request should be mocked in tests')
    }
  }
}
