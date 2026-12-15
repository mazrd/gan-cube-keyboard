# 📂 xlsx/ — 表格收放目录

魔方系统所有 .xlsx 都放这里, 便于维护 (目录可改: `config.json` 的 `xlsxDir`)。

| 用途 | 说明 |
|---|---|
| 📤 导出 | 文件树里选中 📂 文件块 → 手势 `U U' U U'` → 落盘到本目录 `<名>-<时间戳>.xlsx` |
| 📥 导入 | `./导入XLSX.sh 文件名.xlsx` 或 ⚙功能 › 📥 导入XLSX — **裸文件名会先在本目录里找** |

```bash
./导入XLSX.sh 我的表格.xlsx              # 从本目录导入
./导入XLSX.sh /任意/路径/表.xlsx 我的分组  # 指定路径 + 分组
curl -OJ 'http://localhost:8765/api/file/download?f=xlsx/xxx.xlsx'   # 下载
```
