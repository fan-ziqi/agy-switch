# Antigravity账号管理工具

在 Paseo 中管理本机 Antigravity（agy）账号额度、登录切换与会话分配。界面支持简体中文与 English。

## 功能

- 查看每个账号的 Gemini / Claude(GPT) 5 小时与周额度、重置时间和倒计时；进度条按 Paseo 进度预测着色（安全绿、≤10% 黄、提前耗尽/上限红）；点击账号展开最近 14 天的 5h / 周剩余额度曲线。
- 导入当前 `agy` 登录账号或删除插件内的账号（仅删除插件账号库及关联缓存/曲线/绑定，不改动 agy 登录与 CC Switch）。
- 三种互斥模式：
  - **手动**：手动切换全局账号，可锁定当前账号。
  - **自动切号**：全局账号额度低或报错时自动切换。
  - **负载均衡**：新建 Antigravity Agent / Paseo 子 Agent 时在参与账号间自动分配并固定绑定。
- 账号卡片支持周保留线、优先级、拖拽排序、点击筛选会话；套餐倍数由 agy 状态栏 `plan_tier` 自动识别（只读）。
- 负载均衡评分综合考虑额度余量、套餐倍数、优先级、限制窗口到期时间和当前负载；额度报错时自动改绑续跑。
- 会话列表支持按状态、模型、账号、绑定类型筛选；支持多选重载，重载后发送内容可自定义。
- 支持单会话固定账号和会话额度胶囊。

## 使用前提

- Linux 桌面会话，agy 凭据在 GNOME keyring（`service=gemini, username=antigravity`）。
- Paseo daemon/app `>= 0.21.0`。
- `python3` 已安装 `secretstorage`，已安装 `agy` 和 `paseo` CLI。
- 至少已通过 `agy login` 登录一个账号（可选：首次会自动导入 CC Switch 的 `~/.cc-switch/agy_accounts.json`）。

## 数据与权限

读取插件自己的 `~/.local/state/agy-switch/accounts.json`、agy keyring 条目、同目录状态文件和 Paseo 0.23+ 的 `~/.paseo/paseo.db` 会话元数据（兼容旧版 `~/.paseo/agents`）；首次会从 CC Switch 可选导入一次，之后不依赖 CC Switch。刷新额度时临时写入 agy token 文件并还原；切换账号会改写 keyring。数据仅保存在本机，额度查询由本机 `agy` 发起。

## 限制

- 已运行会话会继续使用启动时的账号，需重载后才切换。
- 未加载或进程已回收的会话账号可能显示“未加载/未知”。
- 刷新全部额度需逐个启动 agy 查询，通常需要几十秒。
