# Antigravity账号管理工具

Paseo 插件：管理本机 Antigravity（agy）多账号额度，支持手动切号、自动切号和负载均衡。界面跟随 Paseo 语言自动切换中文 / English。

## 功能

- **账号面板**：显示 Gemini / Claude(GPT) 的 5h 与周额度、重置时间；进度条按 Paseo 进度预测规则着色（绿色安全、黄色预计重置时剩余 ≤10%、红色预计提前耗尽/已达上限）。点击账号筛选会话并展开 **消耗曲线**（记录最近 14 天刷新采样，展示 5h / 周剩余额度变化）。支持单账号刷新、刷新全部、拖拽排序、导入当前 `agy` 登录账号和删除账号；删除只移除插件账号库及其额度缓存/历史/绑定，不会退出 agy 登录或修改 CC Switch。账号库独立保存在插件状态目录，不依赖 CC Switch。每账号可设置 **周保留线** 和 **优先级**；**套餐倍数**由 agy 状态栏 `plan_tier` 自动识别（只读），刷新时强制重新识别。
- **三种互斥模式**：
  - **手动**：手动切换全局账号；可锁定当前账号，防止外部 agy 覆写 keyring。
  - **自动切号**：每分钟检查全局账号额度与本地报错，过低时自动切换并锁定目标。
  - **负载均衡**：新建 Antigravity Agent / Paseo 子 Agent 时，在账号卡片开关选中的账号间自动分配并固定绑定。
- **负载均衡评分**：`min(5h, 周) × 倍数 × 优先级 × 到期紧迫系数 / (1 + 负载)`。优先级越高越优先；到期紧迫系数按限制窗口的重置时间计算（最高 +50%）；最低门槛按倍数折算；Gemini 周额度触及保留线后不再分配新代理。已分配会话额度报错时自动改绑到其他可用账号并续跑。
- **会话面板**：显示状态、模型、工作区、账号、绑定来源（均衡分配/已固定）；标签、模型、账号、统计卡片均可点击筛选，点空白取消账号筛选。支持多选重载，底部栏仅选中后出现，重载后发送内容可自定义并持久化（默认“继续”）。
- **会话固定账号**：可手动为会话绑定固定账号，通过 SSH token-file 模式独立认证，不受全局切号、自动切号和清理影响；Antigravity 原生子 Agent 继承父 Agent 账号。
- **会话额度胶囊**：会话输入框上方显示当前账号与 5h/周额度，点击可查看四类额度详情并单独刷新。
- **额度刷新**：通过 agy 的 SSH token-file 模式查询任意账号，不切换当前登录；刷新间隔和“刷新全部”按钮在顶部快捷控制条中，默认 60 分钟。

## 运行要求

- Linux 桌面会话，agy 凭据保存在 GNOME keyring（`service=gemini`，`username=antigravity` 或 `antigravity-unified`）。
- Paseo daemon/app `>= 0.21.0`。
- `python3` 并安装 `secretstorage`（`sudo apt install python3-secretstorage`）。
- 已安装 [Antigravity CLI](https://antigravity.google/docs/getting-started?tab=cli)（`agy`）和 Paseo CLI。
- 至少已通过 `agy login` 登录一个账号（可选：若系统存在 CC Switch 的 `~/.cc-switch/agy_accounts.json`，首次会自动导入）。

## 安装

```bash
git clone git@github.com:fan-ziqi/agy-switch.git
paseo plugin install /absolute/path/to/agy-switch
paseo plugin ls agy-switch-plugin
```

状态应为 `running`。若插件被 daemon 禁用，在 `~/.paseo/config.json` 设置 `"pluginsEnabled": true` 并执行 `paseo reload`。
打开 Paseo 侧栏 **Antigravity账号管理工具**，或 `Ctrl+K` 搜索同名入口。

## 环境变量

| 变量 | 作用 |
|---|---|
| `AGY_BIN` | agy 可执行文件路径 |
| `AGY_SWITCH_PYTHON` | 带 secretstorage 的 python3 路径 |
| `PASEO_BIN` | paseo CLI 路径 |

## 数据与隐私

- 读取：插件自己的 `~/.local/state/agy-switch/accounts.json`（首次不存在时会从 `~/.cc-switch/agy_accounts.json` 导入；CC Switch 不是必需）、agy keyring 条目、Paseo 0.23+ 的 `~/.paseo/paseo.db` 会话元数据（兼容旧版 `~/.paseo/agents`）。
- 写入：切换账号时改写 keyring；额度缓存 `~/.local/state/agy-switch/quota.json`；模式、绑定、排序等状态写入同目录 `auto.json`。
- 刷新非当前账号额度时，会临时写入 `~/.gemini/antigravity-cli/antigravity-oauth-token` 并在查询后还原。
- 插件不向第三方发送数据；额度查询由本机 `agy` 发起。

> 插件是 Paseo 的可信、无沙箱扩展，服务端代码可访问本机文件、进程和凭据，请只安装信任的代码。

## 开发

```bash
npm install
npm run typecheck
paseo plugin reload agy-switch-plugin
```

目录：`index.client.tsx` / `client/` 为界面，`index.server.ts` / `server/` 为 daemon 侧逻辑，`shared/` 为 Zod 契约。

## 许可

[MIT](LICENSE)
