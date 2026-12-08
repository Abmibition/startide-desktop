// 烧录前的「会不会把芯片锁死」检查（安全审查 #1）。
// 只看烧录命令字符串不够：模型可以不碰已确认的 flash 命令，改它读取的配置（platformio.ini 的 upload_flags、
// sdkconfig 打开 flash 加密、openocd 脚本里的 lock），或者在固件源码里直接调选项字节 / eFuse 接口，
// 首次上电就不可恢复。这里做三件事：
//   1. 认出哪些文件属于「构建和烧录配置」——全自动不许改，验证时记指纹，变了就停下问人；
//   2. 算这些文件的指纹；
//   3. 扫用户自己的源码和配置里的锁芯片写法（厂商库目录不扫，否则 HAL 自带的定义次次误报）。
// 误报的代价是暂停问人或半自动多弹一次确认，漏报的代价是坏一块板，所以宁可多报。
const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const {policyPath} = require('./policy-paths.cjs');

// 构建、烧录、调试器和分区相关的配置文件
const BUILD_CONFIG = /(?:^|\/)(?:platformio\.ini|sdkconfig(?:\.[^/]+)?|Kconfig(?:\.projbuild)?|partitions?[^/]*\.csv|CMakeLists\.txt|Makefile|GNUmakefile|[^/]*\.(?:mk|cmake|cfg|jlink|jflash|ld|lds|icf|sct|uvprojx|uvoptx|uvproj|ioc|ewp|cproject|launch)|boards?\.txt|platform\.txt|arduino-cli\.ya?ml|idf_component\.yml|Cargo\.toml|Embed\.toml|\.cargo\/config(?:\.toml)?|memory\.x)$/i;
function isBuildConfig(relative) {
  const file=policyPath(relative);
  return file===null || BUILD_CONFIG.test(file);
}

// 不扫的目录：版本库、构建产物、依赖和厂商库
const SKIP_DIRS = new Set(['.git', '.startide', '.codex', 'node_modules', '.pio', '.vscode', 'dist', 'build', 'target', 'out', 'Debug', 'Release', 'Objects', 'Listings', 'DebugConfig', 'RTE',
  'vendor', '.venv', '__pycache__', 'Drivers', 'CMSIS', 'Middlewares', 'managed_components', 'third_party', 'ThirdParty', 'libdeps', '.espressif']);
// 厂商库自带的选项字节 / eFuse 实现，项目里拷了一份也不算用户的写法
const VENDOR_FILE = /(?:^|[\\/])(?:stm32\w*_(?:hal|ll)_\w+\.[ch]|esp_efuse\w*\.[ch]|nrf\w*_(?:nvmc|uicr)\w*\.[ch]|system_\w+\.[ch]|startup_\w+\.[sS])$/i;
const SOURCE = /\.(?:c|h|cc|cpp|cxx|hpp|hh|ino|pde|s|S|asm|rs)$/i;
const LIMITS = {files: 4000, bytesPerFile: 2 * 1024 * 1024, totalBytes: 40 * 1024 * 1024};

