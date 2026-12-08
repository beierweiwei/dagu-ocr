// 两个插件各自的开发服务器地址。大古快传是独立插件，有自己的页面入口；
// 跨插件的链路测试需要同时访问两边，所以 Playwright 配置与页面对象共用这里的定义。
export const transferServerPort = process.env.DAGU_TRANSFER_E2E_PORT || '4174'

export const transferServerUrl = process.env.DAGU_TRANSFER_E2E_URL || `http://127.0.0.1:${transferServerPort}`
