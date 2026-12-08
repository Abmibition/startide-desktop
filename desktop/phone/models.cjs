const { modelCapabilities } = require('../team/config.cjs');

// 接入也可以保存生图、音频和向量模型。派对话时只把能回答文字的条目交给手机。
const otherOutput = /(?:^|[-_/])(?:gpt-image|dall-e|imagen|qwen-image|nano-banana|recraft|ideogram|midjourney|z-image|sora|whisper|tts|flux|stable-diffusion|sdxl|seedream|seedance|cogview|cogvideo|kolors|wanx|veo)(?:[-._/\d]|$)|embedding|rerank|moderation|(?:^|[-_/])(?:image|video|audio|transcribe)(?:$|-\d|-preview|-edit|-generation)/i;
function chatModels(providers, toolCache = {}) {
  return providers.flatMap(p => (p.models || []).filter(m => typeof m === 'string' && m && !otherOutput.test(m))
    .map(model => {
      const { vision, tools, reasoning, context } = modelCapabilities(p, model);
      const key = JSON.stringify([p.id, p.kind, p.baseUrl, p.engine, model]);
      const supported = p.modelSettings?.[model]?.tools ?? toolCache[key] ?? tools;
      return { provider: p.id, providerName: p.name || p.id, model, caps: { vision, tools: supported === true, reasoning, context } };
    }));
}
function pickModel(models, preferred, explicit) {
  const match = ref => ref && models.find(m => m.provider === ref.provider && m.model === ref.model);
  if (explicit != null) {
    const found = match(explicit);
    if (!found) throw Error('所选聊天模型已不可用，请刷新电脑的模型列表后再选。');
    return found;
  }
  const model = match(preferred) || models[0];
  if (!model) throw Error('请先在电脑上添加能回答文字的聊天模型。');
  return model;
}
module.exports = { chatModels, pickModel };
