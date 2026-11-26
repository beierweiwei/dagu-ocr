// 把插件的构建产物安装到本机 ZTools：复制到插件目录，并更新已安装的同名 ASAR 包。
// 用法：node scripts/install-to-ztools.mjs [插件目录 ...]    不传时安装 plugin 与 transfer。
// 注意：ZTools 运行期间替换它的插件包，会让正在运行的 ZTools 按旧目录索引读新文件，插件在重启前不可用。
//       脚本发现 ZTools 在运行时会明确提示，装完要马上重启它。
import { execFileSync } from 'node:child_process'
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createPackage, extractFile } from '@electron/asar'

const root = fileURLToPath(new URL('..', import.meta.url))
const pluginDirs = process.argv.length > 2 ? process.argv.slice(2) : ['plugin', 'transfer']
const pluginsRoot = process.env.ZTOOLS_PLUGINS_DIR || path.join(os.homedir(), '.ztools', 'plugins')

// 返回正在运行的 ZTools 的进程号说明；没在运行或查不到时返回空字符串。
function runningZTools() {
  try {
    if (process.platform === 'win32') {
      const output = execFileSync('tasklist', ['/FI', 'IMAGENAME eq ZTools.exe', '/FO', 'CSV', '/NH'], { encoding: 'utf8', windowsHide: true })
      const pids = [...output.matchAll(/^"ZTools\.exe","(\d+)"/gim)].map((match) => Number(match[1]))
      return pids.length ? `进程号 ${pids.join('、')}` : ''
    }
    const pids = execFileSync('pgrep', ['-x', 'ZTools'], { encoding: 'utf8' }).trim().split(/\s+/).filter(Boolean)
    return pids.length ? `进程号 ${pids.join('、')}` : ''
  } catch {
    return ''
  }
}

function installedAsarPath(pluginName) {
  if (!existsSync(pluginsRoot)) return null

  const candidates = readdirSync(pluginsRoot)
    .filter((name) => name.endsWith('.asar'))
    .map((name) => {
      const filePath = path.join(pluginsRoot, name)
      try {
        const metadata = JSON.parse(extractFile(filePath, 'plugin.json').toString('utf8'))
        return { filePath, name, metadata, mtime: statSync(filePath).mtimeMs }
      } catch {
        return null
      }
    })
    .filter((candidate) => candidate?.metadata?.name === pluginName)
    .sort((a, b) => b.mtime - a.mtime)

  return candidates[0]?.filePath || null
}

let replacedPackageCount = 0

for (const pluginDir of pluginDirs) {
  const sourceRoot = path.join(root, pluginDir)
  const distDir = path.join(sourceRoot, 'dist')
  const pluginJson = JSON.parse(readFileSync(path.join(sourceRoot, 'plugin.json'), 'utf-8'))

  if (!existsSync(path.join(distDir, 'plugin.json'))) {
    console.error(`未找到 ${pluginDir}/dist/plugin.json，请先执行 npm run build`)
    process.exit(1)
  }

  const targetDir = path.join(pluginsRoot, pluginJson.name)
  console.log(`安装 ${pluginJson.title} v${pluginJson.version}`)
  console.log(`  源: ${distDir}`)
  console.log(`  目标: ${targetDir}`)

  mkdirSync(pluginsRoot, { recursive: true })
  rmSync(targetDir, { recursive: true, force: true })
  cpSync(distDir, targetDir, { recursive: true })
  console.log(`✓ 已安装到 ${targetDir}`)

  const activeAsar = installedAsarPath(pluginJson.name)
  if (activeAsar) {
    const temporaryAsar = path.join(os.tmpdir(), `${pluginJson.name}-install-${Date.now()}.asar`)
    await createPackage(distDir, temporaryAsar)
    try {
      copyFileSync(temporaryAsar, activeAsar)
      replacedPackageCount += 1
      console.log(`✓ 已更新 ZTools 实际加载的插件包: ${activeAsar}`)
    } finally {
      rmSync(temporaryAsar, { force: true })
    }
  } else {
    console.log('未发现已安装的同名 ASAR，仅保留目录安装')
  }
}

const running = replacedPackageCount > 0 ? runningZTools() : ''
if (running) {
  console.warn('')
  console.warn(`⚠ ZTools 正在运行（${running}），而它的插件包刚刚被原地替换。`)
  console.warn('  重启之前，ZTools 会按旧的目录索引去读新文件，刚安装的插件会不可用')
  console.warn('  （日志里会出现「读取 plugin.json 失败 … is not valid JSON」）。')
  console.warn('  请现在重启 ZTools：退出托盘里的 ZTools，再重新打开。')
} else {
  console.log('提示：重启 ZTools 客户端后生效。')
}
