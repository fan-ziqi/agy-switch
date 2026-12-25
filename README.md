# agy-switch

Paseo 插件：管理和切换本机 Antigravity（agy）账号。

它读取 CC Switch 的 agy 账号库，显示每个账号的四类额度（Gemini 5 小时 / 每周、Claude/GPT 5 小时 / 每周）、重置时间与倒计时，并支持手动切号、会话重载和按额度自动切号。

## 功能

- **两栏主界面**：左右等宽两栏，左侧账号卡片、右侧单列会话列表与统计。每张账号卡片用一行紧凑进度条显示额度（显示 Claude 时为 4 列，隐藏时为 2 列；手机端也强制单排不换行），刷新和切换按钮收在卡片右上角，并标注当前登录、添加时间和最后探测时间；账号卡片支持拖拽手柄手动排序并持久化。顶部快捷设置栏可切换三种互斥模式（手动 / 自动切号 / 负载均衡）、手动模式下的“锁定当前账号”开关、是否显示 Claude/GPT 用量、自动刷新间隔以及刷新全部账号按钮。会话区显示全部/运行/空闲/固定/报错数量、按账号分布，以及每个会话的工作区、最后活动和绑定状态。
- **实时探测**：通过 agy 的 SSH token-file 模式查询任意账号额度，不切换当前登录；按设置的间隔自动刷新全部账号（默认 60 分钟）。刷新间隔和刷新全部按钮都在顶部快捷控制条里。
- **手动切号**：写入 GNOME keyring 中的 agy 凭据并立即生效；切换后只重载“仍绑定旧账号且因额度报错停止”的会话。
- **会话面板**：列出 antigravity 会话，显示状态、使用的模型、工作区、最后活动时间、当前使用的账号，并区分“均衡分配”（负载均衡自动绑定）与“已固定”（手动绑定）；支持点击状态、模型标签、固定/均衡分配/待切换/旧账号徽标、账号分布标签和统计卡片筛选会话，再次点击或点“清除筛选”恢复全部；支持多选重载，底部重载栏只在选中会话后出现，重载后发送的内容可自定义并持久化（默认“继续”）。
- **会话额度胶囊**：每个 Antigravity 会话输入框上方显示一个胶囊，包含该会话使用的账号和 5h/周剩余额度；点击展开账号详情浮层，用进度条显示 4 类额度、重置时间和刷新时间，右上角可单独刷新该账号。
- **会话固定账号**：支持为任意会话绑定固定的 agy 账号（也可在会话内通过 `Ctrl+K` 搜索 **为当前会话固定 Antigravity 账号**）。固定后的会话通过 agy 的 SSH token-file 模式独立认证，不受全局切号、自动切号和旧账号清理影响，且不会覆写全局 keyring；取消固定后恢复跟随全局账号。
- **三种互斥模式**（同一时间只生效一种）：
  - **手动**：自己切换全局账号；可勾选“锁定当前账号”防止外部 agy 进程覆写 keyring。
  - **自动切号**：每分钟检查全局账号额度与本地报错，过低时自动切换；锁定守护自动生效。
  - **负载均衡**：在账号卡片上用通用的“参与”开关选择参与账号（与自动切号共用同一份账号选择）；创建任意 Antigravity Agent（包括通过 Paseo 工具、SDK 或 CLI 创建的 Paseo 子 Agent）时，按任务模型对应的额度余量（Gemini 或 Claude/GPT）和当前会话负载评分，自动选择并绑定最优账号，通过独立的 SSH token-file 隔离运行。Antigravity 原生子 Agent 运行在父进程内，继承父 Agent 的账号。
  - 账号卡片可设置 **周保留线**（默认 0，Gemini 周额度降到该线后不再给新代理分配此账号）和 **优先级**（默认 1，越高越优先）；**套餐倍数**由插件通过 agy 状态栏 `plan_tier` 自动识别（不可手动修改，点击刷新额度按钮会强制重新识别）。评分按 `min(5h, 周) × 倍数 × 优先级 × 到期紧迫系数 / (1 + 负载)`，其中到期紧迫系数根据起限制作用的额度窗口重置时间计算（越接近重置越高，最高 +50%），额度门槛也按倍数折算。
  - 负载均衡模式下若某个已分配会话出现额度报错，会自动挑选其他有额度的参与账号改绑，重载会话并发送续跑内容；报错账号会临时避开，避免反复选中。
- **自动切号细节**：
  - 每分钟检查当前账号额度；低于 15% 时先实时探测，达到阈值（5h ≤1% 或周 ≤5%）立即切换。
  - 同时监听本地 agy 日志中的额度报错。
  - 切号前逐个实测候选账号的实时额度，选择最优账号。
  - 每个账号可单独关闭“允许自动切到此账号”。

## 运行要求

- Linux 桌面会话，agy 凭据保存在 GNOME keyring（`service=gemini`，`username=antigravity` 或 agy 1.5 的 `username=antigravity-unified`）。
- Paseo daemon/app `>= 0.14.0`（已在 0.19.x 验证）。
- `python3` 且安装 `secretstorage`：`sudo apt install python3-secretstorage`。
- 已安装 [Antigravity CLI](https://antigravity.google/docs/getting-started?tab=cli)（`agy`）和 Paseo CLI。
- 已通过 CC Switch 登录过至少一个 agy 账号，存在 `~/.cc-switch/agy_accounts.json`。

## 安装

```bash
git clone git@github.com:fan-ziqi/agy-switch.git
paseo plugin install /absolute/path/to/agy-switch
paseo plugin ls agy-switch-plugin
```

状态应为 `running`。若 daemon 关闭了插件，在 `~/.paseo/config.json` 设置 `"pluginsEnabled": true` 并执行 `paseo reload`。

打开 Paseo 侧栏 **Antigravity账号管理工具**，或按 `Ctrl+K` 搜索 **Antigravity账号管理工具**。

## 环境变量

插件会自动查找常见的 `python3`、`agy`、`paseo` 路径。若不在默认位置，可在 daemon 环境中设置：

| 变量 | 作用 |
|---|---|
| `AGY_BIN` | agy 可执行文件路径 |
| `AGY_SWITCH_PYTHON` | 带 secretstorage 的 python3 路径 |
| `PASEO_BIN` | paseo CLI 路径 |

## 数据与隐私

- 读取：`~/.cc-switch/agy_accounts.json`、agy keyring 条目。
- 写入：切换账号时改写 keyring；额度缓存写入 `~/.local/state/agy-switch/quota.json`；自动切号状态写入同目录的 `auto.json`。
- 刷新非当前账号额度时，会临时写入 `~/.gemini/antigravity-cli/antigravity-oauth-token` 并在查询后还原。
- 插件本身不向任何第三方服务发送数据；额度查询由本机 `agy` 发起。

> 插件是 Paseo 的可信、无沙箱扩展，服务端代码可以访问 daemon 所在机器的文件、进程和凭据。请只安装你信任的代码。

## 开发

```bash
npm install
npm run typecheck
paseo plugin reload agy-switch-plugin
```

目录结构：

```
index.client.tsx / client/    Paseo 界面（React Native 组件）
index.server.ts / server/     daemon 侧 RPC、定时任务、agy 调用
shared/                       Zod RPC 契约
```

## 许可

[MIT](LICENSE)
