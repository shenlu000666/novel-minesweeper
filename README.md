# Novel Minesweeper（中文网文自动化扫雷、精校排版与去毒化 AI 工作区）

一个面向中文网文（含同人/多女主/后宫向）的 **AI Agent 自动化扫雷、TXT 精校排版与受控去毒化工作区**。

仓库本身只包含**协议规范、判定规则库、精校经验库、Agent Skill 与零依赖辅助脚本**（不含任何小说正文）。将本仓库克隆到本地并用支持工作区指令的 AI 助手（如 Antigravity、Claude Code、Gemini CLI、Cursor 等）打开，即可直接获得完整工作能力。

---

## 核心能力

1. **双工作流严格隔离**
   - **第一工作流（标准扫雷 + 自动精校排版）**：收到“对《书名》扫雷 / 排雷 / 扫毒”指令后自动触发。完成原稿备份、剥离盗版行内乱码水印与群号广告、统一 `UTF-8 with BOM` 与双全角缩进、分章建索、全书初筛、三层重要女角全景盘点与整章精读，交付精校版 TXT 与 Markdown/Word 扫雷报告后立即停止，绝不擅自改剧情。
   - **第二工作流（去毒化精修）**：仅在用户主动下达修改指令后触发。严格遵循“先出方案 → 用户批准 → 基于精校底稿定点改写与跨章残留清理 → 二次复检 → 归档至 `04_去毒化小说归档`”。
2. **高召回扫毒规则库（V6.0）**
   - 强调常识统领与整章语境判断，拒绝机械套词表。
   - 广收“已确认女主 / 重要待收候补 / 漏女弃收预警”三层女性角色，初恋、处女、初吻分开按原句核验，无字面直写时如实标注，拒绝强凑证据。
3. **零依赖本地引擎 + 防幻觉门禁**
   - 内置 `auto_scan.js`、`clean_novel.js`、`novel_text.js`、`workflow_review.js`，无需 `npm install`。
   - 校验稿件哈希、物理行号、引用原句与报告模板占位符，阻止错引、漏检和越权改稿。
4. **多 AI 入口开箱即用**
   - 根目录已配置 `AGENTS.md`、`CLAUDE.md`、`GEMINI.md` 及 `.agents/skills/novel-minesweeper/SKILL.md`，主流 AI 编程/办公助手打开目录即可自动加载。

---

## 环境要求

- **Node.js**：推荐 v18 及以上（用于运行 `02_自动扫雷辅助工具/` 下的全部脚本）
- **PowerShell**（Windows）：用于调用 `md_to_docx.ps1` 将 Markdown 报告自动转换为原生表格 `.docx`（若在非 Windows 环境运行，核心扫雷与精校脚本同样可用）

---

## 快速开始

1. **克隆仓库**
   ```bash
   git clone https://github.com/shenlu000666/novel-minesweeper.git
   cd novel-minesweeper
   ```
2. **用 AI 助手打开本目录**
   - 将待扫雷的 `.txt` 小说放入 `00_待扫雷小说放入区/`（或直接提供本地 `.txt` 完整路径）。
   - 向 AI 助手发送指令，例如：
     - `对《某某小说》扫雷`
     - `对 D:\path\to\小说.txt 进行扫雷`
3. **如需去毒化修改**
   - 在阅读完生成的扫雷报告后，主动发送修改需求，例如：
     - `给这本书规划去毒方案`
     - `把第 2 个毒点改掉`
4. **运行自检测试**
   ```bash
   node --test ./02_自动扫雷辅助工具/workflow.test.js
   ```

---

## 目录结构

```text
novel-minesweeper/
├── AGENTS.md                                     # 双工作流最高总控协议
├── CLAUDE.md / GEMINI.md                         # 跨 AI 助手兼容入口
├── .agents/skills/novel-minesweeper/SKILL.md     # Agent Skill 定义
├── 00_待扫雷小说放入区/                           # 放入待扫雷的本地 TXT（已被 .gitignore 忽略）
├── 01_扫雷规则库/
│   ├── 中文网文_AI高召回扫毒规则库_V6.0_终极融合版.md
│   └── 月漪及网文TXT精校排版实战经验库.md
├── 02_自动扫雷辅助工具/
│   ├── auto_scan.js                              # 核心引擎：建档、分章、女角反查、初筛、验收归档
│   ├── clean_novel.js                            # 精校引擎：去水印、去广告、统一编码与缩进
│   ├── novel_text.js                             # 文本编码、行号与分章索引模块
│   ├── workflow_review.js                        # 审读核验、去毒方案与报告验收门禁
│   ├── workflow.test.js                          # 自动化单元测试
│   └── md_to_docx.ps1                            # Markdown 转 Word (.docx) 脚本
├── 03_已扫雷小说归档/                             # 扫雷完成归档区（已被 .gitignore 忽略）
└── 04_去毒化小说归档/                             # 去毒修改归档区（已被 .gitignore 忽略）
```

---

## 版权与免责声明

- 本仓库**仅提供自动化文本处理脚本、扫雷判定规范与 AI 工作流配置，不包含任何受版权保护的小说文本或第三方作品**。
- `.gitignore` 已默认屏蔽所有小说目录与 `.txt`/`.docx` 文件，请使用者切勿将受版权保护的小说正文提交至公开代码仓库。
- 本项目采用 [MIT License](./LICENSE) 开源。
