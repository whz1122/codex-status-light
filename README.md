# Codex Status Light

一个基于 Electron + React 的桌面状态灯，用来读取本机 Codex 的本地会话数据库，并根据指定 `cwd` 的线程状态显示红灯、黄灯、绿灯。

## 功能

- 监控指定工作目录对应的 Codex 线程
- `busy` 时显示绿灯呼吸
- 需要审批时显示黄灯闪烁，并弹出系统通知
- 空闲时显示红灯常亮
- 悬浮窗常驻桌面左上角

## 环境要求

- Windows
- Node.js 18+
- Python 3
- 本机存在 Codex 本地数据目录：`%USERPROFILE%\\.codex`

## 安装

```bash
npm install
```

## CWD 配置

项目根目录使用 [`config.json`](/C:/work/codex-status-light/config.json) 指定要监控的工作目录：

```json
{
  "targetCwd": "\\\\192.168.1.119\\work\\ai-web-react"
}
```

如果你要监控当前仓库，可以改成：

```json
{
  "targetCwd": "C:\\work\\codex-status-light"
}
```

`targetCwd` 必须和 Codex 线程记录里的 `cwd` 一致，脚本内部会自动做路径标准化比较。

## 运行

开发模式：

```bash
npm run dev
```

生产构建：

```bash
npm run build
```

直接启动 Electron：

```bash
npm start
```

## 项目结构

- `electron/main.cjs`：Electron 主进程，负责窗口、轮询、通知
- `electron/preload.cjs`：渲染进程桥接
- `scripts/collect_status.py`：读取 Codex 本地 sqlite/jsonl 数据并产出状态
- `src/`：状态灯界面
- `config.json`：目标 `cwd` 配置

## 说明

状态采集脚本默认读取：

- `~/.codex/logs_2.sqlite`
- `~/.codex/state_5.sqlite`
- `~/.codex/sessions/**/*.jsonl`

如果本机没有这些文件，界面会显示离线或错误状态。