const SOURCE_RULES = [
  {re: /\bOB_RDP_LEVEL_[12]\b/, what: 'STM32 读保护（RDP 级别 1/2，级别 2 永久锁死）'},
  {re: /\b(?:HAL_FLASHEx_OBProgram|HAL_FLASH_OB_Launch|FLASH_OB_RDPConfig|FLASH_OB_Launch|FLASH_OB_WRPConfig|FLASH_OB_EnableWRP|FLASH_OB_UserConfig)\s*\(/, what: '改 STM32 选项字节'},
  {re: /\bFLASH->OPTKEYR\b|\bFLASH_OPTKEY[12]\b/, what: '直接解锁 STM32 选项字节'},
  {re: /\besp_efuse_(?:write\w*|burn\w*|set_\w+|batch_write_commit)\s*\(/, what: 'ESP32 写 eFuse（不可恢复）'},
  {re: /\besp_(?:flash_encryption_enable\w*|secure_boot_\w*(?:enable|permanently)\w*)\s*\(/, what: 'ESP32 开启 flash 加密或安全启动（会烧 eFuse）'},
  {re: /\bNRF_UICR->APPROTECT\b|\bUICR_APPROTECT_PALL_Enabled\b/, what: 'nRF 读保护（APPROTECT）'},
  {re: /\b(?:LOCKBITS|FUSES)\s*(?:=|\{)|\bsection\s*\(\s*"\.(?:fuse|lock)"/, what: 'AVR 熔丝或锁定位'},
];
const SDKCONFIG_RULE = {re: /^\s*CONFIG_(?:SECURE_BOOT\w*|SECURE_FLASH_ENC\w*|SECURE_FLASH_ENCRYPTION_MODE_RELEASE|EFUSE_\w*BURN\w*)\s*=\s*y\b/m, what: 'ESP-IDF 安全启动或 flash 加密（首次上电会烧 eFuse）'};
// 构建/烧录配置里出现的锁芯片参数（platformio.ini 的 upload_flags、openocd 脚本、jlink 脚本、Makefile 里的烧录目标等）
const CONFIG_RULE = {re: /(?:^|[\s"'=,])-ob(?=[\s=]|$)|--optionbytes\b|\bRDP\s*=\s*(?!0x?AA\b|0\b)\w+|\bburn[-_](?:efuse|key|bit)\b|\befuse[-_](?:burn|write)\w*|\bstm32\w*\s+(?:lock|option_write|options_write)\b|\bflash\s+protect\b|--rbp\b|\block:w|\b[elh]?fuse\w*:w\b|\bset_security\b|\bSecureBoot\b/i, what: '构建或烧录配置里带写保护、熔丝或 eFuse 参数'};

async function walk(root, visit) {
  const pending = [''];
  let files = 0, total = 0;
  while (pending.length) {
    const folder = pending.pop();
    let entries;
    try { entries = await fs.readdir(path.join(root, folder), {withFileTypes: true}); } catch { continue; }
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      const relative = path.join(folder, entry.name);
      if (entry.isDirectory()) { if (!SKIP_DIRS.has(entry.name)) pending.push(relative); continue; }
      if (!entry.isFile() || ++files > LIMITS.files) continue;
      const stat = await fs.stat(path.join(root, relative)).catch(() => null);
      if (!stat || stat.size > LIMITS.bytesPerFile || (total += stat.size) > LIMITS.totalBytes) continue;
      await visit(relative.split(path.sep).join('/'));
    }
  }
}

/** 构建和烧录配置文件的指纹：{相对路径: sha256}。验证通过时记下，全自动烧录前比对。 */
async function configDigest(root) {
  const out = {};
  await walk(root, async (relative) => {
    if (!isBuildConfig(relative)) return;
    out[relative] = crypto.createHash('sha256').update(await fs.readFile(path.join(root, relative))).digest('hex');
  });
  return Object.fromEntries(Object.entries(out).sort(([a], [b]) => a.localeCompare(b)));
}
/** 和验证时相比变了的配置文件（新增、删除、改动），没变返回空数组 */
function changedConfig(before = {}, after = {}) {
  return [...new Set([...Object.keys(before), ...Object.keys(after)])].filter((file) => before[file] !== after[file]).sort();
}

/** 用户源码和配置里的锁芯片写法：[{file, line, what}]，最多报 20 处 */
async function firmwareDangers(root) {
  const hits = [];
  await walk(root, async (relative) => {
    if (hits.length >= 20 || VENDOR_FILE.test(relative)) return;
    const sdk = /(?:^|\/)sdkconfig(?:\.[^/]+)?$/i.test(policyPath(relative));
    const rules = SOURCE.test(relative) ? SOURCE_RULES : sdk ? [SDKCONFIG_RULE] : isBuildConfig(relative) ? [CONFIG_RULE] : null;
    if (!rules) return;
    const text = await fs.readFile(path.join(root, relative), 'utf8').catch(() => '');
    if (text.includes('\0')) return;
    const lines = text.split(/\r?\n/);
    for (const rule of rules) {
      const line = sdk ? lines.findIndex((l) => rule.re.test(l + '\n')) : lines.findIndex((l) => rule.re.test(l));
      if (line >= 0) hits.push({file: relative, line: line + 1, what: rule.what});
    }
  });
  return hits;
}
const describeDangers = (hits) => hits.slice(0, 3).map((h) => h.file + ':' + h.line + ' ' + h.what).join('；') + (hits.length > 3 ? ' 等 ' + hits.length + ' 处' : '');

module.exports = {isBuildConfig, configDigest, changedConfig, firmwareDangers, describeDangers};
