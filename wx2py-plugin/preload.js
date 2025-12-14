const { wechatToCloud, loadConfig, loadConfigFromDb, saveConfigToDb } = require('./handler');

// =========================
// 参考 utools-upassword 项目的设计模式：
// 1. plugin.json 设置 main=ui.html（自定义UI模式）
// 2. preload.js 只暴露 Node 服务（window.services / window.wx2pdfApis）
// 3. **不使用 window.exports**（避免与自定义UI冲突）
// 4. 在 ui.html 里调用 utools.setSubInput() 启用顶部输入框
// =========================

const DB_KEY = 'openlist_config';

const logSubscribers = new Set();
function publishLog(text, level = 'info') {
  // 统一输出到控制台，方便在 uTools 开发者工具 / 控制台查看
  try {
    const line = `[wx2pdf][${level}] ${text}`;
    if (level === 'error') console.error(line);
    else if (level === 'warn') console.warn(line);
    else console.log(line);
  } catch (e) {
    // ignore
  }
  for (const fn of logSubscribers) {
    try {
      fn({ text, level, ts: Date.now() });
    } catch (e) {
      // ignore
    }
  }
}

function validateConfig(config) {
  if (!config.base_url) return '请填写 base_url';
  if (!config.username) return '请填写 username';
  if (!config.password) return '请填写 password';
  if (!config.remote_dir) return '请填写 remote_dir';
  return null;
}

function readConfig() {
  // 优先 dbStorage，fallback config.yml
  let cfg = loadConfigFromDb();
  if (!cfg) {
    cfg = loadConfig('config.yml');
    if (cfg) {
      // 兼容旧配置：把 remote_dir 默认补上
      cfg.remote_dir = cfg.remote_dir || '/wechat_articles';
      saveConfigToDb(cfg);
    }
  }
  return cfg || { remote_dir: '/wechat_articles' };
}

async function runTask(url) {
  if (!url) {
    publishLog('❌ 请先输入微信公众号链接', 'error');
    return;
  }

  const cfg = readConfig();
  const err = validateConfig(cfg);
  if (err) {
    publishLog(`❌ 配置不完整：${err}`, 'error');
    try { utools.showNotification(err); } catch (e) { /* ignore */ }
    return;
  }

  publishLog('='.repeat(60));
  publishLog('开始处理：微信文章 -> PDF -> OpenList', 'info');
  publishLog(`URL: ${url}`, 'info');
  publishLog(`remoteDir: ${cfg.remote_dir}`, 'info');
  publishLog('='.repeat(60));

  // 注意：publishLog 内部已经会 console 输出；这里不要再重写 console.log -> publishLog，避免递归。

  try {
    const result = await wechatToCloud(url, cfg, cfg.remote_dir, false);
    if (result?.success) {
      publishLog('✅ 全部成功', 'success');
    } else {
      publishLog(`❌ 失败：${result?.error || '未知错误'}`, 'error');
    }
  } catch (e) {
    publishLog(`❌ 执行异常：${e?.message || String(e)}`, 'error');
  }
}

// 暴露给 ui.html（类似 utools-upassword 的 window.services）
window.wx2pdfApis = {
  getConfig: async () => readConfig(),
  saveConfig: async (config) => {
    const err = validateConfig(config);
    if (err) return err;
    saveConfigToDb(config);
    return null;
  },
  subscribeLog: (fn) => {
    logSubscribers.add(fn);
    return () => logSubscribers.delete(fn);
  },
  run: async (url) => runTask(url),
  publishLog: publishLog,
  validateConfig: validateConfig
};

// ✅ 不使用 window.exports，避免与 main=ui.html 冲突
// 输入框初始化在 ui.html 里通过 utools.onPluginEnter + utools.setSubInput 实现
