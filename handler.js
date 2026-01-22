/**
 * 微信公众号文章转 PDF 并上传到云盘（OpenList/WebDAV）
 * 整合 wechatPdfConverter.js 和 OpenList/WebDAV API
// ...existing code...
 */

const fs = require('fs');
const path = require('path');
const { wechatToPdfUbrowser } = require('./wechatPdfConverter');
const OpenListUploader = require('./openListUploader');
const WebDavUploader = require('./webdavUploader');

// uTools 官方 DB（文档数据库）存储：一个文档统一存所有网盘源配置，便于后续扩展（例如 WebDAV）
const CONFIG_DOC_ID = 'wx2pdf_config';

/**
 * 完整流程：微信文章 -> PDF -> 云盘
 * 
 * @param {string} url - 微信公众号文章链接
 * @param {string} providerType - 网盘类型（openlist/webdav）
 * @param {Object} providerConfig - 网盘配置
 * @param {string} remoteDir - 云盘目标目录
 * @param {boolean} keepLocal - 是否保留本地文件
 * @param {string} localOutputDir - 本地输出目录
 * @returns {Promise<Object>} 处理结果
 */
// =========================
// 配置存储（uTools 官方 DB：utools.db）
// Schema 可扩展：providers.openlist / providers.webdav...
// =========================

function defaultConfig() {
    return {
        activeProvider: 'openlist',
        providers: {
            openlist: {
                base_url: '',
                username: '',
                password: '',
                remote_dir: '/wechat_articles'
            },
            webdav: {
                base_url: '',
                username: '',
                password: '',
                remote_dir: '/wechat_articles'
            }
        }
    };
}

function getConfigFromDb() {
    const doc = utools.db.get(CONFIG_DOC_ID);
    const base = defaultConfig();
    let merged = { ...base };
    if (doc && doc.data) {
        merged = {
            ...base,
            ...doc.data,
            providers: {
                ...base.providers,
                ...(doc.data.providers || {})
            }
        };
    }
    // 保证 providers.openlist / providers.webdav 总是存在
    if (!merged.providers) merged.providers = {};
    if (!merged.providers.openlist) merged.providers.openlist = { base_url: '', username: '', password: '', remote_dir: '/wechat_articles' };
    if (!merged.providers.webdav) merged.providers.webdav = { base_url: '', username: '', password: '', remote_dir: '/wechat_articles' };
    return merged;
}

function saveConfigToDb(config) {
    // 获取旧文档以拿到 _rev，确保更新成功
    const oldDoc = utools.db.get(CONFIG_DOC_ID);

    const base = defaultConfig();
    const merged = {
        ...base,
        ...(config || {}),
        providers: {
            ...base.providers,
            ...((config && config.providers) ? config.providers : {})
        }
    };

    const normalizeRemoteDir = (dir) => {
        if (dir === undefined || dir === null) return '/wechat_articles';
        return String(dir).trim() || '/wechat_articles';
    };

    const openlist = merged.providers.openlist || {};
    const webdav = merged.providers.webdav || {};

    merged.activeProvider = (config && config.activeProvider) ? config.activeProvider : (merged.activeProvider || 'openlist');
    merged.providers.openlist = {
        base_url: (openlist.base_url || '').trim(),
        username: (openlist.username || '').trim(),
        password: openlist.password || '',
        remote_dir: normalizeRemoteDir(openlist.remote_dir)
    };
    merged.providers.webdav = {
        base_url: (webdav.base_url || '').trim(),
        username: (webdav.username || '').trim(),
        password: webdav.password || '',
        remote_dir: normalizeRemoteDir(webdav.remote_dir)
    };

    const doc = {
        _id: CONFIG_DOC_ID,
        data: merged
    };

    if (oldDoc && oldDoc._rev) {
        doc._rev = oldDoc._rev;
    }

    // 返回 Promise 以便 await
    return Promise.resolve(utools.db.put(doc));
}

function validateConfig(cfg) {
    const active = cfg?.activeProvider || 'openlist';
    if (active !== 'openlist' && active !== 'webdav') {
        return `暂不支持网盘源：${active}`;
    }

    const provider = cfg?.providers?.[active] || {};
    if (active === 'openlist') {
        if (!provider.base_url) return '请填写 OpenList base_url';
        if (!provider.username) return '请填写 OpenList username';
        if (!provider.password) return '请填写 OpenList password';
        if (!provider.remote_dir) return '请填写 OpenList remote_dir';
        return null;
    }

    if (!provider.base_url) return '请填写 WebDAV base_url';
    if (!provider.username) return '请填写 WebDAV username';
    if (!provider.password) return '请填写 WebDAV password';
    if (!provider.remote_dir) return '请填写 WebDAV remote_dir';
    return null;
}

/**
 * 完整流程：微信文章 -> PDF -> 云盘
 * 
 * @param {string} url - 微信公众号文章链接
 * @param {string} providerType - 网盘类型（openlist/webdav）
 * @param {Object} providerConfig - 网盘配置
 * @param {string} remoteDir - 云盘目标目录
 * @param {boolean} keepLocal - 是否保留本地文件
 * @param {string} localOutputDir - 本地输出目录
 * @returns {Promise<Object>} 处理结果
 */
async function wechatToCloud(
    url,
    providerType,
    providerConfig,
    remoteDir = '/wechat_articles',
    keepLocal = true,
    localOutputDir = 'pdfs',
    logger = null
) {
    const log = typeof logger === 'function' ? logger : () => {};
    const activeProvider = providerType || 'openlist';
    const providerLabel = activeProvider === 'webdav' ? 'WebDAV' : 'OpenList';
    const config = providerConfig || {};
    const result = {
        success: true,
        url: url,
        steps: []
    };

    try {
        // 步骤 1: 转换为 PDF
        log('='.repeat(60));
        log('步骤 1: 转换微信文章为 PDF');
        log('='.repeat(60));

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

        log(`✅ PDF 生成成功: ${pdfPath}`);
        log(`   文件大小: ${pdfResult.file_size_mb} MB`);

        // 步骤 2: 上传到云盘
        log('\n' + '='.repeat(60));
        log(`步骤 2: 上传到 ${providerLabel} 云盘`);
        log('='.repeat(60));

        let uploadResult = null;

        if (activeProvider === 'openlist') {
            const uploader = new OpenListUploader(
                config.base_url,
                null,
                config.username,
                config.password
            );
            await uploader.initialize();
            uploadResult = await uploader.uploadFile(pdfPath, remoteDir);
        } else if (activeProvider === 'webdav') {
            const uploader = new WebDavUploader(
                config.base_url,
                config.username,
                config.password
            );
            await uploader.initialize();
            uploadResult = await uploader.uploadFile(pdfPath, remoteDir);
        } else {
            throw new Error(`暂不支持网盘源：${activeProvider}`);
        }
        
        if (!uploadResult.success) {
             result.success = false;
             result.error = `上传失败: ${uploadResult.error}`;
             return result;
        }

        result.steps.push({
            step: 'cloud_upload',
            success: true,
            provider: activeProvider,
            remote_path: uploadResult.remote_path,
            file_name: uploadResult.file_name
        });

        log(`✅ 上传成功: ${uploadResult.remote_path}`);

        if (!keepLocal) {
            fs.unlinkSync(pdfPath);
            log(`🗑️ 已删除本地文件: ${pdfPath}`);
        }

        return result;

    } catch (error) {
        result.success = false;
        result.error = error.message;
        log(`❌ 发生错误: ${error.message}`);
        return result;
    }
}

module.exports = {
    wechatToCloud,
    getConfigFromDb,
    saveConfigToDb,
    validateConfig
};

