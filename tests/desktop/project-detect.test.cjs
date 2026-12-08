const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const {detect,recommendObserve} = require('../../desktop/hw/project.cjs');

// 真机反馈：把装着 RT-Thread Studio 整套 SDK 和几个工程的大文件夹选成工作区，检测一直转圈，然后列出几百个 README
const deps = {workspaces: {resolve: async (root, relative) => path.join(root, relative)}};
async function folder(t, files) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'startide-detect-'));
  t.after(() => fs.rm(root, {recursive: true, force: true}));
  for (const [name, text] of Object.entries(files)) {
    await fs.mkdir(path.dirname(path.join(root, name)), {recursive: true});
    await fs.writeFile(path.join(root, name), text);
  }
  return {path: root};
}

test('文件夹里有好几个工程：不猜，列出工程请人换成具体文件夹', async (t) => {
  const w = await folder(t, {'飞控/Controler/AT32F435.uvprojx': '<Device>AT32F435</Device>', '飞控/Remoter/CH582M.uvprojx': '<Device>CH582M</Device>', '星火1号/rtconfig.h': '', 'README.md': '说明'});
  const r = await detect(deps, w);
  assert.equal(r.found, false);
  assert.equal(r.notes.length, 1);
  assert.match(r.notes[0], /有 3 个工程[\s\S]*换成要调试的那个工程文件夹/);
  assert.match(r.notes[0], /星火1号/); assert.match(r.notes[0], /飞控[\\/]Controler/);
});

test('文件夹太大时扫到上限就停，很快给出提示', async (t) => {
  const files = {};
  for (let i = 0; i < 4100; i++) files['sdk/pkg' + (i % 50) + '/f' + i + '.c'] = '';
  const w = await folder(t, files);
  const began = Date.now(), r = await detect(deps, w);
  assert.ok(Date.now() - began < 15000);
  assert.equal(r.found, false);
  assert.match(r.notes[0], /文件夹太大/);
  const open=t.mock.method(fs,'open');
  assert.deepEqual((await recommendObserve(w,'检查灯效',{kind:'板子'})).methods,['video','confirm']);
  assert.equal(open.mock.callCount(),0);
});

test('编辑目标时观察建议最多读取四百个相关文件',async t=>{
  const files={'first.txt':'说明'};
  for (let i=0;i<405;i++) files['source'+i+'.c']='';
  const w=await folder(t,files),open=t.mock.method(fs,'open');
  assert.deepEqual((await recommendObserve(w,'核对读数',{})).methods,['confirm']);
  assert.equal(open.mock.callCount(),400);
});

test('单个工程：README 只取根目录和下一层，最多 3 个，不再列一长串', async (t) => {
  const files = {'oled.uvprojx': '<Device>STM32F103C8</Device><OutputName>oled</OutputName>', 'README.md': '# 目标', 'docs/README.md': '', 'main.c': 'int main(){}'};
  for (let i = 0; i < 30; i++) files['lib/m' + i + '/sub/README.md'] = '';
  const r = await detect(deps, await folder(t, files));
  assert.equal(r.found, true);
  const hint = r.notes.find((n) => /成功标准/.test(n));
  assert.ok(hint);
  assert.equal(hint.split('、').length, 2);
  assert.doesNotMatch(hint, /lib/);
});

test('ARM 的 Keil 工程里碰巧出现 C51、STC 字样也不当成 51；MCS-51 工具链才算，深处 README 的「按住 BOOT」不算人工步骤', async (t) => {
  const arm = await detect(deps, await folder(t, {'fc.uvprojx': '<ToolsetName>ARM-ADS</ToolsetName><Device>AT32F435RGT7</Device><Comment>兼容 C51 风格的 STC 说明</Comment>', 'lib/sdk/README.md': '烧录时按住 BOOT 键'}));
  assert.equal(arm.config.kind, 'Keil MDK');
  assert.deepEqual(arm.config.humanSteps, []);
  const c51 = await detect(deps, await folder(t, {'led.uvproj': '<ToolsetName>MCS-51</ToolsetName><Device>STC89C52RC</Device>'}));
  assert.equal(c51.config.kind, 'Keil C51');
  const boot = await detect(deps, await folder(t, {'esp.ino': 'void setup(){Serial.begin(115200);}', 'README.md': '上传时按住 BOOT 键'}));
  assert.ok(boot.config.humanSteps.some((s) => /BOOT/.test(s)));
});

