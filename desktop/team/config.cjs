const profiles = require('../reasoning-profiles.json');
const {knownToolModel} = require('./probe.cjs');
const {nativeClaude} = require('../claude-runtime.cjs');
const {dispatchMode, dispatchModes} = require('./dispatch.mjs');

const isRef = ref => typeof ref?.provider === 'string' && !!ref.provider.trim() && typeof ref.model === 'string' && !!ref.model.trim();
const sameModel = (a, b) => isRef(a) && a.provider === b?.provider && a.model === b.model;
const modelKey = ref => JSON.stringify([ref.provider, ref.model]);

function normalizeTeam(value, strict = false) {
  if (!isRef(value?.main)) {
    if (strict) throw new Error('请选择主模型及其接入。');
    return undefined;
  }
  const legacy = value.models === undefined;
  const models = legacy ? [value.vision, value.expert].filter(Boolean) : value.models;
  if (strict && (!Array.isArray(models) || !models.every(isRef))) throw new Error('每个模型都需要接入和模型名。');
  const limit = value.maxConcurrent;
  const valid = Number.isSafeInteger(limit) && limit > 0;
  if (strict && limit != null && !valid) throw new Error('最大并行数应为正整数，也可以选不限。');
  if (strict && value.dispatch !== undefined && !Object.hasOwn(dispatchModes, value.dispatch)) throw new Error('请选择有效的任务分派方式。');
  const copy = ({provider, model}) => ({provider, model});
  return {
    main: copy(value.main), models: Array.isArray(models) ? models.filter(isRef).map(copy) : [],
    dispatch: dispatchMode(value.dispatch),
    // 旧方案的零次免确认表示每次分派都要问。次数和并行数的含义不同。
    askBeforeHelp: value.askBeforeHelp === true || (legacy && isRef(value.expert) && value.maxExpert === 0),
    maxConcurrent: valid ? limit : null,
  };
}

function modelCapabilities(provider, model) {
  const settings = provider?.modelSettings?.[model] || {}, n = model.toLowerCase();
  const profile = profiles.find(p => new RegExp(p.pattern, 'i').test(n));
  const textOnly = /deepseek-(chat|reasoner|v3|r1|coder)|deepseek-v4-pro|(^|[/-])o[13]-mini|qwq|qwen[^/]*-(coder|math)|glm-(?:5|4\.?\d?-?(air|flash)?$)|kimi-k2(?:$|-thinking|-turbo)/.test(n) && !/vl|vision|omni/.test(n);
  const context = /gemini|1m|qwen-long|gpt-4\.1|deepseek-v4/.test(n) ? 1_000_000 : /claude/.test(n) ? 200_000 : /gpt-5|o3|o4/.test(n) ? 256_000 : 128_000;
  return {vision: settings.vision ?? !textOnly, tools: settings.tools ?? (knownToolModel(model) || nativeClaude(provider || {},model) ? true : undefined), reasoning: settings.reasoning ?? (profile ? profile.reasoning !== false : /reasoner|thinking|qwq/.test(n)), context: settings.context || context, maxOutput: settings.maxOutput};
}

module.exports = {normalizeTeam, isRef, sameModel, modelKey, modelCapabilities};
