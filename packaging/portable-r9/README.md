# r9 便携运行入口源码

此目录保存 Windows 与麒麟 r9 共享的打包启动器、双场景调度器及包内运行入口。运行时目录、离线地图和应用成品见 [r9 Release](https://github.com/milesarden/intelligent-comm-planning/releases/tag/portable-x64-20261202-r9)。

- `launcher.py`、`unified_runtime.py` 位于压缩包根目录。麒麟的启动、停止及说明与两份 Python 文件同级。Windows 的对应文件在本目录的 `windows/` 中，打包时放到 Windows ZIP 根目录。
- `app/scripts/serve_delivery.py` 为便携包 HTTP 入口，丘陵和平原使用各自的应用目录。源码开发入口保留仓库原有的双场景服务方式。 两套应用都需要复制仓库 `scripts/delivery_static.py`，它提供静态资源 ETag 与覆盖缓存更新策略。
- `app/algorithm-service/app/frontend_integration.py` 保存丘陵包内的接口入口。平原包使用仓库根目录的 `algorithm-service/app/frontend_integration.py`，根据平原例程填充规划任务预设。
- 使用 `VITE_UNIFIED_TERRAIN=1` 构建内嵌页面。两平台的前后端应用载荷随各自独立的包清单校验。

更新与验收见 [r9 发布说明](../../docs/releases/20261202-r9.md)。
