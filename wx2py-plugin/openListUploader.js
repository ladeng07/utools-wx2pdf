/**
 * OpenList 云盘上传器
 * 对应 Python 的 handler.py 中的 OpenListUploader 类
 */

const https = require('https');
const http = require('http');
const fs = require('fs');
const path = require('path');
const { URL } = require('url');

/**
 * OpenList 云盘上传器类
 */
class OpenListUploader {
    /**
     * 初始化上传器
     * 
     * @param {string} baseUrl - OpenList API 基础 URL，例如 https://fox.oplist.org
     * @param {string} token - JWT 认证 token（可选，如果提供则直接使用）
     * @param {string} username - 用户名（如果未提供 token，则使用账号密码登录）
     * @param {string} password - 密码
     * @param {string} otpCode - OTP 验证码（可选，用于 2FA）
     */
    constructor(baseUrl, token = null, username = null, password = null, otpCode = null) {
        this.baseUrl = baseUrl.replace(/\/$/, ''); // 移除末尾斜杠
        this.token = token;
        this.username = username;
        this.password = password;
        this.otpCode = otpCode;
        this.headers = {};

        if (this.token) {
            this.headers['Authorization'] = `Bearer ${this.token}`;
        }
    }

    /**
     * 初始化（异步）- 如果需要登录则先登录
     */
    async initialize() {
        if (!this.token && this.username && this.password) {
            await this._refreshToken();
        }

        if (!this.token) {
            throw new Error('必须提供 token 或 username/password');
        }

        this.headers = {
            'Authorization': `Bearer ${this.token}`
        };
    }

    /**
     * 刷新 token
     */
    async _refreshToken() {
        const loginResult = await this._login();
        if (!loginResult.success) {
            throw new Error(`登录失败: ${loginResult.error}`);
        }
        this.token = loginResult.token;
        this.headers = {
            'Authorization': `Bearer ${this.token}`
        };
        console.log('✅ Token 刷新成功');
    }

    /**
     * 使用账号密码登录获取 token
     * 
     * @returns {Promise<Object>} 登录结果，包含 token
     */
    async _login() {
        const apiPath = '/api/auth/login';

        const loginData = {
            username: this.username,
            password: this.password
        };

        if (this.otpCode) {
            loginData.otp_code = this.otpCode;
        }

        try {
            console.log(`🔐 正在登录: ${this.username}`);

            const response = await this._httpRequest(apiPath, 'POST', loginData);

            if (response.code === 200) {
                const token = response.data?.token;
                if (token) {
                    return {
                        success: true,
                        token: token
                    };
                } else {
                    return {
                        success: false,
                        error: '响应中未找到 token'
                    };
                }
            } else {
                return {
                    success: false,
                    error: response.message || '登录失败'
                };
            }
        } catch (error) {
            return {
                success: false,
                error: `登录异常: ${error.message}`
            };
        }
    }

    /**
     * 上传文件到云盘
     * 
     * @param {string} filePath - 本地文件路径
     * @param {string} remotePath - 云盘目标路径，默认为根目录
     * @returns {Promise<Object>} 上传结果字典
     */
    async uploadFile(filePath, remotePath = '/') {
        if (!fs.existsSync(filePath)) {
            return {
                success: false,
                error: `文件不存在: ${filePath}`
            };
        }

        const fileName = path.basename(filePath);
        const stats = fs.statSync(filePath);
        const fileSize = stats.size;

        console.log(`📤 开始上传: ${fileName} (${(fileSize / 1024 / 1024).toFixed(2)} MB)`);

        // 尝试上传，如果 token 失效则刷新后重试一次
        for (let attempt = 0; attempt < 2; attempt++) {
            try {
                const result = await this._doUpload(filePath, fileName, fileSize, remotePath);

                // 如果返回 token 失效错误，且有用户名密码，则刷新 token 重试
                if (!result.success && result.error && result.error.includes('token is invalidated')) {
                    if (attempt === 0 && this.username && this.password) {
                        console.log('⚠️  Token 已失效，正在刷新...');
                        await this._refreshToken();
                        continue; // 重试
                    }
                }

                return result;

            } catch (error) {
                if (attempt === 0 && this.username && this.password && error.message.toLowerCase().includes('token')) {
                    console.log('⚠️  Token 可能失效，正在刷新...');
                    await this._refreshToken();
                    continue;
                }
                return {
                    success: false,
                    error: `上传异常: ${error.message}`
                };
            }
        }

        return {
            success: false,
            error: '上传失败（已重试）'
        };
    }

