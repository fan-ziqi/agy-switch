# 安装到另一台设备

## 前提

- Linux 桌面会话，agy 的登录凭据在 GNOME keyring（`service=gemini, username=antigravity`）。
- Paseo daemon/app 版本满足 `requirements.paseo`（当前要求 >=0.14.0，已在 0.18.2 上验证）。
- `python3` 可用，且安装了 `secretstorage`：`sudo apt install python3-secretstorage`。
- 已安装 Antigravity CLI（`agy`）和 Paseo CLI（`paseo`）。
- CC Switch 已登录过账号，存在 `~/.cc-switch/agy_accounts.json`。

## 安装

```bash
tar -xzf agy-switch-plugin-*.tar.gz   # 或 unzip agy-switch-plugin-*.zip
paseo plugin install /绝对路径/agy-switch-plugin
paseo plugin ls agy-switch-plugin
```

状态应为 `running`。如果 daemon 关闭了插件，先在 `~/.paseo/config.json` 设置 `"pluginsEnabled": true` 并 `paseo reload`。

然后在 Paseo 侧栏打开 **Antigravity 账号**，或 `Ctrl+K` 搜索 **Antigravity 账号切换**。

## 路径与依赖覆盖

插件会自动查找常见的 `python3`、`agy`、`paseo` 路径。若不在常见位置，可设置环境变量：

- `AGY_BIN`：agy 可执行文件路径
- `AGY_SWITCH_PYTHON`：带 secretstorage 的 python3 路径
- `PASEO_BIN`：paseo CLI 路径

这些变量需要存在于 Paseo daemon 的环境里。

## 数据

- 读取：`~/.cc-switch/agy_accounts.json`、agy keyring 条目
- 写入：切换账号时改写 keyring；额度缓存 `~/.local/state/agy-switch/quota.json`；自动切号状态 `~/.local/state/agy-switch/auto.json`
- 刷新非当前账号额度时，会临时写入 `~/.gemini/antigravity-cli/antigravity-oauth-token` 并在查询后还原

## 卸载

```bash
paseo plugin remove agy-switch-plugin
```

## 注意

插件是 Paseo 的可信、无沙箱扩展：服务端代码可以访问 daemon 所在机器的文件、进程和凭据。只安装你信任的代码。
