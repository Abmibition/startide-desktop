const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const {isBuildConfig, configDigest, changedConfig, firmwareDangers} = require('../../desktop/hw/firmware-guard.cjs');
const {dangerOf, readOnlyCommand, outsideCommand, elevation} = require('../../desktop/hw/policy.cjs');

async function project(t, files) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'startide-fw-'));
  t.after(() => fs.rm(root, {recursive: true, force: true}));
  for (const [name, text] of Object.entries(files)) {
    await fs.mkdir(path.dirname(path.join(root, name)), {recursive: true});
    await fs.writeFile(path.join(root, name), text);
  }
  return root;
}

test('认出构建和烧录配置文件，普通源码不算', () => {
  for (const f of ['platformio.ini', 'sdkconfig', 'sdkconfig.defaults', 'partitions.csv', 'CMakeLists.txt', 'Makefile', 'board/openocd.cfg', 'flash.jlink', 'STM32F103C8Tx_FLASH.ld', 'MDK-ARM/oled.uvprojx', 'oled.ioc', '.cargo/config.toml', 'memory.x'])
    assert.ok(isBuildConfig(f), f);
  for (const f of ['src/main.c', 'config.h', 'README.md', 'data.csv']) assert.ok(!isBuildConfig(f), f);
});

test('配置指纹：新增、删除、改动都能看出来，构建产物目录不算', async (t) => {
  const root = await project(t, {'platformio.ini': '[env:x]\n', 'src/main.c': 'int main(){}', '.pio/build/x/sdkconfig': 'junk'});
  const before = await configDigest(root);
  assert.deepEqual(Object.keys(before), ['platformio.ini']);
  await fs.writeFile(path.join(root, 'src/main.c'), 'int main(){return 1;}');
  assert.deepEqual(changedConfig(before, await configDigest(root)), []);
  await fs.writeFile(path.join(root, 'platformio.ini'), '[env:x]\nupload_flags = -v\n');
  await fs.writeFile(path.join(root, 'openocd.cfg'), 'source [find interface/stlink.cfg]\n');
  assert.deepEqual(changedConfig(before, await configDigest(root)), ['openocd.cfg', 'platformio.ini']);
});

test('扫出用户源码和配置里的锁芯片写法，厂商库自带的实现不报', async (t) => {
  const clean = await project(t, {'src/main.c': '#include "main.h"\nint main(){HAL_Init();}', 'Drivers/STM32F1xx_HAL_Driver/Src/stm32f1xx_hal_flash_ex.c': 'HAL_StatusTypeDef HAL_FLASHEx_OBProgram(FLASH_OBProgramInitTypeDef *p){}\n#define OB_RDP_LEVEL_1 0x00',
    'Core/Src/stm32f1xx_hal_flash_ex.c': 'HAL_FLASHEx_OBProgram(&ob);', 'platformio.ini': '[env:x]\nupload_flags = -c port=SWD\n', 'sdkconfig': 'CONFIG_SECURE_BOOT=n\n# CONFIG_SECURE_FLASH_ENC_ENABLED is not set\n'});
  assert.deepEqual(await firmwareDangers(clean), []);
  const cases = {
    'src/protect.c': ['int x;\nvoid lock(void){ ob.RDPLevel = OB_RDP_LEVEL_2; HAL_FLASHEx_OBProgram(&ob); }', 'STM32 读保护'],
    'main/app.c': ['esp_efuse_write_field_bit(ESP_EFUSE_DIS_USB_JTAG);', 'eFuse'],
    'sdkconfig': ['CONFIG_SECURE_FLASH_ENC_ENABLED=y\n', 'flash 加密'],
    'platformio.ini': ['[env:x]\nupload_flags = -ob RDP=0xBB\n', '写保护'],
    'openocd.cfg': ['init\nstm32f1x lock 0\n', '写保护'],
    'src/fuses.c': ['FUSES = { .low = 0xE2 };', 'AVR'],
  };
  for (const [file, [text, what]] of Object.entries(cases)) {
    const root = await project(t, {[file]: text});
    const hits = await firmwareDangers(root);
    assert.equal(hits.length > 0, true, file);
    assert.match(hits[0].what, new RegExp(what), file);
    assert.equal(hits[0].file, file);
  }
  // RDP=0xAA 是不加保护的级别 0，不报
  assert.deepEqual(await firmwareDangers(await project(t, {'platformio.ini': 'upload_flags = RDP=0xAA'})), []);
});

test('危险参数补齐长参数和其他烧录工具，全自动只放行只读查看命令', () => {
  for (const cmd of ['STM32_Programmer_CLI -c port=SWD --erase all', 'STM32_Programmer_CLI --optionbytes nBOOT0=0', 'idf.py efuse-burn --do-not-confirm X', 'nrfjprog --rbp ALL'])
    assert.ok(dangerOf(cmd), cmd);
  assert.equal(dangerOf('STM32_Programmer_CLI -c port=SWD -w fw.hex -v -rst'), '');
  for (const cmd of ['echo hello', 'git diff', 'cat src/main.c', 'grep -n KP src/pid.c', 'Get-Content config.h', 'arm-none-eabi-size build/fw.elf']) assert.ok(readOnlyCommand(cmd), cmd);
  for (const cmd of ['python tools/x.py', '& ("STM32_Programmer"+"_CLI") -ob RDP=0xBB', 'pio run -t upload', 'git diff --output=x', 'find . -delete', 'ls | rm x', 'rg --pre sh x', 'cat a > b', 'echo $env:PATH'])
    assert.ok(!readOnlyCommand(cmd), cmd);
  for (const cmd of ['cd ..; ls', 'cat ${env:USERPROFILE}/x', 'ls $HOME/x']) assert.ok(outsideCommand(cmd, '/w'), cmd);
  assert.ok(elevation.test('Start-Process x -Verb:RunAs'));
});