    /**
     * 执行实际的上传操作
     */
    async _doUpload(filePath, fileName, fileSize, remotePath) {
        try {
            const apiPath = '/api/fs/form';

            // 构建完整的远程文件路径
            const fullRemotePath = remotePath.replace(/\/$/, '') + '/' + fileName;

            // URL 编码路径
            const encodedPath = encodeURI(fullRemotePath);

            // 读取文件内容
            const fileContent = fs.readFileSync(filePath);

            // 构建 multipart/form-data
            const boundary = `----WebKitFormBoundary${Date.now()}`;
            const delimiter = `\r\n--${boundary}\r\n`;
            const closeDelimiter = `\r\n--${boundary}--`;

            let body = '';
            body += delimiter;
            body += `Content-Disposition: form-data; name="file"; filename="${fileName}"\r\n`;
            body += 'Content-Type: application/pdf\r\n\r\n';

            const bodyBuffer = Buffer.concat([
                Buffer.from(body, 'utf8'),
                fileContent,
                Buffer.from(closeDelimiter, 'utf8')
            ]);

            // 构建请求头
            const headers = {
                'Authorization': this.token, // 直接使用 token，不加 Bearer
                'File-Path': encodedPath,
                'As-Task': 'false',
                'Content-Type': `multipart/form-data; boundary=${boundary}`,
                'Content-Length': bodyBuffer.length
            };

            const response = await this._httpRequest(apiPath, 'PUT', bodyBuffer, headers);

            if (response.code === 200) {
                return {
                    success: true,
                    message: '上传成功',
                    remote_path: fullRemotePath,
                    file_name: fileName,
                    file_size_mb: (fileSize / 1024 / 1024).toFixed(2)
                };
            } else {
                return {
                    success: false,
                    error: `API 返回错误 (code ${response.code}): ${response.message || '未知错误'}`
                };
            }

        } catch (error) {
            return {
                success: false,
                error: `上传异常: ${error.message}`
            };
        }
    }

    /**
     * 创建云盘目录
     * 
     * @param {string} dirPath - 目录路径
     * @returns {Promise<Object>} 创建结果
     */
    async createDirectory(dirPath) {
        const apiPath = '/api/fs/mkdir';

        try {
            const response = await this._httpRequest(apiPath, 'POST', { path: dirPath }, this.headers);

            if (response.code === 200) {
                return {
                    success: true,
                    message: response.message
                };
            } else {
                // 目录已存在不算失败
                return {
                    success: true,
                    message: response.message,
                    warning: `API 返回 code ${response.code}: ${response.message}`
                };
            }
        } catch (error) {
            return {
                success: false,
                error: error.message
            };
        }
    }

    /**
     * 列出目录内容
     * 
     * @param {string} dirPath - 目录路径
     * @returns {Promise<Object>} 目录内容列表
     */
    async listDirectory(dirPath = '/') {
        const apiPath = '/api/fs/list';

        try {
            const response = await this._httpRequest(apiPath, 'POST', { path: dirPath }, this.headers);

            return {
                success: response.code === 200,
                data: response.data || {}
            };
        } catch (error) {
            return {
                success: false,
                error: error.message
            };
        }
    }

    /**
     * HTTP 请求辅助函数
     */
    _httpRequest(apiPath, method, data = null, customHeaders = {}) {
        return new Promise((resolve, reject) => {
            const urlObj = new URL(this.baseUrl + apiPath);
            const isHttps = urlObj.protocol === 'https:';
            const httpModule = isHttps ? https : http;

            let postData = null;
            const headers = { ...customHeaders };

            if (data && !(data instanceof Buffer)) {
                postData = JSON.stringify(data);
                headers['Content-Type'] = 'application/json';
                headers['Content-Length'] = Buffer.byteLength(postData);
            } else if (data instanceof Buffer) {
                postData = data;
            }

            const options = {
                hostname: urlObj.hostname,
                port: urlObj.port || (isHttps ? 443 : 80),
                path: urlObj.pathname + urlObj.search,
                method: method,
                headers: headers,
                timeout: 300000 // 5分钟超时
            };

            const req = httpModule.request(options, (res) => {
                let body = '';

                res.on('data', (chunk) => {
                    body += chunk;
                });

                res.on('end', () => {
                    try {
                        const result = JSON.parse(body);
                        resolve(result);
                    } catch (e) {
                        reject(new Error(`解析响应失败: ${body.substring(0, 200)}`));
                    }
                });
            });

            req.on('error', (error) => {
                reject(error);
            });

            req.on('timeout', () => {
                req.destroy();
                reject(new Error('请求超时'));
            });

            if (postData) {
                req.write(postData);
            }

            req.end();
        });
    }
}

module.exports = OpenListUploader;
