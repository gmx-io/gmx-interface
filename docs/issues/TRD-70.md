# TRD-70 — Solana payment-token to collateral conversion

## 实施记录（2026-12-15）

从已合入 `release` 的 TRD-72 提交 `2155cc0ee81a0b14128288bd3e03ac41dd0ca8a1` 建立 `codex/solana-margin-payment`，合入 Solana Swap PR #3377 的 head `a622b1bf0bc392b17dd77aa7e65a78a3c22f3b7d`。本实现覆盖 GMTrade 当前可达的 TradeBox 市价和限价开仓、加仓，以及现有附带 TP/SL 的组合。持仓编辑保证金使用仓位保证金币，保留 SOL/WSOL 规则。

实现沿共享 Swap 路由生成支付币到所选保证金币的路径，允许直接支付或最多两池的路由支付。订单构造将路径、支付币和保证金币传入固定 gmsol WASM。市价单传入和界面一致的最低到账量。限价单沿用 GMTrade 行为，按未来价格触发和兑换。签前 validator 校验路径连通性、池顺序、标准 SPL Token、路径账户和最小到账量。原子 TP/SL 合并保留路径账户和交易大小检查。Max 费用预留包含路由支付币钱包 ATA。

定向验证通过 5 个测试文件、139 个测试，覆盖一跳/两跳市价和限价开仓、原子 TP/SL、TradeBox 支付币筛选、交易账户校验、最小到账量和路由支付币租金预留。`tsc` 对受影响源码无错误，相关 ESLint 和 Prettier 检查通过。浏览器验收地址为 `http://localhost:3011/trade`，服务运行于本 worktree。

测试使用固定 WASM 和无签名交易构造。未进行真实钱包签名、广播、keeper 成交或链上资金验收。
