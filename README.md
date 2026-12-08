# StarTide 电脑端

StarTide 的 Windows 桌面客户端（Electron + React + TypeScript）。可接入自己的模型 API，支持文件读取、联网搜索、自动调试、与手机端互通等功能。

手机端仓库：[startide-android](https://github.com/Abmibition/startide-android)

## 开发

需要 Node.js 20 以上。

```bash
npm ci
npm run dev          # 浏览器预览界面
npm run desktop      # 以 Electron 运行
npm test             # 前端测试
npm run test:desktop # 主进程测试
npm run desktop:build
```

正式安装包和自动更新清单由维护者用自己的私钥签名。自己编译的版本可以正常使用，但不会通过官方渠道自动更新。

## 许可证

本项目以 [GPL-3.0](LICENSE) 发布。第三方组件的许可证见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) 和 `licenses/` 目录。
