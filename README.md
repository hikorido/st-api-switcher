# API 快切 (ST API Switcher)

面向 SillyTavern 和 TauriTavern 的 API 快切扩展。

- 当前仓库：[hikorido/st-api-switcher](https://github.com/hikorido/st-api-switcher)
- 上游仓库：[idx425/st-api-switcher](https://github.com/idx425/st-api-switcher)
- 扩展版本：**v4.2.1**

## 本仓库的功能更新

- **独立双色主题**：默认浅色冰川蓝，在扩展抽屉顶部点日月按钮可切换深色炭蓝。四处界面随即同步，刷新后保留所选主题。
- **滚动快切列表**：插头与魔法棒共用「全部 / 最近使用 / 收藏」筛选和单列／双列偏好。展开站点可点选具体模型。切到单列可换行查看完整模型 ID，插头按钮可直接切到站点的默认模型。
- **原位新增与编辑**：点顶栏「+ 新增」或卡片上的编辑按钮。搜索栏固定在滚动区之外，后台模型检查会保留已展开的表单和草稿。卡片的「⋯」菜单可拉取模型、切换已保存模型、检查列表或删除站点。
- **Google Vertex AI**：新增 Service Account 和 Express 两种认证模式，支持保存站点并切换模型。
- **批量选模**：Custom 站点从接口拉取，Vertex AI 使用本地预设。已有模型初始勾选，接口未返回的模型会标记「手动保留」。选择「设默认」后点「确认」即可将该模型排到首位。

## 安装

1. 打开酒馆 → **扩展** → **安装扩展**
2. 粘贴仓库地址：

```text
https://github.com/hikorido/st-api-switcher
```

3. 安装后刷新页面；在扩展列表里确认 **API 快切** 已启用

已安装用户：扩展面板顶部点 **检查更新**，或删除后用同一链接重装（站点配置一般在本机设置里，不会因重装清空）。

## 使用

1. 在扩展设置展开 **API 快切**，点 **+ 新增** 或站点卡片上的编辑按钮。Vertex AI 的 Service Account 模式复用酒馆中已保存的 JSON 凭证，Express 模式使用站点的 API Key。
2. 在表单点 **获取模型** 或 **选择模型**，勾选模型并设定默认。确认后会回填表单，再点 **保存** 即可。也可以从站点卡片点 **⋯ → 拉取勾选模型**，确认后直接保存。
3. 在插头抽屉或魔法棒浮层中滚动浏览站点。点插头按钮切换默认模型，或展开站点后点选具体模型。模型名称较长时，切换到单列可查看完整 ID。「定位当前站点」会清除挡住目标的搜索或筛选，再在列表内滚动到目标。

## 回归测试

在仓库根目录运行：

```sh
npm ci --prefix tests
cd tests
npx playwright install chromium --only-shell
npm test
```

测试用 Chromium 模拟手机、平板和桌面，连接与密钥接口由固定的 TT 测试数据模拟。完整矩阵覆盖四种视口和三种宿主配色。可从仓库根目录用 `AQS_SCENARIO=narrowCards npm test --prefix tests` 单跑窄屏测试，或使用 `cardMenu`、`largeLists` 检查菜单及长列表。

## License

MIT
