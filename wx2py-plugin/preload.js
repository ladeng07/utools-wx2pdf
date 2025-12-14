const { wechatToCloud, loadConfig, loadConfigFromDb, saveConfigToDb } = require('./handler');

// =========================
// 根据官方文档：mode:none 是“无 UI 模式”。
// 要渲染页面应该使用 plugin.json 的 main=ui.html。
// preload.js 负责：1) 提供 Node 能力给前端页面 2) 编排 subInput 回车触发。
// =========================

const DB_KEY = 'openlist_config';

const logSubscribers = new Set();
function publishLog(text, level = 'info') {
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

  const originalLog = console.log;
  const originalError = console.error;
  console.log = (...args) => {
    publishLog(args.join(' '), 'info');
    originalLog(...args);
  };
  console.error = (...args) => {
    publishLog(args.join(' '), 'error');
    originalError(...args);
  };

  try {
    const result = await wechatToCloud(url, cfg, cfg.remote_dir, false);
    if (result?.success) {
      publishLog('✅ 全部成功', 'success');
    } else {
      publishLog(`❌ 失败：${result?.error || '未知错误'}`, 'error');
    }
  } catch (e) {
    publishLog(`❌ 执行异常：${e?.message || String(e)}`, 'error');
  } finally {
    console.log = originalLog;
    console.error = originalError;
  }
}

// 暴露给 ui.html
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
  run: async (url) => runTask(url)
};

// 旧的 list 模式 UI 已废弃（改为左右分栏自定义 UI）

window.exports = {
  "wx2py": {
    mode: "none",
    args: {
      // 进入插件时调用
      enter: (action) => {
        utools.setExpendHeight(720);
        // 顶部输入框
        utools.setSubInput(({ text }) => {
          // 回车时执行
          if (text && /^https?:\/\/mp\.weixin\.qq\.com\//i.test(text.trim())) {
            runTask(text.trim());
          }
        }, '粘贴微信公众号链接，回车开始');

        publishLog('已就绪：请在顶部输入框粘贴公众号链接 → 回车；或点击“开始转换上传”。', 'info');

        // 正则进入时自动执行
        if (action.type === 'regex' && action.payload) {
          runTask(String(action.payload).trim());
        }
      },
      exit: () => {
        // 清理 subInput，避免影响其他插件
        try {
          utools.removeSubInput();
        } catch (e) {
          // ignore
        }
      }
    }
  }
}
