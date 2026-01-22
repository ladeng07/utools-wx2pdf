const { wechatToCloud, getConfigFromDb, saveConfigToDb, validateConfig } = require('./handler');

// =========================
// 参考 utools-upassword 项目的设计模式：
// 1. plugin.json 设置 main=ui.html（自定义UI模式）
// 2. preload.js 只暴露 Node 服务（window.services / window.wx2pdfApis）
// 3. **不使用 window.exports**（避免与自定义UI冲突）
// 4. 在 ui.html 里调用 utools.setSubInput() 启用顶部输入框
// =========================

const logSubscribers = new Set();
function publishLog(text, level = 'info') {
  // 只输出到 uTools 日志面板，不再输出到控制台
  for (const fn of logSubscribers) {
    try {
      fn({ text, level, ts: Date.now() });
    } catch (e) {
      // ignore
    }
  }
}

function providerLabel(provider) {
  return provider === 'webdav' ? 'WebDAV' : 'OpenList';
}

function readConfig() {
  return getConfigFromDb();
}

async function runTask(url) {
  if (!url) {
    publishLog('❌ 请先输入微信公众号链接', 'error');
    throw new Error('请先输入微信公众号链接');
  }

  const cfg = readConfig();
  const err = validateConfig(cfg);
  if (err) {
    publishLog(`❌ 配置不完整：${err}`, 'error');
    try { utools.showNotification(err); } catch (e) { /* ignore */ }
    throw new Error(err);
  }

  const activeProvider = cfg.activeProvider || 'openlist';
  const providerCfg = cfg.providers?.[activeProvider] || {};

  publishLog('='.repeat(60));
  publishLog(`开始处理：微信文章 -> PDF -> ${providerLabel(activeProvider)}`, 'info');
  publishLog(`URL: ${url}`, 'info');
  publishLog(`remoteDir: ${providerCfg.remote_dir}`, 'info');
  publishLog('='.repeat(60));

  // 注意：publishLog 内部已经会 console 输出；这里不要再重写 console.log -> publishLog，避免递归。

  try {
    const result = await wechatToCloud(
      url,
      activeProvider,
      providerCfg,
      providerCfg.remote_dir,
      false,
      'pdfs',
      (line) => publishLog(String(line), 'info')
    );
    if (result?.success) {
      publishLog('✅ 全部成功', 'success');
    } else {
      publishLog(`❌ 失败：${result?.error || '未知错误'}`, 'error');
    }
    // 让调用方（UI/通知）能拿到 remote_path 等信息
    if (!result?.success) {
      throw new Error(result?.error || '未知错误');
    }
    return result;
  } catch (e) {
    publishLog(`❌ 执行异常：${e?.message || String(e)}`, 'error');
    throw e;
  }
}

// 暴露给 ui.html（类似 utools-upassword 的 window.services）
window.wx2pdfApis = {
  getConfig: async () => readConfig(),
  saveConfig: async (config) => {
    const current = readConfig();
    const hasProviders = config && config.providers;
    const activeProvider = (config && config.activeProvider) ? config.activeProvider : (current.activeProvider || 'openlist');
    const openlistInput = hasProviders ? (config.providers.openlist || {}) : (config || {});
    const webdavInput = hasProviders ? (config.providers.webdav || {}) : {};

    const next = {
      ...current,
      activeProvider: activeProvider,
      providers: {
        ...current.providers,
        openlist: {
          base_url: (openlistInput.base_url || '').trim(),
          username: (openlistInput.username || '').trim(),
          password: openlistInput.password || '',
          remote_dir: (openlistInput.remote_dir || '').trim()
        },
        webdav: {
          base_url: (webdavInput.base_url || '').trim(),
          username: (webdavInput.username || '').trim(),
          password: webdavInput.password || '',
          remote_dir: (webdavInput.remote_dir || '').trim()
        }
      }
    };
    const err = validateConfig(next);
    if (err) return err;
    await saveConfigToDb(next);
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

// =========================
// 无 UI 快捷模式：用户直接输入/粘贴微信公众号链接触发时，不弹出自定义 UI。
// 说明：
// - plugin.json 目前 main=ui.html（自定义 UI 模式）；
// - 但 uTools 仍支持 window.exports 作为“无 UI / 输入框模式”的入口。
// - 我们在 regex 匹配到微信链接时直接后台处理，并用右下角通知提示。
// =========================

function isWeChatMpUrl(text) {
  const s = String(text || '').trim();
  return /^https?:\/\/mp\.weixin\.qq\.com\/.+/i.test(s);
}

function safeNotify(message) {
  try {
    if (typeof utools !== 'undefined' && utools.showNotification) {
      utools.showNotification(String(message));
      return;
    }
    if (typeof utools !== 'undefined' && utools.showToast) {
      utools.showToast(String(message));
      return;
    }
  } catch (e) {
    // ignore
  }
}

// ✅ 提供无 UI 入口（不会加载 ui.html）
window.exports = window.exports || {};
function createNoneModeHandler() {
  return {
    mode: 'none',
    args: {
      enter: async ({ type, payload }) => {
        // 兼容：即使 uTools 仍打开了主窗口，这里也主动隐藏，达到“无界面处理”的体验
        try {
          if (typeof utools !== 'undefined' && utools.hideMainWindow) {
            utools.hideMainWindow();
          }
        } catch (e) {
          // ignore
        }

        const url = String(payload || '').trim();
        if (!isWeChatMpUrl(url)) {
          safeNotify('请输入微信公众号文章链接');
          return;
        }

        try {
          // 后台执行全流程
          const cfg = readConfig();
          const err = validateConfig(cfg);
          if (err) {
            safeNotify(err);
            return;
          }

          const activeProvider = cfg.activeProvider || 'openlist';
          const providerCfg = cfg.providers?.[activeProvider] || {};

          safeNotify(`开始处理：微信文章 -> PDF -> ${providerLabel(activeProvider)}`);

          const result = await wechatToCloud(
            url,
            activeProvider,
            providerCfg,
            providerCfg.remote_dir,
            false,
            'pdfs',
            () => {}
          );

          const remotePath = result?.steps?.find?.(s => s?.step === 'cloud_upload')?.remote_path;
          if (result?.success) {
            safeNotify(remotePath ? `上传成功: ${remotePath}` : '处理完成：上传成功');
          } else {
            safeNotify('处理失败：' + (result?.error || '未知错误'));
          }
        } catch (e) {
          safeNotify('处理异常：' + (e?.message || String(e)));
        }
      }
    }
  };
}

window.exports.wx2pdf = createNoneModeHandler();


// ✅ 手动打开设置/日志界面（方案B：默认无 UI，需要时再开窗口）
window.exports['wx2pdf-ui'] = {
  mode: 'none',
  args: {
    enter: () => {
      try {
        // 让窗口有 preload.js，这样 ui.html 可以继续使用 window.wx2pdfApis
        utools.createBrowserWindow(
          './ui.html',
          {
            width: 980,
            height: 640,
            webPreferences: {
              preload: 'preload.js'
            }
          },
          () => {}
        );
      } catch (e) {
        safeNotify('打开设置窗口失败：' + (e?.message || String(e)));
      }
    }
  }
};

// ✅ 不使用 window.exports，避免与 main=ui.html 冲突
// 输入框初始化在 ui.html 里通过 utools.onPluginEnter + utools.setSubInput 实现
