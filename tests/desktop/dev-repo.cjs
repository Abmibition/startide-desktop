// 有些测试要用开发仓库里的 sim/（虚拟板子、假手机）、server/relay/（中转）、手机端源码。
// Windows 真源码只有 startide-windows 一个工程，没有这些目录：这些测试跳过并写明原因，不算失败，在开发机上跑全。
const fs = require('node:fs');
const path = require('node:path');
const repo = path.resolve(__dirname, '../../../..');
const has = (...parts) => parts.every((p) => fs.existsSync(path.join(repo, p)));
// 返回 false（可以跑）或跳过原因，直接放进 test 的 skip 选项
const needs = (...parts) => (has(...parts) ? false : '需要开发仓库里的 ' + parts.join('、') + '，真源码里没有，在开发机上跑');
module.exports = { repo, has, needs };
