import { packager } from "@electron/packager";
import { flipFuses, FuseVersion, FuseV1Options } from "@electron/fuses";
import { getRawHeader } from "@electron/asar";
import { NtExecutable, NtExecutableResource, Resource } from "resedit";
import crypto from "node:crypto";
import {
  readFile,
  mkdir,
  writeFile,
  readdir,
  copyFile,
} from "node:fs/promises";
import path from "node:path";
const root = path.resolve(import.meta.dirname, "..");
const pkg = JSON.parse(await readFile(path.join(root, "package.json"), "utf8"));
const out =
  process.env.STARTIDE_PACKAGE_OUT || path.resolve(root, "..", "packages");
await mkdir(out, { recursive: true });
let electronZipDir;
const cache =
  process.env.ELECTRON_CACHE || path.resolve(root, "..", "electron-cache");
for (const entry of await readdir(cache, { withFileTypes: true }).catch(
  () => [],
)) {
  if (!entry.isDirectory()) continue;
  const folder = path.join(cache, entry.name);
  if (
    (await readdir(folder)).includes(
      `electron-v${pkg.devDependencies.electron}-win32-x64.zip`,
    )
  ) {
    electronZipDir = folder;
    break;
  }
}
// 多尺寸图标由 StarTide 原始设计图生成，供 Windows 窗口和快捷方式使用。
const icon = path.join(root, "desktop/icon.ico");
await readFile(icon);
const output = await packager({
  dir: root,
  name: "StarTide",
  executableName: "StarTide",
  platform: "win32",
  arch: "x64",
  appVersion: pkg.version,
  buildVersion: pkg.version + ".78",
  out,
  tmpdir: path.resolve(root, '..', 'startide-package-temp'),
  overwrite: true,
  // 程序代码打包为 app.asar，启动时由 Electron 按 exe 内嵌的哈希校验（见下方 harden）；
  // 仅外部程序要直接读取的部分放在 app.asar.unpacked：内置 node.exe 运行的 npm（安装插件用）与原生模块。
  asar: { unpack: "**/*.node", unpackDir: "node_modules/npm" },
  prune: true,
  icon,
  electronVersion: pkg.devDependencies.electron,
  electronZipDir,
  extraResource: path.join(root, "desktop-assets"),
  appCopyright: "Copyright © 2026 StarTide",
  win32metadata: {
    CompanyName: "StarTide",
    FileDescription: "StarTide AI 客户端",
    ProductName: "StarTide",
    OriginalFilename: "StarTide.exe",
  },
  ignore: [
    /^\/(diagnose-.*|reproduce-.*)\.mjs$/ ,
    /^\/(src|tests|scripts|public|design|licenses|desktop-assets|\.git)(\/|$)/,
    /^\/(source-baseline\.json|README-Android-baseline\.md|package-lock\.json|tsconfig.*|vite\.config\.ts|index\.html)$/,
  ],
});
// 防篡改：exe 内嵌 app.asar 头部哈希（Windows 资源 INTEGRITY/ELECTRONASAR），并打开保险丝：
// 只从 app.asar 加载、启动时校验完整性、禁止「当 Node 运行」、禁止 NODE_OPTIONS 与 --inspect 调试参数。
async function harden(directory) {
  const exe = path.join(directory, "StarTide.exe");
  const asar = path.join(directory, "resources", "app.asar");
  const { headerString } = getRawHeader(asar);
  const integrity = [{ file: "resources\\app.asar", alg: "SHA256", value: crypto.createHash("sha256").update(headerString).digest("hex") }];
  const executable = NtExecutable.from(await readFile(exe));
  const resource = NtExecutableResource.from(executable);
  const [versionInfo] = Resource.VersionInfo.fromEntries(resource.entries);
  const [language] = versionInfo.getAllLanguagesForStringValues();
  resource.entries = resource.entries.filter((entry) => !(entry.type === "INTEGRITY" && entry.id === "ELECTRONASAR"));
  resource.entries.push({ type: "INTEGRITY", id: "ELECTRONASAR", bin: Buffer.from(JSON.stringify(integrity)), lang: language.lang, codepage: language.codepage });
  resource.outputResource(executable);
  await writeFile(exe, Buffer.from(executable.generate()));
  await flipFuses(exe, {
    version: FuseVersion.V1,
    strictlyRequireAllFuses: false,
    [FuseV1Options.RunAsNode]: false,
    [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
    [FuseV1Options.EnableNodeCliInspectArguments]: false,
    [FuseV1Options.EnableEmbeddedAsarIntegrityValidation]: true,
    [FuseV1Options.OnlyLoadAppFromAsar]: true,
  });
  console.log("HARDENED " + exe + " asar-header-sha256=" + integrity[0].value);
}
for (const directory of output) {
  await harden(directory);
  await copyFile(
    path.join(root, "README-Windows.md"),
    path.join(directory, "使用说明.md"),
  );
  console.log("PACKAGED " + directory);
}
