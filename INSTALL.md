# 安装到另一台设备

## 前提

- Linux 桌面会话，agy 凭据在 GNOME keyring（`service=gemini, username=antigravity`）。
- Paseo daemon/app 满足 `requirements.paseo`（`>= 0.21.0`）。
- `python3` 已安装 `secretstorage`：`sudo apt install python3-secretstorage`。
- 已安装 Antigravity CLI（`agy`）和 Paseo CLI（`paseo`）。
- 至少已通过 `agy login` 登录一个账号（可选：首次会自动导入 CC Switch 的 `~/.cc-switch/agy_accounts.json`）。

## 安装

```bash
tar -xzf agy-switch-plugin-*.tar.gz
paseo plugin install /绝对路径/agy-switch-plugin
paseo plugin ls agy-switch-plugin
```

状态应为 `running`。若插件被禁用，在 `~/.paseo/config.json` 设置 `"pluginsEnabled": true` 并执行 `paseo reload`。
在 Paseo 侧栏打开 **Antigravity账号管理工具**，或 `Ctrl+K` 搜索同名入口。

## 环境变量

- `AGY_BIN`：agy 可执行文件路径
- `AGY_SWITCH_PYTHON`：带 secretstorage 的 python3 路径
- `PASEO_BIN`：paseo CLI 路径

这些变量需存在于 Paseo daemon 的环境中。

## 数据

- 读取：`~/.local/state/agy-switch/accounts.json`（插件自己的账号库，首次可从 CC Switch 导入）、agy keyring 条目
- 写入：切换账号时改写 keyring；状态/额度缓存写入 `~/.local/state/agy-switch/`
- 刷新非当前账号额度时临时写入 `~/.gemini/antigravity-cli/antigravity-oauth-token`，查询后还原

## 卸载

```bash
paseo plugin remove agy-switch-plugin
```

> 插件是 Paseo 的可信、无沙箱扩展，服务端代码可访问本机文件、进程和凭据，请只安装信任的代码。