test('读 Keil 在注册表里的安装位置', () => {
  const {parseReg} = require('../../desktop/hw/toolpaths.cjs');
  const out = 'HKEY_LOCAL_MACHINE\\SOFTWARE\\WOW6432Node\\Keil\\Products\\MDK\r\n    Path    REG_SZ    D:\\Keil_v5\\ARM\r\n\r\nHKEY_LOCAL_MACHINE\\SOFTWARE\\WOW6432Node\\Keil\\Products\\C51\r\n    Path    REG_SZ    D:\\Keil_v5\\C51\r\n';
  assert.deepEqual(parseReg(out), ['D:\\Keil_v5\\ARM', 'D:\\Keil_v5\\C51']);
});

test('接了好几个串口又没选：挨个听，告诉人哪个在出数据', async () => {
  const {envCheck} = require('../../desktop/hw/environment.cjs');
  const scan = async () => ({ports: [{path: 'COM3', label: 'COM3'}, {path: 'COM4', label: 'COM4'}], devices: []});
  const probe = async (port) => { if (port !== 'COM4') throw new Error('没数据'); };
  const {items} = await envCheck({}, {path: os.tmpdir()}, {build: '', flash: '', serial: {baud: 115200}}, {scan, probe});
  const serial = items.find((i) => i.key === 'serial');
  assert.equal(serial.ok, false);
  assert.match(serial.detail, /COM4 在 115200 波特率下收到了数据，请在「查看 \/ 修改配置」里选它/);
  const quiet = (await envCheck({}, {path: os.tmpdir()}, {build: '', flash: '', serial: {baud: 9600}}, {scan, probe: async () => { throw new Error('x'); }})).items.find((i) => i.key === 'serial');
  assert.match(quiet.detail, /COM3、COM4 在 9600 波特率下都没收到数据/);
});

test('SWD 工具链不采用 README 里的串口 BOOT 步骤，UART 下载和人已确认的步骤保留',async t=>{
  const {swdFlash}=require('../../desktop/hw/project.cjs');
  for (const flash of ['STM32_Programmer_CLI.exe -c port=SWD -w board.hex','st-flash write fw.bin 0x08000000','JLinkExe -CommanderScript load.jlink',
    'openocd -f interface/stlink.cfg -c "program x.elf"','openocd -f interface/cmsis-dap.cfg','pyocd flash app.hex']) assert.ok(swdFlash(flash),flash);
  assert.equal(swdFlash('STM32_Programmer_CLI -c port=COM5 -w board.hex'),false);
  const readme='串口 ISP 下载时按住 BOOT 键并复位。';
  for (const probe of ['STLink\\ST-LINKIII-KEIL_SWO.dll','Segger\\JL2CM3.dll','CMSIS-DAP']) {
    const w=await folder(t,{'board.uvprojx':'<Device>AT32F435</Device>','board.uvoptx':'<pMon>'+probe+'</pMon>','README.md':readme});
    assert.deepEqual((await detect(deps,w)).config.humanSteps,[]);
  }
  for (const opt of ['upload_protocol = stlink','upload_protocol = jlink','upload_protocol = cmsis-dap','upload_command = pyocd flash app.hex','upload_command = st-flash write fw.bin 0x8000000']) {
    const w=await folder(t,{'platformio.ini':'[env:board]\n'+opt,'README.md':readme});
    assert.deepEqual((await detect(deps,w)).config.humanSteps,[],opt);
  }
  const make=await folder(t,{'Makefile':'all:\n\tmake -C src\nflash: all\n\topenocd -f interface/stlink.cfg -c "program fw.elf verify reset exit"\n','README.md':readme});
  const detected=(await detect(deps,make)).config;assert.equal(detected.flash,'make flash');assert.deepEqual(detected.humanSteps,[]);
  const uart=await folder(t,{'platformio.ini':'[env:board]\nupload_command = STM32_Programmer_CLI -c port=COM5 -w board.hex','README.md':readme});
  assert.match((await detect(deps,uart)).config.humanSteps.join(' '),/BOOT/);
  const saved={kind:'板子',build:'make',flash:'st-flash write app.bin 0x8000000',humanSteps:['人工复核接线']};
  const w=await folder(t,{'.startide/project.json':JSON.stringify(saved)});
  assert.deepEqual((await detect(deps,w)).config.humanSteps,saved.humanSteps);
});
