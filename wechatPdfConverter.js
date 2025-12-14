/**
 * 微信公众号文章转 PDF
 * 使用 uTools ubrowser 实现高质量 PDF 转换
// ...existing code...
 */


const fs = require('fs');
const path = require('path');

// 全局 publishLog，兼容 uTools preload 环境和 Node 环境
let publishLog = (text, level = 'info') => {
    if (typeof window !== 'undefined' && window.wx2pdfApis && typeof window.wx2pdfApis.publishLog === 'function') {
        window.wx2pdfApis.publishLog(text, level);
    } else if (typeof global !== 'undefined' && global.publishLog) {
        global.publishLog(text, level);
    } else {
        // fallback: 控制台
        if (level === 'error') console.error(text);
        else if (level === 'warn') console.warn(text);
        else console.log(text);
    }
};

// 兼容 uTools 环境，确保 pdfs 目录在 asar 包外
const getPdfsDir = () => {
    if (typeof utools !== 'undefined' && utools.getPath) {
        return path.join(utools.getPath('userData'), 'pdfs');
    }
    // fallback: 当前目录（开发调试用）
    return path.join(__dirname, 'pdfs');
};

/**
 * 清理文件名：移除非法字符、换行符、多余空格
 * 对应 Python 中的文件名清理逻辑
 */
