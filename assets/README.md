# 美术资源替换说明

游戏会从 `assets/animals/` 读取小动物贴图：

- `assets/animals/chick/level-0.png/svg` 到 `level-7.png/svg`：黄色莱萌鸡合成链
- `assets/animals/fox/level-0.png/svg` 到 `level-7.png/svg`：红色么么狐合成链
- `assets/animals/hippo/level-0.png/svg` 到 `level-7.png/svg`：蓝色嘟嘟河马合成链
- `assets/animals/frog/level-0.png/svg` 到 `level-7.png/svg`：绿色爱逗蛙合成链

同一等级同时存在 PNG 和 SVG 时，游戏会优先加载 PNG；没有 PNG 时自动回退到 SVG。通常你只需要按同名规则放入 PNG，不需要改代码。

建议贴图：正方形透明背景，尺寸 256×256 或 512×512。

当前页面会同时加载 `src/asset-manifest.js` 中内嵌的一份素材数据，因此直接双击 `index.html` 打开也能显示已有小动物图片。替换或新增 PNG/SVG 后，如果仍需要双击 HTML 直接打开，请重新生成 `src/asset-manifest.js`；如果通过本地服务器访问，则会继续按文件路径读取资源。

## 导入/更新素材

替换或新增 PNG/SVG 后，在项目根目录运行：

```bash
python3 tools/import_animals.py
```

脚本会自动：

1. 备份当前 PNG 到 `assets/animals/_backup_import_时间戳/`
2. 按 PNG alpha 通道裁掉四周透明边缘
3. 重新生成 `src/asset-manifest.js`

如果只想重新生成网页内嵌资源、不裁图：

```bash
python3 tools/import_animals.py --no-crop
```
