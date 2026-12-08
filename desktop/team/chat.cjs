const {dispatchRequested} = require('./dispatch.mjs');
const SUMMARY_PREFIX = '（以下是我们之前对话的摘要，供你接着聊）\n\n';

// 只解密当前对话：取模型设置或一张附件时，不必把其它对话和图片全部加载进内存。
async function savedChat(vault, chatId) {
  return vault.transaction(async () => {
    const index = await vault.read("history", { items: [] });
    const entry = index.items.find((item) => item.id === chatId);
    return entry ? vault.read("chat-" + entry.file, null) : null;
  });
}

async function manualDispatchRequested(vault, chatId, messages, models) {
  let previous = false;
  const summary = messages?.find(m => m.role === 'user')?.content;
  if (vault && chatId && typeof summary === 'string' && summary.startsWith(SUMMARY_PREFIX)) {
    // 摘要由模型生成，授权要回到本对话已压缩的原始用户消息核实。
    const chat = await savedChat(vault, chatId).catch(() => null);
    if (chat?.summary && Array.isArray(chat.messages) && summary === SUMMARY_PREFIX+chat.summary.text) {
      const end = chat.messages.findIndex(m => m.id === chat.summary.upto);
      if (end >= 0) previous = dispatchRequested(chat.messages.slice(0,end+1), models);
    }
  }
  return dispatchRequested(messages, models, previous);
}

module.exports = { savedChat, manualDispatchRequested };