function sanitizeFilename(title) {
    if (!title) {
        return `wechat_article_${Date.now()}`;
    }

    // 去除首尾空格
    let safe = title.trim();
    // 替换换行符和制表符为空格
    safe = safe.replace(/[\r\n\t]+/g, ' ');
    // 合并多个空格为一个
    safe = safe.replace(/\s+/g, ' ');
    // 移除非法字符 Windows: \ / * ? : " < > |
    safe = safe.replace(/[\\/*?:"<>|]/g, '');
    // 限制长度
    if (safe.length > 100) {
        safe = safe.substring(0, 100);
    }

    return safe || `wechat_article_${Date.now()}`;
}

/**
 * 从微信公众号文章 URL 提取一个稳定的标识（用于无法读取 DOM 标题时的兜底文件名）
 * 例如：https://mp.weixin.qq.com/s/0iXYiHDNpNw4Oo-c0lIXGw -> 0iXYiHDNpNw4Oo-c0lIXGw
 */
function extractWechatIdFromUrl(url) {
    try {
        const u = new URL(url);
        // 常见：/s/<id>
        const m = (u.pathname || '').match(/\/s\/([A-Za-z0-9_-]+)/);
        if (m && m[1]) return m[1];
        // 兼容：某些分享链接带 __biz 等参数
        const biz = u.searchParams.get('__biz');
        const mid = u.searchParams.get('mid');
        const idx = u.searchParams.get('idx');
        if (biz || mid || idx) {
            return [biz, mid, idx].filter(Boolean).join('_');
        }
        return null;
    } catch (e) {
        return null;
    }
}

function pickTitleFromUbrowserRunResult(r) {
    // 兼容不同 uTools/ubrowser 版本：
    // - 有的返回 { data: any }
    // - 你这里返回的是 Array：[{ docTitle, ogTitle, activityNameText, href }]
    try {
        if (!r) return null;
        let payload = null;
        if (Array.isArray(r) && r.length > 0) payload = r[0];
        else if (r.data !== undefined) payload = r.data;
        else if (r[0] !== undefined) payload = r[0];

        if (!payload) return null;

        // payload 可能是字符串或对象
        if (typeof payload === 'string') {
            const s = payload.trim();
            return s ? s : null;
        }
        if (typeof payload === 'object') {
            const candidates = [payload.activityNameText, payload.ogTitle, payload.docTitle];
            for (const c of candidates) {
                if (typeof c === 'string' && c.trim()) return c.trim();
            }
        }
        return null;
    } catch (e) {
        return null;
    }
}

function safeRenameFile(oldPath, newPath) {
    try {
        if (oldPath === newPath) return true;
        if (!fs.existsSync(oldPath)) return false;
        // 目标存在则先删，避免 rename 失败
        if (fs.existsSync(newPath)) {
            fs.unlinkSync(newPath);
        }
        fs.renameSync(oldPath, newPath);
        return true;
    } catch (e) {
        console.log('⚠️ 重命名失败:', e && e.message ? e.message : String(e));
        return false;
    }
}

/**
 * 使用 uTools ubrowser 将微信公众号文章转换为 PDF
 * 
 * @param {string} url - 微信公众号文章链接
 * @param {string|null} outputPath - PDF 保存路径，如果为 null 则自动生成
 * @param {boolean} waitForImages - 是否等待图片加载完成，默认 true
 * @returns {Promise<Object>} 包含 PDF 路径和元信息的对象
 */
function wechatToPdfUbrowser(url, outputPath = null, waitForImages = true) {
    return new Promise((resolve, reject) => {
        try {
            // 准备输出目录（asar 包外）
            const outputDir = getPdfsDir();
            if (!fs.existsSync(outputDir)) {
                fs.mkdirSync(outputDir, { recursive: true });
            }

            publishLog(`📄 正在加载文章: ${url}`);

            // 先等待主要内容加载
            const timestamp = Date.now();
            const fallbackId = extractWechatIdFromUrl(url);
            // 兜底标题：优先用文章 id（更稳定），否则才用时间戳
            let articleTitle = fallbackId ? `wechat_${fallbackId}` : `wechat_article_${timestamp}`;
            let pdfPath = outputPath;

            publishLog(`🧷 临时文件名：${articleTitle}`);

            // 如果没有指定输出路径，先用兜底标题生成文件名（后续若能取到真标题，可再重命名）
            if (!pdfPath) {
                const safeTitle = sanitizeFilename(articleTitle);
                pdfPath = path.join(outputDir, `${safeTitle}.pdf`);
                publishLog(`📕 生成 PDF: ${pdfPath}`);
                generatePdf(url, pdfPath, articleTitle, outputDir, resolve, reject);
            } else {
                // 直接生成 PDF
                generatePdf(url, pdfPath, articleTitle, outputDir, resolve, reject);
            }

        } catch (error) {
            resolve({
                success: false,
                error: error.message || String(error)
            });
        }
    });
}

/**
 * 生成 PDF 的辅助函数
 */
function generatePdf(url, pdfPath, title, outputDir, resolve, reject) {
    try {
        utools.ubrowser
            .goto(url)
            .wait('#js_content', 10000)
            // 1. 先滚动到底部，触发所有懒加载图片
            .evaluate(() => {
                // 更慢速分步滚动到底部，实时输出进度
                return new Promise(resolve => {
                    let total = 0;
                    const step = 120;
                    const max = document.body.scrollHeight;
                    let lastPercent = -1;
                    function publishProgress(percent) {
                        // 通过 preload 注入的 publishLog
                        if (window.wx2pdfApis && typeof window.wx2pdfApis.publishLog === 'function') {
                            window.wx2pdfApis.publishLog(`滚动加载进度：${percent}%`);
                        }
                    }
                    function scrollStep() {
                        window.scrollBy(0, step);
                        total += step;
                        let percent = Math.min(100, Math.round((total / max) * 100));
                        if (percent !== lastPercent) {
                            publishProgress(percent);
                            lastPercent = percent;
                        }
                        if (total < max) {
                            setTimeout(scrollStep, 180);
                        } else {
                            setTimeout(() => {
                                window.scrollTo(0, document.body.scrollHeight);
                                publishProgress(100);
                                resolve(true);
                            }, 400);
                        }
                    }
                    publishProgress(0);
                    scrollStep();
                });
            })
            .wait(1200)
            // 2. 等待所有图片加载完成
            .evaluate(() => {
                const imgs = Array.from(document.images);
                let loaded = 0;
                return new Promise((resolve) => {
                    if (imgs.length === 0) return resolve(true);
                    imgs.forEach(img => {
                        if (img.complete) {
                            loaded++;
                            if (loaded === imgs.length) resolve(true);
                        } else {
                            img.onload = img.onerror = () => {
                                loaded++;
                                if (loaded === imgs.length) resolve(true);
                            };
                        }
                    });
                });
            })
            .wait(500)
            // 3. 滚回顶部
            .evaluate(() => {
                window.scrollTo(0, 0);
                return true;
            })
            .wait(500)
            // 4. 生成 PDF
            .pdf({
                pageSize: 'A4',
                printBackground: true,
                marginsType: 1, // 默认边距
                landscape: false
            }, pdfPath)
            .run({ show: false })
            .then(() => {
                // 检查文件是否生成
                if (fs.existsSync(pdfPath)) {
                    const stats = fs.statSync(pdfPath);
                    const fileSize = stats.size;
                    const fileSizeMb = (fileSize / 1024 / 1024).toFixed(2);

                    publishLog(`✅ PDF 生成成功: ${pdfPath} (${fileSizeMb} MB)`);

                    // PDF 生成后再取标题，并在拿到标题后重命名 PDF（这样上传文件名就是标题）
                    const finalize = (finalPath, finalTitle) => {
                        resolve({
                            success: true,
                            pdf_path: finalPath,
                            title: finalTitle,
                            file_size: fileSize,
                            file_size_mb: fileSizeMb
                        });
                    };

                    try {
                        utools.ubrowser
                            .goto(url)
                            .wait('#js_content', 10000)
                            .wait(800)
                            .evaluate(() => {
                                const t = document.title || '';
                                const og = document.querySelector('meta[property="og:title"]')?.getAttribute('content') || '';
                                const a = (document.querySelector('#activity-name')?.textContent || '').trim();
                                return { docTitle: t, ogTitle: og, activityNameText: a, href: location.href };
                            })
                            .run({ show: false })
                            .then(r => {
                                const realTitle = pickTitleFromUbrowserRunResult(r);
                                if (!realTitle) {
                                    publishLog('⚠️ 未获取到标题，继续使用临时文件名', 'warn');
                                    finalize(pdfPath, title);
                                    return;
                                }
                                publishLog(`📝 获取到文章标题: ${realTitle}`);

                                const safeTitle = sanitizeFilename(realTitle);
                                const newPath = path.join(outputDir, `${safeTitle}.pdf`);
                                if (safeRenameFile(pdfPath, newPath)) {
                                    publishLog(`✅ 已按标题重命名: ${newPath}`);
                                    finalize(newPath, realTitle);
                                } else {
                                    finalize(pdfPath, realTitle);
                                }
                            })
                            .catch(e => {
                                publishLog(`⚠️ 获取标题失败，继续使用临时文件名: ${e && e.message ? e.message : String(e)}`, 'warn');
                                finalize(pdfPath, title);
                            });
                    } catch (e) {
                        publishLog(`⚠️ 标题流程启动失败，继续使用临时文件名: ${e && e.message ? e.message : String(e)}`, 'warn');
                        finalize(pdfPath, title);
                    }
                } else {
                    reject(new Error('PDF 文件生成失败'));
                }
            })
            .catch(error => {
                reject(error);
            });
    } catch (error) {
        reject(error);
    }
}

/**
 * 同步版本的 PDF 转换（方便直接调用）
 * 
 * @param {string} url - 微信公众号文章链接
 * @param {string|null} outputPath - PDF 保存路径
 * @returns {Promise<Object>} 转换结果
 */
function wechatToPdfSync(url, outputPath = null) {
    return wechatToPdfUbrowser(url, outputPath, true);
}

module.exports = {
    wechatToPdfUbrowser,
    wechatToPdfSync,
    sanitizeFilename
};
