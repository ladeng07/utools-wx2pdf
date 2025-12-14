# uTools 插件：微信文章转 PDF 云盘

这是一个 uTools 插件，使用“模板插件”模式。
功能：在 uTools 中输入微信公众号链接，自动转为 PDF 并上传到云盘。

## 目录结构

- `plugin.json`: 插件配置文件
- `preload.js`: 插件主逻辑（Node.js 环境），负责 UI 交互与 PDF 转换、上传

## 使用方法

1. 将本文件夹放入 uTools 插件目录（或在开发者工具中加载）。
2. 在 uTools 中输入关键词 `wx2py` 或 `微信转 PDF` 进入插件。
3. 在输入框中粘贴微信公众号链接。
4. 列表会显示“转为 PDF 并上传”，按回车执行。
5. 执行结果会通过系统通知显示。


```

## 依赖安装

本插件依赖 Python 3 和以下库：

```bash
pip install requests pyyaml playwright
playwright install chromium
```

## 配置说明

在使用前，请打开插件目录下的 `config.yml` 文件，填入你的 OpenList 账号信息：

```yaml
openlist:
  base_url: "https://fox.oplist.org"
  username: "your_username"
  password: "your_password"
```

## 目录结构

- `plugin.json`: 插件配置文件
- `preload.js`: 插件主逻辑
- `handler.py`: 主 Python 脚本（负责调用转换和上传）
- `local_pdf_converter.py`: PDF 转换工具库
- `config.yml`: 配置文件

