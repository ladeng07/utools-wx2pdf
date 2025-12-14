const { wechatToCloud, loadConfig, loadConfigFromDb, saveConfigToDb } = require('./handler');
const path = require('path');

/**
 * 执行 JavaScript 处理函数
// ...existing code...
 */
async function executeJavaScriptHandler(url, callbackSetList) {
  // 维护日志列表
  const logItems = [{
    title: '正在启动处理流程...',
    description: '请稍候',
    icon: ''
  }];

  // 初始显示
  if (callbackSetList) callbackSetList(logItems);

  const updateLogs = (text, isError = false) => {
    logItems.push({
      title: text,
      description: isError ? 'Error' : 'Info',
      icon: isError ? '' : ''
    });

    // 关键进度实时弹窗通知
    if (text.includes('上传成功') || text.includes('❌') || text.includes('Error') || text.includes('失败')) {
      utools.showNotification(text);
    }

    if (callbackSetList) callbackSetList(logItems);
  };

  try {
    // 加载配置（优先从数据库读取，其次从文件）
    let openlistConfig = loadConfigFromDb();

    if (!openlistConfig) {
      // 尝试从 config.yml 加载
      openlistConfig = loadConfig('config.yml');
    }

    if (!openlistConfig) {
      updateLogs('❌ 未找到 OpenList 配置', true);
      updateLogs('请在插件设置中配置 OpenList 信息', true);
      logItems.push({
        title: '点击此处配置',
        description: '打开配置界面',
        url: 'CONFIG', // 特殊标记
        icon: ''
      });
      if (callbackSetList) callbackSetList(logItems);
      return;
    }

    updateLogs('🚀 微信公众号文章 -> PDF -> 云盘');
    updateLogs(`📄 文章: ${url}`);
    updateLogs(`☁️  目标: ${openlistConfig.base_url}/wechat_articles`);

    // 重定向 console.log 到日志
    const originalLog = console.log;
    console.log = (...args) => {
      const message = args.join(' ');
      updateLogs(message);
      originalLog(...args);
    };

    // 执行转换和上传
    const result = await wechatToCloud(
      url,
      openlistConfig,
      '/谷歌云盘/资料', // 默认远程目录
      true // 保留本地文件
    );

    // 恢复 console.log
    console.log = originalLog;

    // 输出结果
    updateLogs('='.repeat(60));
    updateLogs('处理完成');
    updateLogs('='.repeat(60));

    if (result.success) {
      updateLogs('✅ 全部成功!');
      result.steps.forEach(step => {
        updateLogs(`   ✓ ${step.step}`);
      });
    } else {
      updateLogs('❌ 处理失败', true);
      if (result.error) {
        updateLogs(`   错误: ${result.error}`, true);
      }
      result.steps.forEach(step => {
        if (!step.success) {
          updateLogs(`   ✗ ${step.step}: ${step.error || ''}`, true);
        }
      });
    }

  } catch (error) {
    updateLogs(`❌ 执行异常: ${error.message}`, true);
    console.error(error);
  }
}

/**
 * 显示配置界面
 */
function showConfigUI(callbackSetList) {
  // 读取当前配置
  const currentConfig = loadConfigFromDb() || {};

  callbackSetList([
    {
      title: '配置 OpenList 服务器',
      description: '请在右侧输入框中输入配置',
      icon: ''
    },
    {
      title: `服务器地址: ${currentConfig.base_url || '未设置'}`,
      description: '输入 base_url=https://your-server.com',
      url: 'SET_BASE_URL',
      icon: ''
    },
    {
      title: `用户名: ${currentConfig.username || '未设置'}`,
      description: '输入 username=your-username',
      url: 'SET_USERNAME',
      icon: ''
    },
    {
      title: `密码: ${currentConfig.password ? '已设置' : '未设置'}`,
      description: '输入 password=your-password',
      url: 'SET_PASSWORD',
      icon: ''
    },
    {
      title: '保存配置',
      description: '点击保存当前配置',
      url: 'SAVE_CONFIG',
      icon: ''
    },
    {
      title: '返回主界面',
      description: '返回',
      url: 'BACK',
      icon: ''
    }
  ]);
}

window.exports = {
  "wx2py": {
    mode: "list",
    args: {
      // 进入插件时调用
      enter: (action, callbackSetList) => {
        // 如果是通过正则匹配进入，直接执行
        if (action.type === 'regex') {
          executeJavaScriptHandler(action.payload, callbackSetList);
          return;
        }

        // 默认进入（通过关键词 wx2py 等）
        callbackSetList([
          {
            title: '请输入微信公众号链接',
            description: '输入链接后按回车处理',
            icon: ''
          },
          {
            title: '配置 OpenList',
            description: '点击配置云盘上传信息',
            url: 'CONFIG',
            icon: ''
          }
        ]);
      },
      // 子输入框内容变化时被调用
      search: (action, searchWord, callbackSetList) => {
        if (!searchWord) {
          callbackSetList([
            {
              title: '请输入微信公众号链接',
              description: '输入链接后按回车处理',
              icon: ''
            },
            {
              title: '配置 OpenList',
              description: '点击配置云盘上传信息',
              url: 'CONFIG',
              icon: ''
            }
          ]);
          return;
        }

        // 检查是否是配置命令
        if (searchWord.startsWith('base_url=')) {
          const value = searchWord.substring(9);
          const config = loadConfigFromDb() || {};
          config.base_url = value;
          saveConfigToDb(config);
          callbackSetList([{
            title: `✅ 服务器地址已设置: ${value}`,
            description: '继续配置其他项',
            url: 'CONFIG',
            icon: ''
          }]);
          return;
        }

        if (searchWord.startsWith('username=')) {
          const value = searchWord.substring(9);
          const config = loadConfigFromDb() || {};
          config.username = value;
          saveConfigToDb(config);
          callbackSetList([{
            title: `✅ 用户名已设置: ${value}`,
            description: '继续配置其他项',
            url: 'CONFIG',
            icon: ''
          }]);
          return;
        }

        if (searchWord.startsWith('password=')) {
          const value = searchWord.substring(9);
          const config = loadConfigFromDb() || {};
          config.password = value;
          saveConfigToDb(config);
          callbackSetList([{
            title: '✅ 密码已设置',
            description: '继续配置其他项',
            url: 'CONFIG',
            icon: ''
          }]);
          return;
        }

        callbackSetList([
          {
            title: '处理微信文章',
            description: `URL: ${searchWord}`,
            url: searchWord,
            icon: ''
          }
        ]);
      },
      // 用户选择列表中某个条目时被调用
      select: (action, itemData, callbackSetList) => {
        // 配置相关
        if (itemData.url === 'CONFIG') {
          showConfigUI(callbackSetList);
          return;
        }

        if (itemData.url === 'BACK') {
          callbackSetList([
            {
              title: '请输入微信公众号链接',
              description: '输入链接后按回车处理',
              icon: ''
            }
          ]);
          return;
        }

        // 如果是日志条目（没有 url），点击复制内容
        if (!itemData.url) {
          utools.copyText(itemData.title);
          utools.showNotification('已复制日志内容');
          return;
        }

        const url = itemData.url;
        executeJavaScriptHandler(url, callbackSetList);
      },
      placeholder: "输入微信公众号链接"
    }
  }
}
