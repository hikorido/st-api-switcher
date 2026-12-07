# API 快切 (ST API Switcher)

适用于 SillyTavern 和 TauriTavern 的 API 快捷切换扩展。

> **二改说明**：本项目基于 `@Milkyway` 的原版项目 [`idx425/st-api-switcher`](https://github.com/idx425/st-api-switcher) 进行二次开发，重构了整体 UI 交互，并新增了双色主题、Google Vertex AI 支持、批量选模等功能。

- **当前仓库**：`hikorido/st-api-switcher`
- **原版仓库**：[`idx425/st-api-switcher`](https://github.com/idx425/st-api-switcher)
- **当前版本**：v4.2.1

---

## 本版新增与改动

- **独立双色主题**：默认「冰川蓝」浅色主题，点击扩展抽屉顶部的日月图标可切换为「炭蓝」深色主题。所有相关界面会同步变色，刷新页面后也会记住你的选择。
- **更好用的快切列表**：插头抽屉和魔法棒浮层共享「全部 / 最近使用 / 收藏」筛选，以及单列 / 双列布局设置。点击插头图标可直接切到该站点的默认模型，展开站点后也能点选其他具体模型；模型名太长时，切到单列即可换行看全。
- **原位增删改**：点击顶栏「+ 新增」或卡片上的编辑按钮就能直接操作，不用跳来跳去。搜索栏固定在顶部，后台检查模型状态时也不会清掉你正在写的表单草稿。点击卡片上的「⋯」菜单可以快捷拉取模型、切换已保存模型、检查列表或删除站点。
- **支持 Google Vertex AI**：新增 Service Account 和 Express 两种认证方式，支持保存站点和模型切换。
- **批量勾选模型**：Custom 站点直接从接口拉取列表，Vertex AI 使用本地预设。已添加的模型会默认勾选，接口没返回但你手动填过的会标上「手动保留」；选中某个模型点「设默认」再确认，就会自动排到第一位。

---

## 安装与更新

1. 打开酒馆 → **扩展** → **安装扩展**
2. 粘贴本仓库地址：
   ```text
   [https://github.com/hikorido/st-api-switcher](https://github.com/hikorido/st-api-switcher)
