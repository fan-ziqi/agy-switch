# Antigravity 账号切换

在 Paseo 里管理本机 Antigravity (agy) 的多个账号：查看每个账号的 5 小时/周额度、手动切换登录账号，并重载正在运行的 antigravity 会话让它们改用新账号。

## 功能

- 按 cc-switch 风格列出所有 agy 账号：Gemini 5 小时/每周、Claude/GPT 5 小时/每周四类额度，以及重置时间和倒计时；已过期显示具体重置时刻，不可用显示“不可用”。
- 每个账号可单独刷新额度；刷新不会改动当前登录：通过 agy 的 SSH token-file 模式逐个查询，查询完成后还原临时 token 文件。
- 切换账号会写入 GNOME keyring 中 agy 的 OAuth 凭据，并立即用 agy 实时查询验证；失败会自动还原。
- 列出 antigravity 会话（running/idle，可选已关闭），并显示每个运行中会话当前使用的账号。
- 支持为单个会话绑定固定账号：绑定后的会话启动或重载时通过 agy 的 SSH token-file 模式使用指定账号，不受全局手动切号、自动切号和旧账号清理影响，且刷新 token 时不会覆写全局 GNOME keyring；也可随时改绑或取消固定恢复跟随全局。
- 每个 Antigravity 会话的输入框上方显示账号与额度胶囊：包含当前使用的账号、5 小时和每周剩余额度；点击展开账号详情浮层，用进度条显示 Gemini 与 Claude/GPT 的 4 类额度、重置时间和最近刷新时间，右上角可单独刷新该账号。
- 支持多选重载，并可选择在重载后发送“继续”。
- 按设置的间隔自动探测全部账号额度（token 文件模式，不切换登录），默认 60 分钟；可在 `设置 → 插件 → Antigravity Account Switch` 修改，或点账号面板标题栏齿轮、在命令中心搜索“Antigravity 刷新间隔设置”。
- 自动切号开关（默认关闭）：每分钟检查当前账号额度；低于 15% 时先实时探测再判断，达到阈值（5h ≤1% 或周 ≤5%）立即切换，低于阈值（5h ≤1% 或周 ≤5%）或出现额度报错时切换，随后只重载“仍绑定旧账号且因额度报错停止”的会话并发送“继续”。
- 切号前会通过 token 文件模式逐个实测候选账号的当前额度，不依赖 CC Switch 的缓存快照。
- 支持 agy 返回的 `disabled` 额度（例如某个窗口不可用），界面显示“不可用”。
- 每个账号可单独设置是否允许被自动切换选中，默认全部允许。
- 只有“仍绑定旧账号且因额度报错停止”的会话会被重载并发送“继续”；正常结束或仍在运行的会话不受影响。

## 使用前提

- Linux 桌面会话，agy 的凭据保存在 GNOME keyring（`service=gemini, username=antigravity`）。
- `/usr/bin/python3` 已安装 `secretstorage`（Ubuntu 的 `python3-secretstorage`）。
- agy 位于 `~/.local/bin/agy`，Paseo CLI 在 `PATH` 或 nvm 默认路径下。
- 账号来自 CC Switch 的 `~/.cc-switch/agy_accounts.json`。

## 数据与权限

插件读取 `~/.cc-switch/agy_accounts.json`、agy keyring 条目和 `~/.local/state/agy-switch/quota.json` 额度缓存。刷新额度时会临时写入 `~/.gemini/antigravity-cli/antigravity-oauth-token`，并在结束后还原；切换账号会改写 keyring 条目。插件不向外部服务发送数据，查询额度由 agy 自己发起。

## 限制

- 已在运行的会话会继续持有启动时的账号，切换后需要在插件里重载才会绑定新账号。
- 会话账号通过运行中的 agy 进程日志识别；未加载或进程已回收的会话显示“未加载”，日志已轮转时显示“未知”。
- 刷新全部额度需要逐个启动 agy 查询，通常需要几十秒。
