/**
 * WebDAV uploader
 */

const https = require('https');
const http = require('http');
const fs = require('fs');
const path = require('path');
const { URL } = require('url');

class WebDavUploader {
    /**
     * @param {string} baseUrl - WebDAV base URL, e.g. https://example.com/dav/
     * @param {string} username - Username
     * @param {string} password - Password
     */
    constructor(baseUrl, username = null, password = null) {
        this.baseUrl = (baseUrl || '').replace(/\/$/, '');
        this.username = username;
        this.password = password;
        this.urlObj = null;
        this.basePath = '';
        this.baseSearch = '';
        this.headers = {};
    }

    async initialize() {
        if (!this.baseUrl) {
            throw new Error('base_url is required');
        }

        this.urlObj = new URL(this.baseUrl);
        this.basePath = this.urlObj.pathname || '/';
        if (!this.basePath.endsWith('/')) {
            this.basePath += '/';
        }
        this.baseSearch = this.urlObj.search || '';

        if (this.username) {
            const token = Buffer.from(`${this.username}:${this.password || ''}`).toString('base64');
            this.headers['Authorization'] = `Basic ${token}`;
        }
    }

    async uploadFile(filePath, remoteDir = '/') {
        if (!fs.existsSync(filePath)) {
            return {
                success: false,
                error: `File not found: ${filePath}`
            };
        }

        const fileName = path.basename(filePath);
        const stats = fs.statSync(filePath);
        const fileSize = stats.size;

        console.log(`Starting WebDAV upload: ${fileName} (${(fileSize / 1024 / 1024).toFixed(2)} MB)`);

        const ensureDir = await this.ensureDirectory(remoteDir);
        if (!ensureDir.success) {
            return {
                success: false,
                error: ensureDir.error
            };
        }

        const relativePath = this._buildRelativePath(remoteDir, fileName);
        const requestPath = this._buildRequestPath(relativePath);

        const fileContent = fs.readFileSync(filePath);
        const response = await this._request(
            'PUT',
            requestPath,
            fileContent,
            { 'Content-Type': 'application/pdf' }
        );

        if (response.statusCode >= 200 && response.statusCode < 300) {
            return {
                success: true,
                message: 'Upload succeeded',
                remote_path: this._buildDisplayPath(remoteDir, fileName),
                file_name: fileName,
                file_size_mb: (fileSize / 1024 / 1024).toFixed(2)
            };
        }

        return {
            success: false,
            error: `WebDAV upload failed (code ${response.statusCode}): ${response.body || response.statusMessage || 'Unknown error'}`
        };
    }

    async ensureDirectory(remoteDir) {
        const normalized = this._normalizeRemoteDir(remoteDir);
        if (!normalized) {
            return { success: true };
        }

        const segments = normalized.split('/').filter(Boolean);
        let encodedPath = '';

        for (const segment of segments) {
            const encodedSegment = encodeURIComponent(segment);
            encodedPath = encodedPath ? `${encodedPath}/${encodedSegment}` : encodedSegment;

            const response = await this._request('MKCOL', this._buildRequestPath(encodedPath));
            if (response.statusCode >= 200 && response.statusCode < 300) {
                continue;
            }
            if (response.statusCode === 405) {
                continue;
            }

            return {
                success: false,
                error: `Create directory failed (code ${response.statusCode}): ${response.body || response.statusMessage || 'Unknown error'}`
            };
        }

        return { success: true };
    }

    _normalizeRemoteDir(remoteDir) {
        if (!remoteDir || remoteDir === '/') return '';
        return String(remoteDir).replace(/^\/+/, '').replace(/\/+$/, '');
    }

    _buildRelativePath(remoteDir, fileName) {
        const normalized = this._normalizeRemoteDir(remoteDir);
        const segments = normalized ? normalized.split('/').filter(Boolean) : [];
        const encodedSegments = segments.map((seg) => encodeURIComponent(seg));
        const encodedFileName = encodeURIComponent(fileName);
        if (encodedSegments.length === 0) return encodedFileName;
        return `${encodedSegments.join('/')}/${encodedFileName}`;
    }

    _buildDisplayPath(remoteDir, fileName) {
        const normalized = this._normalizeRemoteDir(remoteDir);
        if (!normalized) return `/${fileName}`;
        return `/${normalized}/${fileName}`;
    }

    _buildRequestPath(relativePath) {
        const rel = relativePath ? relativePath.replace(/^\/+/, '') : '';
        return this.basePath + rel + this.baseSearch;
    }

    _request(method, requestPath, body = null, extraHeaders = {}) {
        return new Promise((resolve, reject) => {
            const isHttps = this.urlObj.protocol === 'https:';
            const httpModule = isHttps ? https : http;
            const headers = { ...this.headers, ...extraHeaders };

            let payload = null;
            if (body !== null && body !== undefined) {
                payload = body instanceof Buffer ? body : Buffer.from(String(body));
                if (headers['Content-Length'] === undefined) {
                    headers['Content-Length'] = payload.length;
                }
            }

            const options = {
                hostname: this.urlObj.hostname,
                port: this.urlObj.port || (isHttps ? 443 : 80),
                path: requestPath,
                method: method,
                headers: headers,
                timeout: 300000
            };

            const req = httpModule.request(options, (res) => {
                const chunks = [];
                res.on('data', (chunk) => chunks.push(chunk));
                res.on('end', () => {
                    resolve({
                        statusCode: res.statusCode || 0,
                        statusMessage: res.statusMessage || '',
                        body: Buffer.concat(chunks).toString('utf8')
                    });
                });
            });

            req.on('error', (error) => {
                reject(error);
            });

            req.on('timeout', () => {
                req.destroy();
                reject(new Error('Request timed out'));
            });

            if (payload) {
                req.write(payload);
            }

            req.end();
        });
    }
}

module.exports = WebDavUploader;
