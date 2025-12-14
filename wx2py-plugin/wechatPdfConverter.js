/**
 * 微信公众号文章转 PDF
 * 使用 uTools ubrowser 实现高质量 PDF 转换
// ...existing code...
 */

const fs = require('fs');
const path = require('path');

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

            console.log(`📄 正在加载文章: ${url}`);

            // 第一步：获取文章标题
            const timestamp = Date.now();
            let articleTitle = `wechat_article_${timestamp}`;
            let pdfPath = outputPath;

            // 构建 ubrowser 链
            const browser = utools.ubrowser
                .goto(url)
                .wait('#js_content', 10000);

            if (waitForImages) {
                console.log('🖼️  等待图片加载...');
                browser.wait(3000); // 等待 3 秒让图片加载
            }

            console.log('📜 滚动加载内容...');

            // 滚动页面
            browser.evaluate(() => {
                const scrollStep = () => {
                    return new Promise((resolve) => {
                        let totalHeight = 0;
                        const distance = 100;
                        const timer = setInterval(() => {
                            const scrollHeight = document.body.scrollHeight;
                            window.scrollBy(0, distance);
                            totalHeight += distance;

                            if (totalHeight >= scrollHeight) {
                                clearInterval(timer);
                                window.scrollTo(0, 0); // 回到顶部
                                resolve();
                            }
                        }, 100);
                    });
                };
                return scrollStep();
            })
                .wait(500)
                // 获取标题
                .evaluate(() => {
                    const titleElement = document.querySelector('#activity-name');
                    return titleElement ? titleElement.textContent.trim() : null;
                });

            // 如果没有指定输出路径，先运行获取标题
            if (!pdfPath) {
                browser.run({ show: false }).then(result => {
                    if (result && result.data) {
                        articleTitle = result.data || articleTitle;
                    }

                    console.log(`📝 文章标题: ${articleTitle}`);

                    const safeTitle = sanitizeFilename(articleTitle);
                    pdfPath = path.join(outputDir, `${safeTitle}.pdf`);

                    console.log(`📕 生成 PDF: ${pdfPath}`);

                    // 第二步：生成 PDF
                    generatePdf(url, pdfPath, articleTitle, resolve, reject);
                }).catch(error => {
                    console.error('获取标题失败，使用默认标题:', error);
                    pdfPath = path.join(outputDir, `${articleTitle}.pdf`);
                    generatePdf(url, pdfPath, articleTitle, resolve, reject);
                });
            } else {
                // 直接生成 PDF
                browser.run({ show: false }).then(() => {
                    generatePdf(url, pdfPath, articleTitle, resolve, reject);
                }).catch(error => {
                    reject(error);
                });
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
function generatePdf(url, pdfPath, title, resolve, reject) {
    try {
        utools.ubrowser
            .goto(url)
            .wait('#js_content', 10000)
            .wait(2000)
            .evaluate(() => {
                // 滚动到底部再回到顶部
                window.scrollTo(0, document.body.scrollHeight);
                setTimeout(() => window.scrollTo(0, 0), 500);
            })
            .wait(1000)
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

                    console.log(`✅ PDF 生成成功: ${pdfPath} (${fileSizeMb} MB)`);

                    resolve({
                        success: true,
                        pdf_path: pdfPath,
                        title: title,
                        file_size: fileSize,
                        file_size_mb: fileSizeMb
                    });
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
