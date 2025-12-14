const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const os = require('os');

// 提取公共执行函数
function executePythonScript(url, callbackSetList) {
  // 不再隐藏窗口，而是显示加载状态
  // utools.hideMainWindow();
  
  const scriptName = 'handler.py';
  const scriptPath = path.join(__dirname, scriptName);
  let runScriptPath = scriptPath;

  // 如果脚本不存在（例如被打包进 asar），将插件目录下的所有 .py 文件提取到临时目录再运行
  if (!fs.existsSync(scriptPath)) {
    try {
      const tmpDir = path.join(os.tmpdir(), `utools-wx2py-${Date.now()}`);
      fs.mkdirSync(tmpDir, { recursive: true });

      const files = fs.readdirSync(__dirname);
      files.forEach((f) => {
        // 提取 .py、.yml、.yaml 文件，确保 handler 和配置都会被复制
        if (f.endsWith('.py') || f.endsWith('.yml') || f.endsWith('.yaml')) {
          const src = path.join(__dirname, f);
          const dst = path.join(tmpDir, f);
          try {
            const content = fs.readFileSync(src);
            fs.writeFileSync(dst, content);
          } catch (e) {
            // 忽略读取失败的文件
            console.error('extract file failed', src, e.message);
          }
        }
      });

      runScriptPath = path.join(tmpDir, scriptName);
    } catch (e) {
      console.error('extract py files failed', e.message);
    }
  }

  // 使用绝对路径，确保调用的是安装了依赖的 Python 环境
  const pythonCmd = 'C:\\ProgramData\\miniconda3\\python.exe'; 
  
  // 使用 -u 参数强制 Python 不缓冲 stdout/stderr
  const proc = spawn(pythonCmd, ['-u', runScriptPath, url], { windowsHide: true });

  // 维护日志列表
  const logItems = [{
    title: '正在启动 Python 脚本...',
    description: '请稍候',
    icon: ''
  }];
  
  // 初始显示
  if (callbackSetList) callbackSetList(logItems);

  const updateLogs = (text, isError = false) => {
    // 按行分割，避免一次输出多行导致显示问题
    const lines = text.split(/\r?\n/).filter(line => line.trim() !== '');
    
    lines.forEach(line => {
      logItems.push({
        title: line,
        description: isError ? 'Error Output' : 'Standard Output',
        icon: isError ? 'error.png' : '' // 如果有图标可以设置
      });

      // 关键进度实时弹窗通知
      // 只保留上传成功和错误通知
      if (line.includes('上传成功') || line.includes('❌') || line.includes('Error') || line.includes('失败')) {
         utools.showNotification(line);
      }
    });
    
    // 保持列表长度适中，防止过多（可选）
    // if (logItems.length > 50) logItems.shift();

    if (callbackSetList) callbackSetList(logItems);
  };

  proc.stdout.on('data', (data) => { 
    updateLogs(data.toString()); 
  });
  
  proc.stderr.on('data', (data) => { 
    updateLogs(data.toString(), true); 
  });

  proc.on('close', (code) => {
    if (code === 0) {
      logItems.push({ title: '✅ 执行完成', description: '脚本成功退出', icon: '' });
      // utools.showNotification('Python 脚本执行成功');
    } else {
      logItems.push({ title: '❌ 执行失败', description: `退出码: ${code}`, icon: '' });
      // utools.showNotification('Python 脚本执行失败');
    }
    if (callbackSetList) callbackSetList(logItems);
    
    // 执行完成后不自动退出，让用户看到结果
    // utools.outPlugin();
  });
  
  proc.on('error', (err) => {
     logItems.push({ title: '❌ 启动失败', description: err.message, icon: '' });
     if (callbackSetList) callbackSetList(logItems);
  });
}

window.exports = {
  "wx2py": {
    mode: "list",
    args: {
      // 进入插件时调用
      enter: (action, callbackSetList) => {
        // 如果是通过正则匹配进入，直接执行
        if (action.type === 'regex') {
           executePythonScript(action.payload, callbackSetList);
           return;
        }

        // 默认进入（通过关键词 wx2py 等）
        callbackSetList([
          {
            title: '请输入微信公众号链接',
            description: '输入链接后按回车调用本地 Python 脚本',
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
              description: '输入链接后按回车调用本地 Python 脚本',
              icon: ''
            }
          ]);
          return;
        }
        
        callbackSetList([
          {
            title: '调用 Python 处理',
            description: `参数: ${searchWord}`,
            url: searchWord, // 传递给 select
            icon: ''
          }
        ]);
      },
      // 用户选择列表中某个条目时被调用
      select: (action, itemData, callbackSetList) => {
        // 如果是日志条目（没有 url），点击可能只是复制内容或无操作
        if (!itemData.url) {
           // 可以实现点击复制日志内容
           utools.copyText(itemData.title);
           utools.showNotification('已复制日志内容');
           return;
        }
        
        const url = itemData.url;
        executePythonScript(url, callbackSetList);
      },
      placeholder: "输入微信公众号链接"
    }
  }
}
