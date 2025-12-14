/**
 * 微信公众号文章转 PDF 并上传到 OpenList 云盘
 * 整合 wechatPdfConverter.js 和 OpenList API
// ...existing code...
 */

const fs = require('fs');
const path = require('path');
const yaml = require('js-yaml');
const { wechatToPdfUbrowser } = require('./wechatPdfConverter');
const OpenListUploader = require('./openListUploader');

/**
 * 完整流程：微信文章 -> PDF -> 云盘
 * 
 * @param {string} url - 微信公众号文章链接
 * @param {Object} openlistConfig - OpenList 配置，包含 base_url 和 token
 * @param {string} remoteDir - 云盘目标目录
 * @param {boolean} keepLocal - 是否保留本地文件
 * @param {string} localOutputDir - 本地输出目录
 * @returns {Promise<Object>} 处理结果
 */
async function wechatToCloud(url, openlistConfig, remoteDir = '/wechat_articles', keepLocal = true, localOutputDir = 'pdfs') {
    const result = {
        success: true,
        url: url,
        steps: []
    };

    try {
        // 步骤 1: 转换为 PDF
        console.log('='.repeat(60));
        console.log('步骤 1: 转换微信文章为 PDF');
        console.log('='.repeat(60));

        // 保证 pdfs 目录在 asar 包外
        let outputDir;
        if (typeof utools !== 'undefined' && utools.getPath) {
            outputDir = path.join(utools.getPath('userData'), 'pdfs');
        } else {
            outputDir = path.join(__dirname, 'pdfs');
        }
        if (!fs.existsSync(outputDir)) {
            fs.mkdirSync(outputDir, { recursive: true });
        }

        const pdfResult = await wechatToPdfUbrowser(url, null, true);

        if (!pdfResult.success) {
            result.success = false;
            result.error = `PDF 转换失败: ${pdfResult.error}`;
            return result;
        }

        const pdfPath = pdfResult.pdf_path;
        result.steps.push({
            step: 'pdf_conversion',
            success: true,
            pdf_path: pdfPath,
            title: pdfResult.title,
            size_mb: pdfResult.file_size_mb
        });

        console.log(`✅ PDF 生成成功: ${pdfPath}`);
        console.log(`   文件大小: ${pdfResult.file_size_mb} MB`);

        // 步骤 2: 上传到云盘
        console.log('\n' + '='.repeat(60));
        console.log('步骤 2: 上传到 OpenList 云盘');
        console.log('='.repeat(60));

        const uploader = new OpenListUploader(
            openlistConfig.base_url,
            openlistConfig.token,
            openlistConfig.username,
            openlistConfig.password,
            openlistConfig.otp_code
        );

        // 初始化（登录获取 token）
        await uploader.initialize();

        // 确保远程目录存在
        if (remoteDir !== '/') {
            console.log(`📁 创建远程目录: ${remoteDir}`);
            const mkdirResult = await uploader.createDirectory(remoteDir);
            if (mkdirResult.success) {
                console.log('✅ 目录创建成功');
            } else {
                console.log(`⚠️  目录可能已存在: ${mkdirResult.message || ''}`);
            }
        }

    // 上传文件，远程文件名用公众号标题
    let remoteFilename = pdfResult.title ? pdfResult.title.trim().replace(/[\\/*?:"<>|]/g, '') : `wechat_article_${Date.now()}`;
    if (remoteFilename.length > 100) remoteFilename = remoteFilename.substring(0, 100);
    remoteFilename = remoteFilename || `wechat_article_${Date.now()}`;
    const remotePath = remoteDir.endsWith('/') ? remoteDir + remoteFilename + '.pdf' : remoteDir + '/' + remoteFilename + '.pdf';
    const uploadResult = await uploader.uploadFile(pdfPath, remotePath);

        if (uploadResult.success) {
            result.steps.push({
                step: 'cloud_upload',
                success: true,
                remote_path: uploadResult.remote_path
            });
            console.log(`✅ 上传成功: ${uploadResult.remote_path}`);
        } else {
            result.success = false;
            result.steps.push({
                step: 'cloud_upload',
                success: false,
                error: uploadResult.error
            });
            console.log(`❌ 上传失败: ${uploadResult.error}`);
            return result;
        }

        // 步骤 3: 清理本地文件（自动删除）
        try {
            fs.unlinkSync(pdfPath);
            console.log(`✅ 已删除本地文件: ${pdfPath}`);
            result.steps.push({
                step: 'cleanup',
                success: true
            });
        } catch (error) {
            console.log(`⚠️  删除本地文件失败: ${error.message}`);
        }

        return result;

    } catch (error) {
        result.success = false;
        result.error = `处理异常: ${error.message}`;
        console.log(`❌ 处理异常: ${error.message}`);
        return result;
    }
}

/**
 * 从配置文件加载 OpenList 配置
 * 
 * @param {string} configFile - 配置文件路径
 * @returns {Object|null} 配置字典
 */
function loadConfig(configFile = 'config.yml') {
    try {
        const configPath = path.join(__dirname, configFile);

        if (!fs.existsSync(configPath)) {
            console.log(`❌ 配置文件不存在: ${configPath}`);
            return null;
        }

        const fileContent = fs.readFileSync(configPath, 'utf8');
        const config = yaml.load(fileContent);

        // 检查是否有 openlist 配置
        if (!config.openlist) {
            console.log('⚠️  配置文件中未找到 openlist 配置，请添加:');
            console.log(`
openlist:
  base_url: "https://your-openlist-server.com"
  username: "your-username"
  password: "your-password"
  # otp_code: "123456"  # 可选：如果启用了 2FA
      `);
            return null;
        }

        return config.openlist;

    } catch (error) {
        console.log(`❌ 配置文件解析失败: ${error.message}`);
        return null;
    }
}

/**
 * 从 uTools dbStorage 读取配置
 */
function loadConfigFromDb() {
    try {
        const config = utools.dbStorage.getItem('openlist_config');
        if (config) {
            return JSON.parse(config);
        }
        return null;
    } catch (error) {
        console.log(`读取数据库配置失败: ${error.message}`);
        return null;
    }
}

/**
 * 保存配置到 uTools dbStorage
 */
function saveConfigToDb(config) {
    try {
        utools.dbStorage.setItem('openlist_config', JSON.stringify(config));
        return true;
    } catch (error) {
        console.log(`保存数据库配置失败: ${error.message}`);
        return false;
    }
}

module.exports = {
    wechatToCloud,
    loadConfig,
    loadConfigFromDb,
    saveConfigToDb
};
