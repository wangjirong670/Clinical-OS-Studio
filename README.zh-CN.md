<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="src/assets/logo-dark.png" />
    <source media="(prefers-color-scheme: light)" srcset="src/assets/logo-light.png" />
    <img alt="Clinical-OS Studio" src="src/assets/logo-light.png" width="320" />
  </picture>
</p>

<p align="center">
  <strong>面向 <a href="https://github.com/wangjirong670/Clinical-OS">Clinical-OS</a> 的独立桌面三端与 Web 临床工作台 —— 素纸极简、纯 HTTP/SSE 协议客户端（Tauri 2 + React 19）。</strong>
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-Apache--2.0-blue.svg" alt="License: Apache-2.0" /></a>
  <a href="https://github.com/wangjirong670/Clinical-OS-Studio/releases"><img src="https://img.shields.io/badge/release-v0.3.0-brightgreen.svg" alt="Release v0.3.0" /></a>
  <a href="https://github.com/wangjirong670/Clinical-OS/releases/latest"><img src="https://img.shields.io/badge/Clinical--OS%20Core-%3E%3D%20v1.2.0-88afca.svg" alt="需要 Clinical-OS 核心 >= v1.2.0" /></a>
  <a href="src-tauri/Cargo.toml"><img src="https://img.shields.io/badge/Tauri%202-React%2019%20%2B%20TypeScript-orange.svg" alt="Tauri 2 + React 19" /></a>
  <a href="https://github.com/wangjirong670/Clinical-OS-Studio/actions/workflows/ci-release.yml"><img src="https://img.shields.io/badge/CI-Windows%20%7C%20macOS%20%7C%20Linux-brightgreen.svg" alt="CI" /></a>
</p>

<p align="center">
  <strong><a href="https://github.com/wangjirong670/Clinical-OS-Studio/releases/latest">⬇ 下载三端桌面安装包（Windows / macOS / Linux）</a></strong>
  &nbsp;·&nbsp;
  <strong><a href="https://github.com/wangjirong670/Clinical-OS">⚙ 核心运行时（Clinical-OS · AGPL-3.0-only）</a></strong>
</p>

<p align="center">
  <a href="README.md">English</a> ·
  <a href="AGENTS.md">前端最高宪章（<code>AGENTS.md</code>）</a> ·
  <a href="DESIGN.md">视觉与协议契约（<code>DESIGN.md</code>）</a> ·
  <a href="SECURITY.md">安全策略</a> ·
  <a href="CHANGELOG.md">更新日志</a> ·
  <a href="CONTRIBUTING.md">参与贡献</a>
</p>

> [!IMPORTANT]
> **医疗与开源研究免责声明**
> Clinical-OS Studio 处于**开源探索与临床工作流研究阶段**。本软件**不是**注册医疗器械，**不提供**自主医学诊断或处方替代，不构建身份认证体系，也不提供法律意义上的可靠电子签名。一切临床判断与法律责任归属持证临床医生；所有正式入账均由人类完成「**确认·留痕**（Confirm · Record）」。

---

## 界面实拍（浅色素纸 & 暗夜阅读室）

<table>
  <tr>
    <td align="center" width="50%">
      <strong>浅色素纸模式（Light Paper）</strong><br/>
      <img src="docs/assets/studio-light.png" alt="Clinical-OS Studio 浅色素纸模式" />
    </td>
    <td align="center" width="50%">
      <strong>暗夜阅读室模式（Dark Reading）</strong><br/>
      <img src="docs/assets/studio-dark.png" alt="Clinical-OS Studio 暗夜阅读室模式" />
    </td>
  </tr>
</table>

---

## 为什么采用独立的 `Apache-2.0` 前端工作台？

Clinical-OS 将**纯 Rust 核心运行时**（`Clinical-OS v1.2.0+`，基于通用纯 Rust 内核 `LuoYin v0.1.2`，采用 `AGPL-3.0-only`）与**面向医生的图形工作台**（`Apache-2.0`）彻底物理隔离：

- **零捆绑核心 · 首次弹窗知情下载**：Studio 桌面安装包**不包含任何 `AGPL-3.0-only` 代码或二进制**。首次打开若本机未安装 `clinical-os`，将弹出清晰的 **AGPL-3.0 协议提示窗**；用户确认同意后，通过系统原生 `curl` 拉取官方 [`Clinical-OS v1.2.0`](https://github.com/wangjirong670/Clinical-OS/releases/tag/v1.2.0) 预编译归档、核对官方 `.sha256` 校验和并解压落盘到 `~/.clinical-os/bin/` 自动启动（底部同时保留「选择本机已有文件」与「连接远程服务地址」入口）。
- **纯粹 HTTP/SSE 协议客户端（`LuoYin` 冻结 ABI）**：前端与桌面壳内零 Git 操作、零重复引文验真、零前端明文密钥落盘，一切真源来自 `clinical-os serve`（`>= v1.2.0`，全切 `/api/ledgers`、`/api/sources/mounts`、`/api/operator`、`/api/mcp/reload`、`x-luoyin-session-id` 与 `refs/notes/verify`）。

---

## 三条不可妥协的 UI 不变量

| UI 不变量 | Clinical-OS Studio 的硬性兑现 |
|---|---|
| **1. 纯协议客户端 & 双世界隔离** | 清晰隔离自由编辑草稿与不可篡改只读 `main` 正式病历；零临床必填表单墙；人类点击直连 `MainGate` 过账（0 LLM 参与）。 |
| **2. 诚实四态门禁 & Slot 2 策略守护** | 🔴 `FAIL`（HTTP `422`）物理锁死合入；🟡 `UNVERIFIED`（HTTP `428`）须人类显式勾选知情解锁；⚪ 纯临床记录（`0/0/0`）免打勾直通防黄灯疲劳；🟢 `PASS` 默认展开原文上下文防绿灯麻痹；临床策略门禁（HTTP `403 policy_denied`）强制要求红字冲正写明客观依据并约束标准 `X-Clinical-Encounter` 值；仓外附件恒定标注「仅作观察参考 · 非绿灯」。 |
| **3. 低阻力确认·留痕 & 不可抹除审计** | 支持按业务发生时间（`Occurred-At`）与确认过账时间（`Confirmed-At`）双轴时间线切换，`correction` 红字冲正永久删除线留痕并支持 `Corrects-Commit` 双向联动；支持按需调阅 `refs/notes/verify` 验真报告与折叠「审计凭证」（Commit SHA、Report SHA-256 与 Git Trailers）。 |

---

## 核心特性

- **极简素纸三栏工作台**：左（病例工作区、双主题品牌字标与会话管理）/ 中（无框流式诊疗对话、思考与工具轨迹平行折叠）/ 右（按需滑出的逐文件 Diff 审阅、时间线账本与真源档案室）；支持浅色素纸 / 暗夜阅读室 / 跟随系统、舒适与紧凑密度，以及浅雾蓝 / 暗鎏金自适应强调色。
- **多模型档案与思考强度调节**：支持持久化多供应商/多模型档案管理与底栏一键切换、编辑非激活档案时按 `profile_id` 免填明文 Key 探测模型、可选 `reasoning_effort` 粒子流动胶囊、上下文用量圆环与 `/compact`。
- **低阻力协作与体检**：文件/文件夹直接拖入上传、`@` 四命名空间与 `/` 技能补全、原生目录选择器挂载只读知识库、专科插件、MCP 状态与重载、`CLINICIAN.md` 编辑、`/doctor` 五组体检与冷启动配置引导。
- **极薄 Tauri 2 桌面壳**：非测试 Rust 代码严格控制在 `<= 420` 行（`npm run check:redlines` 自动守卫），零重型 HTTP/解压/Git 依赖，内置 Windows Job Object 防孤儿清理、原生文件/目录对话框与原生标题栏深浅色同步。

---

## 快速开始

### 方式一：直接下载桌面安装包（推荐）
1. 前往 **[Releases](https://github.com/wangjirong670/Clinical-OS-Studio/releases/latest)** 下载对应平台安装包（Windows `.msi` / `-setup.exe`，macOS Apple Silicon `.dmg`，Linux `.AppImage` / `.deb`）。
2. 安装后启动 **Clinical-OS Studio**：
   - 若本机尚未安装 `clinical-os`，阅读并同意 **AGPL-3.0 协议提示窗**即可自动下载校验 `Clinical-OS Core v1.2.0`；也可直接选择本机已有文件或输入远程服务地址。
3. **macOS 特别说明（实验性 · 未公证）**：当前 `aarch64` `.dmg` 由 GitHub Actions `macos-latest` 自动编译校验，尚未经过 Apple 公证。首次打开若被拦截，请运行：
   ```bash
   xattr -cr "/Applications/Clinical-OS Studio.app"
   ```
   或在「系统设置 → 隐私与安全性」中点击允许运行。

### 方式二：从源码运行（Web 或桌面开发模式）
**环境要求**：Node.js `>= 22`、[`clinical-os >= 1.0.0`](https://github.com/wangjirong670/Clinical-OS/releases/latest)（`LuoYin` 内核 ABI）、Rust 稳定版（桌面端构建，Linux 系统库见 [`.github/workflows/ci-release.yml`](.github/workflows/ci-release.yml)）。

```bash
npm install

# Web 开发模式（直连本地 clinical-os serve）
clinical-os --provider mock serve --port 3000
npm run dev

# 桌面开发模式（Tauri 2 自动托管 clinical-os serve --port 0）
npm run tauri:dev

# 构建平台完整安装包（NSIS / MSI / DMG / AppImage / DEB）
npm run tauri:build
```

---

## 验证与红线审查

```bash
npm run typecheck                               # TypeScript 严格类型检查
npm run check:redlines                          # 零硬编码色/品牌名、禁库、Rust <= 420 LOC 红线审查
npm test                                        # 147 项 Vitest 单测与 UI 不变量验收（15 套件）
cargo test --manifest-path src-tauri/Cargo.toml # 极薄桌面壳 Rust 单元测试
npm run build                                   # 前端生产构建
```

---

## 三层白标与部署策略定制（零改业务源码）

- **Layer 1 · 样式 Token（`src/styles/tokens.css`）**：所有色彩、留白、密度与浅雾蓝/暗鎏金强调色全面 Token 化，附带运行时 WCAG AA `>= 4.5:1` 对比度与三灯色相安全锁（`src/config/theme.ts`）。
- **Layer 2 · 声明式品牌与策略配置**：支持通过 `window.__CLINICAL_OS_BRANDING__`（应用名、浅/暗双主题 Logo、文案）与 `window.__CLINICAL_OS_POLICY__`（默认密度、快捷技能芯片、专科抽屉卡片及锁定模型/真源/MCP 配置项）零代码定制。
- **Layer 3 · 扩展槽位**：预留 `data-slot="sidebar-logo"`、`data-slot="composer-anchor"` 与右侧抽屉专科卡片槽位。

---

## 开源协议、署名义务与商标声明

Copyright (C) 2026 **wangjirong670**。

- **本仓库（Clinical-OS Studio）**：采用 **Apache License 2.0**（见 [`LICENSE`](LICENSE) 与 [`NOTICE`](NOTICE)）开源。允许基于内置三层白标底座二开定制，**所有二次分发或衍生作品必须依照 Apache-2.0 第 4(d) 条保留 [`NOTICE`](NOTICE) 中的原作者署名与协议隔离声明**。
- **核心运行时协议隔离**：独立下载、运行、修改或以网络服务部署 [`Clinical-OS`](https://github.com/wangjirong670/Clinical-OS) 核心二进制（`clinical-os`）均受 **`AGPL-3.0-only`**（或来自 `wangjirong670` 的商业授权）约束。
- **商业授权与企业白标合作**：如需核心运行时闭源商业双许可、企业部署支持或白标合作，请直接联系 [`wangjirong670@gmail.com`](mailto:wangjirong670@gmail.com)。
- **商标边界**：「Clinical-OS」与「Clinical-OS Studio」为 `wangjirong670` 的产品名称，Apache-2.0 不授予商标背书许可。
